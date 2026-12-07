/**
 * @file sensor-controller.js
 * @description Máquina de estados determinista y arbitraje seguro para Práctica 5.2 (SIN DOM).
 * - Estados: DESARMADO | LOCAL | ARMADO | ENVIANDO | ERROR.
 * - Inicia DESARMADO y en modo simulación LOCAL.
 * - Exige posición NEUTRAL y habilitación mantenida (deadman) antes de enviar comandos reales a AWS.
 * - Aplica estabilidad 250 ms, suspende orientación durante sacudida, genera pulso 500 ms + STOP automático.
 * - Al soltar habilitación, perder sensores, cambiar pestaña o caer WSS: desarma y envía STOP si hay canal.
 * - Descarta respuestas HTTP tardías con commandEpoch y bloquea ráfagas duplicadas.
 */

import { SENSOR_SYSTEM_STATES, SENSOR_DEFAULTS } from "./sensor-config.js?v=8";

export class SensorCommandController {
  constructor({
    stabilityMs = SENSOR_DEFAULTS.stabilityMs,
    shakePulseMs = SENSOR_DEFAULTS.shakePulseMs,
    onStateChange = null,
    onCommandConfirmed = null,
    onDispatchToBackend = null,
    onLog = null,
  } = {}) {
    this.stabilityMs = stabilityMs;
    this.shakePulseMs = shakePulseMs;

    this.onStateChange = onStateChange;
    this.onCommandConfirmed = onCommandConfirmed;
    this.onDispatchToBackend = onDispatchToBackend;
    this.onLog = onLog;

    this.systemState = SENSOR_SYSTEM_STATES.DESARMADO;
    this.localSimulationOnly = true;
    this.running = false;
    this.holdEnabled = false;
    this.requireNeutralBeforeMove = true;

    this.pendingSymbol = null;
    this.pendingSinceMs = 0;

    this.activeSymbol = "DETENER";
    this.lastDispatchedSymbol = null;
    this.commandEpoch = 0;

    this.shakePulseTimer = null;
    this.shakePulseActive = false;
  }

  updateTimings({ stabilityMs, shakePulseMs } = {}) {
    if (Number.isFinite(stabilityMs) && stabilityMs >= 50) {
      this.stabilityMs = Number(stabilityMs);
    }
    if (Number.isFinite(shakePulseMs) && shakePulseMs >= 150) {
      this.shakePulseMs = Number(shakePulseMs);
    }
  }

  start({ localMode = true } = {}) {
    this.running = true;
    this.localSimulationOnly = Boolean(localMode);
    this.holdEnabled = false;
    this.resetBuffers();
    this.setState(
      this.localSimulationOnly ? SENSOR_SYSTEM_STATES.LOCAL : SENSOR_SYSTEM_STATES.DESARMADO
    );
    this.log("SENSORES", `Controlador sensorial iniciado en estado ${this.systemState}.`);
  }

  stop(reason = "SENSORES_DETENIDOS") {
    this.clearShakePulseTimer();
    this.running = false;
    this.holdEnabled = false;
    this.resetBuffers();
    this.setState(SENSOR_SYSTEM_STATES.DESARMADO);
    this.log("SENSORES", `Controlador sensorial detenido (${reason}).`);
  }

  setLocalSimulationMode(enabled) {
    this.localSimulationOnly = Boolean(enabled);
    if (this.localSimulationOnly) {
      this.holdEnabled = false;
      this.resetBuffers();
      this.setState(
        this.running ? SENSOR_SYSTEM_STATES.LOCAL : SENSOR_SYSTEM_STATES.DESARMADO
      );
      this.log("MODO", "Modo Simulación LOCAL activado (sin envíos HTTP a AWS).");
    } else if (this.systemState === SENSOR_SYSTEM_STATES.LOCAL) {
      this.setState(SENSOR_SYSTEM_STATES.DESARMADO);
      this.log("MODO", "Modo local desactivado. Mantén posición neutral y presiona el botón de habilitación para mover.");
    }
  }

  /**
   * Arma el envío real mientras se mantiene presionado el botón de habilitación (deadman).
   * Exige: sensores reales activos (nunca simulador de escritorio), API + WSS en línea, y posición NEUTRAL.
   */
  engageHold({ sensorsReady, isSimulator, isNeutral, apiReady, wsReady }) {
    if (!sensorsReady) {
      return { ok: false, reason: "Activa primero los sensores del teléfono antes de habilitar envío real." };
    }
    if (isSimulator) {
      return { ok: false, reason: "El simulador de escritorio opera únicamente en modo LOCAL (sin envíos a AWS)." };
    }
    if (!apiReady || !wsReady) {
      return { ok: false, reason: "API AWS o WebSocket WSS no disponibles. Revisa conectividad antes de armar." };
    }
    if (!isNeutral) {
      return { ok: false, reason: "Coloca el teléfono en posición NEUTRAL (dentro de la zona muerta) antes de armar." };
    }

    this.localSimulationOnly = false;
    this.running = true;
    this.holdEnabled = true;
    this.requireNeutralBeforeMove = false;
    this.resetBuffers();
    this.activeSymbol = "DETENER";
    this.lastDispatchedSymbol = "DETENER";
    this.setState(SENSOR_SYSTEM_STATES.ARMADO);
    this.log("SEGURIDAD", "Habilitación mantenida ACTIVA (ARMADO desde posición neutral).");
    return { ok: true };
  }

  /**
   * Al soltar la habilitación mantenida, desarma de inmediato y solicita DETENER si hay canal REST.
   */
  async releaseHold({ reason = "HABILITACION_SOLTADA", sendStopIfReachable = true } = {}) {
    if (!this.holdEnabled && !this.isArmed()) return;
    this.holdEnabled = false;
    await this.disarm({ reason, sendStopIfReachable, isError: false });
  }

  isArmed() {
    return (
      this.systemState === SENSOR_SYSTEM_STATES.ARMADO ||
      this.systemState === SENSOR_SYSTEM_STATES.ENVIANDO
    );
  }

  async disarm({ reason = "DESARME_SEGURIDAD", sendStopIfReachable = true, isError = false } = {}) {
    const wasArmed = this.isArmed();
    this.clearShakePulseTimer();
    this.holdEnabled = false;
    this.requireNeutralBeforeMove = true;
    this.commandEpoch += 1;
    this.resetBuffers();
    this.activeSymbol = "DETENER";

    const nextState = isError
      ? SENSOR_SYSTEM_STATES.ERROR
      : this.localSimulationOnly && this.running
        ? SENSOR_SYSTEM_STATES.LOCAL
        : SENSOR_SYSTEM_STATES.DESARMADO;

    this.setState(nextState);
    this.log("SEGURIDAD", `Módulo sensorial desarmado (${reason}) -> ${nextState}.`);

    if (wasArmed && sendStopIfReachable && typeof this.onDispatchToBackend === "function") {
      this.lastDispatchedSymbol = "DETENER";
      try {
        await this.onDispatchToBackend("DETENER", {
          priorityStop: true,
          originTag: "SENSOR_STOP",
          epoch: this.commandEpoch,
          reason,
        });
      } catch (_) {
        // Sin red no se declara detención física
      }
    }
  }

  async triggerEmergencyStop(reason = "PARO_PRIORITARIO_SENSORES", { disarmAfter = true } = {}) {
    this.clearShakePulseTimer();
    this.commandEpoch += 1;
    const epochAtStop = this.commandEpoch;
    this.resetBuffers();
    this.activeSymbol = "DETENER";
    this.requireNeutralBeforeMove = true;

    const canSend = !this.localSimulationOnly && this.isArmed();

    if (typeof this.onCommandConfirmed === "function") {
      this.onCommandConfirmed({
        symbol: "DETENER",
        gestureName: `DETENER (${reason})`,
        originTag: "SENSOR_STOP",
        mode: canSend ? "REAL" : "LOCAL",
        immediate: true,
      });
    }

    if (disarmAfter && !this.localSimulationOnly) {
      this.holdEnabled = false;
      this.setState(SENSOR_SYSTEM_STATES.DESARMADO);
    }

    if (canSend && typeof this.onDispatchToBackend === "function") {
      this.lastDispatchedSymbol = "DETENER";
      this.log("STOP", `DETENER prioritario enviado (${reason}).`);
      try {
        await this.onDispatchToBackend("DETENER", {
          priorityStop: true,
          originTag: "SENSOR_STOP",
          epoch: epochAtStop,
          reason,
        });
      } catch (err) {
        this.setState(SENSOR_SYSTEM_STATES.ERROR);
        this.log("ERROR", `Fallo al enviar STOP remoto: ${err?.message || "Sin red"}`);
      }
    } else {
      this.lastDispatchedSymbol = "DETENER";
      this.log("STOP", `DETENER aplicado localmente (${reason}).`);
    }
  }

  /**
   * Procesa una sacudida vertical confirmada (SUBIR_GARRA / BAJAR_GARRA):
   * Suspende orientación, emite el comando y programa STOP automático tras shakePulseMs (500 ms).
   */
  handleConfirmedShake(shakeEvent) {
    if (!this.running || !shakeEvent?.symbol) return;
    if (
      this.systemState === SENSOR_SYSTEM_STATES.DESARMADO ||
      this.systemState === SENSOR_SYSTEM_STATES.ERROR
    ) {
      return;
    }

    this.clearShakePulseTimer();
    this.resetBuffers();
    this.shakePulseActive = true;
    this.requireNeutralBeforeMove = true;

    this.confirmTransition(shakeEvent.symbol, shakeEvent.gestureName, "SENSOR_SACUDIDA", {
      forceRepeat: true,
    });

    const pulseEpoch = this.commandEpoch;
    this.shakePulseTimer = setTimeout(() => {
      this.shakePulseTimer = null;
      this.shakePulseActive = false;
      if (pulseEpoch !== this.commandEpoch) return;
      if (!this.running) return;
      if (
        this.systemState === SENSOR_SYSTEM_STATES.DESARMADO ||
        this.systemState === SENSOR_SYSTEM_STATES.ERROR
      ) {
        return;
      }
      this.confirmTransition(
        "DETENER",
        `Fin de pulso de sacudida (${this.shakePulseMs} ms → Detener)`,
        "SENSOR_SACUDIDA"
      );
    }, this.shakePulseMs);
  }

  /**
   * Evalúa un frame de orientación (y estado de reconocimiento de sacudida) aplicando filtro 250 ms.
   */
  updateOrientation(orientationEval, { nowMs, suspendForShake = false } = {}) {
    if (!this.running) {
      return { action: "IDLE", activeSymbol: this.activeSymbol, stabilityProgress: 0 };
    }

    if (
      this.systemState === SENSOR_SYSTEM_STATES.DESARMADO ||
      this.systemState === SENSOR_SYSTEM_STATES.ERROR
    ) {
      return { action: "DISARMED", activeSymbol: this.activeSymbol, stabilityProgress: 0 };
    }

    // Suspender orientación mientras se reconoce una sacudida o dura su pulso temporizado de 500 ms
    if (suspendForShake || this.shakePulseActive) {
      this.pendingSymbol = null;
      return { action: "SHAKE_SUSPENDED", activeSymbol: this.activeSymbol, stabilityProgress: 1 };
    }

    const candidate = orientationEval?.candidateSymbol || "INVALID";

    // Conflictos o datos inválidos -> STOP inmediato
    if (candidate === "CONFLICT" || candidate === "INVALID") {
      this.pendingSymbol = null;
      if (this.activeSymbol !== "DETENER") {
        this.confirmTransition("DETENER", orientationEval?.gestureName || "Conflicto / datos inválidos", "SENSOR_STOP");
      }
      return { action: "SAFETY_STOP", activeSymbol: "DETENER", stabilityProgress: 0 };
    }

    // Requerir paso por neutral antes de reanudar orientación tras sacudida o rearme
    if (this.requireNeutralBeforeMove) {
      if (orientationEval?.isNeutral) {
        this.requireNeutralBeforeMove = false;
      } else {
        return { action: "WAIT_NEUTRAL", activeSymbol: "DETENER", stabilityProgress: 0 };
      }
    }

    // Neutral / Detener confirmado de inmediato para respuesta segura
    if (candidate === "DETENER") {
      this.pendingSymbol = null;
      if (this.activeSymbol !== "DETENER") {
        this.confirmTransition("DETENER", orientationEval?.gestureName || "Neutral (Detener)", "SENSOR_STOP");
      }
      return { action: "NEUTRAL", activeSymbol: "DETENER", stabilityProgress: 0 };
    }

    // Manteniendo el mismo comando activo (sin ráfagas)
    if (candidate === this.activeSymbol) {
      this.pendingSymbol = null;
      return { action: "HOLDING", activeSymbol: this.activeSymbol, stabilityProgress: 1 };
    }

    // Filtro temporal de estabilidad (250 ms)
    if (this.pendingSymbol !== candidate) {
      this.pendingSymbol = candidate;
      this.pendingSinceMs = nowMs;
      return { action: "DEBOUNCING", activeSymbol: this.activeSymbol, stabilityProgress: 0 };
    }

    const elapsed = nowMs - this.pendingSinceMs;
    const progress = Math.min(1, elapsed / Math.max(this.stabilityMs, 1));

    if (elapsed >= this.stabilityMs) {
      this.pendingSymbol = null;
      this.confirmTransition(
        candidate,
        orientationEval?.gestureName || candidate,
        orientationEval?.originTag || "SENSOR_INCLINACION"
      );
      return { action: "CONFIRMED", activeSymbol: this.activeSymbol, stabilityProgress: 1 };
    }

    return { action: "DEBOUNCING", activeSymbol: this.activeSymbol, stabilityProgress: progress };
  }

  async confirmTransition(symbol, gestureName, originTag = "SENSOR_INCLINACION", { forceRepeat = false } = {}) {
    if (!forceRepeat && symbol === this.activeSymbol) return;
    this.activeSymbol = symbol;

    const isRealArmed = !this.localSimulationOnly && this.isArmed();

    if (typeof this.onCommandConfirmed === "function") {
      this.onCommandConfirmed({
        symbol,
        gestureName,
        originTag,
        mode: isRealArmed ? "REAL" : "LOCAL",
        immediate: false,
      });
    }

    if (!isRealArmed) {
      this.lastDispatchedSymbol = symbol;
      this.log("LOCAL", `Simulación -> ${symbol} (${gestureName})`);
      return;
    }

    if (!forceRepeat && symbol === this.lastDispatchedSymbol) return;

    const dispatchEpoch = ++this.commandEpoch;
    this.lastDispatchedSymbol = symbol;
    this.setState(SENSOR_SYSTEM_STATES.ENVIANDO);

    if (typeof this.onDispatchToBackend === "function") {
      try {
        await this.onDispatchToBackend(symbol, {
          priorityStop: symbol === "DETENER",
          originTag,
          epoch: dispatchEpoch,
          reason: gestureName,
        });

        if (dispatchEpoch !== this.commandEpoch) {
          this.log("SEGURIDAD", `Respuesta HTTP tardía descartada para ${symbol}.`);
          return;
        }

        if (this.systemState === SENSOR_SYSTEM_STATES.ENVIANDO) {
          this.setState(SENSOR_SYSTEM_STATES.ARMADO);
        }
      } catch (err) {
        if (dispatchEpoch !== this.commandEpoch) return;
        this.log("ERROR", `Error HTTP enviando ${symbol}: ${err?.message || "Fallo"}`);
        await this.disarm({
          reason: "ERROR_HTTP",
          sendStopIfReachable: false,
          isError: true,
        });
      }
    }
  }

  clearShakePulseTimer() {
    if (this.shakePulseTimer) {
      clearTimeout(this.shakePulseTimer);
      this.shakePulseTimer = null;
    }
    this.shakePulseActive = false;
  }

  resetBuffers() {
    this.pendingSymbol = null;
    this.pendingSinceMs = 0;
  }

  setState(nextState) {
    if (this.systemState === nextState) return;
    this.systemState = nextState;
    if (typeof this.onStateChange === "function") {
      this.onStateChange(nextState);
    }
  }

  log(tag, message) {
    if (typeof this.onLog === "function") {
      this.onLog(tag, message);
    }
  }
}
