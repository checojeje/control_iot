/**
 * @file gesture-engine.js
 * @description Motor geométrico PURO de reconocimiento de gestos bimanuales (sin DOM ni red).
 * Calcula vector 0->9, ángulos articulares PIP y distancia normalizada 4-8 / 0-9.
 */

export const LANDMARK_INDEX = Object.freeze({
  WRIST: 0,
  THUMB_CMC: 1,
  THUMB_MCP: 2,
  THUMB_IP: 3,
  THUMB_TIP: 4,
  INDEX_MCP: 5,
  INDEX_PIP: 6,
  INDEX_DIP: 7,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_PIP: 10,
  MIDDLE_DIP: 11,
  MIDDLE_TIP: 12,
  RING_MCP: 13,
  RING_PIP: 14,
  RING_DIP: 15,
  RING_TIP: 16,
  PINKY_MCP: 17,
  PINKY_PIP: 18,
  PINKY_DIP: 19,
  PINKY_TIP: 20,
});

export const HAND_CONNECTIONS = Object.freeze([
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
]);

export function dist2D(a, b) {
  return Math.hypot((b.x || 0) - (a.x || 0), (b.y || 0) - (a.y || 0));
}

export function jointAngleDeg(a, b, c) {
  const v1x = a.x - b.x;
  const v1y = a.y - b.y;
  const v2x = c.x - b.x;
  const v2y = c.y - b.y;
  const mag1 = Math.hypot(v1x, v1y);
  const mag2 = Math.hypot(v2x, v2y);
  if (mag1 < 1e-6 || mag2 < 1e-6) return 0;
  const cosVal = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (mag1 * mag2)));
  return (Math.acos(cosVal) * 180) / Math.PI;
}

export function resolveLogicalSide(rawLabel, { mirrorMode = true, swapHandedness = false } = {}) {
  const lower = String(rawLabel || "").toLowerCase();
  let side = lower.includes("left") ? "LEFT" : "RIGHT";
  if (mirrorMode) {
    side = side === "LEFT" ? "RIGHT" : "LEFT";
  }
  if (swapHandedness) {
    side = side === "LEFT" ? "RIGHT" : "LEFT";
  }
  return side;
}

export function analyzeSingleHand(landmarks, rawHandedness, handednessScore = 0, options = {}) {
  if (!Array.isArray(landmarks) || landmarks.length < 21) return null;

  const {
    mirrorMode = true,
    swapHandedness = false,
    fingerExtendedAngleDeg = 142,
    pinchRatioThreshold = 0.36,
  } = options;

  const side = resolveLogicalSide(rawHandedness, { mirrorMode, swapHandedness });
  const wrist = landmarks[LANDMARK_INDEX.WRIST];
  const middleMcp = landmarks[LANDMARK_INDEX.MIDDLE_MCP];

  const palmLength = Math.max(dist2D(wrist, middleMcp), 0.001);
  const vx = mirrorMode ? wrist.x - middleMcp.x : middleMcp.x - wrist.x;
  const vy = wrist.y - middleMcp.y;
  const tiltDeg = (Math.atan2(vx, vy) * 180) / Math.PI;

  const pinchDist = dist2D(landmarks[LANDMARK_INDEX.THUMB_TIP], landmarks[LANDMARK_INDEX.INDEX_TIP]);
  const pinchRatio = pinchDist / palmLength;

  const evalFinger = (mcpIdx, pipIdx, tipIdx) => {
    const angle = jointAngleDeg(landmarks[mcpIdx], landmarks[pipIdx], landmarks[tipIdx]);
    const tipDist = dist2D(wrist, landmarks[tipIdx]);
    const pipDist = dist2D(wrist, landmarks[pipIdx]);
    const extended = angle >= fingerExtendedAngleDeg && tipDist > pipDist * 1.06;
    return { extended, angle: Math.round(angle) };
  };

  const index = evalFinger(5, 6, 8);
  const middle = evalFinger(9, 10, 12);
  const ring = evalFinger(13, 14, 16);
  const pinky = evalFinger(17, 18, 20);

  const thumbAngle = jointAngleDeg(landmarks[2], landmarks[3], landmarks[4]);
  const thumbToPinkyMcpRatio = dist2D(landmarks[4], landmarks[17]) / palmLength;
  const thumbToIndexMcpRatio = dist2D(landmarks[4], landmarks[5]) / palmLength;
  const thumbExtended =
    thumbAngle >= 135 && thumbToPinkyMcpRatio > 0.92 && thumbToIndexMcpRatio > 0.48;
  const thumbPointingUp = thumbExtended && landmarks[4].y < landmarks[2].y - palmLength * 0.25;

  const fingers = {
    thumb: { extended: thumbExtended, pointingUp: thumbPointingUp, angle: Math.round(thumbAngle) },
    index,
    middle,
    ring,
    pinky,
  };

  const extendedLongCount = [index.extended, middle.extended, ring.extended, pinky.extended].filter(Boolean).length;
  const extendedTotalCount = extendedLongCount + (thumbExtended ? 1 : 0);

  const isFist = extendedLongCount === 0 && !thumbPointingUp && thumbToIndexMcpRatio < 0.72;
  const isOpenPalm = extendedLongCount === 4 && thumbExtended;
  const isFourFingers = extendedLongCount === 4 && !thumbExtended;
  const isPinch =
    pinchRatio <= pinchRatioThreshold &&
    !isFist &&
    (middle.extended || ring.extended || pinky.extended || dist2D(wrist, landmarks[8]) > palmLength * 0.9);

  return {
    side,
    rawHandedness: String(rawHandedness || "Unknown"),
    handednessScore: Number(handednessScore || 0),
    palmLength: Number(palmLength.toFixed(4)),
    tiltDeg: Number(tiltDeg.toFixed(1)),
    pinchRatio: Number(pinchRatio.toFixed(3)),
    fingers,
    extendedLongCount,
    extendedTotalCount,
    isFist,
    isOpenPalm,
    isFourFingers,
    isPinch,
  };
}

function classifyLeftHandDrive(hand, calibration, config, previousSymbol) {
  const neutralTilt = Number(calibration?.leftNeutralTiltDeg || 0);
  const deltaTilt = hand.tiltDeg - neutralTilt;
  const absDelta = Math.abs(deltaTilt);

  const threshold = Number(config.tiltThresholdDeg ?? 24);
  const deadzone = Number(config.tiltDeadzoneDeg ?? 14);
  const hysteresis = Number(config.tiltHysteresisDeg ?? 6);

  if (hand.isFist) {
    return {
      symbol: "DETENER",
      gestureName: "Puño izquierdo (Detener)",
      heuristicScore: 0.96,
      deltaTiltDeg: Number(deltaTilt.toFixed(1)),
    };
  }

  if (
    hand.fingers.index.extended &&
    hand.fingers.middle.extended &&
    !hand.fingers.ring.extended &&
    !hand.fingers.pinky.extended
  ) {
    return {
      symbol: "RETROCEDER",
      gestureName: "Señal V izquierda (Retroceder)",
      heuristicScore: 0.92,
      deltaTiltDeg: Number(deltaTilt.toFixed(1)),
    };
  }

  if (hand.extendedLongCount >= 4) {
    const enterTurn = threshold;
    const exitTurn = Math.max(deadzone, threshold - hysteresis);

    if (previousSymbol === "GIRAR_IZQUIERDA" && deltaTilt <= -exitTurn) {
      const score = Math.min(0.99, 0.72 + Math.min(absDelta - exitTurn, 30) / 100);
      return {
        symbol: "GIRAR_IZQUIERDA",
        gestureName: "Inclinación izquierda (Girar Izq.)",
        heuristicScore: Number(score.toFixed(2)),
        deltaTiltDeg: Number(deltaTilt.toFixed(1)),
      };
    }

    if (previousSymbol === "GIRAR_DERECHA" && deltaTilt >= exitTurn) {
      const score = Math.min(0.99, 0.72 + Math.min(absDelta - exitTurn, 30) / 100);
      return {
        symbol: "GIRAR_DERECHA",
        gestureName: "Inclinación derecha (Girar Der.)",
        heuristicScore: Number(score.toFixed(2)),
        deltaTiltDeg: Number(deltaTilt.toFixed(1)),
      };
    }

    if (deltaTilt <= -enterTurn) {
      const score = Math.min(0.99, 0.75 + Math.min(absDelta - enterTurn, 30) / 100);
      return {
        symbol: "GIRAR_IZQUIERDA",
        gestureName: "Inclinación izquierda (Girar Izq.)",
        heuristicScore: Number(score.toFixed(2)),
        deltaTiltDeg: Number(deltaTilt.toFixed(1)),
      };
    }

    if (deltaTilt >= enterTurn) {
      const score = Math.min(0.99, 0.75 + Math.min(absDelta - enterTurn, 30) / 100);
      return {
        symbol: "GIRAR_DERECHA",
        gestureName: "Inclinación derecha (Girar Der.)",
        heuristicScore: Number(score.toFixed(2)),
        deltaTiltDeg: Number(deltaTilt.toFixed(1)),
      };
    }

    if (absDelta <= deadzone || absDelta < enterTurn) {
      const centeringBonus = Math.max(0, 1 - absDelta / Math.max(enterTurn, 1));
      return {
        symbol: "AVANZAR",
        gestureName: "Palma abierta vertical (Avanzar)",
        heuristicScore: Number((0.76 + centeringBonus * 0.22).toFixed(2)),
        deltaTiltDeg: Number(deltaTilt.toFixed(1)),
      };
    }
  }

  return {
    symbol: "AMBIGUOUS",
    gestureName: "Gesto izquierdo ambiguo",
    heuristicScore: 0.3,
    deltaTiltDeg: Number(deltaTilt.toFixed(1)),
  };
}

function classifyRightHandMechanism(hand, config) {
  const { thumb, index, middle, ring, pinky } = hand.fingers;
  const pinchLimit = Number(config.pinchRatioThreshold ?? 0.36);

  if (hand.isFist) {
    return { symbol: "DETENER", gestureName: "Puño derecho (Detener)", heuristicScore: 0.96 };
  }

  if (hand.isPinch) {
    const closeness = Math.max(0, 1 - hand.pinchRatio / Math.max(pinchLimit, 0.01));
    return {
      symbol: "LUZ",
      gestureName: "Pinza OK 4–8 derecha (Luz)",
      heuristicScore: Number((0.78 + closeness * 0.2).toFixed(2)),
    };
  }

  if (thumb.pointingUp && hand.extendedLongCount === 0) {
    return { symbol: "VELOCIDAD", gestureName: "Pulgar arriba (Velocidad)", heuristicScore: 0.92 };
  }

  if (index.extended && pinky.extended && !middle.extended && !ring.extended) {
    return { symbol: "SONIDO", gestureName: "Señal Índice+Meñique (Sonido)", heuristicScore: 0.91 };
  }

  if (index.extended && !middle.extended && !ring.extended && !pinky.extended) {
    return { symbol: "SUBIR_GARRA", gestureName: "1 dedo derecho (Subir Garra)", heuristicScore: 0.93 };
  }

  if (index.extended && middle.extended && !ring.extended && !pinky.extended) {
    return { symbol: "BAJAR_GARRA", gestureName: "2 dedos derechos (Bajar Garra)", heuristicScore: 0.92 };
  }

  if (index.extended && middle.extended && ring.extended && !pinky.extended) {
    return { symbol: "CABINA_IZQUIERDA", gestureName: "3 dedos derechos (Cabina Izq.)", heuristicScore: 0.9 };
  }

  if (hand.isFourFingers) {
    return { symbol: "CABINA_DERECHA", gestureName: "4 dedos derechos (Cabina Der.)", heuristicScore: 0.89 };
  }

  if (hand.isOpenPalm) {
    return { symbol: "NEUTRAL", gestureName: "Palma derecha en reposo (Neutral)", heuristicScore: 0.9 };
  }

  return { symbol: "AMBIGUOUS", gestureName: "Gesto derecho ambiguo", heuristicScore: 0.3 };
}

export function evaluateBimanualGestures(
  detectedHands = [],
  calibration = {},
  config = {},
  previousSymbol = null
) {
  if (!Array.isArray(detectedHands) || detectedHands.length === 0) {
    return {
      candidateSymbol: "NO_HANDS",
      gestureName: "Sin manos detectadas",
      immediateStop: false,
      isConflict: false,
      isAmbiguous: false,
      heuristicScore: 0,
      hands: [],
      leftHand: null,
      rightHand: null,
      leftEval: null,
      rightEval: null,
    };
  }

  const analyzedHands = detectedHands
    .map((h) => analyzeSingleHand(h.landmarks, h.handedness, h.score, config))
    .filter(Boolean);

  const leftHand = analyzedHands.find((h) => h.side === "LEFT") || null;
  const rightHand = analyzedHands.find((h) => h.side === "RIGHT") || null;

  if (leftHand && rightHand && leftHand.isFist && rightHand.isFist) {
    return {
      candidateSymbol: "DETENER",
      gestureName: "AMBOS PUÑOS · PARO INMEDIATO",
      immediateStop: true,
      isConflict: false,
      isAmbiguous: false,
      heuristicScore: 1.0,
      hands: analyzedHands,
      leftHand,
      rightHand,
      leftEval: { symbol: "DETENER", gestureName: "Puño izquierdo", heuristicScore: 1.0 },
      rightEval: { symbol: "DETENER", gestureName: "Puño derecho", heuristicScore: 1.0 },
    };
  }

  const leftEval = leftHand
    ? classifyLeftHandDrive(leftHand, calibration, config, previousSymbol)
    : null;
  const rightEval = rightHand ? classifyRightHandMechanism(rightHand, config) : null;

  const isActionable = (ev) =>
    ev && ev.symbol && ev.symbol !== "NEUTRAL" && ev.symbol !== "AMBIGUOUS" && ev.symbol !== "DETENER";

  if (leftEval?.symbol === "DETENER" || rightEval?.symbol === "DETENER") {
    return {
      candidateSymbol: "DETENER",
      gestureName: leftEval?.symbol === "DETENER" ? leftEval.gestureName : rightEval.gestureName,
      immediateStop: false,
      isConflict: false,
      isAmbiguous: false,
      heuristicScore: 0.96,
      hands: analyzedHands,
      leftHand,
      rightHand,
      leftEval,
      rightEval,
    };
  }

  if (isActionable(leftEval) && isActionable(rightEval)) {
    return {
      candidateSymbol: "CONFLICT",
      gestureName: `Conflicto bimanual (${leftEval.symbol} + ${rightEval.symbol})`,
      immediateStop: false,
      isConflict: true,
      isAmbiguous: true,
      heuristicScore: 0,
      hands: analyzedHands,
      leftHand,
      rightHand,
      leftEval,
      rightEval,
    };
  }

  if (isActionable(leftEval)) {
    return {
      candidateSymbol: leftEval.symbol,
      gestureName: leftEval.gestureName,
      immediateStop: false,
      isConflict: false,
      isAmbiguous: false,
      heuristicScore: leftEval.heuristicScore,
      hands: analyzedHands,
      leftHand,
      rightHand,
      leftEval,
      rightEval,
    };
  }

  if (isActionable(rightEval)) {
    return {
      candidateSymbol: rightEval.symbol,
      gestureName: rightEval.gestureName,
      immediateStop: false,
      isConflict: false,
      isAmbiguous: false,
      heuristicScore: rightEval.heuristicScore,
      hands: analyzedHands,
      leftHand,
      rightHand,
      leftEval,
      rightEval,
    };
  }

  if (rightEval?.symbol === "NEUTRAL" && !leftEval) {
    return {
      candidateSymbol: "DETENER",
      gestureName: rightEval.gestureName,
      immediateStop: false,
      isConflict: false,
      isAmbiguous: false,
      heuristicScore: 0.9,
      hands: analyzedHands,
      leftHand,
      rightHand,
      leftEval,
      rightEval,
    };
  }

  return {
    candidateSymbol: "AMBIGUOUS",
    gestureName: leftEval?.gestureName || rightEval?.gestureName || "Gesto ambiguo",
    immediateStop: false,
    isConflict: false,
    isAmbiguous: true,
    heuristicScore: 0.25,
    hands: analyzedHands,
    leftHand,
    rightHand,
    leftEval,
    rightEval,
  };
}
