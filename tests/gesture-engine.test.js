/**
 * @file gesture-engine.test.js
 * @description Pruebas unitarias sintéticas de los módulos CV integrados en assets/js/.
 */

import { evaluateBimanualGestures } from "../assets/js/gesture-engine.js?v=4";
import { CommandController } from "../assets/js/command-controller.js?v=4";
import { SYSTEM_STATES } from "../assets/js/vision-config.js?v=4";

export function buildSyntheticHand({
  tiltDeg = 0,
  thumb = true,
  thumbUp = false,
  index = true,
  middle = true,
  ring = true,
  pinky = true,
  pinch = false,
  mirrorMode = true,
} = {}) {
  const cx = 0.5;
  const cy = 0.72;
  const palmLen = 0.2;
  const rad = ((mirrorMode ? -tiltDeg : tiltDeg) * Math.PI) / 180;
  const rotate = (lx, ly) => ({
    x: cx + lx * Math.cos(rad) - ly * Math.sin(rad),
    y: cy + lx * Math.sin(rad) + ly * Math.cos(rad),
    z: 0,
  });

  const pts = new Array(21);
  pts[0] = rotate(0, 0);

  const placeFinger = (mcpIdx, baseX, baseY, isExt) => {
    pts[mcpIdx] = rotate(baseX, baseY);
    if (isExt) {
      pts[mcpIdx + 1] = rotate(baseX, baseY - 0.08);
      pts[mcpIdx + 2] = rotate(baseX, baseY - 0.14);
      pts[mcpIdx + 3] = rotate(baseX, baseY - 0.19);
    } else {
      pts[mcpIdx + 1] = rotate(baseX, baseY - 0.05);
      pts[mcpIdx + 2] = rotate(baseX, baseY - 0.01);
      pts[mcpIdx + 3] = rotate(baseX, baseY + 0.03);
    }
  };

  placeFinger(5, -0.06, -palmLen, index);
  placeFinger(9, 0.0, -palmLen, middle);
  placeFinger(13, 0.05, -palmLen * 0.96, ring);
  placeFinger(17, 0.1, -palmLen * 0.88, pinky);

  pts[1] = rotate(-0.06, -0.05);
  pts[2] = rotate(-0.1, -0.1);
  if (pinch) {
    pts[3] = rotate(-0.08, -0.22);
    pts[4] = { x: pts[8].x - 0.01, y: pts[8].y + 0.01, z: 0 };
  } else if (thumbUp) {
    pts[3] = rotate(-0.12, -0.2);
    pts[4] = rotate(-0.12, -0.3);
  } else if (thumb) {
    pts[3] = rotate(-0.15, -0.14);
    pts[4] = rotate(-0.2, -0.18);
  } else {
    pts[3] = rotate(-0.06, -0.13);
    pts[4] = rotate(-0.02, -0.15);
  }
  return pts;
}

export async function runAllSyntheticTests() {
  const results = [];
  const cfg = {
    mirrorMode: true,
    swapHandedness: false,
    tiltThresholdDeg: 24,
    tiltDeadzoneDeg: 14,
    tiltHysteresisDeg: 6,
    pinchRatioThreshold: 0.36,
    fingerExtendedAngleDeg: 142,
  };
  const MP_LEFT = "Right";
  const MP_RIGHT = "Left";
  const assert = (name, passed, detail = "") => results.push({ name, passed: Boolean(passed), detail });

  {
    const r = evaluateBimanualGestures([{ landmarks: buildSyntheticHand({ tiltDeg: 0 }), handedness: MP_LEFT, score: 0.98 }], {}, cfg);
    assert("Mano izquierda palma vertical (0°) → AVANZAR", r.candidateSymbol === "AVANZAR", `Obtenido: ${r.candidateSymbol}`);
  }
  {
    const r = evaluateBimanualGestures([{ landmarks: buildSyntheticHand({ tiltDeg: -32 }), handedness: MP_LEFT, score: 0.97 }], {}, cfg);
    assert("Mano izquierda -32° → GIRAR_IZQUIERDA", r.candidateSymbol === "GIRAR_IZQUIERDA", `Obtenido: ${r.candidateSymbol}`);
  }
  {
    const r = evaluateBimanualGestures([{ landmarks: buildSyntheticHand({ tiltDeg: 32 }), handedness: MP_LEFT, score: 0.97 }], {}, cfg);
    assert("Mano izquierda +32° → GIRAR_DERECHA", r.candidateSymbol === "GIRAR_DERECHA", `Obtenido: ${r.candidateSymbol}`);
  }
  {
    const r = evaluateBimanualGestures([{ landmarks: buildSyntheticHand({ tiltDeg: 20 }), handedness: MP_LEFT, score: 0.96 }], {}, cfg, "GIRAR_DERECHA");
    assert("Histéresis en giro derecho (+20°)", r.candidateSymbol === "GIRAR_DERECHA", `Obtenido: ${r.candidateSymbol}`);
  }
  {
    const r = evaluateBimanualGestures([{ landmarks: buildSyntheticHand({ thumb: false, index: true, middle: true, ring: false, pinky: false }), handedness: MP_LEFT, score: 0.95 }], {}, cfg);
    assert("Mano izquierda señal V → RETROCEDER", r.candidateSymbol === "RETROCEDER", `Obtenido: ${r.candidateSymbol}`);
  }
  {
    const r = evaluateBimanualGestures([{ landmarks: buildSyntheticHand({ pinch: true }), handedness: MP_RIGHT, score: 0.95 }], {}, cfg);
    assert("Mano derecha pinza 4–8/0–9 → LUZ", r.candidateSymbol === "LUZ", `Obtenido: ${r.candidateSymbol}`);
  }
  {
    const r = evaluateBimanualGestures([{ landmarks: buildSyntheticHand({ thumb: false, index: true, middle: false, ring: false, pinky: false }), handedness: MP_RIGHT, score: 0.95 }], {}, cfg);
    assert("Mano derecha 1 dedo → SUBIR_GARRA", r.candidateSymbol === "SUBIR_GARRA", `Obtenido: ${r.candidateSymbol}`);
  }
  {
    const r = evaluateBimanualGestures([{ landmarks: buildSyntheticHand({ thumb: false, index: true, middle: true, ring: false, pinky: false }), handedness: MP_RIGHT, score: 0.95 }], {}, cfg);
    assert("Mano derecha 2 dedos → BAJAR_GARRA", r.candidateSymbol === "BAJAR_GARRA", `Obtenido: ${r.candidateSymbol}`);
  }
  {
    const r = evaluateBimanualGestures([{ landmarks: buildSyntheticHand({ thumb: false, index: true, middle: true, ring: true, pinky: false }), handedness: MP_RIGHT, score: 0.95 }], {}, cfg);
    assert("Mano derecha 3 dedos → CABINA_IZQUIERDA", r.candidateSymbol === "CABINA_IZQUIERDA", `Obtenido: ${r.candidateSymbol}`);
  }
  {
    const r = evaluateBimanualGestures([{ landmarks: buildSyntheticHand({ thumb: false, index: true, middle: true, ring: true, pinky: true }), handedness: MP_RIGHT, score: 0.95 }], {}, cfg);
    assert("Mano derecha 4 dedos → CABINA_DERECHA", r.candidateSymbol === "CABINA_DERECHA", `Obtenido: ${r.candidateSymbol}`);
  }
  {
    const r = evaluateBimanualGestures([{ landmarks: buildSyntheticHand({ thumb: false, index: true, middle: false, ring: false, pinky: true }), handedness: MP_RIGHT, score: 0.95 }], {}, cfg);
    assert("Mano derecha Índice+Meñique → SONIDO", r.candidateSymbol === "SONIDO", `Obtenido: ${r.candidateSymbol}`);
  }
  {
    const r = evaluateBimanualGestures([{ landmarks: buildSyntheticHand({ thumb: true, thumbUp: true, index: false, middle: false, ring: false, pinky: false }), handedness: MP_RIGHT, score: 0.95 }], {}, cfg);
    assert("Mano derecha Pulgar arriba → VELOCIDAD", r.candidateSymbol === "VELOCIDAD", `Obtenido: ${r.candidateSymbol}`);
  }
  {
    const fist = buildSyntheticHand({ thumb: false, index: false, middle: false, ring: false, pinky: false });
    const r = evaluateBimanualGestures([{ landmarks: fist, handedness: MP_LEFT, score: 0.99 }, { landmarks: fist, handedness: MP_RIGHT, score: 0.99 }], {}, cfg);
    assert("Ambos puños → DETENER inmediato (0 ms)", r.candidateSymbol === "DETENER" && r.immediateStop, `immediateStop=${r.immediateStop}`);
  }
  {
    const r = evaluateBimanualGestures([
      { landmarks: buildSyntheticHand({ tiltDeg: 0 }), handedness: MP_LEFT, score: 0.95 },
      { landmarks: buildSyntheticHand({ thumb: false, index: true, middle: false, ring: false, pinky: false }), handedness: MP_RIGHT, score: 0.95 },
    ], {}, cfg);
    assert("Conflicto bimanual simultáneo → CONFLICT", r.candidateSymbol === "CONFLICT" && r.isConflict, `Obtenido: ${r.candidateSymbol}`);
  }
  {
    const dispatched = [];
    const ctrl = new CommandController({ stabilityMs: 250, lossTimeoutMs: 200, onDispatchToBackend: async (s) => dispatched.push(s) });
    assert("Controlador inicia DESARMADO", ctrl.systemState === SYSTEM_STATES.DESARMADO, ctrl.systemState);
    ctrl.arm({ cameraReady: true, apiReady: true, wsReady: true });
    ctrl.update({ candidateSymbol: "AVANZAR", gestureName: "Avanzar" }, 1000);
    ctrl.update({ candidateSymbol: "AVANZAR", gestureName: "Avanzar" }, 1150);
    assert("Filtro 250 ms bloquea disparos a 150 ms", dispatched.length === 0, `Despachos: ${dispatched.length}`);
    ctrl.update({ candidateSymbol: "AVANZAR", gestureName: "Avanzar" }, 1260);
    ctrl.update({ candidateSymbol: "AVANZAR", gestureName: "Avanzar" }, 1400);
    assert("Confirmación a 260 ms sin duplicados", dispatched.length === 1 && dispatched[0] === "AVANZAR", dispatched.join(","));
    ctrl.update({ candidateSymbol: "NO_HANDS", gestureName: "Sin manos" }, 1500);
    ctrl.update({ candidateSymbol: "NO_HANDS", gestureName: "Sin manos" }, 1710);
    assert("Pérdida 200 ms dispara DETENER automático", dispatched.length === 2 && dispatched[1] === "DETENER", dispatched.join(","));
  }

  return results;
}
