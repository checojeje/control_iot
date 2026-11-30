/**
 * @file hand-tracker.js
 * @description Wrapper asíncrono de MediaPipe Tasks Vision Hand Landmarker (v0.10.14 fija).
 * Modo VIDEO, numHands: 2, timestamp monotónico y omisión de fotogramas duplicados.
 */

import { MEDIAPIPE_CONFIG } from "./vision-config.js?v=5";

export class HandTracker {
  constructor() {
    this.landmarker = null;
    this.isLoading = false;
    this.isReady = false;
    this.lastVideoTime = -1;
    this.lastInferenceAtMs = 0;
    this.lastMonotonicTs = 0;
    this.minFrameIntervalMs = 1000 / Math.max(10, MEDIAPIPE_CONFIG.MAX_FPS || 30);
    this.lastResult = [];
  }

  async init(onProgress = null) {
    if (this.isReady && this.landmarker) return;
    if (this.isLoading) return;

    this.isLoading = true;
    try {
      if (typeof onProgress === "function") {
        onProgress("Cargando @mediapipe/tasks-vision@0.10.14...");
      }
      const visionModule = await import(MEDIAPIPE_CONFIG.VISION_BUNDLE_URL);
      const { FilesetResolver, HandLandmarker } = visionModule;

      if (!FilesetResolver || !HandLandmarker) {
        throw new Error("No se encontraron FilesetResolver o HandLandmarker en el paquete MediaPipe.");
      }

      if (typeof onProgress === "function") {
        onProgress("Inicializando runtime WASM de visión...");
      }
      const visionFileset = await FilesetResolver.forVisionTasks(MEDIAPIPE_CONFIG.WASM_ROOT);

      if (typeof onProgress === "function") {
        onProgress("Cargando modelo Hand Landmarker (2 manos × 21 puntos)...");
      }

      try {
        this.landmarker = await HandLandmarker.createFromOptions(visionFileset, {
          baseOptions: {
            modelAssetPath: MEDIAPIPE_CONFIG.MODEL_ASSET_PATH,
            delegate: "GPU",
          },
          runningMode: "VIDEO",
          numHands: MEDIAPIPE_CONFIG.NUM_HANDS,
          minHandDetectionConfidence: MEDIAPIPE_CONFIG.MIN_HAND_DETECTION_CONFIDENCE,
          minHandPresenceConfidence: MEDIAPIPE_CONFIG.MIN_HAND_PRESENCE_CONFIDENCE,
          minTrackingConfidence: MEDIAPIPE_CONFIG.MIN_TRACKING_CONFIDENCE,
        });
      } catch (_) {
        this.landmarker = await HandLandmarker.createFromOptions(visionFileset, {
          baseOptions: {
            modelAssetPath: MEDIAPIPE_CONFIG.MODEL_ASSET_PATH,
            delegate: "CPU",
          },
          runningMode: "VIDEO",
          numHands: MEDIAPIPE_CONFIG.NUM_HANDS,
          minHandDetectionConfidence: MEDIAPIPE_CONFIG.MIN_HAND_DETECTION_CONFIDENCE,
          minHandPresenceConfidence: MEDIAPIPE_CONFIG.MIN_HAND_PRESENCE_CONFIDENCE,
          minTrackingConfidence: MEDIAPIPE_CONFIG.MIN_TRACKING_CONFIDENCE,
        });
      }

      this.isReady = true;
      this.lastVideoTime = -1;
      this.lastMonotonicTs = 0;
    } catch (err) {
      this.isReady = false;
      throw new Error(`Fallo al inicializar MediaPipe Hand Landmarker: ${err?.message || err}`);
    } finally {
      this.isLoading = false;
    }
  }

  detectFrame(videoEl, nowMs) {
    if (
      !this.isReady ||
      !this.landmarker ||
      !videoEl ||
      videoEl.readyState < 2 ||
      videoEl.paused ||
      videoEl.videoWidth === 0 ||
      videoEl.videoHeight === 0
    ) {
      return { skipped: true, hands: this.lastResult };
    }

    if (videoEl.currentTime === this.lastVideoTime) {
      return { skipped: true, hands: this.lastResult };
    }

    if (nowMs - this.lastInferenceAtMs < this.minFrameIntervalMs) {
      return { skipped: true, hands: this.lastResult };
    }

    this.lastVideoTime = videoEl.currentTime;
    this.lastInferenceAtMs = nowMs;

    const monotonicTs = Math.max(Math.floor(nowMs), this.lastMonotonicTs + 1);
    this.lastMonotonicTs = monotonicTs;

    let raw;
    try {
      raw = this.landmarker.detectForVideo(videoEl, monotonicTs);
    } catch (_) {
      return { skipped: true, hands: this.lastResult };
    }
    const landmarksList = raw?.landmarks || [];
    const handednessList = raw?.handednesses || raw?.handedness || [];

    const hands = landmarksList.map((lms, idx) => {
      const cat = handednessList[idx]?.[0] || {};
      return {
        landmarks: lms,
        handedness: cat.categoryName || cat.displayName || "Unknown",
        score: Number(cat.score || 0),
      };
    });

    this.lastResult = hands;
    return { skipped: false, hands };
  }

  resetTracking() {
    this.lastVideoTime = -1;
    this.lastResult = [];
  }

  dispose() {
    if (this.landmarker) {
      try {
        this.landmarker.close();
      } catch (_) {
        // Ignorar
      }
      this.landmarker = null;
    }
    this.isReady = false;
    this.lastResult = [];
  }
}
