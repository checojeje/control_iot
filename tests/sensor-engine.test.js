/**
 * @file sensor-engine.test.js
 * @description Pruebas unitarias sintéticas para Práctica 5.2 (orientation-engine, shake-engine y sensor-controller).
 * Verifica neutral, ruido, cruce 359°/0°, conflictos de ejes, sacudida + frenado sin doble conteo,
 * valores null y deadman switch (habilitación mantenida).
 */

import {
  normalizeAngle180,
  evaluateOrientationGesture,
} from "../assets/js/orientation-engine.js?v=8";
import {
  createShakeDetectorState,
  stepShakeDetector,
  projectToWorldVertical,
} from "../assets/js/shake-engine.js?v=8";
import { SensorCommandController } from "../assets/js/sensor-controller.js?v=8";
import { SENSOR_SYSTEM_STATES } from "../assets/js/sensor-config.js?v=8";

export async function runAllSensorTests() {
  const results = [];
  const check = (name, cond, detail) => results.push({ name, passed: Boolean(cond), detail });

  // 1. Neutral dentro de zona muerta (10° orugas, 15° cabina)
  const neutralEv = evaluateOrientationGesture(
    { alpha: 10, beta: 5, gamma: -6, screenAngle: 0 },
    { alpha: 0, beta: 0, gamma: 0 }
  );
  check(
    "[5.2] Posición neutral dentro de zona muerta (10° / 15°)",
    neutralEv.isNeutral && neutralEv.candidateSymbol === "DETENER",
    `symbol=${neutralEv.candidateSymbol}, isNeutral=${neutralEv.isNeutral}`
  );

  // 2. Inclinación adelante (beta) -> AVANZAR y atrás -> RETROCEDER
  const fwdEv = evaluateOrientationGesture(
    { alpha: 0, beta: -26, gamma: 2, screenAngle: 0 },
    { alpha: 0, beta: 0, gamma: 0 }
  );
  const backEv = evaluateOrientationGesture(
    { alpha: 0, beta: 25, gamma: -1, screenAngle: 0 },
    { alpha: 0, beta: 0, gamma: 0 }
  );
  check(
    "[5.2] Inclinación beta adelante/atrás → AVANZAR / RETROCEDER",
    fwdEv.candidateSymbol === "AVANZAR" && backEv.candidateSymbol === "RETROCEDER",
    `fwd=${fwdEv.candidateSymbol}, back=${backEv.candidateSymbol}`
  );

  // 3. Giro de orugas (gamma) -> GIRAR_IZQUIERDA / GIRAR_DERECHA
  const leftEv = evaluateOrientationGesture(
    { alpha: 0, beta: 1, gamma: -25, screenAngle: 0 },
    { alpha: 0, beta: 0, gamma: 0 }
  );
  const rightEv = evaluateOrientationGesture(
    { alpha: 0, beta: -2, gamma: 24, screenAngle: 0 },
    { alpha: 0, beta: 0, gamma: 0 }
  );
  check(
    "[5.2] Inclinación gamma lateral → GIRAR_IZQUIERDA / GIRAR_DERECHA",
    leftEv.candidateSymbol === "GIRAR_IZQUIERDA" && rightEv.candidateSymbol === "GIRAR_DERECHA",
    `left=${leftEv.candidateSymbol}, right=${rightEv.candidateSymbol}`
  );

  // 4. Cruce circular 359° ↔ 0° en alpha para giro de cabina
  const diffWrap = normalizeAngle180(15 - 350); // +25°
  const cabWrapEv = evaluateOrientationGesture(
    { alpha: 18, beta: 0, gamma: 0, screenAngle: 0 },
    { alpha: 350, beta: 0, gamma: 0 }
  );
  check(
    "[5.2] Cruce circular 359°/0° en alpha (350° → 18° = +28°)",
    diffWrap === 25 && cabWrapEv.candidateSymbol === "CABINA_IZQUIERDA",
    `diffWrap=${diffWrap}°, relAlpha=${cabWrapEv.relative.relAlpha}°, symbol=${cabWrapEv.candidateSymbol}`
  );

  // 5. Conflicto multi-eje (beta y gamma fuertes al mismo tiempo) -> CONFLICT
  const conflictEv = evaluateOrientationGesture(
    { alpha: 0, beta: -30, gamma: 30, screenAngle: 0 },
    { alpha: 0, beta: 0, gamma: 0 }
  );
  check(
    "[5.2] Conflicto simultáneo de ejes (β + γ) → CONFLICT",
    conflictEv.isConflict && conflictEv.candidateSymbol === "CONFLICT",
    `symbol=${conflictEv.candidateSymbol}, gesture=${conflictEv.gestureName}`
  );

  // 6. Lectura null / inválida -> INVALID -> STOP seguro
  const nullEv = evaluateOrientationGesture(
    { alpha: null, beta: null, gamma: null },
    { alpha: 0, beta: 0, gamma: 0 }
  );
  check(
    "[5.2] Lecturas null de sensor → INVALID",
    nullEv.isInvalid && nullEv.candidateSymbol === "INVALID",
    `symbol=${nullEv.candidateSymbol}`
  );

  // 7. Proyección al eje vertical del mundo + sacudida ARRIBA + frenado sin doble conteo (800 ms bloqueo)
  const wzFlat = projectToWorldVertical({ x: 0, y: 0, z: 7.0 }, { beta: 0, gamma: 0 });
  const wzUpright = projectToWorldVertical({ x: 0, y: 7.0, z: 0 }, { beta: 90, gamma: 0 });
  let sState = createShakeDetectorState();
  const s1 = stepShakeDetector(sState, {
    timestampMs: 1000,
    shakeReliable: true,
    linearAcc: { x: 0, y: 0, z: 7.2 },
    orientation: { beta: 0, gamma: 0 },
  });
  sState = s1.nextState;
  const s2 = stepShakeDetector(sState, {
    timestampMs: 1160,
    shakeReliable: true,
    linearAcc: { x: 0, y: 0, z: -4.1 },
    orientation: { beta: 0, gamma: 0 },
  });
  sState = s2.nextState;
  // Rebote inmediato dentro de los 800 ms de bloqueo NO debe disparar BAJAR_GARRA
  const s3 = stepShakeDetector(sState, {
    timestampMs: 1320,
    shakeReliable: true,
    linearAcc: { x: 0, y: 0, z: -7.5 },
    orientation: { beta: 0, gamma: 0 },
  });
  check(
    "[5.2] Sacudida vertical ARRIBA + frenado sin doble conteo (bloqueo 800 ms)",
    wzFlat === 7 && wzUpright === 7 && s2.detectedEvent?.symbol === "SUBIR_GARRA" && s3.detectedEvent === null && s3.isLockedOut,
    `wzFlat=${wzFlat}, wzUpright=${wzUpright}, detected=${s2.detectedEvent?.symbol}, lockedOut=${s3.isLockedOut}`
  );

  // 8. Controlador exige posición neutral antes de armar y envía STOP al soltar habilitación mantenida
  const dispatched = [];
  const ctrl = new SensorCommandController({
    stabilityMs: 250,
    onDispatchToBackend: async (sym, meta) => {
      dispatched.push({ sym, origin: meta.originTag });
    },
  });
  const rejectNonNeutral = ctrl.engageHold({
    sensorsReady: true,
    isSimulator: false,
    isNeutral: false,
    apiReady: true,
    wsReady: true,
  });
  const acceptNeutral = ctrl.engageHold({
    sensorsReady: true,
    isSimulator: false,
    isNeutral: true,
    apiReady: true,
    wsReady: true,
  });
  ctrl.updateOrientation(fwdEv, { nowMs: 100 });
  ctrl.updateOrientation(fwdEv, { nowMs: 380 }); // > 250 ms -> AVANZAR
  await ctrl.releaseHold({ reason: "PRUEBA_SOLTAR", sendStopIfReachable: true });

  check(
    "[5.2] Habilitación mantenida exige neutral y dispara STOP al soltar",
    !rejectNonNeutral.ok &&
      acceptNeutral.ok &&
      ctrl.systemState === SENSOR_SYSTEM_STATES.DESARMADO &&
      dispatched.some((d) => d.sym === "AVANZAR") &&
      dispatched[dispatched.length - 1]?.sym === "DETENER",
    `rejectNonNeutral=${!rejectNonNeutral.ok}, secuencia=${dispatched.map((d) => d.sym).join("→")}`
  );

  return results;
}
