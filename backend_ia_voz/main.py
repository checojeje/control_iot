"""
main.py — Servicio auxiliar independiente FastAPI para Práctica 5.3 (IA por voz para IoT).
- Escucha en 127.0.0.1:8001 detrás de Caddy HTTPS (/voice/*).
- NO altera las 21 APIs existentes ni la base de datos Amazon RDS.
- Valida autenticación, rate limit por cliente, tamaño máximo (2 MB), duración (<= 8 s) y MIME.
- Devuelve únicamente una propuesta JSON validada con Pydantic; nunca ejecuta comandos directamente.
"""

from __future__ import annotations

import asyncio
import json
import os
import time
from collections import defaultdict, deque
from typing import Deque, Dict, List, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, Header, HTTPException, Request, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware

from providers import (
    GeminiVoiceProvider,
    GroqVoiceProvider,
    ProviderConfigurationError,
    ProviderQuotaError,
    ProviderUpstreamError,
    create_provider,
)
from schemas import (
    DEFAULT_ALLOWED_CODES,
    HealthResponse,
    VoiceInterpretResponse,
)

load_dotenv()

MAX_AUDIO_BYTES = 2 * 1024 * 1024  # 2 MB máximo (punto 4.5)
MAX_DURATION_SEC = 8  # 8 segundos máximos (punto 4.5)
PROVIDER_TIMEOUT_SEC = float(os.environ.get("VOICE_TIMEOUT_SEC", "22"))
RATE_LIMIT_MAX_REQ = int(os.environ.get("VOICE_RATE_LIMIT_PER_MIN", "20"))
REQUIRE_AUTH = os.environ.get("VOICE_REQUIRE_AUTH", "false").strip().lower() == "true"

ALLOWED_MIME_PREFIXES = (
    "audio/webm",
    "audio/ogg",
    "audio/mp4",
    "audio/mpeg",
    "audio/mp3",
    "audio/wav",
    "audio/x-wav",
    "audio/x-m4a",
    "audio/aac",
)

RAW_ORIGINS = os.environ.get(
    "ALLOWED_ORIGINS",
    "https://checojeje.github.io,http://localhost:5500,http://127.0.0.1:5500,http://localhost:8080,http://127.0.0.1:8080",
)
ALLOWED_ORIGINS = [o.strip() for o in RAW_ORIGINS.split(",") if o.strip()]

app = FastAPI(
    title="Servicio Auxiliar de IA por Voz · Práctica 5.3 IoT",
    version="1.0.0",
    description=(
        "Servicio auxiliar independiente para transcripción e interpretación de órdenes en español "
        "mediante Gemini o Groq (plan gratuito). Devuelve únicamente propuestas JSON validadas "
        "sin modificar las 21 APIs existentes ni ejecutar movimientos directamente."
    ),
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Session-Role", "Accept"],
)

_rate_buckets: Dict[str, Deque[float]] = defaultdict(deque)


def _enforce_rate_limit(client_key: str) -> None:
    now = time.monotonic()
    bucket = _rate_buckets[client_key]
    while bucket and (now - bucket[0]) > 60.0:
        bucket.popleft()
    if len(bucket) >= RATE_LIMIT_MAX_REQ:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Límite de peticiones excedido ({RATE_LIMIT_MAX_REQ}/min). Espera unos segundos.",
        )
    bucket.append(now)


def _validate_auth_if_required(authorization: Optional[str]) -> None:
    if not REQUIRE_AUTH:
        return
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Se requiere iniciar sesión (Authorization: Bearer) para consultar el servicio de IA.",
        )
    token = authorization[7:].strip()
    if len(token) < 12:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token Bearer inválido.",
        )


def _parse_allowed_codes(raw_allowed: Optional[str]) -> List[str]:
    if not raw_allowed:
        return sorted(DEFAULT_ALLOWED_CODES)
    try:
        parsed = json.loads(raw_allowed)
        if isinstance(parsed, list):
            clean = [str(x).strip().upper() for x in parsed if str(x).strip()]
            return clean or sorted(DEFAULT_ALLOWED_CODES)
    except json.JSONDecodeError:
        clean = [x.strip().upper() for x in raw_allowed.split(",") if x.strip()]
        if clean:
            return clean
    return sorted(DEFAULT_ALLOWED_CODES)


def _validate_mime(content_type: str) -> str:
    base = (content_type or "").split(";")[0].strip().lower()
    if not any(base.startswith(prefix) for prefix in ALLOWED_MIME_PREFIXES):
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=f"Tipo MIME de audio no permitido: «{content_type}». Usa webm, ogg, mp4, m4a, mp3 o wav.",
        )
    return base


@app.get("/voice/health", response_model=HealthResponse, tags=["IA Voz"])
async def voice_health() -> HealthResponse:
    gem = GeminiVoiceProvider()
    grq = GroqVoiceProvider()
    return HealthResponse(
        status="ok",
        service="voice-ai-auxiliary-5.3",
        providers={
            "gemini": {"configured": gem.is_configured(), "model": gem.model_label()},
            "groq": {"configured": grq.is_configured(), "model": grq.model_label()},
        },
        max_audio_bytes=MAX_AUDIO_BYTES,
        max_duration_sec=MAX_DURATION_SEC,
    )


@app.post("/voice/interpret", response_model=VoiceInterpretResponse, tags=["IA Voz"])
async def interpret_voice(
    request: Request,
    provider: str = Form("gemini"),
    vehiculo_id: int = Form(1),
    duration_sec: float = Form(0.0),
    allowed_codes: Optional[str] = Form(None),
    text_input: Optional[str] = Form(None),
    audio: Optional[UploadFile] = File(None),
    authorization: Optional[str] = Header(None),
) -> VoiceInterpretResponse:
    """
    Recibe un archivo de audio corto (<= 2 MB, <= 8 s) o texto de prueba cuando no existe micrófono,
    consulta al proveedor gratuito seleccionado (Gemini o Groq) y devuelve una propuesta JSON validada.
    No almacena el audio ni ejecuta comandos en el vehículo.
    """
    _validate_auth_if_required(authorization)
    client_ip = request.client.host if request.client else "unknown"
    _enforce_rate_limit(client_ip)

    if vehiculo_id <= 0:
        raise HTTPException(status_code=400, detail="vehiculo_id debe ser mayor a 0.")

    if duration_sec > MAX_DURATION_SEC + 0.6:
        raise HTTPException(
            status_code=400,
            detail=f"Duración de audio ({duration_sec:.1f} s) excede el máximo permitido de {MAX_DURATION_SEC} s.",
        )

    codes_list = _parse_allowed_codes(allowed_codes)

    try:
        adapter = create_provider(provider)
    except ProviderConfigurationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    t0 = time.perf_counter()

    # Modo 1: Audio real capturado por MediaRecorder
    if audio is not None:
        clean_mime = _validate_mime(audio.content_type or "")
        audio_bytes = await audio.read(MAX_AUDIO_BYTES + 1)
        if len(audio_bytes) == 0:
            raise HTTPException(status_code=400, detail="El archivo de audio está vacío.")
        if len(audio_bytes) > MAX_AUDIO_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail="El audio supera el tamaño máximo permitido de 2 MB.",
            )

        try:
            proposal, model_used = await asyncio.wait_for(
                asyncio.to_thread(
                    adapter.interpret_audio,
                    audio_bytes,
                    clean_mime,
                    audio.filename or "voz.webm",
                    codes_list,
                ),
                timeout=PROVIDER_TIMEOUT_SEC,
            )
        except asyncio.TimeoutError as exc:
            raise HTTPException(
                status_code=status.HTTP_504_GATEWAY_TIMEOUT,
                detail="Tiempo de espera agotado al consultar el proveedor de IA.",
            ) from exc
        except ProviderQuotaError as exc:
            raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=str(exc)) from exc
        except ProviderConfigurationError as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
        except ProviderUpstreamError as exc:
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc

        latency_ms = int((time.perf_counter() - t0) * 1000)
        return VoiceInterpretResponse(
            valido=proposal.valido,
            transcripcion=proposal.transcripcion,
            codigo=proposal.codigo,
            duracion_ms=proposal.duracion_ms,
            motivo_rechazo=proposal.motivo_rechazo,
            proveedor=adapter.provider_name,
            modelo=model_used,
            latencia_ms=latency_ms,
            modo_entrada="audio",
        )

    # Modo 2: Entrada de texto de prueba cuando no hay micrófono o se denegó permiso
    if text_input and text_input.strip():
        clean_text = text_input.strip()[:300]
        try:
            proposal, model_used = await asyncio.wait_for(
                asyncio.to_thread(adapter.interpret_text, clean_text, codes_list),
                timeout=PROVIDER_TIMEOUT_SEC,
            )
        except asyncio.TimeoutError as exc:
            raise HTTPException(
                status_code=status.HTTP_504_GATEWAY_TIMEOUT,
                detail="Tiempo de espera agotado al consultar el proveedor de IA.",
            ) from exc
        except ProviderQuotaError as exc:
            raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=str(exc)) from exc
        except ProviderConfigurationError as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
        except ProviderUpstreamError as exc:
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc

        latency_ms = int((time.perf_counter() - t0) * 1000)
        return VoiceInterpretResponse(
            valido=proposal.valido,
            transcripcion=proposal.transcripcion,
            codigo=proposal.codigo,
            duracion_ms=proposal.duracion_ms,
            motivo_rechazo=proposal.motivo_rechazo,
            proveedor=adapter.provider_name,
            modelo=model_used,
            latencia_ms=latency_ms,
            modo_entrada="texto",
        )

    raise HTTPException(
        status_code=400,
        detail="Debes adjuntar un archivo de audio (audio) o texto de prueba (text_input).",
    )
