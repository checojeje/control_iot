/**
 * @file voice-controller.js
 * @description Máquina de estados determinista y arbitraje seguro para Práctica 5.3 (SIN DOM).
 * Estados: DESARMADO | GRABANDO | INTERPRETANDO | PROPUESTA | CONFIRMADO | ERROR.
 * - La IA solo propone; NUNCA ejecuta automáticamente.
 * - Exige confirmación explícita de cada propuesta válida vigente.
 * - STOP directo sin pasar por IA; invalida propuestas ante fallos, 429, WSS caído o pantalla oculta.
 * - Aplica pulso simulado acotado (500-1000 ms) seguido de DETENER y descarta respuestas tardías.
 */

import { VOICE_SYSTEM_STATES } from "./voice-config.js?v=8";
import { validateAIProposal } from "./voice-validator.js?v=10";

export class VoiceCommandController {
  constructor({
    onStateChange = null,
    onProposalChange = null,
    onCommandConfirmed = null,
    onDispatchToBackend = null,
    onLog = null,
  } = {}) {
    this.onStateChange = onStateChange;
    this.onProposalChange = onProposalChange;
    this.onCommandConfirmed = onCommandConfirmed;
    this.onDispatchToBackend = onDispatchToBackend;
    this.onLog = onLog;

    this.systemState = VOICE_SYSTEM_STATES.DESARMADO;
    this.localSimulationOnly = true;
    this.armed = false;

    this.currentProposal = null;
    this.commandEpoch = 0;
    this.pulseTimer = null;
  }

  setLocalSimulationMode(enabled) {
    this.localSimulationOnly = Boolean(enabled);
    if (this.localSimulationOnly) {
      this.armed = false;
      this.invalidateProposal("CAMBIO_A_MODO_LOCAL");
      this.setState(VOICE_SYSTEM_STATES.DESARMADO);
      this.log("MODO", "Modo Simulación LOCAL activado (las confirmaciones no envían POST a AWS).");
    } else {
      this.invalidateProposal("SALIDA_MODO_LOCAL");
      this.setState(VOICE_SYSTEM_STATES.DESARMADO);
      this.log("MODO", "Modo local desactivado. Permanece DESARMADO hasta habilitar envío real.");
    }
  }

  arm({ apiReady, wsReady }) {
    if (!apiReady || !wsReady) {
      return {
        ok: false,
        reason: "API AWS o WebSocket WSS no disponibles. Verifica conectividad antes de habilitar envío real.",
      };
    }
    this.localSimulationOnly = false;
    this.armed = true;
    this.invalidateProposal("ARMADO_INICIAL");
    this.setState(VOICE_SYSTEM_STATES.DESARMADO);
    this.log("SEGURIDAD", "Control por Voz IA ARMADO. Cada propuesta seguirá exigiendo confirmación manual.");
    return { ok: true };
  }

  async disarm({ reason = "DESARME_SEGURIDAD", sendStopIfReachable = true, isError = false } = {}) {
    const wasArmed = this.armed;
    this.clearPulseTimer();
    this.commandEpoch += 1;
    this.armed = false;
    this.invalidateProposal(reason);
    this.setState(isError ? VOICE_SYSTEM_STATES.ERROR : VOICE_SYSTEM_STATES.DESARMADO);
    this.log("SEGURIDAD", `Módulo Voz IA desarmado (${reason}) -> ${this.systemState}.`);

    if (wasArmed && sendStopIfReachable && typeof this.onDispatchToBackend === "function") {
      try {
        await this.onDispatchToBackend("DETENER", {
          priorityStop: true,
          originTag: "VOZ_IA_STOP",
          epoch: this.commandEpoch,
          reason,
        });
      } catch (_) {
        // Sin red no se promete detención física
      }
    }
  }

  beginRecording() {
    this.clearPulseTimer();
    this.invalidateProposal("NUEVA_GRABACION");
    this.setState(VOICE_SYSTEM_STATES.GRABANDO);
  }

  beginInterpreting() {
    this.setState(VOICE_SYSTEM_STATES.INTERPRETANDO);
  }

  /**
   * Recibe la respuesta cruda del servicio auxiliar de IA, la revalida independientemente del modelo
   * y pasa a PROPUESTA si es válida o la rechaza limpiamente sin emitir ningún movimiento.
   */
  receiveProposal(rawResponse, allowedSymbols, meta = {}) {
    const validated = validateAIProposal(rawResponse, allowedSymbols);

    if (!validated.valido) {
      this.currentProposal = null;
      this.emitProposal(null, { rejected: true, validated, ...meta });
      this.setState(VOICE_SYSTEM_STATES.DESARMADO);
      this.log(
        "RECHAZO",
        `Propuesta rechazada sin movimiento: ${validated.motivo_rechazo || "No válida"}`,
      );
      return { ok: false, proposal: validated };
    }

    const proposalRecord = {
      ...validated,
      proveedor: meta.proveedor || "ia",
      modelo: meta.modelo || "",
      latencia_ms: Number(meta.latencia_ms || 0),
      modo_entrada: meta.modo_entrada || "audio",
      proposalEpoch: ++this.commandEpoch,
      createdAt: Date.now(),
    };

    this.currentProposal = proposalRecord;
    this.setState(VOICE_SYSTEM_STATES.PROPUESTA);
    this.emitProposal(proposalRecord, { rejected: false });
    this.log(
      "PROPUESTA",
      `IA propone ${proposalRecord.codigo} (${proposalRecord.duracion_ms} ms) para «${proposalRecord.transcripcion}». Esperando confirmación explícita.`
    );
    return { ok: true, proposal: proposalRecord };
  }

  invalidateProposal(reason = "CANCELADO") {
    if (this.currentProposal) {
      this.currentProposal = null;
      this.emitProposal(null, { cancelled: true, reason });
    }
    if (
      this.systemState === VOICE_SYSTEM_STATES.PROPUESTA ||
      this.systemState === VOICE_SYSTEM_STATES.GRABANDO ||
      this.systemState === VOICE_SYSTEM_STATES.INTERPRETANDO
    ) {
      this.setState(VOICE_SYSTEM_STATES.DESARMADO);
    }
  }

  handleInterpretationError(message, { isQuota = false } = {}) {
    this.invalidateProposal("ERROR_IA");
    this.armed = false;
    this.setState(VOICE_SYSTEM_STATES.ERROR);
    this.log("ERROR", isQuota ? `Cuota agotada (429): ${message}` : message);
  }

  /**
   * Confirmación explícita del usuario para la propuesta vigente.
   * Envía UNA sola orden; si el comando no es DETENER, programa DETENER automático tras duracion_ms (500-1000 ms).
   */
  async confirmCurrentProposal() {
    const prop = this.currentProposal;
    if (!prop || !prop.valido || !prop.codigo) {
      return { ok: false, reason: "No hay ninguna propuesta válida vigente para confirmar." };
    }

    const confirmedEpoch = ++this.commandEpoch;
    const isReal = !this.localSimulationOnly && this.armed;
    this.currentProposal = null;
    this.clearPulseTimer();
    this.setState(VOICE_SYSTEM_STATES.CONFIRMADO);
    this.emitProposal(null, { confirmed: true, proposal: prop });

    if (typeof this.onCommandConfirmed === "function") {
      this.onCommandConfirmed({
        symbol: prop.codigo,
        transcripcion: prop.transcripcion,
        duracion_ms: prop.duracion_ms,
        mode: isReal ? "REAL" : "LOCAL",
      });
    }

    if (!isReal) {
      this.log(
        "LOCAL",
        `Confirmación LOCAL -> ${prop.codigo} (${prop.duracion_ms} ms) · «${prop.transcripcion}»`
      );
      if (prop.codigo !== "DETENER") {
        this.pulseTimer = setTimeout(() => {
          this.pulseTimer = null;
          if (confirmedEpoch !== this.commandEpoch) return;
          this.log("LOCAL", `Fin de pulso simulado (${prop.duracion_ms} ms) → DETENER local.`);
          this.setState(VOICE_SYSTEM_STATES.DESARMADO);
        }, prop.duracion_ms);
      } else {
        this.setState(VOICE_SYSTEM_STATES.DESARMADO);
      }
      return { ok: true, mode: "LOCAL", proposal: prop };
    }

    if (typeof this.onDispatchToBackend === "function") {
      try {
        await this.onDispatchToBackend(prop.codigo, {
          priorityStop: prop.codigo === "DETENER",
          originTag: prop.codigo === "DETENER" ? "VOZ_IA_STOP" : "VOZ_IA",
          epoch: confirmedEpoch,
          reason: prop.transcripcion,
        });

        if (confirmedEpoch !== this.commandEpoch) {
          this.log("SEGURIDAD", `Respuesta HTTP tardía descartada para ${prop.codigo}.`);
          return { ok: false, reason: "Respuesta tardía descartada tras STOP." };
        }

        // Pulso simulado acotado (500-1000 ms) seguido de DETENER
        if (prop.codigo !== "DETENER") {
          this.pulseTimer = setTimeout(async () => {
            this.pulseTimer = null;
            if (confirmedEpoch !== this.commandEpoch || !this.armed) return;
            try {
              await this.onDispatchToBackend("DETENER", {
                priorityStop: true,
                originTag: "VOZ_IA",
                epoch: confirmedEpoch,
                reason: `Fin de pulso (${prop.duracion_ms} ms)`,
              });
            } catch (_) {
              // Ignorar si red cayó durante el pulso
            }
            if (confirmedEpoch === this.commandEpoch) {
              this.setState(VOICE_SYSTEM_STATES.DESARMADO);
            }
          }, prop.duracion_ms);
        } else {
          this.setState(VOICE_SYSTEM_STATES.DESARMADO);
        }

        return { ok: true, mode: "REAL", proposal: prop };
      } catch (err) {
        if (confirmedEpoch !== this.commandEpoch) return { ok: false, reason: "Descartado" };
        await this.disarm({
          reason: `ERROR_HTTP_${err?.status || "NET"}`,
          sendStopIfReachable: false,
          isError: true,
        });
        return { ok: false, reason: err?.message || "Error HTTP" };
      }
    }

    return { ok: true, mode: "LOCAL", proposal: prop };
  }

  /**
   * Paro prioritario DIRECTO sin pasar por IA.
   */
  async triggerDirectStop(reason = "STOP_DIRECTO_VOZ") {
    this.clearPulseTimer();
    this.commandEpoch += 1;
    const stopEpoch = this.commandEpoch;
    this.invalidateProposal(reason);

    const canSend = !this.localSimulationOnly && this.armed;
    if (typeof this.onCommandConfirmed === "function") {
      this.onCommandConfirmed({
        symbol: "DETENER",
        transcripcion: `Paro directo (${reason})`,
        duracion_ms: 500,
        mode: canSend ? "REAL" : "LOCAL",
        immediate: true,
      });
    }

    if (canSend && typeof this.onDispatchToBackend === "function") {
      this.log("STOP", `DETENER directo enviado sin IA (${reason}).`);
      try {
        await this.onDispatchToBackend("DETENER", {
          priorityStop: true,
          originTag: "VOZ_IA_STOP",
          epoch: stopEpoch,
          reason,
        });
      } catch (err) {
        this.armed = false;
        this.setState(VOICE_SYSTEM_STATES.ERROR);
        this.log("ERROR", `Fallo al enviar STOP directo: ${err?.message || "Sin red"}`);
        return;
      }
    } else {
      this.log("STOP", `DETENER directo aplicado localmente (${reason}).`);
    }
    this.setState(VOICE_SYSTEM_STATES.DESARMADO);
  }

  clearPulseTimer() {
    if (this.pulseTimer) {
      clearTimeout(this.pulseTimer);
      this.pulseTimer = null;
    }
  }

  setState(nextState) {
    if (this.systemState === nextState) return;
    this.systemState = nextState;
    if (typeof this.onStateChange === "function") {
      this.onStateChange(nextState);
    }
  }

  emitProposal(proposal, meta = {}) {
    if (typeof this.onProposalChange === "function") {
      this.onProposalChange(proposal, meta);
    }
  }

  log(tag, message) {
    if (typeof this.onLog === "function") {
      this.onLog(tag, message);
    }
  }
}
