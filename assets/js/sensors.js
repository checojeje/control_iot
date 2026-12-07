/**
 * @file sensors.js
 * @description Controlador visual de la vista SENSORES (Práctica 5.2: Giroscopio y Acelerómetro).
 * Integra SensorManager, orientation-engine, shake-engine y SensorCommandController con la
 * plataforma unificada (REST RBAC, WSS compartido y unidad física activa).
 */

import {
  SENSOR_DEFAULTS,
  SENSOR_SYSTEM_STATES,
  SENSOR_GESTURE_CATALOG,
} from "./sensor-config.js?v=8";
import { SensorManager } from "./sensor-manager.js?v=8";
import { evaluateOrientationGesture } from "./orientation-engine.js?v=8";
import {
  createShakeDetectorState,
  stepShakeDetector,
  projectToWorldVertical,
} from "./shake-engine.js?v=8";
import { SensorCommandController } from "./sensor-controller.js?v=8";
import { showErrorBanner, hideErrorBanner } from "./ui.js?v=8";

export class SensorViewManager {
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

    this.consoleEl = document.getElementById("sen-console");
    this.config = { ...SENSOR_DEFAULTS };
    this.calibration = { alpha: 0, beta: 0, gamma: 0, calibratedAt: null };
    this.shakeState = createShakeDetectorState();
    this.lastOrientationEval = null;
    this.lastSample = null;
    this.staleWatchdogTimer = null;

    this.symbolMap = new Map();
    this.rebuildSymbolMap([]);

    this.sensorManager = new SensorManager({
      onSample: (sample) => this.handleSensorSample(sample),
      onStatusChange: ({ level, label }) => this.updateSensorBadge(level, label),
      onLog: (tag, msg) => this.appendLog(tag, msg, "info"),
    });

    this.controller = new SensorCommandController({
      stabilityMs: this.config.stabilityMs,
      shakePulseMs: this.config.shakePulseMs,
      onStateChange: (nextState) => this.updateStateBadge(nextState),
      onCommandConfirmed: ({ symbol, gestureName, originTag, mode }) => {
        const entry = this.resolveSymbol(symbol);
        const label = entry ? `${entry.nombre} (#${entry.id})` : symbol;
        this.highlightLegendSymbol(symbol);
        this.updatePipeline(
          "requested",
          `${label} [${mode}]`,
          symbol === "DETENER" ? "danger" : "info"
        );
        if (mode === "LOCAL") {
          this.updatePipeline(
            "http",
            "Modo LOCAL — mantén presionado «HABILITAR»",
            "neutral"
          );
        } else {
          this.updatePipeline("http", "Enviando POST...", "warning");
        }
        this.appendLog(
          mode === "LOCAL" ? "LOCAL" : "SOLICITUD",
          `${gestureName} → ${label} (${originTag})`,
          symbol === "DETENER" ? "warn" : "info"
        );
      },
      onDispatchToBackend: async (symbol, meta) => {
        const entry = this.resolveSymbol(symbol);
        if (!entry) {
          throw new Error(`El comando «${symbol}» no está soportado por la unidad actual.`);
        }
        try {
          await this.onDispatchSymbol(entry, meta);
          this.updatePipeline(
            "http",
            `HTTP 200 Aceptado · ${entry.nombre} (#${entry.id})`,
            "success"
          );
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
            : tag === "STOP" || tag === "SEGURIDAD"
              ? "warn"
              : "info";
        this.appendLog(tag, msg, tone);
      },
    });
  }

  init() {
    this.updateStateBadge(SENSOR_SYSTEM_STATES.DESARMADO);
    this.updateSensorBadge("offline", "Inactivos");
    this.renderLegend();
    this.renderAuxiliaryButtons();
    this.bindEvents();
    this.appendLog(
      "SENSORES",
      "Módulo Electrónica Sensorial (5.2) listo en estado DESARMADO y modo simulación LOCAL.",
      "info"
    );
  }

  syncCatalog(serverCommands = []) {
    this.rebuildSymbolMap(serverCommands);
    this.renderLegend();
    this.renderAuxiliaryButtons();
  }

  rebuildSymbolMap(serverCommands) {
    this.symbolMap.clear();
    for (const item of SENSOR_GESTURE_CATALOG) {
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
        const base = this.symbolMap.get(sym) || { fuente: "Catálogo", gesto: "Comando" };
        this.symbolMap.set(sym, { ...base, id: realId, symbol: sym, nombre: String(cmd.nombre) });
      }
    }
  }

  resolveSymbol(symbol) {
    return this.symbolMap.get(String(symbol || "").toUpperCase()) || null;
  }

  isArmed() {
    return this.controller.isArmed();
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
    const infra = this.getInfrastructureStatus();
    if (this.isArmed() || this.controller.holdEnabled) {
      await this.controller.disarm({
        reason,
        sendStopIfReachable: infra.apiOnline && navigator.onLine,
        isError,
      });
    }
    this.setHoldButtonVisual(false);
  }

  async activateRealSensors() {
    hideErrorBanner();
    const btnStart = document.getElementById("btn-sen-start");
    const btnStop = document.getElementById("btn-sen-stop");

    try {
      await this.sensorManager.startRealSensors();
      if (btnStart) btnStart.disabled = true;
      if (btnStop) btnStop.disabled = false;

      const chkLocal = document.getElementById("chk-sen-local-mode");
      this.controller.start({ localMode: chkLocal ? chkLocal.checked : true });
      this.startStaleWatchdog();
      this.updateSimBanner(false);

      // Si en 2.2 segundos no llega ninguna lectura de orientación (ej. PC de escritorio), avisar claramente
      setTimeout(() => {
        if (this.sensorManager.active && !this.sensorManager.simulatorMode && !this.sensorManager.hasOrientationData) {
          this.appendLog(
            "AVISO",
            "Sin lecturas de giroscopio (equipo de escritorio o sensor bloqueado). Puedes probar con el Simulador Local.",
            "warn"
          );
          this.updateSensorBadge("checking", "Sin lecturas (PC)");
        }
      }, 2200);
    } catch (err) {
      showErrorBanner(err.message);
      this.appendLog("ERROR", err.message, "error");
    }
  }

  activateDesktopSimulator() {
    hideErrorBanner();
    this.sensorManager.startDesktopSimulator();
    const btnStart = document.getElementById("btn-sen-start");
    const btnStop = document.getElementById("btn-sen-stop");
    const chkLocal = document.getElementById("chk-sen-local-mode");

    if (btnStart) btnStart.disabled = false;
    if (btnStop) btnStop.disabled = false;
    if (chkLocal) chkLocal.checked = true;

    this.controller.start({ localMode: true });
    this.controller.setLocalSimulationMode(true);
    this.startStaleWatchdog();
    this.updateSimBanner(true);

    // Emitir lectura neutral inicial
    this.sensorManager.injectSimulatedSample({ alpha: 0, beta: 0, gamma: 0 });
  }

  async deactivateSensors(reason = "SENSORES_DESACTIVADOS") {
    this.stopStaleWatchdog();
    this.sensorManager.stop();
    this.shakeState = createShakeDetectorState();
    this.lastOrientationEval = null;
    this.lastSample = null;
    this.updateSimBanner(false);

    const btnStart = document.getElementById("btn-sen-start");
    const btnStop = document.getElementById("btn-sen-stop");
    if (btnStart) btnStart.disabled = false;
    if (btnStop) btnStop.disabled = true;

    const infra = this.getInfrastructureStatus();
    await this.controller.disarm({
      reason,
      sendStopIfReachable: infra.apiOnline && navigator.onLine,
      isError: false,
    });
    this.controller.stop(reason);
    this.setHoldButtonVisual(false);
    this.resetReadoutsUI();
  }

  calibrateNeutral() {
    if (!this.sensorManager.active) {
      showErrorBanner("Activa primero los sensores (o el Simulador Local) antes de calibrar neutral.");
      return;
    }
    const cal = this.sensorManager.captureNeutralCalibration();
    if (!cal) {
      showErrorBanner("Aún no se reciben lecturas válidas de orientación (beta/gamma).");
      return;
    }
    this.calibration = cal;
    const calEl = document.getElementById("sen-calibration-text");
    if (calEl) {
      calEl.textContent = `α:${cal.alpha.toFixed(0)}° β:${cal.beta.toFixed(0)}° γ:${cal.gamma.toFixed(0)}° (${cal.calibratedAt})`;
    }
    hideErrorBanner();
    this.appendLog(
      "CALIBRACION",
      `Neutral guardado -> α:${cal.alpha.toFixed(1)}°, β:${cal.beta.toFixed(1)}°, γ:${cal.gamma.toFixed(1)}°`,
      "success"
    );
  }

  startStaleWatchdog() {
    this.stopStaleWatchdog();
    this.staleWatchdogTimer = setInterval(async () => {
      if (!this.sensorManager.active) return;
      const nowMs = performance.now();
      if (this.sensorManager.isDataStale(nowMs, this.config.staleTimeoutMs)) {
        if (this.isArmed()) {
          this.appendLog(
            "SEGURIDAD",
            `Lecturas de sensor obsoletas (> ${this.config.staleTimeoutMs} ms). Desarmando y solicitando STOP.`,
            "warn"
          );
          await this.handleSafetyDisarm("DATOS_SENSOR_OBSOLETOS", { isError: true });
        }
      }
    }, 180);
  }

  stopStaleWatchdog() {
    if (this.staleWatchdogTimer) {
      clearInterval(this.staleWatchdogTimer);
      this.staleWatchdogTimer = null;
    }
  }

  handleSensorSample(sample) {
    this.lastSample = sample;

    // 1. Evaluar detector de sacudidas verticales (Z mundo)
    const shakeRes = stepShakeDetector(this.shakeState, sample, this.config);
    this.shakeState = shakeRes.nextState;

    if (shakeRes.detectedEvent) {
      this.controller.handleConfirmedShake(shakeRes.detectedEvent);
    }

    // 2. Evaluar orientación relativa (alpha, beta, gamma)
    const oriEval = evaluateOrientationGesture(
      sample.orientation,
      this.calibration,
      this.config,
      this.controller.activeSymbol
    );
    this.lastOrientationEval = oriEval;

    // 3. Actualizar máquina de estados temporal
    const step = this.controller.updateOrientation(oriEval, {
      nowMs: sample.timestampMs,
      suspendForShake: shakeRes.isRecognizing || shakeRes.isLockedOut,
    });

    // 4. Actualizar gráficos de teléfono, brújula, nivel y lecturas numéricas
    const worldZ =
      shakeRes.worldZ !== null
        ? shakeRes.worldZ
        : projectToWorldVertical(sample.linearAcc, sample.orientation, {
            invertShakeZ: Boolean(this.config.invertShakeZ),
          });

    this.renderLiveTelemetry(sample, oriEval, step, worldZ, shakeRes);
  }

  renderLiveTelemetry(sample, oriEval, step, worldZ, shakeRes) {
    const fmt = (v, unit = "") => (Number.isFinite(v) ? `${v.toFixed(1)}${unit}` : "--");

    const elAlpha = document.getElementById("sen-val-alpha");
    const elBeta = document.getElementById("sen-val-beta");
    const elGamma = document.getElementById("sen-val-gamma");
    const elAx = document.getElementById("sen-val-ax");
    const elAy = document.getElementById("sen-val-ay");
    const elAz = document.getElementById("sen-val-az");
    const elWz = document.getElementById("sen-val-wz");
    const elSrc = document.getElementById("sen-acc-source");
    const elGesture = document.getElementById("sen-live-gesture");
    const elNeutralBadge = document.getElementById("sen-neutral-pill");
    const elBar = document.getElementById("sen-stability-bar");

    if (elAlpha) elAlpha.textContent = fmt(oriEval.relative?.relAlpha, "°");
    if (elBeta) elBeta.textContent = fmt(oriEval.relative?.relBeta, "°");
    if (elGamma) elGamma.textContent = fmt(oriEval.relative?.relGamma, "°");
    if (elAx) elAx.textContent = fmt(sample.linearAcc?.x, "");
    if (elAy) elAy.textContent = fmt(sample.linearAcc?.y, "");
    if (elAz) elAz.textContent = fmt(sample.linearAcc?.z, "");
    if (elWz) elWz.textContent = worldZ !== null ? `${worldZ >= 0 ? "+" : ""}${worldZ.toFixed(1)} m/s²` : "No fiable";
    if (elSrc) elSrc.textContent = sample.accelerationSource || "--";

    if (elGesture) {
      if (shakeRes.isRecognizing) {
        elGesture.textContent = "Analizando sacudida vertical...";
      } else if (this.controller.shakePulseActive) {
        elGesture.textContent = `Pulso pala activo (${this.controller.activeSymbol})`;
      } else {
        elGesture.textContent = oriEval.gestureName || "En espera";
      }
    }

    if (elNeutralBadge) {
      elNeutralBadge.textContent = oriEval.isNeutral ? "NEUTRAL OK" : "INCLINADO";
      elNeutralBadge.className = oriEval.isNeutral
        ? "sen-neutral-pill is-neutral"
        : "sen-neutral-pill is-tilted";
    }

    if (elBar) {
      elBar.style.width = `${Math.round((step?.stabilityProgress || 0) * 100)}%`;
    }

    // Actualizar modelo visual 3D del teléfono
    const phoneEl = document.getElementById("sen-phone-3d");
    if (phoneEl && oriEval.relative?.valid) {
      const rx = Math.max(-45, Math.min(45, -oriEval.relative.relBeta));
      const ry = Math.max(-45, Math.min(45, oriEval.relative.relGamma));
      const rz = Math.max(-60, Math.min(60, -oriEval.relative.relAlpha * 0.5));
      phoneEl.style.transform = `perspective(420px) rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz}deg)`;
    }

    // Actualizar aguja de brújula relativa (alpha)
    const compassNeedle = document.getElementById("sen-compass-needle");
    if (compassNeedle && oriEval.relative?.valid) {
      compassNeedle.style.transform = `translate(-50%, -100%) rotate(${-oriEval.relative.relAlpha}deg)`;
    }

    // Actualizar burbuja del nivel 2D (gamma X / beta Y)
    const bubbleEl = document.getElementById("sen-tilt-bubble");
    if (bubbleEl && oriEval.relative?.valid) {
      const clampedX = Math.max(-36, Math.min(36, oriEval.relative.relGamma));
      const clampedY = Math.max(-36, Math.min(36, oriEval.relative.relBeta));
      const px = 50 + (clampedX / 36) * 42;
      const py = 50 + (clampedY / 36) * 42;
      bubbleEl.style.left = `${px}%`;
      bubbleEl.style.top = `${py}%`;
      bubbleEl.classList.toggle("in-neutral", Boolean(oriEval.isNeutral));
    }
  }

  resetReadoutsUI() {
    ["sen-val-alpha", "sen-val-beta", "sen-val-gamma", "sen-val-ax", "sen-val-ay", "sen-val-az"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.textContent = "--";
    });
    const elWz = document.getElementById("sen-val-wz");
    if (elWz) elWz.textContent = "--";
    const elG = document.getElementById("sen-live-gesture");
    if (elG) elG.textContent = "Sensores inactivos";
    const elBar = document.getElementById("sen-stability-bar");
    if (elBar) elBar.style.width = "0%";
    const phoneEl = document.getElementById("sen-phone-3d");
    if (phoneEl) phoneEl.style.transform = "perspective(420px) rotateX(0deg) rotateY(0deg) rotateZ(0deg)";
    const bubbleEl = document.getElementById("sen-tilt-bubble");
    if (bubbleEl) {
      bubbleEl.style.left = "50%";
      bubbleEl.style.top = "50%";
    }
  }

  updateSimBanner(visible) {
    const banner = document.getElementById("sen-sim-banner");
    if (banner) banner.classList.toggle("d-none", !visible);
  }

  updateSensorBadge(level, label) {
    const el = document.getElementById("sen-status-badge");
    if (!el) return;
    el.className = `status-badge ${level}`;
    el.textContent = `Sensores: ${label}`;
  }

  updateStateBadge(state) {
    const el = document.getElementById("sen-system-state-badge");
    if (el) {
      el.textContent = state;
      el.className = `cv-state-pill state-${String(state).toLowerCase()}`;
    }
  }

  setHoldButtonVisual(active) {
    const btn = document.getElementById("btn-sen-hold-arm");
    if (!btn) return;
    btn.classList.toggle("holding", Boolean(active));
    btn.setAttribute("aria-pressed", String(Boolean(active)));
  }

  updatePipeline(stage, text, tone = "neutral") {
    const el = document.getElementById(`sen-pipe-${stage}`);
    if (!el) return;
    el.textContent = text;
    el.className = `cv-pipe-val tone-${tone}`;
  }

  renderLegend() {
    const tbody = document.getElementById("sen-legend-tbody");
    if (!tbody) return;
    tbody.textContent = "";

    const items = Array.from(this.symbolMap.values()).sort((a, b) => a.id - b.id);
    const frag = document.createDocumentFragment();
    for (const item of items) {
      const tr = document.createElement("tr");
      tr.dataset.symbol = item.symbol;

      const tdSrc = document.createElement("td");
      const tag = document.createElement("span");
      tag.className = item.fuente.includes("Sacudida")
        ? "cv-hand-tag hand-right"
        : item.fuente.includes("STOP")
          ? "cv-hand-tag hand-both"
          : "cv-hand-tag hand-left";
      tag.textContent = item.fuente;
      tdSrc.appendChild(tag);

      const tdGesture = document.createElement("td");
      tdGesture.textContent = item.gesto;

      const tdCmd = document.createElement("td");
      tdCmd.className = "fw-bold";
      tdCmd.textContent = item.nombre;

      const tdId = document.createElement("td");
      tdId.className = "font-monospace text-info text-center";
      tdId.textContent = `#${item.id}`;

      tr.append(tdSrc, tdGesture, tdCmd, tdId);
      frag.appendChild(tr);
    }
    tbody.appendChild(frag);
  }

  highlightLegendSymbol(symbol) {
    document.querySelectorAll("#sen-legend-tbody tr").forEach((tr) => {
      tr.classList.toggle("legend-active", tr.dataset.symbol === symbol);
    });
  }

  /**
   * Renderiza los mecanismos restantes del catálogo (Luz, Sonido, Velocidad) como botones táctiles RC.
   */
  renderAuxiliaryButtons() {
    const container = document.getElementById("sen-aux-buttons");
    if (!container) return;
    container.textContent = "";

    const auxDefs = [
      { symbol: "LUZ", icon: "bi-lightbulb-fill", cls: "btn-sen-aux-emerald" },
      { symbol: "SONIDO", icon: "bi-volume-up-fill", cls: "btn-sen-aux-purple" },
      { symbol: "VELOCIDAD", icon: "bi-speedometer2", cls: "btn-sen-aux-blue" },
    ];

    for (const def of auxDefs) {
      const entry = this.resolveSymbol(def.symbol);
      if (!entry) continue;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `btn-sen-aux ${def.cls}`;
      btn.style.touchAction = "none";

      const ic = document.createElement("i");
      ic.className = `bi ${def.icon}`;
      const sp = document.createElement("span");
      sp.textContent = `${entry.nombre} (#${entry.id})`;
      btn.append(ic, sp);

      let holding = false;
      let startTs = 0;

      const onDown = async (e) => {
        if (holding) return;
        e.preventDefault();
        holding = true;
        startTs = Date.now();
        btn.classList.add("active");

        const chkLocal = document.getElementById("chk-sen-local-mode");
        const isLocal = chkLocal ? chkLocal.checked : true;
        if (isLocal || this.sensorManager.simulatorMode) {
          this.updatePipeline("requested", `${entry.nombre} (#${entry.id}) [LOCAL]`, "info");
          this.updatePipeline("http", "Modo LOCAL (sin envío)", "neutral");
          this.appendLog("LOCAL", `Mecanismo táctil → ${entry.nombre} (#${entry.id})`, "info");
          return;
        }

        try {
          this.updatePipeline("requested", `${entry.nombre} (#${entry.id}) [REAL]`, "info");
          this.updatePipeline("http", "Enviando POST...", "warning");
          await this.onDispatchSymbol(entry, {
            priorityStop: false,
            originTag: "SENSOR_BOTON",
            reason: `Botón mecanismo ${entry.nombre}`,
          });
          this.updatePipeline("http", `HTTP 200 Aceptado · ${entry.nombre}`, "success");
          this.appendLog("REST", `Mecanismo táctil → ${entry.nombre} (#${entry.id}) [SENSOR_BOTON]`, "success");
        } catch (err) {
          this.updatePipeline("http", `Rechazado (${err?.status || "ERR"})`, "danger");
        }
      };

      const onUp = (e) => {
        if (!holding) return;
        if (e) e.preventDefault();
        holding = false;
        const remaining = Math.max(0, 220 - (Date.now() - startTs));
        setTimeout(async () => {
          btn.classList.remove("active");
          const chkLocal = document.getElementById("chk-sen-local-mode");
          const isLocal = chkLocal ? chkLocal.checked : true;
          if (isLocal || this.sensorManager.simulatorMode) return;
          const stopEntry = this.resolveSymbol("DETENER");
          if (!stopEntry) return;
          try {
            await this.onDispatchSymbol(stopEntry, {
              priorityStop: true,
              originTag: "SENSOR_BOTON",
              reason: "Soltar botón mecanismo",
            });
          } catch (_) {
            // Ignorar
          }
        }, remaining);
      };

      btn.addEventListener("pointerdown", onDown);
      btn.addEventListener("pointerup", onUp);
      btn.addEventListener("pointercancel", onUp);
      btn.addEventListener("lostpointercapture", onUp);

      container.appendChild(btn);
    }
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
    document.getElementById("btn-sen-start")?.addEventListener("click", () => this.activateRealSensors());
    document.getElementById("btn-sen-stop")?.addEventListener("click", () => this.deactivateSensors("CIERRE_MANUAL"));
    document.getElementById("btn-sen-calibrate")?.addEventListener("click", () => this.calibrateNeutral());
    document.getElementById("btn-sen-sim-desktop")?.addEventListener("click", () => this.activateDesktopSimulator());

    const chkLocal = document.getElementById("chk-sen-local-mode");
    chkLocal?.addEventListener("change", async (e) => {
      const enabled = e.target.checked;
      if (enabled) {
        await this.handleSafetyDisarm("CAMBIO_A_LOCAL", { isError: false });
        this.controller.setLocalSimulationMode(true);
      } else {
        if (this.sensorManager.simulatorMode) {
          e.target.checked = true;
          showErrorBanner("El simulador de escritorio solo opera en Modo Simulación Local.");
          return;
        }
        this.controller.setLocalSimulationMode(false);
      }
    });

    // Botón de HABILITACIÓN MANTENIDA (Deadman Switch: mantener presionado para mover en AWS)
    const holdBtn = document.getElementById("btn-sen-hold-arm");
    if (holdBtn) {
      holdBtn.style.touchAction = "none";

      const engage = (e) => {
        if (e.type === "pointerdown" && e.button !== undefined && e.button !== 0) return;
        e.preventDefault();
        hideErrorBanner();

        const infra = this.getInfrastructureStatus();
        const res = this.controller.engageHold({
          sensorsReady: this.sensorManager.active && this.sensorManager.hasOrientationData,
          isSimulator: this.sensorManager.simulatorMode,
          isNeutral: Boolean(this.lastOrientationEval?.isNeutral),
          apiReady: infra.apiOnline,
          wsReady: infra.wsOnline,
        });

        if (!res.ok) {
          showErrorBanner(res.reason);
          this.appendLog("SEGURIDAD", res.reason, "warn");
          return;
        }

        if (chkLocal) chkLocal.checked = false;
        this.setHoldButtonVisual(true);
        if (e.pointerId !== undefined) {
          try {
            holdBtn.setPointerCapture(e.pointerId);
          } catch (_) {
            // Ignorar
          }
        }
      };

      const release = async (e) => {
        if (e) e.preventDefault();
        if (!this.controller.holdEnabled && !this.isArmed()) return;
        this.setHoldButtonVisual(false);
        const infra = this.getInfrastructureStatus();
        await this.controller.releaseHold({
          reason: "HABILITACION_SOLTADA",
          sendStopIfReachable: infra.apiOnline && navigator.onLine,
        });
      };

      holdBtn.addEventListener("pointerdown", engage);
      holdBtn.addEventListener("pointerup", release);
      holdBtn.addEventListener("pointercancel", release);
      holdBtn.addEventListener("lostpointercapture", release);
      holdBtn.addEventListener("keydown", (e) => {
        if ((e.code === "Enter" || e.code === "KeyH") && !e.repeat) engage(e);
      });
      holdBtn.addEventListener("keyup", (e) => {
        if (e.code === "Enter" || e.code === "KeyH") release(e);
      });
    }

    document.getElementById("btn-sen-emergency-stop")?.addEventListener("click", () => {
      this.setHoldButtonVisual(false);
      this.controller.triggerEmergencyStop("BOTON_DETENER_SENSORES");
    });

    document.getElementById("chk-sen-inv-beta")?.addEventListener("change", (e) => {
      this.config.invertBeta = e.target.checked;
    });
    document.getElementById("chk-sen-inv-gamma")?.addEventListener("change", (e) => {
      this.config.invertGamma = e.target.checked;
    });
    document.getElementById("chk-sen-inv-alpha")?.addEventListener("change", (e) => {
      this.config.invertAlpha = e.target.checked;
    });

    // Sliders de umbrales
    const bindRange = (id, labelId, suffix, fn) => {
      const el = document.getElementById(id);
      const lb = document.getElementById(labelId);
      el?.addEventListener("input", () => {
        const v = Number(el.value);
        if (lb) lb.textContent = `${v}${suffix}`;
        fn(v);
      });
    };

    bindRange("rng-sen-track-dead", "val-sen-track-dead", "°", (v) => {
      this.config.trackDeadzoneDeg = v;
      this.config.trackThresholdDeg = Math.max(v + 6, 18);
    });
    bindRange("rng-sen-cabin-dead", "val-sen-cabin-dead", "°", (v) => {
      this.config.cabinDeadzoneDeg = v;
      this.config.cabinThresholdDeg = Math.max(v + 8, 24);
    });
    bindRange("rng-sen-stability", "val-sen-stability", " ms", (v) => {
      this.config.stabilityMs = v;
      this.controller.updateTimings({ stabilityMs: v });
    });
    bindRange("rng-sen-shake", "val-sen-shake", " m/s²", (v) => {
      this.config.shakeThresholdMs2 = v;
    });

    // Controles del Simulador de Escritorio (SOLO LOCAL)
    const pushSimAngles = () => {
      if (!this.sensorManager.simulatorMode) {
        this.activateDesktopSimulator();
      }
      const a = Number(document.getElementById("sim-sen-alpha")?.value || 0);
      const b = Number(document.getElementById("sim-sen-beta")?.value || 0);
      const g = Number(document.getElementById("sim-sen-gamma")?.value || 0);
      this.sensorManager.injectSimulatedSample({ alpha: a, beta: b, gamma: g });
    };

    ["sim-sen-alpha", "sim-sen-beta", "sim-sen-gamma"].forEach((id) => {
      document.getElementById(id)?.addEventListener("input", pushSimAngles);
    });

    document.getElementById("btn-sim-neutral")?.addEventListener("click", () => {
      if (!this.sensorManager.simulatorMode) this.activateDesktopSimulator();
      ["sim-sen-alpha", "sim-sen-beta", "sim-sen-gamma"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = "0";
      });
      this.sensorManager.injectSimulatedSample({ alpha: 0, beta: 0, gamma: 0 });
    });

    const triggerSimShake = (dirSign) => {
      if (!this.sensorManager.simulatorMode) this.activateDesktopSimulator();
      const base = performance.now();
      const peak = dirSign * Math.max(6.8, this.config.shakeThresholdMs2 + 1.5);
      const brake = -dirSign * Math.max(3.8, this.config.shakeThresholdMs2 * 0.65);
      this.sensorManager.injectSimulatedSample({ accZ: peak, worldZOverride: peak });
      setTimeout(() => {
        this.sensorManager.injectSimulatedSample({ accZ: brake, worldZOverride: brake });
      }, 150);
      setTimeout(() => {
        this.sensorManager.injectSimulatedSample({ accZ: 0, worldZOverride: 0 });
      }, 280);
      this.appendLog(
        "SIMULADOR",
        `Sacudida simulada ${dirSign > 0 ? "ARRIBA (+Z)" : "ABAJO (-Z)"} [t0=${Math.round(base)}]`,
        "info"
      );
    };

    document.getElementById("btn-sim-shake-up")?.addEventListener("click", () => triggerSimShake(1));
    document.getElementById("btn-sim-shake-down")?.addEventListener("click", () => triggerSimShake(-1));
    document.getElementById("btn-sim-null")?.addEventListener("click", () => {
      if (!this.sensorManager.simulatorMode) this.activateDesktopSimulator();
      this.sensorManager.injectSimulatedSample({ nullOrientation: true });
      this.appendLog("SIMULADOR", "Lectura null inyectada para verificar STOP seguro.", "warn");
    });

    document.getElementById("btn-sen-sim-ws-drop")?.addEventListener("click", () => {
      this.appendLog("PRUEBA_D", "Simulando desconexión WSS...", "warn");
      if (typeof this.onSimulateWsDrop === "function") {
        this.onSimulateWsDrop();
      }
    });

    document.getElementById("btn-sen-clear-console")?.addEventListener("click", () => {
      if (this.consoleEl) this.consoleEl.textContent = "";
    });

    // Atajos de teclado Escape / Espacio en vista SENSORES
    window.addEventListener("keydown", (e) => {
      const viewSen = document.getElementById("view-sensors");
      if (!viewSen || viewSen.classList.contains("d-none")) return;
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Escape" || e.code === "Space") {
        e.preventDefault();
        this.setHoldButtonVisual(false);
        this.controller.triggerEmergencyStop(`TECLA_${e.code}`);
      }
    });

    document.addEventListener("visibilitychange", async () => {
      if (document.hidden && (this.isArmed() || this.controller.holdEnabled)) {
        await this.handleSafetyDisarm("PAGINA_OCULTA");
      }
    });

    window.addEventListener("beforeunload", () => {
      this.stopStaleWatchdog();
      this.sensorManager.stop();
    });
  }
}
