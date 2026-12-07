/**
 * @file voice-config.js
 * @description Configuración del módulo de IA por Voz (Práctica 5.3).
 * Apunta al servicio auxiliar FastAPI (/voice/interpret y /voice/health) detrás del proxy HTTPS en EC2.
 */

export const VOICE_SYSTEM_STATES = Object.freeze({
  DESARMADO: "DESARMADO",
  GRABANDO: "GRABANDO",
  INTERPRETANDO: "INTERPRETANDO",
  PROPUESTA: "PROPUESTA",
  CONFIRMADO: "CONFIRMADO",
  ERROR: "ERROR",
});

export const VOICE_CONFIG = Object.freeze({
  DEFAULT_AI_BASE_URL: "https://api-iot-sergio.duckdns.org",
  LOCAL_AI_BASE_URL: "http://127.0.0.1:8001",
  MAX_DURATION_SEC: 8,
  MAX_AUDIO_BYTES: 2 * 1024 * 1024, // 2 MB
  MIN_PULSE_MS: 500,
  MAX_PULSE_MS: 1000,
  REQUEST_TIMEOUT_MS: 22000,
  PREFERRED_MIME_TYPES: [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
    "audio/ogg",
  ],
});

export const VOICE_PHRASE_CATALOG = [
  { id: 1, symbol: "AVANZAR", nombre: "Avanzar", frases: "«avanza», «ve hacia adelante», «camina al frente»" },
  { id: 2, symbol: "RETROCEDER", nombre: "Retroceder", frases: "«retrocede», «echa reversa», «ve hacia atrás»" },
  { id: 6, symbol: "GIRAR_IZQUIERDA", nombre: "Girar Izquierda", frases: "«gira a la izquierda», «dobla a la izquierda»" },
  { id: 5, symbol: "GIRAR_DERECHA", nombre: "Girar Derecha", frases: "«gira a la derecha», «dobla a la derecha»" },
  { id: 3, symbol: "CABINA_IZQUIERDA", nombre: "Cabina Izquierda", frases: "«gira la cabina a la izquierda», «torreta izquierda»" },
  { id: 4, symbol: "CABINA_DERECHA", nombre: "Cabina Derecha", frases: "«gira la cabina a la derecha», «torreta derecha»" },
  { id: 8, symbol: "SUBIR_GARRA", nombre: "Subir Garra", frases: "«sube la garra», «levanta el brazo», «sube la pala»" },
  { id: 7, symbol: "BAJAR_GARRA", nombre: "Bajar Garra", frases: "«baja la garra», «baja el brazo», «baja la pala»" },
  { id: 9, symbol: "LUZ", nombre: "Luz", frases: "«enciende la luz», «prende los faros»" },
  { id: 10, symbol: "SONIDO", nombre: "Sonido", frases: "«toca el claxon», «activa el sonido», «pita»" },
  { id: 11, symbol: "VELOCIDAD", nombre: "Velocidad", frases: "«cambia la velocidad», «más potencia»" },
  { id: 13, symbol: "DETENER", nombre: "Detener", frases: "«detente», «alto», «para», «stop» (o botón STOP sin IA)" },
];
