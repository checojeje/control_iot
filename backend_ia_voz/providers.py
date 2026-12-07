"""
providers.py — Adaptadores intercambiables de IA (Gemini multimodal y Groq Whisper + Chat JSON).
Aplica Principio Abierto/Cerrado (OCP) e Inversión de Dependencias (DIP).
Las claves viven exclusivamente en variables de entorno (.env en EC2), nunca en frontend.
"""

from __future__ import annotations

import json
import os
from abc import ABC, abstractmethod
from typing import List, Optional, Tuple

from schemas import DEFAULT_ALLOWED_CODES, VoiceProposalRaw, validate_and_sanitize_proposal


class ProviderQuotaError(RuntimeError):
    """Error específico para cuota gratuita agotada (HTTP 429)."""


class ProviderConfigurationError(RuntimeError):
    """Error cuando falta la clave API o el SDK del proveedor."""


class ProviderUpstreamError(RuntimeError):
    """Error genérico de red, timeout o JSON inválido desde el proveedor de IA."""


def build_system_instruction(allowed_codes: Optional[List[str]] = None) -> str:
    codes = sorted(allowed_codes or list(DEFAULT_ALLOWED_CODES))
    codes_str = ", ".join(codes)
    return (
        "Eres un intérprete estricto de comandos por voz en español para una excavadora IoT.\n"
        "Tu ÚNICA función es analizar la instrucción y proponer UN SOLO comando del catálogo autorizado.\n"
        f"CATÁLOGO AUTORIZADO: [{codes_str}].\n"
        "Mapeo orientativo de sinónimos:\n"
        "- avanzar, adelante, ve al frente -> AVANZAR\n"
        "- retroceder, atrás, reversa -> RETROCEDER\n"
        "- girar izquierda, dobla a la izquierda -> GIRAR_IZQUIERDA\n"
        "- girar derecha, dobla a la derecha -> GIRAR_DERECHA\n"
        "- gira la cabina a la izquierda, torreta izquierda -> CABINA_IZQUIERDA\n"
        "- gira la cabina a la derecha, torreta derecha -> CABINA_DERECHA\n"
        "- sube la garra, levanta el brazo, subir pala -> SUBIR_GARRA\n"
        "- baja la garra, baja el brazo, bajar pala -> BAJAR_GARRA\n"
        "- prende la luz, enciende faros, luz -> LUZ\n"
        "- toca el claxon, sonido, bocina, alerta -> SONIDO\n"
        "- cambia velocidad, más rápido, velocidad -> VELOCIDAD\n"
        "- detener, alto, para, stop, frena -> DETENER\n\n"
        "REGLAS OBLIGATORIAS DE SEGURIDAD:\n"
        "1. Devuelve ÚNICAMENTE un objeto JSON válido con estas claves exactas:\n"
        '   {"valido": boolean, "transcripcion": string, "codigo": string | null, "duracion_ms": integer, "motivo_rechazo": string | null}\n'
        "2. Si hay silencio, ruido, conversación casual, ambigüedad, NEGACIONES (ej. 'no avances'), "
        "ÓRDENES MÚLTIPLES (ej. 'avanza y gira'), rutas, SQL o código: devuelve valido=false y codigo=null.\n"
        "3. duracion_ms debe ser un entero entre 500 y 1000 (usa 700 por defecto para movimientos y 500 para DETENER/mecanismos).\n"
        "4. Nunca inventes códigos fuera del catálogo autorizado ni devuelvas texto fuera del JSON."
    )


def _parse_json_strict(raw_text: str) -> VoiceProposalRaw:
    cleaned = (raw_text or "").strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.strip("`")
        if cleaned.lower().startswith("json"):
            cleaned = cleaned[4:].strip()
    try:
        data = json.loads(cleaned)
    except json.JSONDecodeError as exc:
        raise ProviderUpstreamError(f"La IA devolvió JSON inválido: {exc}") from exc
    if not isinstance(data, dict):
        raise ProviderUpstreamError("La IA no devolvió un objeto JSON.")
    try:
        return VoiceProposalRaw.model_validate(data)
    except Exception as exc:
        raise ProviderUpstreamError(f"El JSON de IA no cumple el contrato Pydantic: {exc}") from exc


def _is_quota_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    return (
        "429" in msg
        or "resource_exhausted" in msg
        or "rate limit" in msg
        or "quota" in msg
        or "too many requests" in msg
    )


class BaseVoiceAIProvider(ABC):
    provider_name: str = "base"

    @abstractmethod
    def is_configured(self) -> bool:
        ...

    @abstractmethod
    def model_label(self) -> str:
        ...

    @abstractmethod
    def interpret_audio(
        self,
        audio_bytes: bytes,
        mime_type: str,
        filename: str,
        allowed_codes: Optional[List[str]] = None,
    ) -> Tuple[VoiceProposalRaw, str]:
        ...

    @abstractmethod
    def interpret_text(
        self,
        text: str,
        allowed_codes: Optional[List[str]] = None,
    ) -> Tuple[VoiceProposalRaw, str]:
        ...


class GeminiVoiceProvider(BaseVoiceAIProvider):
    """Adaptador oficial Google GenAI SDK (procesamiento multimodal directo de audio -> JSON)."""

    provider_name = "gemini"

    def __init__(self) -> None:
        self.api_key = os.environ.get("GEMINI_API_KEY", "").strip()
        self.model = os.environ.get("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"

    def is_configured(self) -> bool:
        return bool(self.api_key)

    def model_label(self) -> str:
        return self.model

    def _get_client(self):
        if not self.api_key:
            raise ProviderConfigurationError(
                "GEMINI_API_KEY no está configurada en el archivo .env del servidor EC2."
            )
        try:
            from google import genai
            from google.genai import types
        except ImportError as exc:
            raise ProviderConfigurationError(
                "SDK google-genai no instalado. Ejecuta: pip install google-genai"
            ) from exc
        return genai.Client(api_key=self.api_key), types

    def interpret_audio(
        self,
        audio_bytes: bytes,
        mime_type: str,
        filename: str,
        allowed_codes: Optional[List[str]] = None,
    ) -> Tuple[VoiceProposalRaw, str]:
        client, types = self._get_client()
        instruction = build_system_instruction(allowed_codes)
        clean_mime = mime_type.split(";")[0].strip() or "audio/webm"

        try:
            response = client.models.generate_content(
                model=self.model,
                contents=[
                    instruction,
                    types.Part.from_bytes(data=audio_bytes, mime_type=clean_mime),
                ],
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    temperature=0.0,
                ),
            )
        except Exception as exc:
            if _is_quota_error(exc):
                raise ProviderQuotaError(
                    "Cuota gratuita de Gemini agotada (HTTP 429). Espera el reinicio de cuota o cambia a Groq sin activar facturación."
                ) from exc
            raise ProviderUpstreamError(f"Error consultando Gemini: {exc}") from exc

        parsed = _parse_json_strict(getattr(response, "text", "") or "")
        return validate_and_sanitize_proposal(parsed, allowed_codes), self.model

    def interpret_text(
        self,
        text: str,
        allowed_codes: Optional[List[str]] = None,
    ) -> Tuple[VoiceProposalRaw, str]:
        client, types = self._get_client()
        instruction = build_system_instruction(allowed_codes)
        try:
            response = client.models.generate_content(
                model=self.model,
                contents=[instruction, f"Instrucción del usuario: {text}"],
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    temperature=0.0,
                ),
            )
        except Exception as exc:
            if _is_quota_error(exc):
                raise ProviderQuotaError(
                    "Cuota gratuita de Gemini agotada (HTTP 429). No actives pagos; cambia a Groq o espera."
                ) from exc
            raise ProviderUpstreamError(f"Error consultando Gemini: {exc}") from exc

        parsed = _parse_json_strict(getattr(response, "text", "") or "")
        if not parsed.transcripcion:
            parsed.transcripcion = text.strip()
        return validate_and_sanitize_proposal(parsed, allowed_codes), self.model


class GroqVoiceProvider(BaseVoiceAIProvider):
    """Adaptador oficial Groq Free Plan (Whisper STT + modelo Chat JSON)."""

    provider_name = "groq"

    def __init__(self) -> None:
        self.api_key = os.environ.get("GROQ_API_KEY", "").strip()
        self.stt_model = (
            os.environ.get("GROQ_STT_MODEL", "whisper-large-v3-turbo").strip()
            or "whisper-large-v3-turbo"
        )
        self.chat_model = (
            os.environ.get("GROQ_CHAT_MODEL", "llama-3.3-70b-versatile").strip()
            or "llama-3.3-70b-versatile"
        )

    def is_configured(self) -> bool:
        return bool(self.api_key)

    def model_label(self) -> str:
        return f"{self.stt_model} + {self.chat_model}"

    def _get_client(self):
        if not self.api_key:
            raise ProviderConfigurationError(
                "GROQ_API_KEY no está configurada en el archivo .env del servidor EC2."
            )
        try:
            from groq import Groq
        except ImportError as exc:
            raise ProviderConfigurationError(
                "SDK groq no instalado. Ejecuta: pip install groq"
            ) from exc
        return Groq(api_key=self.api_key)

    def interpret_audio(
        self,
        audio_bytes: bytes,
        mime_type: str,
        filename: str,
        allowed_codes: Optional[List[str]] = None,
    ) -> Tuple[VoiceProposalRaw, str]:
        client = self._get_client()
        safe_name = "voz.webm"
        lower_mime = mime_type.lower()
        if "ogg" in lower_mime:
            safe_name = "voz.ogg"
        elif "mp4" in lower_mime or "m4a" in lower_mime:
            safe_name = "voz.m4a"
        elif "wav" in lower_mime:
            safe_name = "voz.wav"
        elif "mpeg" in lower_mime or "mp3" in lower_mime:
            safe_name = "voz.mp3"

        try:
            transcription_obj = client.audio.transcriptions.create(
                file=(safe_name, audio_bytes),
                model=self.stt_model,
                language="es",
                response_format="json",
            )
        except Exception as exc:
            if _is_quota_error(exc):
                raise ProviderQuotaError(
                    "Cuota gratuita de Groq Whisper agotada (HTTP 429). No contrates plan de pago."
                ) from exc
            raise ProviderUpstreamError(f"Error transcribiendo audio en Groq: {exc}") from exc

        transcript = (getattr(transcription_obj, "text", "") or "").strip()
        if not transcript:
            empty = VoiceProposalRaw(
                valido=False,
                transcripcion="",
                codigo=None,
                duracion_ms=500,
                motivo_rechazo="No se reconoció voz clara en el audio.",
            )
            return empty, self.model_label()

        return self.interpret_text(transcript, allowed_codes)

    def interpret_text(
        self,
        text: str,
        allowed_codes: Optional[List[str]] = None,
    ) -> Tuple[VoiceProposalRaw, str]:
        client = self._get_client()
        instruction = build_system_instruction(allowed_codes)
        try:
            completion = client.chat.completions.create(
                model=self.chat_model,
                temperature=0.0,
                response_format={"type": "json_object"},
                messages=[
                    {"role": "system", "content": instruction},
                    {"role": "user", "content": text.strip()},
                ],
            )
        except Exception as exc:
            if _is_quota_error(exc):
                raise ProviderQuotaError(
                    "Cuota gratuita de Groq Chat agotada (HTTP 429). Espera o cambia a Gemini."
                ) from exc
            raise ProviderUpstreamError(f"Error interpretando intención en Groq: {exc}") from exc

        content = completion.choices[0].message.content if completion.choices else ""
        parsed = _parse_json_strict(content or "")
        if not parsed.transcripcion:
            parsed.transcripcion = text.strip()
        return validate_and_sanitize_proposal(parsed, allowed_codes), self.model_label()


def create_provider(provider_name: str) -> BaseVoiceAIProvider:
    key = (provider_name or "gemini").strip().lower()
    if key == "gemini":
        return GeminiVoiceProvider()
    if key == "groq":
        return GroqVoiceProvider()
    raise ProviderConfigurationError(f"Proveedor de IA no soportado: «{provider_name}». Usa gemini o groq.")
