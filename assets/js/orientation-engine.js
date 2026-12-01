/**
 * @file orientation-engine.js
 * @description Motor PURO de interpretación de orientación (alpha, beta, gamma) sin DOM ni red.
 * Implementa normalización circular de alpha (-180°..180°), normalización por orientación de pantalla,
 * suavizado exponencial, zona muerta (10° orugas / 15° cabina), histéresis y detección de conflictos.
 */

import { SENSOR_DEFAULTS } from "./sensor-config.js?v=6";

/**
 * Normaliza cualquier diferencia angular al rango [-180, 180] manejando el cruce 359° ↔ 0°.
 * @param {number} angleDeg
 * @returns {number}
 */
export function normalizeAngle180(angleDeg) {
  if (!Number.isFinite(angleDeg)) return 0;
  let a = ((angleDeg + 180) % 360 + 360) % 360 - 180;
  if (a === -180) a = 180;
  return a;
}

/**
 * Reasigna los ejes beta/gamma cuando el dispositivo gira de vertical (0°) a horizontal (90°/-90°/270°).
 * En modo vertical estándar (0°) conserva beta (adelante/atrás) y gamma (izquierda/derecha).
 */
export function remapAxesForScreenOrientation(beta, gamma, screenAngle = 0) {
  const angle = ((Number(screenAngle) || 0) % 360 + 360) % 360;
  if (angle === 90) {
    return { beta: -gamma, gamma: beta };
  }
  if (angle === 270) {
    return { beta: gamma, gamma: -beta };
  }
  if (angle === 180) {
    return { beta: -beta, gamma: -gamma };
  }
  return { beta, gamma };
}

/**
 * Filtro pasa-bajas exponencial para reducir ruido de sensores inerciales.
 */
export function smoothValue(prev, next, alpha = SENSOR_DEFAULTS.smoothingAlpha) {
  if (!Number.isFinite(prev)) return next;
  if (!Number.isFinite(next)) return prev;
  const k = Math.max(0.05, Math.min(1, Number(alpha) || 0.28));
  return prev + k * (next - prev);
}

/**
 * Suavizado circular para alpha (evita saltos bruscos al cruzar 359° ↔ 0°).
 */
export function smoothCircularAngle(prevDeg, nextDeg, alpha = SENSOR_DEFAULTS.smoothingAlpha) {
  if (!Number.isFinite(prevDeg)) return nextDeg;
  if (!Number.isFinite(nextDeg)) return prevDeg;
  const k = Math.max(0.05, Math.min(1, Number(alpha) || 0.28));
  const diff = normalizeAngle180(nextDeg - prevDeg);
  return ((prevDeg + k * diff) % 360 + 360) % 360;
}

/**
 * Valida si una muestra de orientación contiene números finitos útiles (al menos beta y gamma).
 */
export function isValidOrientationSample(sample) {
  if (!sample || typeof sample !== "object") return false;
  return Number.isFinite(sample.beta) && Number.isFinite(sample.gamma);
}

/**
 * Calcula los ángulos relativos respecto a la calibración neutral capturada.
 */
export function computeRelativeOrientation(sample, calibration = {}, config = {}) {
  if (!isValidOrientationSample(sample)) {
    return { valid: false, relAlpha: 0, relBeta: 0, relGamma: 0 };
  }

  const mapped = remapAxesForScreenOrientation(
    sample.beta,
    sample.gamma,
    sample.screenAngle || 0
  );

  const calBeta = Number.isFinite(calibration?.beta) ? calibration.beta : 0;
  const calGamma = Number.isFinite(calibration?.gamma) ? calibration.gamma : 0;
  const hasAlpha = Number.isFinite(sample.alpha) && Number.isFinite(calibration?.alpha);

  let relBeta = mapped.beta - calBeta;
  let relGamma = mapped.gamma - calGamma;
  let relAlpha = hasAlpha ? normalizeAngle180(sample.alpha - calibration.alpha) : 0;

  if (config.invertBeta) relBeta = -relBeta;
  if (config.invertGamma) relGamma = -relGamma;
  if (config.invertAlpha) relAlpha = -relAlpha;

  return {
    valid: true,
    hasAlpha,
    relAlpha: Number(relAlpha.toFixed(1)),
    relBeta: Number(relBeta.toFixed(1)),
    relGamma: Number(relGamma.toFixed(1)),
  };
}

/**
 * Evalúa inclinación (beta, gamma) y rotación horizontal (alpha) devolviendo un gesto candidato determinista.
 * Reglas de signo verificables y configurables:
 * - Inclinar teléfono hacia adelante (relBeta <= -trackThresholdDeg) -> AVANZAR
 * - Inclinar teléfono hacia atrás   (relBeta >= +trackThresholdDeg) -> RETROCEDER
 * - Inclinar teléfono a izquierda   (relGamma <= -trackThresholdDeg) -> GIRAR_IZQUIERDA
 * - Inclinar teléfono a derecha     (relGamma >= +trackThresholdDeg) -> GIRAR_DERECHA
 * - Rotar horizontalmente izq.      (relAlpha >= +cabinThresholdDeg) -> CABINA_IZQUIERDA
 * - Rotar horizontalmente der.      (relAlpha <= -cabinThresholdDeg) -> CABINA_DERECHA
 */
export function evaluateOrientationGesture(
  sample,
  calibration = {},
  config = {},
  previousSymbol = "DETENER"
) {
  const rel = computeRelativeOrientation(sample, calibration, config);

  if (!rel.valid) {
    return {
      candidateSymbol: "INVALID",
      gestureName: "Datos de orientación inválidos o nulos",
      originTag: "SENSOR_STOP",
      isNeutral: false,
      isConflict: false,
      isInvalid: true,
      relative: rel,
    };
  }

  const trackDead = Number(config.trackDeadzoneDeg ?? SENSOR_DEFAULTS.trackDeadzoneDeg);
  const trackEnter = Math.max(
    trackDead + 2,
    Number(config.trackThresholdDeg ?? SENSOR_DEFAULTS.trackThresholdDeg)
  );
  const cabinDead = Number(config.cabinDeadzoneDeg ?? SENSOR_DEFAULTS.cabinDeadzoneDeg);
  const cabinEnter = Math.max(
    cabinDead + 2,
    Number(config.cabinThresholdDeg ?? SENSOR_DEFAULTS.cabinThresholdDeg)
  );
  const hyst = Math.max(1, Number(config.hysteresisDeg ?? SENSOR_DEFAULTS.hysteresisDeg));

  const trackExit = Math.max(trackDead, trackEnter - hyst);
  const cabinExit = Math.max(cabinDead, cabinEnter - hyst);

  const absB = Math.abs(rel.relBeta);
  const absG = Math.abs(rel.relGamma);
  const absA = Math.abs(rel.relAlpha);

  const isNeutral = absB <= trackDead && absG <= trackDead && absA <= cabinDead;

  if (isNeutral) {
    return {
      candidateSymbol: "DETENER",
      gestureName: "Posición neutral (Detener)",
      originTag: "SENSOR_STOP",
      isNeutral: true,
      isConflict: false,
      isInvalid: false,
      relative: rel,
    };
  }

  const activeAxes = [];

  // 1. Eje Beta (avance / retroceso)
  const betaThreshold =
    previousSymbol === "AVANZAR" || previousSymbol === "RETROCEDER" ? trackExit : trackEnter;
  if (rel.relBeta <= -betaThreshold) {
    activeAxes.push({
      axis: "BETA",
      symbol: "AVANZAR",
      gestureName: `Inclinación adelante (β ${rel.relBeta}° → Avanzar)`,
      originTag: "SENSOR_INCLINACION",
      magnitude: absB / trackEnter,
    });
  } else if (rel.relBeta >= betaThreshold) {
    activeAxes.push({
      axis: "BETA",
      symbol: "RETROCEDER",
      gestureName: `Inclinación atrás (β +${rel.relBeta}° → Retroceder)`,
      originTag: "SENSOR_INCLINACION",
      magnitude: absB / trackEnter,
    });
  }

  // 2. Eje Gamma (giro de orugas)
  const gammaThreshold =
    previousSymbol === "GIRAR_IZQUIERDA" || previousSymbol === "GIRAR_DERECHA"
      ? trackExit
      : trackEnter;
  if (rel.relGamma <= -gammaThreshold) {
    activeAxes.push({
      axis: "GAMMA",
      symbol: "GIRAR_IZQUIERDA",
      gestureName: `Inclinación izquierda (γ ${rel.relGamma}° → Girar Izq.)`,
      originTag: "SENSOR_INCLINACION",
      magnitude: absG / trackEnter,
    });
  } else if (rel.relGamma >= gammaThreshold) {
    activeAxes.push({
      axis: "GAMMA",
      symbol: "GIRAR_DERECHA",
      gestureName: `Inclinación derecha (γ +${rel.relGamma}° → Girar Der.)`,
      originTag: "SENSOR_INCLINACION",
      magnitude: absG / trackEnter,
    });
  }

  // 3. Eje Alpha (giro direccional de cabina — solo si alpha está disponible)
  if (rel.hasAlpha) {
    const alphaThreshold =
      previousSymbol === "CABINA_IZQUIERDA" || previousSymbol === "CABINA_DERECHA"
        ? cabinExit
        : cabinEnter;
    if (rel.relAlpha >= alphaThreshold) {
      activeAxes.push({
        axis: "ALPHA",
        symbol: "CABINA_IZQUIERDA",
        gestureName: `Rotación cabina izq. (α +${rel.relAlpha}° → Cabina Izq.)`,
        originTag: "SENSOR_CABINA",
        magnitude: absA / cabinEnter,
      });
    } else if (rel.relAlpha <= -alphaThreshold) {
      activeAxes.push({
        axis: "ALPHA",
        symbol: "CABINA_DERECHA",
        gestureName: `Rotación cabina der. (α ${rel.relAlpha}° → Cabina Der.)`,
        originTag: "SENSOR_CABINA",
        magnitude: absA / cabinEnter,
      });
    }
  }

  // Zona intermedia entre zona muerta y umbral de activación -> mantener estado previo si era válido o neutral seguro
  if (activeAxes.length === 0) {
    return {
      candidateSymbol: "DETENER",
      gestureName: "En zona de transición / neutral",
      originTag: "SENSOR_STOP",
      isNeutral: false,
      isConflict: false,
      isInvalid: false,
      relative: rel,
    };
  }

  // Conflicto de ejes: si más de un eje supera simultáneamente su umbral con intensidad similar -> STOP seguro
  if (activeAxes.length > 1) {
    const sorted = [...activeAxes].sort((a, b) => b.magnitude - a.magnitude);
    const ratio = sorted[1].magnitude / Math.max(sorted[0].magnitude, 0.001);
    if (ratio >= 0.72) {
      return {
        candidateSymbol: "CONFLICT",
        gestureName: `Conflicto de ejes (${sorted[0].symbol} + ${sorted[1].symbol})`,
        originTag: "SENSOR_STOP",
        isNeutral: false,
        isConflict: true,
        isInvalid: false,
        relative: rel,
      };
    }
    // Si un eje domina claramente (> 38% más fuerte), elegir el eje dominante
    const winner = sorted[0];
    return {
      candidateSymbol: winner.symbol,
      gestureName: winner.gestureName,
      originTag: winner.originTag,
      isNeutral: false,
      isConflict: false,
      isInvalid: false,
      relative: rel,
    };
  }

  const chosen = activeAxes[0];
  return {
    candidateSymbol: chosen.symbol,
    gestureName: chosen.gestureName,
    originTag: chosen.originTag,
    isNeutral: false,
    isConflict: false,
    isInvalid: false,
    relative: rel,
  };
}
