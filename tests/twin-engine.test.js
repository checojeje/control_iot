/**
 * @file twin-engine.test.js
 * @description Pruebas unitarias sintéticas para Práctica 5.4 (twin-motion.js y twin-sync.js).
 * Valida cinemática diferencial, límites angulares, acotado de delta de tiempo, duración máxima,
 * aislamiento DEMO, sincronización REAL exclusiva por WSS, deduplicación, eventos obsoletos/desconocidos
 * y reconexión sin replay ni reanudación automática.
 */

import {
  TWIN_KINEMATICS,
  TWIN_MODES,
  TWIN_POSE_STATUS,
  TWIN_NODE_NAMES,
} from "../assets/js/twin-config.js?v=13";
import { TwinMotionEngine } from "../assets/js/twin-motion.js?v=13";
import { TwinSyncController } from "../assets/js/twin-sync.js?v=13";

export async function runAllTwinTests() {
  const results = [];
  const check = (name, cond, detail) => results.push({ name, passed: Boolean(cond), detail });

  // 1. Nombres estables de jerarquía 3D obligatorios (Punto 6.1)
  const requiredNodes = [
    "chassis",
    "track_left",
    "track_right",
    "turret_pivot",
    "boom_pivot",
    "stick_pivot",
    "bucket_pivot",
  ];
  const nodeVals = Object.values(TWIN_NODE_NAMES);
  const allPresent = requiredNodes.every((n) => nodeVals.includes(n));
  check(
    "[5.4] Nombres estables de nodos 3D de jerarquía cinemática",
    allPresent,
    `verificados=${requiredNodes.length}/7`
  );

  // 2. Cinemática diferencial de orugas: v = (vR+vL)/2 y ω = (vR-vL)/separación (Punto 7.4)
  const mDiff = new TwinMotionEngine();
  mDiff.applyCommand({ symbol: "AVANZAR", durationMs: 1000, mode: TWIN_MODES.DEMO });
  mDiff.step(0.05);
  const movedForward = mDiff.chassis.z > 0.003 && Math.abs(mDiff.chassis.heading) < 1e-6;
  const tracksSynced = Math.abs(mDiff.tracks.offsetL - mDiff.tracks.offsetR) < 1e-6;

  mDiff.applyCommand({ symbol: "GIRAR_IZQUIERDA", durationMs: 1000, mode: TWIN_MODES.DEMO });
  mDiff.step(0.05);
  const turnedLeft =
    mDiff.chassis.heading > 0.05 &&
    Math.abs(mDiff.tracks.linearVel) < 1e-6 &&
    mDiff.tracks.vR > 0 &&
    mDiff.tracks.vL < 0;
  check(
    "[5.4] Cinemática diferencial de orugas: avance recto + giro en sitio ω=(vR-vL)/L",
    movedForward && tracksSynced && turnedLeft,
    `z=${(mDiff.chassis.z * 100).toFixed(2)}cm, heading=${((mDiff.chassis.heading * 180) / Math.PI).toFixed(1)}°`
  );

  // 3. Acotado de delta de tiempo tras pausa larga (Punto 7.2) y detención automática al vencer duración (Punto 7.3)
  const mTime = new TwinMotionEngine();
  mTime.applyCommand({ symbol: "AVANZAR", durationMs: 400, mode: TWIN_MODES.DEMO });
  // Pausa simulada de 5 segundos -> debe acotarse a 0.05 s
  mTime.step(5.0);
  const clampedStepDist = mTime.chassis.z;
  const clampOk = clampedStepDist > 0 && clampedStepDist <= TWIN_KINEMATICS.BASE_TRACK_SPEED_MPS * 0.06;
  for (let i = 0; i < 12; i++) mTime.step(0.04);
  const autoStopped = !mTime.activeCommand && Math.abs(mTime.tracks.vL) === 0;
  check(
    "[5.4] Acotado de delta tras pausa (≤0.05 s) + paro automático al vencer duración",
    clampOk && autoStopped,
    `zTrasPausa=${(clampedStepDist * 100).toFixed(2)}cm, detenido=${autoStopped}`
  );

  // 4. Límites angulares seguros de articulaciones (torreta ±165°, brazo principal, secundario, cucharón)
  const mLim = new TwinMotionEngine();
  mLim.applyCommand({ symbol: "CABINA_IZQUIERDA", durationMs: 2500, mode: TWIN_MODES.DEMO });
  for (let i = 0; i < 100; i++) mLim.step(0.05);
  const turretCapped =
    mLim.joints.turret <= TWIN_KINEMATICS.JOINTS.turret.maxRad + 1e-6 &&
    mLim.joints.turret >= TWIN_KINEMATICS.JOINTS.turret.maxRad - 0.01 &&
    !mLim.activeCommand;

  mLim.applyCommand({ symbol: "SUBIR_GARRA", durationMs: 2500, mode: TWIN_MODES.DEMO });
  for (let i = 0; i < 80; i++) mLim.step(0.05);
  const boomCapped = mLim.joints.boom >= TWIN_KINEMATICS.JOINTS.boom.minRad - 1e-6;
  check(
    "[5.4] Límites angulares seguros y paro sin forzar mecanismos",
    turretCapped && boomCapped,
    `turretMax=${Math.round((mLim.joints.turret * 180) / Math.PI)}°, boom=${Math.round((mLim.joints.boom * 180) / Math.PI)}°`
  );

  // 5. Modo DEMO predeterminado aislado: cero llamadas REST a AWS (Punto 9.1)
  let restCalls = 0;
  const syncDemo = new TwinSyncController({
    onSendRestCommand: async () => {
      restCalls += 1;
    },
  });
  const demoRes = await syncDemo.requestCommand({ symbol: "SUBIR_GARRA" });
  check(
    "[5.4] Modo DEMO predeterminado ejecuta local sin emitir tráfico REST",
    syncDemo.mode === TWIN_MODES.DEMO && demoRes.ok && !demoRes.restSent && restCalls === 0,
    `mode=${syncDemo.mode}, restCalls=${restCalls}`
  );

  // 6. Modo REAL exige armado explícito y NO anima en clic/REST, solo al recibir evento WSS válido (Puntos 8.2 y 9.2)
  let realRestCalls = 0;
  const syncReal = new TwinSyncController({
    onSendRestCommand: async () => {
      realRestCalls += 1;
    },
  });
  syncReal.mode = TWIN_MODES.REAL;
  const blockedWhenDisarmed = await syncReal.requestCommand({ symbol: "AVANZAR" });
  const armRes = syncReal.armReal({ apiOnline: true, wsOnline: true, vehicleId: 1 });
  const reqRes = await syncReal.requestCommand({ symbol: "CABINA_DERECHA" });
  const movingBeforeWss = Boolean(syncReal.motion.activeCommand);

  const wsRes = syncReal.handleIncomingWsEvent({
    evento: "NUEVO_MOVIMIENTO",
    evento_id: "EVT-100",
    vehiculo_id: 1,
    comando_id: 4,
    datos: { comando: "Cabina Derecha", origen: "GEMELO_3D" },
    fecha_hora: new Date().toISOString(),
  });
  const movingAfterWss = syncReal.motion.activeCommand?.symbol === "CABINA_DERECHA";
  check(
    "[5.4] REAL exige armado y anima exclusivamente por evento WSS válido (no por clic/HTTP)",
    !blockedWhenDisarmed.ok && armRes.ok && reqRes.ok && realRestCalls === 1 && !movingBeforeWss && wsRes.animated && movingAfterWss,
    `antesWss=${movingBeforeWss}, trasWss=${movingAfterWss}, rest=${realRestCalls}`
  );

  // 7. Filtro por vehículo + deduplicación + rechazo de obsoletos y códigos desconocidos (Punto 8.3)
  const dup = syncReal.handleIncomingWsEvent({
    evento: "NUEVO_MOVIMIENTO",
    evento_id: "EVT-100",
    vehiculo_id: 1,
    comando_id: 4,
    fecha_hora: new Date().toISOString(),
  });
  const otherVeh = syncReal.handleIncomingWsEvent({
    evento: "NUEVO_MOVIMIENTO",
    evento_id: "EVT-101",
    vehiculo_id: 99,
    comando_id: 1,
    fecha_hora: new Date().toISOString(),
  });
  const stale = syncReal.handleIncomingWsEvent({
    evento: "NUEVO_MOVIMIENTO",
    evento_id: "EVT-102",
    vehiculo_id: 1,
    comando_id: 1,
    fecha_hora: new Date(Date.now() - 90000).toISOString(),
  });
  const unknown = syncReal.handleIncomingWsEvent({
    evento: "NUEVO_MOVIMIENTO",
    evento_id: "EVT-103",
    vehiculo_id: 1,
    comando_id: 999,
    datos: { comando: "VOLAR_AL_ESPACIO" },
    fecha_hora: new Date().toISOString(),
  });
  check(
    "[5.4] WSS ignora duplicados, otro vehículo, eventos obsoletos y códigos desconocidos",
    !dup.accepted &&
      dup.reason === "DUPLICADO" &&
      !otherVeh.accepted &&
      otherVeh.reason === "OTRO_VEHICULO" &&
      !stale.accepted &&
      !unknown.accepted &&
      unknown.reason === "CODIGO_DESCONOCIDO",
    `dup=${dup.reason}, otro=${otherVeh.reason}, obsoleto=${stale.reason}, desc=${unknown.reason}`
  );

  // 8. Caída WSS desarma y detiene; reconexión marca pose desconocida y rechaza replay antiguo (Puntos 8.5 y 10.5)
  const reconNow = Date.now();
  syncReal.handleWsDisconnected("PRUEBA_CAIDA");
  const disarmedOnDrop = !syncReal.realArmed && !syncReal.motion.activeCommand;
  syncReal.handleWsReconnected(reconNow);
  const poseUnknown = syncReal.motion.poseStatus === TWIN_POSE_STATUS.DESCONOCIDA;
  const oldReplay = syncReal.handleIncomingWsEvent({
    evento: "NUEVO_MOVIMIENTO",
    evento_id: "EVT-OLD",
    vehiculo_id: 1,
    comando_id: 1,
    fecha_hora: new Date(reconNow - 15000).toISOString(),
  });
  check(
    "[5.4] Caída WSS desarma; reconexión marca pose desconocida y bloquea replay antiguo",
    disarmedOnDrop && poseUnknown && !oldReplay.accepted && oldReplay.reason === "REPLAY_ANTIGUO",
    `desarmado=${disarmedOnDrop}, pose=${syncReal.motion.poseStatus}, replay=${oldReplay.reason}`
  );

  // 9. Comandos auxiliares (LUZ, SONIDO, VELOCIDAD) y latencia recepción -> renderizado (Punto 8.4)
  const syncAux = new TwinSyncController();
  const initialLight = syncAux.motion.lightOn;
  await syncAux.requestCommand({ symbol: "LUZ" });
  const lightToggled = syncAux.motion.lightOn !== initialLight;
  await syncAux.requestCommand({ symbol: "VELOCIDAD" });
  const gearChanged = syncAux.motion.speedGearIndex === 2;
  syncAux.pipeline.lastWsReceivedAtMs = Date.now() - 18;
  const lat = syncAux.markFrameRendered(Date.now());
  check(
    "[5.4] Comandos auxiliares (LUZ/VELOCIDAD) y medición de latencia WSS→Render",
    lightToggled && gearChanged && typeof lat === "number" && lat >= 10,
    `luzCambiada=${lightToggled}, marchaIdx=${syncAux.motion.speedGearIndex}, latencia=${lat}ms`
  );

  // 10. Sincronización dinámica de catálogo (ej. Vehículo #2 con IDs 14..26) y liberación automática de movimiento
  const dispatchedIds = [];
  const syncVeh2 = new TwinSyncController({
    onSendRestCommand: async ({ comandoId }) => {
      dispatchedIds.push(comandoId);
    },
  });
  syncVeh2.syncCatalog([
    { id: 14, codigo: 1, nombre: "Avanzar" },
    { id: 26, codigo: 13, nombre: "Detener" },
  ]);
  syncVeh2.armReal({ apiOnline: true, wsOnline: true, vehicleId: 2 });
  await syncVeh2.requestCommand({ symbol: "AVANZAR" });
  await syncVeh2.releaseActiveMove("BOTON_LIBERADO");
  check(
    "[5.4] Catálogo dinámico por unidad (#14 Avanzar → #26 Detener al soltar botón)",
    dispatchedIds.length === 2 && dispatchedIds[0] === 14 && dispatchedIds[1] === 26,
    `enviados=${dispatchedIds.join("→")}`
  );

  return results;
}
