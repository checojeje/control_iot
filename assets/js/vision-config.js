/**
 * @file vision-config.js
 * @description Configuración modular de MediaPipe Hand Landmarker y umbrales geométricos
 * para el módulo integrado VISIÓN CV (Práctica 5.1 dentro de la plataforma 4.1–4.3).
 */

export const MEDIAPIPE_CONFIG = Object.freeze({
  VERSION: "0.10.14",
  VISION_BUNDLE_URL:
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs",
  WASM_ROOT:
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm",
  MODEL_ASSET_PATH:
    "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
  NUM_HANDS: 2,
  MIN_HAND_DETECTION_CONFIDENCE: 0.45,
  MIN_HAND_PRESENCE_CONFIDENCE: 0.45,
  MIN_TRACKING_CONFIDENCE: 0.45,
  MAX_FPS: 30,
});

export const GESTURE_DEFAULTS = Object.freeze({
  mirrorMode: true,
  swapHandedness: false,
  tiltThresholdDeg: 24,
  tiltDeadzoneDeg: 14,
  tiltHysteresisDeg: 6,
  pinchRatioThreshold: 0.36,
  fingerExtendedAngleDeg: 142,
  stabilityMs: 250,
  lossTimeoutMs: 200,
});

export const SYSTEM_STATES = Object.freeze({
  DESARMADO: "DESARMADO",
  LOCAL: "LOCAL",
  ARMADO: "ARMADO",
  ENVIANDO: "ENVIANDO",
  ERROR: "ERROR",
});

export const GESTURE_LEGEND_CATALOG = [
  { id: 1, symbol: "AVANZAR", nombre: "Avanzar", mano: "Izquierda", gesto: "Palma abierta vertical (5 dedos)" },
  { id: 2, symbol: "RETROCEDER", nombre: "Retroceder", mano: "Izquierda", gesto: "Señal V (Índice + Medio)" },
  { id: 6, symbol: "GIRAR_IZQUIERDA", nombre: "Girar Izquierda", mano: "Izquierda", gesto: "Palma abierta inclinada a la izq." },
  { id: 5, symbol: "GIRAR_DERECHA", nombre: "Girar Derecha", mano: "Izquierda", gesto: "Palma abierta inclinada a la der." },
  { id: 8, symbol: "SUBIR_GARRA", nombre: "Subir Garra", mano: "Derecha", gesto: "1 dedo (Solo Índice arriba)" },
  { id: 7, symbol: "BAJAR_GARRA", nombre: "Bajar Garra", mano: "Derecha", gesto: "2 dedos (Índice + Medio)" },
  { id: 3, symbol: "CABINA_IZQUIERDA", nombre: "Cabina Izquierda", mano: "Derecha", gesto: "3 dedos (Índice + Medio + Anular)" },
  { id: 4, symbol: "CABINA_DERECHA", nombre: "Cabina Derecha", mano: "Derecha", gesto: "4 dedos (sin pulgar)" },
  { id: 9, symbol: "LUZ", nombre: "Luz", mano: "Derecha", gesto: "Pinza OK pulgar–índice (4–8 / 0–9)" },
  { id: 10, symbol: "SONIDO", nombre: "Sonido", mano: "Derecha", gesto: "Cuernos (Índice + Meñique)" },
  { id: 11, symbol: "VELOCIDAD", nombre: "Velocidad", mano: "Derecha", gesto: "Pulgar arriba (Like)" },
  { id: 13, symbol: "DETENER", nombre: "Detener", mano: "Ambas / Puño", gesto: "Ambos puños (0 ms) o puño / pérdida" },
];
