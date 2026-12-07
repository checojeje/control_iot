/**
 * @file shake-engine.js
 * @description Motor PURO de detección de sacudidas verticales (SUBIR_GARRA / BAJAR_GARRA) sin DOM ni red.
 * Proyecta la aceleración lineal 3D al eje vertical del mundo (Z mundo) usando la matriz de rotación
 * estándar W3C DeviceOrientation (Z-X'-Y''), reconoce la primera fase de impulso + su frenado contrario
 * dentro de la ventana 100-300 ms y aplica bloqueo de 800 ms para no contar el frenado como otra orden.
 */

import { SENSOR_DEFAULTS } from "./sensor-config.js?v=8";

const DEG2RAD = Math.PI / 180;

/**
 * Proyecta un vector de aceleración lineal en marco del dispositivo (ax, ay, az)
 * sobre el eje vertical del mundo (Earth Up) a partir de beta y gamma en grados.
 * Tercera fila de R = Rz(alpha) * Rx(beta) * Ry(gamma):
 *   R31 = -cos(beta) * sin(gamma)
 *   R32 =  sin(beta)
 *   R33 =  cos(beta) * cos(gamma)
 */
export function projectToWorldVertical(linearAcc, orientation = {}, { invertShakeZ = false } = {}) {
  if (
    !linearAcc ||
    !Number.isFinite(linearAcc.x) ||
    !Number.isFinite(linearAcc.y) ||
    !Number.isFinite(linearAcc.z)
  ) {
    return null;
  }

  const betaRad = Number.isFinite(orientation?.beta) ? orientation.beta * DEG2RAD : 0;
  const gammaRad = Number.isFinite(orientation?.gamma) ? orientation.gamma * DEG2RAD : 0;

  const r31 = -Math.cos(betaRad) * Math.sin(gammaRad);
  const r32 = Math.sin(betaRad);
  const r33 = Math.cos(betaRad) * Math.cos(gammaRad);

  let worldZ = linearAcc.x * r31 + linearAcc.y * r32 + linearAcc.z * r33;
  if (invertShakeZ) worldZ = -worldZ;

  return Number(worldZ.toFixed(2));
}

/**
 * Crea un estado inicial inmutable para el detector de sacudidas verticales.
 */
export function createShakeDetectorState() {
  return {
    phase: "IDLE", // IDLE | IMPULSE | LOCKOUT
    direction: 0, // +1 arriba (SUBIR_GARRA), -1 abajo (BAJAR_GARRA)
    impulseStartMs: 0,
    peakMs2: 0,
    lockoutUntilMs: 0,
    lastWorldZ: 0,
  };
}

/**
 * Ejecuta un paso puro del detector de sacudidas verticales.
 * Devuelve { nextState, detectedEvent, isRecognizing, isLockedOut, worldZ }.
 */
export function stepShakeDetector(prevState, sample, config = {}) {
  const state = prevState ? { ...prevState } : createShakeDetectorState();
  const nowMs = Number(sample?.timestampMs ?? 0);

  const threshold = Math.max(1.5, Number(config.shakeThresholdMs2 ?? SENSOR_DEFAULTS.shakeThresholdMs2));
  const brakeRatio = Number(config.shakeBrakeRatio ?? SENSOR_DEFAULTS.shakeBrakeRatio);
  const winMin = Number(config.shakeWindowMinMs ?? SENSOR_DEFAULTS.shakeWindowMinMs);
  const winMax = Number(config.shakeWindowMaxMs ?? SENSOR_DEFAULTS.shakeWindowMaxMs);
  const lockoutMs = Number(config.shakeLockoutMs ?? SENSOR_DEFAULTS.shakeLockoutMs);

  // Si la aceleración lineal no es fiable o es nula, limpiar cualquier impulso en curso
  if (!sample?.shakeReliable || !sample?.linearAcc) {
    state.phase = "IDLE";
    state.direction = 0;
    return {
      nextState: state,
      detectedEvent: null,
      isRecognizing: false,
      isLockedOut: nowMs < state.lockoutUntilMs,
      worldZ: null,
    };
  }

  const worldZ =
    Number.isFinite(sample.worldZOverride)
      ? Number(sample.worldZOverride)
      : projectToWorldVertical(sample.linearAcc, sample.orientation, {
          invertShakeZ: Boolean(config.invertShakeZ),
        });

  if (worldZ === null) {
    return {
      nextState: state,
      detectedEvent: null,
      isRecognizing: false,
      isLockedOut: nowMs < state.lockoutUntilMs,
      worldZ: null,
    };
  }

  state.lastWorldZ = worldZ;

  // 1. Periodo de bloqueo (800 ms) tras detectar una sacudida para ignorar rebotes y frenados residuales
  if (state.phase === "LOCKOUT") {
    if (nowMs < state.lockoutUntilMs) {
      return {
        nextState: state,
        detectedEvent: null,
        isRecognizing: false,
        isLockedOut: true,
        worldZ,
      };
    }
    state.phase = "IDLE";
    state.direction = 0;
    state.peakMs2 = 0;
  }

  // 2. Estado IDLE: esperar primera fase de aceleración vertical que supere el umbral (5 m/s²)
  if (state.phase === "IDLE") {
    if (Math.abs(worldZ) >= threshold) {
      state.phase = "IMPULSE";
      state.direction = worldZ > 0 ? 1 : -1;
      state.impulseStartMs = nowMs;
      state.peakMs2 = Math.abs(worldZ);
      return {
        nextState: state,
        detectedEvent: null,
        isRecognizing: true,
        isLockedOut: false,
        worldZ,
      };
    }
    return {
      nextState: state,
      detectedEvent: null,
      isRecognizing: false,
      isLockedOut: false,
      worldZ,
    };
  }

  // 3. Estado IMPULSE: validar que aparezca la fase de frenado contrario dentro de [100 ms, 300 ms]
  if (state.phase === "IMPULSE") {
    const elapsed = nowMs - state.impulseStartMs;

    // Actualizar pico mientras siga acelerando en la misma dirección
    if (worldZ * state.direction > 0 && Math.abs(worldZ) > state.peakMs2) {
      state.peakMs2 = Math.abs(worldZ);
    }

    // Si superó la ventana máxima (300 ms) sin frenado contrario, descartar (movimiento lento, no sacudida)
    if (elapsed > winMax) {
      state.phase = "IDLE";
      state.direction = 0;
      state.peakMs2 = 0;
      return {
        nextState: state,
        detectedEvent: null,
        isRecognizing: false,
        isLockedOut: false,
        worldZ,
      };
    }

    // Frenado contrario dentro de la ventana válida [winMin, winMax]
    const brakeThreshold = threshold * brakeRatio;
    const isOppositeBrake = worldZ * state.direction <= -brakeThreshold;

    if (elapsed >= winMin && isOppositeBrake) {
      const isUp = state.direction > 0;
      const symbol = isUp ? "SUBIR_GARRA" : "BAJAR_GARRA";
      const gestureName = isUp
        ? `Sacudida vertical ARRIBA (+${state.peakMs2.toFixed(1)} m/s² → Subir Garra)`
        : `Sacudida vertical ABAJO (-${state.peakMs2.toFixed(1)} m/s² → Bajar Garra)`;

      const detectedEvent = {
        symbol,
        gestureName,
        originTag: "SENSOR_SACUDIDA",
        peakMs2: Number(state.peakMs2.toFixed(2)),
        brakeMs2: Number(worldZ.toFixed(2)),
        durationMs: Math.round(elapsed),
      };

      state.phase = "LOCKOUT";
      state.lockoutUntilMs = nowMs + lockoutMs;

      return {
        nextState: state,
        detectedEvent,
        isRecognizing: false,
        isLockedOut: true,
        worldZ,
      };
    }

    return {
      nextState: state,
      detectedEvent: null,
      isRecognizing: true,
      isLockedOut: false,
      worldZ,
    };
  }

  return {
    nextState: state,
    detectedEvent: null,
    isRecognizing: false,
    isLockedOut: false,
    worldZ,
  };
}
