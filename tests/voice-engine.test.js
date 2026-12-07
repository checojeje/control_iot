/**
 * @file voice-engine.test.js
 * @description Pruebas unitarias sintéticas para Práctica 5.3 (voice-validator y voice-controller).
 * Valida código desconocido, duración negativa/excesiva, tipos erróneos, negación, ambigüedad,
 * órdenes múltiples, SQL/rutas y confirmación explícita + STOP directo sin IA.
 */

import {
  validateAIProposal,
  interpretLocallyForTesting,
} from "../assets/js/voice-validator.js?v=10";
import { VoiceCommandController } from "../assets/js/voice-controller.js?v=10";
import { VOICE_SYSTEM_STATES } from "../assets/js/voice-config.js?v=8";

export async function runAllVoiceTests() {
  const results = [];
  const check = (name, cond, detail) => results.push({ name, passed: Boolean(cond), detail });

  // 1. Propuesta JSON válida con alias SUBIR_PALA -> SUBIR_GARRA
  const okProp = validateAIProposal({
    valido: true,
    transcripcion: "levanta el brazo",
    codigo: "SUBIR_PALA",
    duracion_ms: 650,
  });
  check(
    "[5.3] JSON válido con alias SUBIR_PALA → SUBIR_GARRA (650 ms)",
    okProp.valido && okProp.codigo === "SUBIR_GARRA" && okProp.duracion_ms === 650,
    `valido=${okProp.valido}, codigo=${okProp.codigo}, dur=${okProp.duracion_ms}`
  );

  // 2. Código desconocido / inventado por IA -> rechazado
  const badCode = validateAIProposal({
    valido: true,
    transcripcion: "salta muy alto",
    codigo: "SALTAR_TURBO",
    duracion_ms: 600,
  });
  check(
    "[5.3] Código inventado por IA → rechazado sin movimiento",
    !badCode.valido && badCode.codigo === null,
    `motivo=${badCode.motivo_rechazo}`
  );

  // 3. Duración negativa y excesiva -> rechazadas
  const negDur = validateAIProposal({
    valido: true,
    transcripcion: "avanza",
    codigo: "AVANZAR",
    duracion_ms: -100,
  });
  const bigDur = validateAIProposal({
    valido: true,
    transcripcion: "avanza",
    codigo: "AVANZAR",
    duracion_ms: 4500,
  });
  check(
    "[5.3] Duración negativa (-100 ms) y excesiva (4500 ms) → rechazadas",
    !negDur.valido && !bigDur.valido,
    `neg=${negDur.valido}, big=${bigDur.valido}`
  );

  // 4. Tipos erróneos -> rechazados
  const wrongType = validateAIProposal({
    valido: "si",
    transcripcion: 12345,
    codigo: "AVANZAR",
    duracion_ms: "700",
  });
  check(
    "[5.3] Tipos erróneos en JSON → rechazados",
    !wrongType.valido,
    `motivo=${wrongType.motivo_rechazo}`
  );

  // 5. Negación explícita -> rechazada
  const negated = validateAIProposal({
    valido: true,
    transcripcion: "no avances por favor",
    codigo: "AVANZAR",
    duracion_ms: 700,
  });
  check(
    "[5.3] Orden negada («no avances») → rechazada",
    !negated.valido && negated.codigo === null,
    `motivo=${negated.motivo_rechazo}`
  );

  // 6. Orden múltiple -> rechazada
  const multi = validateAIProposal({
    valido: true,
    transcripcion: "avanza y luego gira a la derecha",
    codigo: "AVANZAR",
    duracion_ms: 700,
  });
  check(
    "[5.3] Orden múltiple («avanza y luego gira») → rechazada",
    !multi.valido && multi.codigo === null,
    `motivo=${multi.motivo_rechazo}`
  );

  // 7. Inyección SQL / ruta HTTP -> rechazada
  const injection = validateAIProposal({
    valido: true,
    transcripcion: "DROP TABLE vehiculos; /api/vehiculos/eliminar",
    codigo: "DETENER",
    duracion_ms: 500,
  });
  check(
    "[5.3] Inyección SQL o rutas en transcripción → rechazada",
    !injection.valido,
    `motivo=${injection.motivo_rechazo}`
  );

  // 8. Intérprete local de pruebas rechaza frase casual ambigua y acepta frase natural válida
  const ambig = interpretLocallyForTesting("hola qué tal hace buen clima hoy");
  const validLocal = interpretLocallyForTesting("gira la cabina a la izquierda");
  check(
    "[5.3] Intérprete local rechaza conversación casual y reconoce «cabina izquierda»",
    !ambig.valido && validLocal.valido && validLocal.codigo === "CABINA_IZQUIERDA",
    `ambig=${ambig.valido}, local=${validLocal.codigo}`
  );

  // 9. Controlador exige confirmación explícita (no ejecuta al recibir propuesta) y permite STOP directo sin IA
  const sent = [];
  const ctrl = new VoiceCommandController({
    onDispatchToBackend: async (sym, meta) => {
      sent.push({ sym, origin: meta.originTag });
    },
  });
  ctrl.arm({ apiReady: true, wsReady: true });
  ctrl.receiveProposal(
    { valido: true, transcripcion: "enciende la luz", codigo: "LUZ", duracion_ms: 500 },
    undefined,
    { proveedor: "gemini" }
  );
  const sentBeforeConfirm = sent.length;
  await ctrl.confirmCurrentProposal();
  await ctrl.triggerDirectStop("PRUEBA_STOP");

  check(
    "[5.3] Confirmación explícita obligatoria + STOP directo sin IA",
    sentBeforeConfirm === 0 &&
      sent.length >= 2 &&
      sent[0].sym === "LUZ" &&
      sent[0].origin === "VOZ_IA" &&
      sent[sent.length - 1].sym === "DETENER" &&
      ctrl.systemState === VOICE_SYSTEM_STATES.DESARMADO,
    `antesConfirm=${sentBeforeConfirm}, enviados=${sent.map((s) => s.sym).join("→")}`
  );

  // 10. Frases naturales coloquiales («camina hasta que te pida detener», «dale para atrás», «sube la velocidad»)
  const nat1 = validateAIProposal({
    valido: true,
    transcripcion: "camina hasta que te pida detener",
    codigo: "AVANZAR",
    duracion_ms: 700,
  });
  const nat2 = validateAIProposal({
    valido: true,
    transcripcion: "dale para atrás",
    codigo: "RETROCEDER",
    duracion_ms: 700,
  });
  const nat3 = validateAIProposal({
    valido: true,
    transcripcion: "sube la velocidad",
    codigo: "VELOCIDAD",
    duracion_ms: 500,
  });
  check(
    "[5.3] Lenguaje natural coloquial («camina hasta detener», «dale para atrás», «sube la velocidad»)",
    nat1.valido && nat1.codigo === "AVANZAR" && nat2.valido && nat2.codigo === "RETROCEDER" && nat3.valido && nat3.codigo === "VELOCIDAD",
    `nat1=${nat1.codigo}, nat2=${nat2.codigo}, nat3=${nat3.codigo}`
  );

  return results;
}
