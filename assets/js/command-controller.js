/**
 * @file command-controller.js
 * @description Máquina de estados determinista, filtro temporal (250 ms estabilidad / 200 ms pérdida),
 * arbitraje de un solo movimiento activo y parada prioritaria SIN dependencia de DOM.
 */

import { SYSTEM_STATES } from "./vision-config.js?v=8";

export class CommandController {
  constructor({
    stabilityMs = 250,
    lossTimeoutMs = 200,
    onStateChange = null,
    onCommandConfirmed = null,
    onDispatchToBackend = null,
    onLog = null,
  } = {}) {
    this.stabilityMs = stabilityMs;
    this.lossTimeoutMs = lossTimeoutMs;

    this.onStateChange = onStateChange;
    this.onCommandConfirmed = onCommandConfirmed;
    this.onDispatchToBackend = onDispatchToBackend;
    this.onLog = onLog;

    this.systemState = SYSTEM_STATES.DESARMADO;
    this.localSimulationOnly = true;
    this.running = false;

    this.pendingSymbol = null;
    this.pendingSinceMs = 0;
    this.lossSinceMs = null;

    this.activeSymbol = "DETENER";
    this.lastDispatchedSymbol = null;
    this.commandEpoch = 0;
  }

  updateTimings({ stabilityMs, lossTimeoutMs } = {}) {
    if (Number.isFinite(stabilityMs) && stabilityMs >= 50) {
      this.stabilityMs = Number(stabilityMs);
    }
    if (Number.isFinite(lossTimeoutMs) && lossTimeoutMs >= 50) {
      this.lossTimeoutMs = Number(lossTimeoutMs);
    }
  }

  start({ localMode = true } = {}) {
    this.running = true;
    this.localSimulationOnly = Boolean(localMode);
    this.resetTemporalBuffers();
    this.setState(this.localSimulationOnly ? SYSTEM_STATES.LOCAL : SYSTEM_STATES.DESARMADO);
    this.log("CV", `Controlador CV iniciado en estado ${this.systemState}`);
  }

  stop(reason = "DETENCION_CONTROLADOR") {
    this.running = false;
    this.resetTemporalBuffers();
    this.setState(SYSTEM_STATES.DESARMADO);
    this.log("CV", `Controlador CV detenido (${reason})`);
  }

  setLocalSimulationMode(enabled) {
    this.localSimulationOnly = Boolean(enabled);
    if (this.localSimulationOnly) {
      this.resetTemporalBuffers();
      this.setState(this.running ? SYSTEM_STATES.LOCAL : SYSTEM_STATES.DESARMADO);
      this.log("MODO", "Simulación LOCAL activada (sin envíos HTTP a AWS).");
    } else if (this.systemState === SYSTEM_STATES.LOCAL) {
      this.setState(SYSTEM_STATES.DESARMADO);
      this.log("MODO", "Modo local desactivado. Permanece DESARMADO hasta armarlo manualmente.");
    }
  }

  arm({ cameraReady, apiReady, wsReady }) {
    if (!cameraReady) {
      return { ok: false, reason: "Inicia la cámara antes de habilitar el envío real por gestos." };
    }
    if (!apiReady || !wsReady) {
      return {
        ok: false,
        reason: "No se puede habilitar envío real mientras la API AWS o el WebSocket WSS estén desconectados.",
      };
    }

    this.localSimulationOnly = false;
    this.running = true;
    this.resetTemporalBuffers();
    this.lastDispatchedSymbol = "DETENER";
    this.activeSymbol = "DETENER";
    this.setState(SYSTEM_STATES.ARMADO);
    this.log("SEGURIDAD", "Visión CV ARMADA. Envío real hacia AWS habilitado por transición estable.");
    return { ok: true };
  }

  async disarm({ reason = "DESARME_MANUAL", sendStopIfReachable = true, isError = false } = {}) {
    const wasArmed =
      this.systemState === SYSTEM_STATES.ARMADO || this.systemState === SYSTEM_STATES.ENVIANDO;

    this.commandEpoch += 1;
    this.resetTemporalBuffers();
    this.activeSymbol = "DETENER";

    const nextState = isError
      ? SYSTEM_STATES.ERROR
      : this.localSimulationOnly && this.running
        ? SYSTEM_STATES.LOCAL
        : SYSTEM_STATES.DESARMADO;

    this.setState(nextState);
    this.log("SEGURIDAD", `Visión CV desarmada (${reason}) -> ${nextState}.`);

    if (wasArmed && sendStopIfReachable && typeof this.onDispatchToBackend === "function") {
      this.lastDispatchedSymbol = "DETENER";
      try {
        await this.onDispatchToBackend("DETENER", {
          priorityStop: true,
          epoch: this.commandEpoch,
          reason,
        });
      } catch (_) {
        // Sin red no se promete detención física
      }
    }
  }

  async triggerEmergencyStop(reason = "PARO_PRIORITARIO", { disarmAfter = false } = {}) {
    this.commandEpoch += 1;
    const epochAtStop = this.commandEpoch;
    this.resetTemporalBuffers();
    this.activeSymbol = "DETENER";

    const canSendToBackend =
      !this.localSimulationOnly &&
      (this.systemState === SYSTEM_STATES.ARMADO || this.systemState === SYSTEM_STATES.ENVIANDO);

    if (typeof this.onCommandConfirmed === "function") {
      this.onCommandConfirmed({
        symbol: "DETENER",
        gestureName: `DETENER (${reason})`,
        mode: canSendToBackend ? "REAL" : "LOCAL",
        immediate: true,
      });
    }

    if (disarmAfter) {
      this.setState(SYSTEM_STATES.DESARMADO);
    }

    if (canSendToBackend && typeof this.onDispatchToBackend === "function") {
      this.lastDispatchedSymbol = "DETENER";
      this.log("STOP", `DETENER prioritario despachado (${reason}).`);
      try {
        await this.onDispatchToBackend("DETENER", {
          priorityStop: true,
          epoch: epochAtStop,
          reason,
        });
      } catch (err) {
        this.setState(SYSTEM_STATES.ERROR);
        this.log("ERROR", `Fallo al despachar STOP remoto: ${err?.message || "Sin red"}`);
      }
    } else {
      this.lastDispatchedSymbol = "DETENER";
      this.log("STOP", `DETENER aplicado localmente (${reason}).`);
    }
  }

  update(gestureResult, nowMs) {
    if (!this.running) {
      return { action: "IDLE", activeSymbol: this.activeSymbol, stabilityProgress: 0 };
    }

    if (this.systemState === SYSTEM_STATES.DESARMADO || this.systemState === SYSTEM_STATES.ERROR) {
      return { action: "DISARMED", activeSymbol: this.activeSymbol, stabilityProgress: 0 };
    }

    const candidate = gestureResult?.candidateSymbol || "NO_HANDS";

    if (gestureResult?.immediateStop) {
      this.pendingSymbol = null;
      this.lossSinceMs = null;
      if (this.activeSymbol !== "DETENER" || this.lastDispatchedSymbol !== "DETENER") {
        this.triggerEmergencyStop("AMBOS_PUNOS");
      }
      return { action: "IMMEDIATE_STOP", activeSymbol: "DETENER", stabilityProgress: 1 };
    }

    if (candidate === "NO_HANDS" || candidate === "AMBIGUOUS" || candidate === "CONFLICT") {
      this.pendingSymbol = null;
      if (this.lossSinceMs === null) {
        this.lossSinceMs = nowMs;
      }

      const elapsedLoss = nowMs - this.lossSinceMs;
      if (elapsedLoss >= this.lossTimeoutMs) {
        if (this.activeSymbol !== "DETENER") {
          this.confirmTransition("DETENER", `Seguridad: ${gestureResult.gestureName}`);
        }
        return { action: "LOSS_STOP", activeSymbol: "DETENER", stabilityProgress: 1 };
      }

      return {
        action: "LOSS_PENDING",
        activeSymbol: this.activeSymbol,
        stabilityProgress: Math.min(1, elapsedLoss / Math.max(this.lossTimeoutMs, 1)),
      };
    }

    this.lossSinceMs = null;

    if (candidate === this.activeSymbol) {
      this.pendingSymbol = null;
      return { action: "HOLDING", activeSymbol: this.activeSymbol, stabilityProgress: 1 };
    }

    if (this.pendingSymbol !== candidate) {
      this.pendingSymbol = candidate;
      this.pendingSinceMs = nowMs;
      return { action: "DEBOUNCING", activeSymbol: this.activeSymbol, stabilityProgress: 0 };
    }

    const elapsedStable = nowMs - this.pendingSinceMs;
    const progress = Math.min(1, elapsedStable / Math.max(this.stabilityMs, 1));

    if (elapsedStable >= this.stabilityMs) {
      this.pendingSymbol = null;
      this.confirmTransition(candidate, gestureResult.gestureName);
      return { action: "CONFIRMED", activeSymbol: this.activeSymbol, stabilityProgress: 1 };
    }

    return { action: "DEBOUNCING", activeSymbol: this.activeSymbol, stabilityProgress: progress };
  }

  async confirmTransition(symbol, gestureName) {
    if (symbol === this.activeSymbol) return;
    this.activeSymbol = symbol;

    const isRealArmed =
      !this.localSimulationOnly &&
      (this.systemState === SYSTEM_STATES.ARMADO || this.systemState === SYSTEM_STATES.ENVIANDO);

    if (typeof this.onCommandConfirmed === "function") {
      this.onCommandConfirmed({
        symbol,
        gestureName,
        mode: isRealArmed ? "REAL" : "LOCAL",
        immediate: false,
      });
    }

    if (!isRealArmed) {
      this.lastDispatchedSymbol = symbol;
      this.log("LOCAL", `Simulación -> ${symbol} (${gestureName})`);
      return;
    }

    if (symbol === this.lastDispatchedSymbol) return;

    const dispatchEpoch = ++this.commandEpoch;
    this.lastDispatchedSymbol = symbol;
    this.setState(SYSTEM_STATES.ENVIANDO);

    if (typeof this.onDispatchToBackend === "function") {
      try {
        await this.onDispatchToBackend(symbol, {
          priorityStop: symbol === "DETENER",
          epoch: dispatchEpoch,
          reason: gestureName,
        });

        if (dispatchEpoch !== this.commandEpoch) {
          this.log("SEGURIDAD", `Respuesta HTTP tardía descartada para ${symbol}.`);
          return;
        }

        if (this.systemState === SYSTEM_STATES.ENVIANDO) {
          this.setState(SYSTEM_STATES.ARMADO);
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

  resetTemporalBuffers() {
    this.pendingSymbol = null;
    this.pendingSinceMs = 0;
    this.lossSinceMs = null;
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
