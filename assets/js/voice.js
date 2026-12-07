/**
 * @file voice.js
 * @description Controlador visual de la pestaña VOZ IA (Práctica 5.3: Gemini / Groq / Simulador Local).
 * Integra AudioManager (MediaRecorder + Waveform), VoiceAIClient, voice-validator y VoiceCommandController
 * sobre la plataforma unificada (REST RBAC, WSS compartido y unidad activa).
 */

import {
  VOICE_CONFIG,
  VOICE_SYSTEM_STATES,
  VOICE_PHRASE_CATALOG,
} from "./voice-config.js?v=8";
import { AudioManager } from "./audio-manager.js?v=8";
import { VoiceAIClient } from "./ai-client.js?v=8";
import { interpretLocallyForTesting } from "./voice-validator.js?v=10";
import { VoiceCommandController } from "./voice-controller.js?v=10";
import { showErrorBanner, hideErrorBanner } from "./ui.js?v=8";

export class VoiceViewManager {
  constructor({
    getCatalogCommands,
    getInfrastructureStatus,
    onDispatchSymbol,
    onSimulateWsDrop,
  }) {
    this.getCatalogCommands = getCatalogCommands;
    this.getInfrastructureStatus = getInfrastructureStatus;
    this.onDispatchSymbol = onDispatchSymbol;
    this.onSimulateWsDrop = onSimulateWsDrop;

    this.consoleEl = document.getElementById("voice-console");
    this.waveCanvas = document.getElementById("voice-wave-canvas");

    this.aiClient = new VoiceAIClient();
    this.aiAvailable = false;
    this.activeAbort = null;

    this.symbolMap = new Map();
    this.rebuildSymbolMap([]);

    this.audio = new AudioManager({
      canvasEl: this.waveCanvas,
      onTick: (sec) => this.updateRecordTimer(sec),
      onAutoStop: (recorded) => {
        if (recorded) {
          this.appendLog("AUDIO", `Límite de ${VOICE_CONFIG.MAX_DURATION_SEC} s alcanzado. Enviando audio...`, "info");
          this.processRecordedAudio(recorded);
        }
      },
    });

    this.controller = new VoiceCommandController({
      onStateChange: (nextState) => this.updateStateUI(nextState),
      onProposalChange: (proposal, meta) => this.renderProposalCard(proposal, meta),
      onCommandConfirmed: ({ symbol, transcripcion, duracion_ms, mode }) => {
        const entry = this.resolveSymbol(symbol);
        const label = entry ? `${entry.nombre} (#${entry.id})` : symbol;
        this.highlightLegendSymbol(symbol);
        this.updatePipeline(
          "requested",
          `${label} · ${duracion_ms} ms [${mode}]`,
          symbol === "DETENER" ? "danger" : "info"
        );
        if (mode === "LOCAL") {
          this.updatePipeline("http", "Modo LOCAL — pulsa «Habilitar Envío Real»", "neutral");
        } else {
          this.updatePipeline("http", "Enviando POST...", "warning");
        }
        this.appendLog(
          mode === "LOCAL" ? "LOCAL" : "CONFIRMADO",
          `«${transcripcion}» → ${label} (${duracion_ms} ms)`,
          symbol === "DETENER" ? "warn" : "info"
        );
      },
      onDispatchToBackend: async (symbol, meta) => {
        const entry = this.resolveSymbol(symbol);
        if (!entry) {
          throw new Error(`El código «${symbol}» no está soportado por la unidad actual.`);
        }
        try {
          await this.onDispatchSymbol(entry, meta);
          this.updatePipeline("http", `HTTP 200 Aceptado · ${entry.nombre} (#${entry.id})`, "success");
          this.appendLog(
            "REST",
            `POST /api/vehiculos/movimiento → ${entry.nombre} (#${entry.id}) [${meta.originTag}]`,
            "success"
          );
        } catch (err) {
          this.updatePipeline(
            "http",
            `Rechazado (${err?.status || "ERR"}): ${err?.message || "Sin red"}`,
            "danger"
          );
          throw err;
        }
      },
      onLog: (tag, msg) => {
        const tone =
          tag === "ERROR"
            ? "error"
            : tag === "STOP" || tag === "SEGURIDAD" || tag === "RECHAZO"
              ? "warn"
              : tag === "PROPUESTA"
                ? "success"
                : "info";
        this.appendLog(tag, msg, tone);
      },
    });
  }

  init() {
    this.audio.drawIdleWave(false);
    this.updateStateUI(VOICE_SYSTEM_STATES.DESARMADO);
    this.updateAiHealthBadge("checking", "IA: Sin verificar");
    this.renderLegend();
    this.renderProposalCard(null, {});
    this.bindEvents();
    this.appendLog(
      "VOZ_IA",
      "Módulo IA por Voz (5.3) listo en estado DESARMADO y Modo Simulación LOCAL.",
      "info"
    );
    this.refreshAiHealth();
  }

  async refreshAiHealth() {
    const res = await this.aiClient.checkHealth();
    if (res.ok && res.configuredAny) {
      this.aiAvailable = true;
      const providers = res.providers || {};
      const activeKeys = Object.entries(providers)
        .filter(([, v]) => v?.configured)
        .map(([k]) => k);
      const activeList = activeKeys.map((k) => k.toUpperCase()).join("/");
      this.updateAiHealthBadge("online", `IA: ${activeList}`);

      // Si el proveedor seleccionado en el dropdown no está configurado pero otro sí, cambiar automáticamente
      const selectEl = document.getElementById("select-voice-provider");
      if (selectEl && selectEl.value !== "local" && activeKeys.length > 0 && !providers[selectEl.value]?.configured) {
        selectEl.value = activeKeys[0];
        this.appendLog("IA", `Proveedor activo detectado en EC2: ${activeKeys[0].toUpperCase()} (seleccionado automáticamente).`, "info");
      }
      return;
    }
    if (res.ok && !res.configuredAny) {
      this.aiAvailable = false;
      this.updateAiHealthBadge("checking", "IA: Falta clave .env");
      return;
    }
    this.aiAvailable = false;
    this.updateAiHealthBadge("offline", "IA: Servicio auxiliar offline");
  }

  syncCatalog(serverCommands = []) {
    this.rebuildSymbolMap(serverCommands);
    this.renderLegend();
  }

  rebuildSymbolMap(serverCommands) {
    this.symbolMap.clear();
    for (const item of VOICE_PHRASE_CATALOG) {
      this.symbolMap.set(item.symbol, { ...item });
    }

    const matchSymbol = (nombre = "") => {
      const lower = String(nombre).toLowerCase();
      if (lower.includes("avanzar") || lower.includes("adelante")) return "AVANZAR";
      if (lower.includes("retroceder") || lower.includes("atras")) return "RETROCEDER";
      if (lower.includes("cabina") && lower.includes("izq")) return "CABINA_IZQUIERDA";
      if (lower.includes("cabina") && lower.includes("der")) return "CABINA_DERECHA";
      if (lower.includes("girar") && lower.includes("der")) return "GIRAR_DERECHA";
      if (lower.includes("girar") && lower.includes("izq")) return "GIRAR_IZQUIERDA";
      if (lower.includes("bajar")) return "BAJAR_GARRA";
      if (lower.includes("subir")) return "SUBIR_GARRA";
      if (lower.includes("luz")) return "LUZ";
      if (lower.includes("sonido")) return "SONIDO";
      if (lower.includes("velocidad")) return "VELOCIDAD";
      if (lower.includes("detener") || lower.includes("stop") || lower.includes("paro")) return "DETENER";
      return null;
    };

    if (Array.isArray(serverCommands)) {
      for (const cmd of serverCommands) {
        if (cmd.activo === false || cmd.activo === 0) continue;
        const sym = matchSymbol(cmd.nombre);
        const realId = Number(cmd.id_comando ?? cmd.id);
        if (!sym || !realId) continue;
        const base = this.symbolMap.get(sym) || { frases: "Comando autorizado" };
        this.symbolMap.set(sym, { ...base, id: realId, symbol: sym, nombre: String(cmd.nombre) });
      }
    }
  }

  getAllowedSymbols() {
    return Array.from(this.symbolMap.keys());
  }

  resolveSymbol(symbol) {
    return this.symbolMap.get(String(symbol || "").toUpperCase()) || null;
  }

  isArmed() {
    return this.controller.armed;
  }

  handleSharedWsEvent(payload, getCommandNameById) {
    const evento = String(payload?.evento || "EVENTO");
    const nowStr = new Date().toLocaleTimeString("es-MX", { hour12: false });

    if (evento === "CONEXION_ESTABLECIDA") {
      this.updatePipeline("wss", `WSS conectado (${nowStr})`, "success");
      return;
    }

    if (evento === "NUEVO_MOVIMIENTO" || evento === "MOVIMIENTO_DEMO") {
      const cmdId = Number(payload.comando_id ?? payload.datos?.comando_id ?? 0);
      const cmdName =
        typeof getCommandNameById === "function" ? getCommandNameById(cmdId) : `Cmd #${cmdId}`;
      const stopId = this.resolveSymbol("DETENER")?.id;
      const isStop = cmdId === stopId || String(cmdName).toLowerCase().includes("detener");
      this.updatePipeline(
        "wss",
        `${evento}: ${cmdName} (#${cmdId}) · ${nowStr}`,
        isStop ? "danger" : "success"
      );
      this.appendLog(
        "WSS",
        `${evento} | vehiculo_id: ${payload.vehiculo_id ?? "-"} | ${cmdName} (#${cmdId})`,
        "success"
      );
    }
  }

  async handleSafetyDisarm(reason = "CAMBIO_DE_VISTA", { isError = false } = {}) {
    this.abortInFlight();
    this.audio.cancelRecording();
    this.updateRecordTimer(0);
    const infra = this.getInfrastructureStatus();
    if (this.isArmed() || this.controller.currentProposal) {
      await this.controller.disarm({
        reason,
        sendStopIfReachable: infra.apiOnline && navigator.onLine,
        isError,
      });
    }
  }

  abortInFlight() {
    if (this.activeAbort) {
      try {
        this.activeAbort.abort();
      } catch (_) {
        // Ignorar
      }
      this.activeAbort = null;
    }
  }

  getSelectedProvider() {
    return document.getElementById("select-voice-provider")?.value || "gemini";
  }

  async startRecordingFlow() {
    hideErrorBanner();
    this.abortInFlight();

    const provider = this.getSelectedProvider();
    if (provider === "local") {
      showErrorBanner(
        "En «Simulador Local (Sin cuota IA)» escribe una frase en la caja de texto de prueba o selecciona Gemini / Groq para grabar voz real."
      );
      document.getElementById("input-voice-text")?.focus();
      return;
    }

    try {
      const info = await this.audio.startRecording();
      this.controller.beginRecording();
      this.updateRecordTimer(0);
      this.appendLog("AUDIO", `Grabando micrófono (${info.mimeType}, máx. 8 s / 2 MB)...`, "info");
    } catch (err) {
      showErrorBanner(err.message);
      this.appendLog("ERROR", err.message, "error");
      document.getElementById("input-voice-text")?.focus();
    }
  }

  async finishRecordingFlow() {
    if (!this.audio.isRecording) return;
    try {
      const recorded = await this.audio.stopRecording();
      this.updateRecordTimer(recorded?.durationSec || 0);
      if (recorded) {
        await this.processRecordedAudio(recorded);
      }
    } catch (err) {
      showErrorBanner(err.message);
      this.controller.handleInterpretationError(err.message);
    }
  }

  cancelRecordingOrProposal() {
    this.abortInFlight();
    this.audio.cancelRecording();
    this.updateRecordTimer(0);
    this.controller.invalidateProposal("CANCELADO_POR_USUARIO");
    this.appendLog("VOZ_IA", "Grabación o propuesta cancelada por el usuario.", "warn");
  }

  async processRecordedAudio(recorded) {
    const provider = this.getSelectedProvider();
    this.controller.beginInterpreting();
    this.activeAbort = new AbortController();

    this.appendLog(
      "IA",
      `Enviando ${(recorded.sizeBytes / 1024).toFixed(1)} KB (${recorded.durationSec} s) a ${provider.toUpperCase()}...`,
      "info"
    );

    try {
      const resp = await this.aiClient.interpret({
        audioBlob: recorded.blob,
        filename: recorded.filename,
        durationSec: recorded.durationSec,
        provider,
        allowedCodes: this.getAllowedSymbols(),
        externalSignal: this.activeAbort.signal,
      });
      this.activeAbort = null;
      this.updateLatencyLabel(resp.latencia_ms);
      this.controller.receiveProposal(resp, this.getAllowedSymbols(), {
        proveedor: resp.proveedor || provider,
        modelo: resp.modelo || "",
        latencia_ms: resp.latencia_ms,
        modo_entrada: "audio",
      });
    } catch (err) {
      this.activeAbort = null;
      showErrorBanner(err.message);
      this.controller.handleInterpretationError(err.message, { isQuota: Boolean(err?.isQuota) });
    }
  }

  async interpretTextFallbackFlow() {
    hideErrorBanner();
    const inputEl = document.getElementById("input-voice-text");
    const text = inputEl ? inputEl.value.trim() : "";
    if (!text) {
      showErrorBanner("Escribe una instrucción en español (ej. «sube la garra» o «avanza») para interpretarla.");
      return;
    }

    const provider = this.getSelectedProvider();
    this.controller.beginInterpreting();

    if (provider === "local") {
      const t0 = performance.now();
      const localProp = interpretLocallyForTesting(text, this.getAllowedSymbols());
      const lat = Math.max(1, Math.round(performance.now() - t0));
      this.updateLatencyLabel(lat);
      this.controller.receiveProposal(localProp, this.getAllowedSymbols(), {
        proveedor: "simulador-local",
        modelo: "reglas-es-local",
        latencia_ms: lat,
        modo_entrada: "texto-local",
      });
      return;
    }

    this.abortInFlight();
    this.activeAbort = new AbortController();
    this.appendLog("IA", `Enviando texto de prueba a ${provider.toUpperCase()}: «${text}»`, "info");

    try {
      const resp = await this.aiClient.interpret({
        textInput: text,
        provider,
        allowedCodes: this.getAllowedSymbols(),
        externalSignal: this.activeAbort.signal,
      });
      this.activeAbort = null;
      this.updateLatencyLabel(resp.latencia_ms);
      this.controller.receiveProposal(resp, this.getAllowedSymbols(), {
        proveedor: resp.proveedor || provider,
        modelo: resp.modelo || "",
        latencia_ms: resp.latencia_ms,
        modo_entrada: "texto",
      });
    } catch (err) {
      this.activeAbort = null;
      showErrorBanner(err.message);
      this.controller.handleInterpretationError(err.message, { isQuota: Boolean(err?.isQuota) });
    }
  }

  updateAiHealthBadge(level, label) {
    const el = document.getElementById("voice-ai-badge");
    if (!el) return;
    el.className = `status-badge ${level}`;
    el.textContent = label;
  }

  updateLatencyLabel(ms) {
    const el = document.getElementById("voice-latency-val");
    if (el) el.textContent = Number.isFinite(ms) ? `${ms} ms` : "-- ms";
  }

  updateRecordTimer(sec) {
    const el = document.getElementById("voice-rec-timer");
    if (el) el.textContent = `${Number(sec || 0).toFixed(1)} / ${VOICE_CONFIG.MAX_DURATION_SEC}.0 s`;
  }

  updateStateUI(state) {
    const badge = document.getElementById("voice-system-state-badge");
    if (badge) {
      badge.textContent = state;
      badge.className = `cv-state-pill state-${String(state).toLowerCase()}`;
    }

    const btnRec = document.getElementById("btn-voice-record");
    const btnFinish = document.getElementById("btn-voice-finish");
    const btnCancel = document.getElementById("btn-voice-cancel");
    const isRec = state === VOICE_SYSTEM_STATES.GRABANDO;
    const isInterp = state === VOICE_SYSTEM_STATES.INTERPRETANDO;

    if (btnRec) btnRec.disabled = isRec || isInterp;
    if (btnFinish) btnFinish.disabled = !isRec;
    if (btnCancel) btnCancel.disabled = !isRec && !isInterp && !this.controller.currentProposal;

    const btnArm = document.getElementById("btn-voice-toggle-arm");
    if (btnArm) {
      const armed = this.controller.armed;
      btnArm.classList.toggle("armed", armed);
      btnArm.textContent = "";
      const ic = document.createElement("i");
      ic.className = armed ? "bi bi-shield-fill-check" : "bi bi-broadcast-pin";
      const sp = document.createElement("span");
      sp.textContent = armed ? "Desarmar Envío" : "Habilitar Envío Real";
      btnArm.append(ic, sp);
    }
  }

  renderProposalCard(proposal, meta = {}) {
    const transEl = document.getElementById("voice-transcription-text");
    const intentEl = document.getElementById("voice-proposed-command");
    const jsonEl = document.getElementById("voice-json-preview");
    const btnConfirm = document.getElementById("btn-voice-confirm");
    const btnReject = document.getElementById("btn-voice-discard");

    if (!proposal) {
      if (meta?.rejected && meta?.validated) {
        if (transEl) transEl.textContent = meta.validated.transcripcion || "(Silencio / vacío)";
        if (intentEl) {
          intentEl.textContent = `RECHAZADO: ${meta.validated.motivo_rechazo || "No válido"}`;
          intentEl.className = "voice-intent-val text-danger";
        }
        if (jsonEl) {
          jsonEl.textContent = JSON.stringify(meta.validated, null, 2);
        }
      } else if (!meta?.confirmed) {
        if (transEl) transEl.textContent = "Sin transcripción activa...";
        if (intentEl) {
          intentEl.textContent = "En espera de instrucción";
          intentEl.className = "voice-intent-val text-secondary";
        }
        if (jsonEl) jsonEl.textContent = "{\n  \"valido\": false,\n  \"codigo\": null\n}";
      }
      if (btnConfirm) btnConfirm.disabled = true;
      if (btnReject) btnReject.disabled = true;
      return;
    }

    const entry = this.resolveSymbol(proposal.codigo);
    const label = entry ? `${entry.nombre} (#${entry.id})` : proposal.codigo;

    if (transEl) transEl.textContent = `«${proposal.transcripcion}»`;
    if (intentEl) {
      intentEl.textContent = `${label} · Pulso ${proposal.duracion_ms} ms (${proposal.proveedor})`;
      intentEl.className = "voice-intent-val text-info";
    }
    if (jsonEl) {
      jsonEl.textContent = JSON.stringify(
        {
          valido: proposal.valido,
          transcripcion: proposal.transcripcion,
          codigo: proposal.codigo,
          comando_real_id: entry?.id ?? null,
          duracion_ms: proposal.duracion_ms,
          proveedor: proposal.proveedor,
        },
        null,
        2
      );
    }
    if (btnConfirm) btnConfirm.disabled = false;
    if (btnReject) btnReject.disabled = false;
  }

  updatePipeline(stage, text, tone = "neutral") {
    const el = document.getElementById(`voice-pipe-${stage}`);
    if (!el) return;
    el.textContent = text;
    el.className = `cv-pipe-val tone-${tone}`;
  }

  renderLegend() {
    const tbody = document.getElementById("voice-legend-tbody");
    if (!tbody) return;
    tbody.textContent = "";

    const items = Array.from(this.symbolMap.values()).sort((a, b) => a.id - b.id);
    const frag = document.createDocumentFragment();
    for (const item of items) {
      const tr = document.createElement("tr");
      tr.dataset.symbol = item.symbol;

      const tdCmd = document.createElement("td");
      tdCmd.className = "fw-bold";
      tdCmd.textContent = item.nombre;

      const tdSym = document.createElement("td");
      tdSym.className = "font-monospace small text-warning";
      tdSym.textContent = item.symbol;

      const tdPhr = document.createElement("td");
      tdPhr.textContent = item.frases;

      const tdId = document.createElement("td");
      tdId.className = "font-monospace text-info text-center";
      tdId.textContent = `#${item.id}`;

      tr.append(tdCmd, tdSym, tdPhr, tdId);
      frag.appendChild(tr);
    }
    tbody.appendChild(frag);
  }

  highlightLegendSymbol(symbol) {
    document.querySelectorAll("#voice-legend-tbody tr").forEach((tr) => {
      tr.classList.toggle("legend-active", tr.dataset.symbol === symbol);
    });
  }

  appendLog(tag, message, tone = "info") {
    if (!this.consoleEl) return;
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const ts = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

    const line = document.createElement("div");
    line.className = `cv-console-line log-${tone}`;

    const sTime = document.createElement("span");
    sTime.className = "log-time";
    sTime.textContent = `[${ts}]`;

    const sTag = document.createElement("span");
    sTag.className = "log-tag";
    sTag.textContent = `[${tag}]`;

    const sMsg = document.createElement("span");
    sMsg.className = "log-msg";
    sMsg.textContent = String(message);

    line.append(sTime, sTag, sMsg);
    this.consoleEl.prepend(line);

    while (this.consoleEl.children.length > 60) {
      this.consoleEl.removeChild(this.consoleEl.lastElementChild);
    }
  }

  bindEvents() {
    document.getElementById("btn-voice-record")?.addEventListener("click", () => this.startRecordingFlow());
    document.getElementById("btn-voice-finish")?.addEventListener("click", () => this.finishRecordingFlow());
    document.getElementById("btn-voice-cancel")?.addEventListener("click", () => this.cancelRecordingOrProposal());
    document.getElementById("btn-voice-discard")?.addEventListener("click", () => this.cancelRecordingOrProposal());
    document.getElementById("btn-voice-interpret-text")?.addEventListener("click", () => this.interpretTextFallbackFlow());

    document.getElementById("input-voice-text")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        this.interpretTextFallbackFlow();
      }
    });

    document.getElementById("btn-voice-confirm")?.addEventListener("click", async () => {
      hideErrorBanner();
      const res = await this.controller.confirmCurrentProposal();
      if (!res.ok && res.reason) {
        showErrorBanner(res.reason);
      }
    });

    const chkLocal = document.getElementById("chk-voice-local-mode");
    chkLocal?.addEventListener("change", async (e) => {
      const enabled = e.target.checked;
      if (enabled) {
        await this.handleSafetyDisarm("CAMBIO_A_LOCAL", { isError: false });
        this.controller.setLocalSimulationMode(true);
      } else {
        this.controller.setLocalSimulationMode(false);
      }
      this.updateStateUI(this.controller.systemState);
    });

    document.getElementById("btn-voice-toggle-arm")?.addEventListener("click", async () => {
      hideErrorBanner();
      if (this.isArmed()) {
        await this.handleSafetyDisarm("DESARME_MANUAL", { isError: false });
        this.updateStateUI(this.controller.systemState);
        return;
      }

      const infra = this.getInfrastructureStatus();
      const res = this.controller.arm({
        apiReady: infra.apiOnline,
        wsReady: infra.wsOnline,
      });

      if (!res.ok) {
        showErrorBanner(res.reason);
      } else if (chkLocal) {
        chkLocal.checked = false;
      }
      this.updateStateUI(this.controller.systemState);
    });

    document.getElementById("btn-voice-emergency-stop")?.addEventListener("click", () => {
      this.audio.cancelRecording();
      this.controller.triggerDirectStop("BOTON_DETENER_VOZ");
    });

    document.getElementById("btn-voice-check-ai")?.addEventListener("click", () => {
      this.refreshAiHealth();
    });

    // Simuladores de Prueba D (429 cuota, JSON inválido, caída WSS)
    document.getElementById("btn-voice-sim-429")?.addEventListener("click", () => {
      this.controller.handleInterpretationError(
        "Simulación HTTP 429: cuota gratuita agotada. No se activan pagos.",
        { isQuota: true }
      );
      showErrorBanner("Simulación Prueba D (429): cuota gratuita agotada; propuestas invalidadas y desarmado.");
    });

    document.getElementById("btn-voice-sim-bad-json")?.addEventListener("click", () => {
      this.controller.receiveProposal(
        {
          valido: true,
          transcripcion: "avanza rápido",
          codigo: "VOLAR_AL_ESPACIO",
          duracion_ms: 99999,
        },
        this.getAllowedSymbols(),
        { proveedor: "prueba-d-sintetica" }
      );
    });

    document.getElementById("btn-voice-sim-ws-drop")?.addEventListener("click", () => {
      this.appendLog("PRUEBA_D", "Simulando desconexión WSS...", "warn");
      if (typeof this.onSimulateWsDrop === "function") {
        this.onSimulateWsDrop();
      }
    });

    document.getElementById("btn-voice-clear-console")?.addEventListener("click", () => {
      if (this.consoleEl) this.consoleEl.textContent = "";
    });

    // Atajo Escape en vista VOZ IA para STOP directo sin IA
    window.addEventListener("keydown", (e) => {
      const viewVoice = document.getElementById("view-voice");
      if (!viewVoice || viewVoice.classList.contains("d-none")) return;
      if (e.code === "Escape") {
        e.preventDefault();
        this.audio.cancelRecording();
        this.controller.triggerDirectStop("TECLA_ESCAPE");
      }
    });

    document.addEventListener("visibilitychange", async () => {
      if (document.hidden && (this.isArmed() || this.controller.currentProposal || this.audio.isRecording)) {
        await this.handleSafetyDisarm("PAGINA_OCULTA");
      }
    });

    window.addEventListener("beforeunload", () => {
      this.abortInFlight();
      this.audio.cancelRecording();
    });
  }
}
