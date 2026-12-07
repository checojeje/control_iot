"""
schemas.py — Validación estricta Pydantic para el servicio auxiliar de IA por voz (Práctica 5.3).
La IA únicamente propone un JSON; este módulo valida tipos, catálogo permitido, rango de duración
y rechaza negaciones, órdenes múltiples, SQL, rutas o código antes de devolver la propuesta.
"""

from __future__ import annotations

import re
from typing import List, Optional, Set
from pydantic import BaseModel, Field, field_validator

DEFAULT_ALLOWED_CODES: Set[str] = {
    "AVANZAR",
    "RETROCEDER",
    "GIRAR_IZQUIERDA",
    "GIRAR_DERECHA",
    "CABINA_IZQUIERDA",
    "CABINA_DERECHA",
    "SUBIR_GARRA",
    "BAJAR_GARRA",
    "LUZ",
    "SONIDO",
    "VELOCIDAD",
    "DETENER",
}

CODE_ALIASES = {
    "ADELANTE": "AVANZAR",
    "CAMINAR": "AVANZAR",
    "FRENTE": "AVANZAR",
    "ENFRENTE": "AVANZAR",
    "ATRAS": "RETROCEDER",
    "REVERSA": "RETROCEDER",
    "IZQUIERDA": "GIRAR_IZQUIERDA",
    "DERECHA": "GIRAR_DERECHA",
    "TORRETA_IZQUIERDA": "CABINA_IZQUIERDA",
    "TORRETA_DERECHA": "CABINA_DERECHA",
    "SUBIR_PALA": "SUBIR_GARRA",
    "BAJAR_PALA": "BAJAR_GARRA",
    "SUBIR_BRAZO": "SUBIR_GARRA",
    "BAJAR_BRAZO": "BAJAR_GARRA",
    "SUBIR_CUCHARA": "SUBIR_GARRA",
    "BAJAR_CUCHARA": "BAJAR_GARRA",
    "LEVANTAR_BRAZO": "SUBIR_GARRA",
    "EXCAVAR": "BAJAR_GARRA",
    "LUCES": "LUZ",
    "FAROS": "LUZ",
    "CLAXON": "SONIDO",
    "BOCINA": "SONIDO",
    "ACELERAR": "VELOCIDAD",
    "STOP": "DETENER",
    "ALTO": "DETENER",
    "PARAR": "DETENER",
    "PARO": "DETENER",
    "DETENTE": "DETENER",
    "FRENAR": "DETENER",
}

MIN_DURATION_MS = 500
MAX_DURATION_MS = 1000

_FORBIDDEN_INJECTION_RE = re.compile(
    r"(\bSELECT\b|\bINSERT\b|\bUPDATE\b|\bDELETE\b|\bDROP\b|--|;|<script|https?://|/api/|/voice/)",
    re.IGNORECASE,
)

_NEGATION_RE = re.compile(
    r"\b(no|nunca|jamas|jamás|tampoco|sin|dejes de|evita|ni)\s+(avanc|retroc|gir|sub|baj|muev|prend|enciend|apag|aceler|activ|toqu|son|pit|rot|deten|par)",
    re.IGNORECASE,
)

_MULTI_ACTION_SPLIT_RE = re.compile(
    r"\b(y luego|despu[eé]s|y despu[eé]s|adem[aá]s|luego|y tambi[eé]n|mientras)\b",
    re.IGNORECASE,
)

_TRAILING_CONDITION_RE = re.compile(r"\bhasta\s+que\b.*$", re.IGNORECASE)

_ACTION_PATTERNS = [
    ("AVANZAR", re.compile(r"\b(avanz\w*|adelante|enfrente|frente|camina\w*|anda\b|arranca\w*|sigue\s+derecho|ve\s+derecho)\b", re.IGNORECASE)),
    ("RETROCEDER", re.compile(r"\b(retroc\w*|atr[aá]s|reversa|regres\w*|recul\w*)\b", re.IGNORECASE)),
    ("CABINA", re.compile(r"\b(cabina|torreta)\b", re.IGNORECASE)),
    ("GIRO", re.compile(r"\b(gir\w*|dobl\w*|vuelt\w*|volte\w*|vir\w*|izquierd\w*|derech\w*)\b", re.IGNORECASE)),
    ("SUBIR_GARRA", re.compile(r"\b(sube|subir|levant\w*|arriba|elev\w*|alz\w*)\b", re.IGNORECASE)),
    ("BAJAR_GARRA", re.compile(r"\b(baja|bajar|abajo|desciend\w*|excav\w*|escarb\w*)\b", re.IGNORECASE)),
    ("LUZ", re.compile(r"\b(luz|luces|faro|faros|foco|focos|l[aá]mpara|enciend\w*|alumbr\w*|ilumin\w*)\b", re.IGNORECASE)),
    ("SONIDO", re.compile(r"\b(sonido|claxon|bocina|pito|pita\w*|pitazo|alerta|alarma|suena|ruido)\b", re.IGNORECASE)),
    ("VELOCIDAD", re.compile(r"\b(velocidad|potencia|marcha|turbo|aceler\w*)\b", re.IGNORECASE)),
    (
        "DETENER",
        re.compile(
            r"\b(det[eé]n\w*|detener\w*|detente|alto|parar\w*|p[aá]rate|p[aá]rale|stop|fren\w*|quieto)\b"
            r"|\bpara\b(?!\s+(?:adelante|atr[aá]s|enfrente|frente|arriba|abajo|la|el|las|los|un|una|all[aá]|ac[aá]|izquierd\w*|derech\w*|m[ií]|ti|eso|que|ver))",
            re.IGNORECASE,
        ),
    ),
]


class VoiceProposalRaw(BaseModel):
    """Esquema estricto esperado directamente desde la respuesta JSON de Gemini o Groq."""

    valido: bool = Field(..., description="True solo si existe una única orden válida del catálogo.")
    transcripcion: str = Field("", max_length=400, description="Transcripción en español de la voz.")
    codigo: Optional[str] = Field(None, max_length=40, description="Código canónico autorizado o null.")
    duracion_ms: int = Field(500, description="Duración simulada solicitada en milisegundos (500-1000).")
    motivo_rechazo: Optional[str] = Field(None, max_length=220, description="Motivo breve cuando valido es false.")

    @field_validator("transcripcion", mode="before")
    @classmethod
    def clean_transcription(cls, v):
        if v is None:
            return ""
        if not isinstance(v, str):
            raise ValueError("transcripcion debe ser texto")
        return v.strip()[:400]

    @field_validator("codigo", mode="before")
    @classmethod
    def clean_code(cls, v):
        if v is None or v == "":
            return None
        if not isinstance(v, str):
            raise ValueError("codigo debe ser cadena o null")
        return v.strip().upper().replace(" ", "_")

    @field_validator("duracion_ms", mode="before")
    @classmethod
    def validate_duration_type(cls, v):
        if isinstance(v, bool) or not isinstance(v, (int, float)):
            raise ValueError("duracion_ms debe ser un número entero")
        return int(round(v))


class VoiceInterpretResponse(BaseModel):
    """Respuesta validada y saneada que entrega POST /voice/interpret al frontend."""

    valido: bool
    transcripcion: str
    codigo: Optional[str] = None
    duracion_ms: int = 500
    motivo_rechazo: Optional[str] = None
    proveedor: str
    modelo: str
    latencia_ms: int
    modo_entrada: str = "audio"


class HealthResponse(BaseModel):
    status: str
    service: str
    providers: dict
    max_audio_bytes: int
    max_duration_sec: int


def _detect_multiple_intents(text: str) -> bool:
    if _MULTI_ACTION_SPLIT_RE.search(text):
        return True
    # Ignorar cláusula condicional final de duración («camina hasta que te pida detener»)
    core_text = _TRAILING_CONDITION_RE.sub("", text).strip() or text
    has_speed_noun = bool(re.search(r"\b(velocidad|potencia|marcha|turbo)\b", core_text, re.IGNORECASE))
    has_arm_noun = bool(re.search(r"\b(garra|pala|brazo|cuchar[aó]n?)\b", core_text, re.IGNORECASE))
    matched_groups: Set[str] = set()
    for name, pat in _ACTION_PATTERNS:
        if pat.search(core_text):
            # "sube/baja la velocidad" no debe chocar con SUBIR_GARRA / BAJAR_GARRA
            if has_speed_noun and not has_arm_noun and name in ("SUBIR_GARRA", "BAJAR_GARRA"):
                continue
            # Cabina + giro izquierda/derecha forman 1 sola intención ("gira cabina a la derecha")
            if name in ("CABINA", "GIRO"):
                matched_groups.add("DIRECCION_O_CABINA")
            else:
                matched_groups.add(name)
    return len(matched_groups) > 1


def validate_and_sanitize_proposal(
    raw: VoiceProposalRaw,
    allowed_codes: Optional[List[str]] = None,
) -> VoiceProposalRaw:
    """
    Capa independiente de validación posterior al modelo de IA:
    - Rechaza inyección SQL, rutas HTTP o etiquetas script.
    - Rechaza códigos fuera del catálogo autorizado.
    - Rechaza duraciones negativas, cero o fuera de [500, 1000] ms.
    - Rechaza negaciones explícitas y órdenes múltiples detectadas en la transcripción.
    """
    allowed: Set[str] = {
        c.strip().upper().replace(" ", "_")
        for c in (allowed_codes or list(DEFAULT_ALLOWED_CODES))
        if c and c.strip()
    } or set(DEFAULT_ALLOWED_CODES)

    transcription = raw.transcripcion.strip()

    if _FORBIDDEN_INJECTION_RE.search(transcription) or (
        raw.codigo and _FORBIDDEN_INJECTION_RE.search(raw.codigo)
    ):
        return VoiceProposalRaw(
            valido=False,
            transcripcion=transcription,
            codigo=None,
            duracion_ms=MIN_DURATION_MS,
            motivo_rechazo="Entrada rechazada por contener rutas, SQL o código no permitido.",
        )

    if not transcription:
        return VoiceProposalRaw(
            valido=False,
            transcripcion="",
            codigo=None,
            duracion_ms=MIN_DURATION_MS,
            motivo_rechazo=raw.motivo_rechazo or "Audio en silencio o transcripción vacía.",
        )

    if _NEGATION_RE.search(transcription):
        return VoiceProposalRaw(
            valido=False,
            transcripcion=transcription,
            codigo=None,
            duracion_ms=MIN_DURATION_MS,
            motivo_rechazo="Orden rechazada: contiene una negación explícita.",
        )

    if _detect_multiple_intents(transcription):
        return VoiceProposalRaw(
            valido=False,
            transcripcion=transcription,
            codigo=None,
            duracion_ms=MIN_DURATION_MS,
            motivo_rechazo="Orden rechazada: se detectaron múltiples movimientos simultáneos.",
        )

    if not raw.valido or not raw.codigo:
        return VoiceProposalRaw(
            valido=False,
            transcripcion=transcription,
            codigo=None,
            duracion_ms=MIN_DURATION_MS,
            motivo_rechazo=raw.motivo_rechazo or "Instrucción ambigua o ajena al catálogo del vehículo.",
        )

    canonical = CODE_ALIASES.get(raw.codigo, raw.codigo)
    if canonical not in allowed:
        return VoiceProposalRaw(
            valido=False,
            transcripcion=transcription,
            codigo=None,
            duracion_ms=MIN_DURATION_MS,
            motivo_rechazo=f"Código «{raw.codigo}» no autorizado en el catálogo real de la unidad.",
        )

    if raw.duracion_ms < MIN_DURATION_MS or raw.duracion_ms > MAX_DURATION_MS:
        return VoiceProposalRaw(
            valido=False,
            transcripcion=transcription,
            codigo=None,
            duracion_ms=MIN_DURATION_MS,
            motivo_rechazo=(
                f"Duración {raw.duracion_ms} ms fuera del rango seguro ({MIN_DURATION_MS}-{MAX_DURATION_MS} ms)."
            ),
        )

    return VoiceProposalRaw(
        valido=True,
        transcripcion=transcription,
        codigo=canonical,
        duracion_ms=raw.duracion_ms,
        motivo_rechazo=None,
    )
