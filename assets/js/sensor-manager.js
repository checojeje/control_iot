/**
 * @file sensor-manager.js
 * @description Gestor de sensores inerciales del navegador (DeviceOrientationEvent y DeviceMotionEvent).
 * - Solicita permisos explícitamente desde gesto de usuario (iOS requestPermission).
 * - Valida contexto HTTPS, disponibilidad, valores null y marcas de tiempo monotónicas.
 * - Estima gravedad de forma validada si event.acceleration es null; deshabilita sacudidas si no es fiable.
 * - Retira todos los listeners al desactivar.
 * - Ofrece inyección de muestras para el simulador de escritorio SOLO LOCAL.
 */

import { SENSOR_DEFAULTS } from "./sensor-config.js?v=6";
import { smoothValue, smoothCircularAngle, remapAxesForScreenOrientation } from "./orientation-engine.js?v=6";

export class SensorManager {
  constructor({ onSample = null, onStatusChange = null, onLog = null } = {}) {
    this.onSample = onSample;
    this.onStatusChange = onStatusChange;
    this.onLog = onLog;

    this.active = false;
    this.simulatorMode = false;
    this.hasOrientationData = false;
    this.hasMotionData = false;
    this.shakeReliable = false;
    this.accelerationSource = "sin datos";

    this.lastOrientationTs = 0;
    this.lastMotionTs = 0;

    // Estado suavizado de orientación y estimador de gravedad
    this.orientation = { alpha: null, beta: null, gamma: null, screenAngle: 0 };
    this.rawOrientation = { alpha: null, beta: null, gamma: null };
    this.linearAcc = { x: null, y: null, z: null };
    this.accWithGravity = { x: null, y: null, z: null };
    this.rotationRate = { alpha: null, beta: null, gamma: null };

    this.gravityEst = { x: 0, y: 0, z: 9.81 };
    this.gravityWarmupCount = 0;

    this.boundOrientation = (e) => this.handleDeviceOrientation(e);
    this.boundMotion = (e) => this.handleDeviceMotion(e);
  }

  static checkEnvironment() {
    const isSecure =
      window.isSecureContext ||
      location.hostname === "localhost" ||
      location.hostname === "127.0.0.1";
    const hasOrientationApi = typeof window !== "undefined" && "DeviceOrientationEvent" in window;
    const hasMotionApi = typeof window !== "undefined" && "DeviceMotionEvent" in window;
    const needsExplicitPermission =
      (hasOrientationApi && typeof window.DeviceOrientationEvent?.requestPermission === "function") ||
      (hasMotionApi && typeof window.DeviceMotionEvent?.requestPermission === "function");

    return {
      isSecure,
      hasOrientationApi,
      hasMotionApi,
      needsExplicitPermission,
    };
  }

  getScreenAngle() {
    if (typeof screen !== "undefined" && screen.orientation && Number.isFinite(screen.orientation.angle)) {
      return screen.orientation.angle;
    }
    if (typeof window !== "undefined" && Number.isFinite(window.orientation)) {
      return Number(window.orientation);
    }
    return 0;
  }

  /**
   * Debe invocarse directamente desde un evento de clic del usuario (sin awaits previos)
   * para conservar el token de activación en iOS Safari / Chrome iOS.
   */
  async startRealSensors() {
    const env = SensorManager.checkEnvironment();
    if (!env.isSecure) {
      throw new Error("Los sensores inerciales requieren HTTPS (o localhost).");
    }
    if (!env.hasOrientationApi && !env.hasMotionApi) {
      throw new Error("Este navegador no expone DeviceOrientationEvent ni DeviceMotionEvent.");
    }

    // En iOS 13+, requestPermission debe ejecutarse de inmediato dentro del clic.
    // Llamar primero a DeviceOrientationEvent y luego, solo si existe, a DeviceMotionEvent sin romper orientación.
    let oriGranted = true;
    let motGranted = true;

    if (typeof window.DeviceOrientationEvent?.requestPermission === "function") {
      try {
        const permOri = await window.DeviceOrientationEvent.requestPermission();
        oriGranted = permOri === "granted";
      } catch (_) {
        oriGranted = false;
      }
    }

    if (!oriGranted) {
      throw new Error(
        "Permiso de giroscopio denegado por el navegador. En iPhone: cierra esta pestaña, abre una pestaña nueva en Safari y al pulsar «Activar Sensores» toca «Permitir» (verifica Ajustes → Safari → Acceso a movimiento y orientación). En Android/Brave: toca el candado junto a la URL → Permisos → Sensores de movimiento."
      );
    }

    if (typeof window.DeviceMotionEvent?.requestPermission === "function") {
      try {
        const permMot = await window.DeviceMotionEvent.requestPermission();
        motGranted = permMot === "granted";
      } catch (_) {
        // En iOS, si orientación fue concedida, Motion & Orientation suele quedar habilitado igualmente
        motGranted = true;
      }
    }

    this.stop();
    this.simulatorMode = false;
    this.active = true;
    this.hasOrientationData = false;
    this.hasMotionData = false;
    this.shakeReliable = false;
    this.gravityWarmupCount = 0;
    this.accelerationSource = motGranted ? "esperando lecturas..." : "acelerómetro sin permiso";

    window.addEventListener("deviceorientation", this.boundOrientation, true);
    if (motGranted) {
      window.addEventListener("devicemotion", this.boundMotion, true);
    }

    this.emitStatus("checking", "Esperando lecturas...");
    this.log(
      "SENSORES",
      motGranted
        ? "Listeners deviceorientation y devicemotion registrados en HTTPS."
        : "Orientación activa; acelerómetro sin permiso (sacudidas deshabilitadas)."
    );
  }

  startDesktopSimulator() {
    this.stop();
    this.simulatorMode = true;
    this.active = true;
    this.hasOrientationData = true;
    this.hasMotionData = true;
    this.shakeReliable = true;
    this.accelerationSource = "Simulador escritorio (solo local)";
    this.orientation = { alpha: 0, beta: 0, gamma: 0, screenAngle: 0 };
    this.rawOrientation = { alpha: 0, beta: 0, gamma: 0 };
    this.linearAcc = { x: 0, y: 0, z: 0 };
    this.accWithGravity = { x: 0, y: 0, z: 9.81 };
    this.lastOrientationTs = performance.now();
    this.lastMotionTs = performance.now();
    this.emitStatus("checking", "Simulador Local (PC)");
    this.log("SIMULADOR", "Simulador sensorial de escritorio activado (estrictamente SOLO LOCAL).");
  }

  stop() {
    window.removeEventListener("deviceorientation", this.boundOrientation, true);
    window.removeEventListener("devicemotion", this.boundMotion, true);
    this.active = false;
    this.simulatorMode = false;
    this.hasOrientationData = false;
    this.hasMotionData = false;
    this.shakeReliable = false;
    this.emitStatus("offline", "Inactivos");
  }

  handleDeviceOrientation(event) {
    if (!this.active || this.simulatorMode) return;
    const nowMs = performance.now();
    const alpha = Number.isFinite(event.alpha) ? event.alpha : null;
    const beta = Number.isFinite(event.beta) ? event.beta : null;
    const gamma = Number.isFinite(event.gamma) ? event.gamma : null;

    this.rawOrientation = { alpha, beta, gamma };
    const screenAngle = this.getScreenAngle();

    if (beta === null || gamma === null) {
      this.emitSample(nowMs, "orientation");
      return;
    }

    this.hasOrientationData = true;
    this.lastOrientationTs = nowMs;

    this.orientation = {
      alpha: alpha !== null ? smoothCircularAngle(this.orientation.alpha, alpha, SENSOR_DEFAULTS.smoothingAlpha) : null,
      beta: smoothValue(this.orientation.beta, beta, SENSOR_DEFAULTS.smoothingAlpha),
      gamma: smoothValue(this.orientation.gamma, gamma, SENSOR_DEFAULTS.smoothingAlpha),
      screenAngle,
    };

    this.emitStatus("online", "Activos (Real)");
    this.emitSample(nowMs, "orientation");
  }

  handleDeviceMotion(event) {
    if (!this.active || this.simulatorMode) return;
    const nowMs = performance.now();
    const acc = event.acceleration;
    const accG = event.accelerationIncludingGravity;
    const rot = event.rotationRate;

    this.rotationRate = {
      alpha: Number.isFinite(rot?.alpha) ? rot.alpha : null,
      beta: Number.isFinite(rot?.beta) ? rot.beta : null,
      gamma: Number.isFinite(rot?.gamma) ? rot.gamma : null,
    };

    if (accG && Number.isFinite(accG.x) && Number.isFinite(accG.y) && Number.isFinite(accG.z)) {
      this.accWithGravity = { x: accG.x, y: accG.y, z: accG.z };
    }

    // 1. Preferir aceleración lineal sin gravedad reportada directamente por el SO
    if (acc && Number.isFinite(acc.x) && Number.isFinite(acc.y) && Number.isFinite(acc.z)) {
      this.linearAcc = { x: acc.x, y: acc.y, z: acc.z };
      this.hasMotionData = true;
      this.shakeReliable = this.hasOrientationData;
      this.accelerationSource = "acceleration (sin gravedad)";
      this.lastMotionTs = nowMs;
      this.emitSample(nowMs, "motion");
      return;
    }

    // 2. Respaldo validado: estimación pasa-bajas de gravedad si solo hay accelerationIncludingGravity
    if (accG && Number.isFinite(accG.x) && Number.isFinite(accG.y) && Number.isFinite(accG.z)) {
      const a = SENSOR_DEFAULTS.gravityFilterAlpha;
      if (this.gravityWarmupCount === 0) {
        this.gravityEst = { x: accG.x, y: accG.y, z: accG.z };
      } else {
        this.gravityEst.x = a * this.gravityEst.x + (1 - a) * accG.x;
        this.gravityEst.y = a * this.gravityEst.y + (1 - a) * accG.y;
        this.gravityEst.z = a * this.gravityEst.z + (1 - a) * accG.z;
      }
      this.gravityWarmupCount += 1;

      const gMag = Math.hypot(this.gravityEst.x, this.gravityEst.y, this.gravityEst.z);
      const gravityValid = this.gravityWarmupCount >= 8 && gMag >= 7.2 && gMag <= 12.4;

      this.linearAcc = {
        x: accG.x - this.gravityEst.x,
        y: accG.y - this.gravityEst.y,
        z: accG.z - this.gravityEst.z,
      };
      this.hasMotionData = true;
      this.shakeReliable = gravityValid && this.hasOrientationData;
      this.accelerationSource = gravityValid
        ? "estimación gravedad validada"
        : "calibrando gravedad (sacudida inactiva)";
      this.lastMotionTs = nowMs;
      this.emitSample(nowMs, "motion");
      return;
    }

    this.shakeReliable = false;
    this.accelerationSource = "acelerómetro no disponible";
    this.emitSample(nowMs, "motion");
  }

  /**
   * Inyecta una lectura sintética en modo simulador de escritorio (solo LOCAL).
   */
  injectSimulatedSample({
    alpha = 0,
    beta = 0,
    gamma = 0,
    accX = 0,
    accY = 0,
    accZ = 0,
    worldZOverride = null,
    nullOrientation = false,
  } = {}) {
    if (!this.active || !this.simulatorMode) return;
    const nowMs = performance.now();

    if (nullOrientation) {
      this.orientation = { alpha: null, beta: null, gamma: null, screenAngle: 0 };
      this.rawOrientation = { alpha: null, beta: null, gamma: null };
    } else {
      this.orientation = { alpha, beta, gamma, screenAngle: 0 };
      this.rawOrientation = { alpha, beta, gamma };
      this.lastOrientationTs = nowMs;
    }

    this.linearAcc = { x: accX, y: accY, z: accZ };
    this.accWithGravity = { x: accX, y: accY, z: accZ + 9.81 };
    this.lastMotionTs = nowMs;
    this.emitSample(nowMs, "simulated", worldZOverride);
  }

  captureNeutralCalibration() {
    if (!Number.isFinite(this.orientation.beta) || !Number.isFinite(this.orientation.gamma)) {
      return null;
    }
    const mapped = remapAxesForScreenOrientation(
      this.orientation.beta,
      this.orientation.gamma,
      this.orientation.screenAngle
    );
    return {
      alpha: Number.isFinite(this.orientation.alpha) ? this.orientation.alpha : 0,
      beta: mapped.beta,
      gamma: mapped.gamma,
      calibratedAt: new Date().toLocaleTimeString("es-MX", { hour12: false }),
    };
  }

  isDataStale(nowMs, staleTimeoutMs = SENSOR_DEFAULTS.staleTimeoutMs) {
    if (!this.active) return true;
    if (this.simulatorMode) return false;
    if (!this.hasOrientationData) return true;
    return nowMs - this.lastOrientationTs > staleTimeoutMs;
  }

  emitSample(timestampMs, sourceEvent, worldZOverride = null) {
    if (typeof this.onSample !== "function") return;
    this.onSample({
      timestampMs,
      sourceEvent,
      simulatorMode: this.simulatorMode,
      orientation: { ...this.orientation },
      rawOrientation: { ...this.rawOrientation },
      linearAcc: { ...this.linearAcc },
      accWithGravity: { ...this.accWithGravity },
      rotationRate: { ...this.rotationRate },
      shakeReliable: this.shakeReliable,
      accelerationSource: this.accelerationSource,
      worldZOverride,
    });
  }

  emitStatus(level, label) {
    if (typeof this.onStatusChange === "function") {
      this.onStatusChange({ level, label, simulatorMode: this.simulatorMode });
    }
  }

  log(tag, message) {
    if (typeof this.onLog === "function") {
      this.onLog(tag, message);
    }
  }
}
