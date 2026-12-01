/**
 * @file sensor-config.js
 * @description Configuración y umbrales ajustables para el módulo de Electrónica Sensorial (Práctica 5.2).
 * Basado en DeviceOrientationEvent (alpha, beta, gamma) y DeviceMotionEvent (aceleración lineal m/s²).
 */

export const SENSOR_SYSTEM_STATES = Object.freeze({
  DESARMADO: "DESARMADO",
  LOCAL: "LOCAL",
  ARMADO: "ARMADO",
  ENVIANDO: "ENVIANDO",
  ERROR: "ERROR",
});

export const SENSOR_DEFAULTS = Object.freeze({
  // Zonas muertas e histéresis (Práctica 5.2: 10° orugas, 15° cabina)
  trackDeadzoneDeg: 10,
  trackThresholdDeg: 18,
  cabinDeadzoneDeg: 15,
  cabinThresholdDeg: 24,
  hysteresisDeg: 4,

  // Filtro temporal y seguridad
  stabilityMs: 250,
  staleTimeoutMs: 500,
  smoothingAlpha: 0.28,
  gravityFilterAlpha: 0.8,

  // Sacudida vertical (Práctica 5.2: 5 m/s², ventana 100-300 ms, bloqueo 800 ms, pulso 500 ms)
  shakeThresholdMs2: 5.0,
  shakeBrakeRatio: 0.42,
  shakeWindowMinMs: 100,
  shakeWindowMaxMs: 300,
  shakeLockoutMs: 800,
  shakePulseMs: 500,

  // Signos ajustables para calibrar ejes según teléfono físico (Android / iOS)
  invertBeta: false,
  invertGamma: false,
  invertAlpha: false,
  invertShakeZ: false,
});

export const SENSOR_GESTURE_CATALOG = [
  { id: 1, symbol: "AVANZAR", nombre: "Avanzar", fuente: "Inclinación β", gesto: "Inclinar teléfono hacia adelante (β < -umbral)" },
  { id: 2, symbol: "RETROCEDER", nombre: "Retroceder", fuente: "Inclinación β", gesto: "Inclinar teléfono hacia atrás (β > +umbral)" },
  { id: 6, symbol: "GIRAR_IZQUIERDA", nombre: "Girar Izquierda", fuente: "Inclinación γ", gesto: "Inclinar teléfono a la izquierda (γ < -umbral)" },
  { id: 5, symbol: "GIRAR_DERECHA", nombre: "Girar Derecha", fuente: "Inclinación γ", gesto: "Inclinar teléfono a la derecha (γ > +umbral)" },
  { id: 3, symbol: "CABINA_IZQUIERDA", nombre: "Cabina Izquierda", fuente: "Rotación α", gesto: "Girar teléfono horizontalmente a la izq. (α > +umbral)" },
  { id: 4, symbol: "CABINA_DERECHA", nombre: "Cabina Derecha", fuente: "Rotación α", gesto: "Girar teléfono horizontalmente a la der. (α < -umbral)" },
  { id: 8, symbol: "SUBIR_GARRA", nombre: "Subir Garra", fuente: "Sacudida Z+", gesto: "Sacudida vertical hacia arriba (≥ 5 m/s², pulso 500 ms)" },
  { id: 7, symbol: "BAJAR_GARRA", nombre: "Bajar Garra", fuente: "Sacudida Z-", gesto: "Sacudida vertical hacia abajo (≤ -5 m/s², pulso 500 ms)" },
  { id: 9, symbol: "LUZ", nombre: "Luz", fuente: "Botón táctil", gesto: "Mecanismo auxiliar táctil (mantener / pulsar)" },
  { id: 10, symbol: "SONIDO", nombre: "Sonido", fuente: "Botón táctil", gesto: "Mecanismo auxiliar táctil (mantener / pulsar)" },
  { id: 11, symbol: "VELOCIDAD", nombre: "Velocidad", fuente: "Botón táctil", gesto: "Mecanismo auxiliar táctil (mantener / pulsar)" },
  { id: 13, symbol: "DETENER", nombre: "Detener", fuente: "Neutral / STOP", gesto: "Posición neutral, soltar habilitación, conflicto o botón STOP" },
];
