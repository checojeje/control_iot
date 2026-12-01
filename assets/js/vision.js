/**
 * @file vision.js
 * @description Módulo integrador de VISIÓN POR COMPUTADORA (Práctica 5.1) dentro de la plataforma
 * unificada CONTROL + MONITOREO + ADMINISTRACIÓN + VISIÓN CV.
 * Reutiliza la sesión WSS compartida, el cliente REST y el catálogo de comandos de la unidad activa.
 */

import { GESTURE_DEFAULTS, SYSTEM_STATES, GESTURE_LEGEND_CATALOG } from "./vision-config.js?v=6";
import { CameraManager } from "./camera.js?v=6";
import { HandTracker } from "./hand-tracker.js?v=6";
import {
  evaluateBimanualGestures,
  HAND_CONNECTIONS,
  LANDMARK_INDEX,
} from "./gesture-engine.js?v=6";
import { CommandController } from "./command-controller.js?v=6";
import { showErrorBanner, hideErrorBanner } from "./ui.js?v=6";

export class VisionManager {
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

    this.videoEl = document.getElementById("cv-video");
    this.canvasEl = document.getElementById("cv-canvas");
    this.ctx = this.canvasEl ? this.canvasEl.getContext("2d") : null;
    this.consoleEl = document.getElementById("cv-console");

    this.camera = new CameraManager(this.videoEl);
    this.tracker = new HandTracker();

    this.cameraActive = false;
    this.rafId = null;
    this.lastEvaluation = null;
    this.calibrationTimer = null;
    this.pendingAutoCalibration = false;
    this.gestureConfig = { ...GESTURE_DEFAULTS };
    this.calibration = {
      leftNeutralTiltDeg: 0,
      rightNeutralTiltDeg: 0,
      neutralPalmLength: 0.2,
      calibratedAt: null,
    };

    this.symbolMap = new Map();
    this.rebuildSymbolMap([]);

    this.controller = new CommandController({
      stabilityMs: this.gestureConfig.stabilityMs,
      lossTimeoutMs: this.gestureConfig.lossTimeoutMs,
      onStateChange: (nextState) => this.updateStateBadge(nextState),
      onCommandConfirmed: ({ symbol, gestureName, mode }) => {
        const entry = this.resolveSymbol(symbol);
        const label = entry ? `${entry.nombre} (#${entry.id})` : symbol;
        this.highlightLegendSymbol(symbol);
        this.updatePipeline("requested", `${label} [${mode}]`, symbol === "DETENER" ? "danger" : "info");
        if (mode === "LOCAL") {
          this.updatePipeline("http", "Modo LOCAL — pulsa «Habilitar Envío Real»", "neutral");
        } else {
          this.updatePipeline("http", "Enviando POST...", "warning");
        }
        this.appendLog(
          mode === "LOCAL" ? "LOCAL" : "SOLICITUD",
          `${gestureName} → ${label}`,
          symbol === "DETENER" ? "warn" : "info"
        );
      },
      onDispatchToBackend: async (symbol, meta) => {
        const entry = this.resolveSymbol(symbol);
        if (!entry) {
          throw new Error(`El gesto «${symbol}» no está soportado por la unidad actual.`);
        }
        try {
          await this.onDispatchSymbol(entry, meta);
          this.updatePipeline("http", `HTTP 200 Aceptado · ${entry.nombre} (#${entry.id})`, "success");
          this.appendLog(
            "REST",
            `POST /api/vehiculos/movimiento → Aceptado (${entry.nombre}, ID #${entry.id})`,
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
        const tone = tag === "ERROR" ? "error" : tag === "STOP" || tag === "SEGURIDAD" ? "warn" : "info";
        this.appendLog(tag, msg, tone);
      },
    });
  }

  init() {
    this.updateStateBadge(SYSTEM_STATES.DESARMADO);
    this.updateCameraBadge("offline", "Inactiva");
    this.renderLegend();
    this.syncVideoMirror();
    this.bindEvents();
    this.appendLog("CV", "Módulo Visión CV listo en estado DESARMADO y modo simulación LOCAL.", "info");
  }

  /**
   * Reconcilia los símbolos gestuales con el catálogo real de la unidad física seleccionada
   */
  syncCatalog(serverCommands = []) {
    this.rebuildSymbolMap(serverCommands);
    this.renderLegend();
  }

  rebuildSymbolMap(serverCommands) {
    this.symbolMap.clear();
    for (const item of GESTURE_LEGEND_CATALOG) {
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
        const base = this.symbolMap.get(sym) || { mano: "Catálogo", gesto: "Gesto asignado" };
        this.symbolMap.set(sym, { ...base, id: realId, symbol: sym, nombre: String(cmd.nombre) });
      }
    }
  }

  resolveSymbol(symbol) {
    return this.symbolMap.get(String(symbol || "").toUpperCase()) || null;
  }

  isArmed() {
    return (
      this.controller.systemState === SYSTEM_STATES.ARMADO ||
      this.controller.systemState === SYSTEM_STATES.ENVIANDO
    );
  }

  /**
   * Notifica eventos reales del WebSocket compartido hacia el panel de trazabilidad CV
   */
  handleSharedWsEvent(payload, getCommandNameById) {
    const evento = String(payload?.evento || "EVENTO");
    const nowStr = new Date().toLocaleTimeString("es-MX", { hour12: false });

    if (evento === "CONEXION_ESTABLECIDA") {
      this.updatePipeline("wss", `WSS conectado (${nowStr})`, "success");
      return;
    }

    if (evento === "NUEVO_MOVIMIENTO" || evento === "MOVIMIENTO_DEMO") {
      const cmdId = Number(payload.comando_id ?? payload.datos?.comando_id ?? 0);
      const cmdName = typeof getCommandNameById === "function" ? getCommandNameById(cmdId) : `Cmd #${cmdId}`;
      const stopId = this.resolveSymbol("DETENER")?.id;
      const isStop = cmdId === stopId || String(cmdName).toLowerCase().includes("detener");
      this.updatePipeline("wss", `${evento}: ${cmdName} (#${cmdId}) · ${nowStr}`, isStop ? "danger" : "success");
      this.appendLog("WSS", `${evento} | vehiculo_id: ${payload.vehiculo_id ?? "-"} | ${cmdName} (#${cmdId})`, "success");
    }
  }

  /**
   * Ante desconexión WSS, cambio de pestaña o pérdida de red, desarma CV de forma segura
   */
  async handleSafetyDisarm(reason = "CAMBIO_DE_VISTA", { isError = false } = {}) {
    const infra = this.getInfrastructureStatus();
    if (this.isArmed()) {
      await this.controller.disarm({
        reason,
        sendStopIfReachable: infra.apiOnline && navigator.onLine,
        isError,
      });
    }
  }

  async startCamera() {
    hideErrorBanner();
    const btnStart = document.getElementById("btn-cv-start-cam");
    const btnStop = document.getElementById("btn-cv-stop-cam");
    const placeholder = document.getElementById("cv-video-placeholder");
    const placeholderText = document.getElementById("cv-video-placeholder-text");

    if (btnStart) btnStart.disabled = true;
    this.updateCameraBadge("checking", "Iniciando...");

    try {
      if (placeholderText) placeholderText.textContent = "Solicitando permiso de cámara local...";
      const dims = await this.camera.start();
      this.syncCanvasSize(dims.width, dims.height);

      if (!this.tracker.isReady) {
        await this.tracker.init((msg) => {
          if (placeholderText) placeholderText.textContent = msg;
          this.appendLog("CV", msg, "info");
        });
      }

      this.cameraActive = true;
      this.updateCameraBadge("online", `Activa (${dims.width}×${dims.height})`);
      if (placeholder) placeholder.classList.add("d-none");
      if (btnStop) btnStop.disabled = false;

      const chkLocal = document.getElementById("chk-cv-local-mode");
      this.controller.start({ localMode: chkLocal ? chkLocal.checked : true });
      this.tracker.resetTracking();
      this.startLoop();

      this.appendLog("CAMARA", `Cámara activa (${dims.width}×${dims.height}) y MediaPipe Hand Landmarker listo (2 manos × 21 puntos).`, "success");
    } catch (err) {
      this.camera.stop();
      this.cameraActive = false;
      this.updateCameraBadge("offline", "Inactiva");
      if (placeholder) placeholder.classList.remove("d-none");
      if (placeholderText) placeholderText.textContent = err.message;
      showErrorBanner(err.message);
      this.appendLog("ERROR", err.message, "error");
      if (btnStart) btnStart.disabled = false;
    }
  }

  async stopCamera(reason = "CAMARA_CERRADA") {
    this.cancelPendingCalibration();
    this.stopLoop();
    this.camera.stop();
    this.tracker.resetTracking();
    this.clearCanvas();

    this.cameraActive = false;
    this.lastEvaluation = null;
    this.updateCameraBadge("offline", "Inactiva");

    const btnStart = document.getElementById("btn-cv-start-cam");
    const btnStop = document.getElementById("btn-cv-stop-cam");
    const placeholder = document.getElementById("cv-video-placeholder");
    const placeholderText = document.getElementById("cv-video-placeholder-text");

    if (btnStart) btnStart.disabled = false;
    if (btnStop) btnStop.disabled = true;
    if (placeholder) placeholder.classList.remove("d-none");
    if (placeholderText) {
      placeholderText.textContent = "Cámara apagada. Pulsa «Iniciar Cámara» para detectar hasta 2 manos localmente.";
    }

    this.updateTelemetry(null, { stabilityProgress: 0 });
    const infra = this.getInfrastructureStatus();
    await this.controller.disarm({
      reason,
      sendStopIfReachable: infra.apiOnline && navigator.onLine,
      isError: false,
    });
    this.controller.stop(reason);
  }

  /**
   * Reanuda limpiamente el video y el rastreo cuando el usuario regresa a la pestaña VISIÓN CV
   */
  onViewActivated() {
    if (!this.cameraActive) return;
    if (this.videoEl && this.videoEl.paused) {
      this.videoEl.play().catch(() => {});
    }
    this.tracker.resetTracking();
    if (this.rafId === null) {
      this.startLoop();
    }
  }

  startLoop() {
    this.stopLoop();
    const tick = (nowMs) => {
      if (!this.cameraActive) return;
      // Programar siempre el siguiente fotograma primero para que una excepción puntual nunca congele CV
      this.rafId = requestAnimationFrame(tick);

      const viewVision = document.getElementById("view-vision");
      if (viewVision && viewVision.classList.contains("d-none")) {
        return;
      }

      try {
        const frame = this.tracker.detectFrame(this.videoEl, nowMs);
        if (!frame.skipped) {
          const evaluation = evaluateBimanualGestures(
            frame.hands,
            this.calibration,
            this.gestureConfig,
            this.controller.activeSymbol
          );
          this.lastEvaluation = evaluation;
          this.drawHands(frame.hands, evaluation);
          const step = this.controller.update(evaluation, nowMs);
          this.updateTelemetry(evaluation, step);

          if (this.pendingAutoCalibration && (evaluation.leftHand || evaluation.rightHand)) {
            this.applyCalibrationFromEvaluation(evaluation);
          }
        }
      } catch (_) {
        // Omitir fotograma defectuoso sin detener el bucle de visión
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stopLoop() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  cancelPendingCalibration() {
    this.pendingAutoCalibration = false;
    if (this.calibrationTimer) {
      clearInterval(this.calibrationTimer);
      this.calibrationTimer = null;
    }
  }

  applyCalibrationFromEvaluation(ev) {
    this.cancelPendingCalibration();
    const parts = [];
    if (ev.leftHand) {
      this.calibration.leftNeutralTiltDeg = ev.leftHand.tiltDeg;
      this.calibration.neutralPalmLength = ev.leftHand.palmLength;
      parts.push(`Izq: ${this.calibration.leftNeutralTiltDeg}°`);
    }
    if (ev.rightHand) {
      this.calibration.rightNeutralTiltDeg = ev.rightHand.tiltDeg;
      parts.push(`Der: ${this.calibration.rightNeutralTiltDeg}°`);
    }
    this.calibration.calibratedAt = new Date().toLocaleTimeString("es-MX", { hour12: false });

    const calEl = document.getElementById("cv-calibration-text");
    if (calEl) {
      calEl.textContent = `${parts.join(" | ")} (${this.calibration.calibratedAt})`;
    }
    hideErrorBanner();
    this.appendLog(
      "CALIBRACION",
      `Centro neutral guardado -> ${parts.join(", ")}, palma: ${this.calibration.neutralPalmLength}`,
      "success"
    );
  }

  calibrate() {
    if (!this.cameraActive) {
      showErrorBanner("Primero pulsa «Iniciar Cámara» para poder calibrar tus manos.");
      return;
    }

    const ev = this.lastEvaluation;
    if (ev && (ev.leftHand || ev.rightHand)) {
      this.applyCalibrationFromEvaluation(ev);
      return;
    }

    // Si el usuario estaba usando el mouse y aún no levanta la mano, iniciar cuenta regresiva de 3 s
    this.cancelPendingCalibration();
    hideErrorBanner();
    let remaining = 3;
    const calEl = document.getElementById("cv-calibration-text");
    if (calEl) {
      calEl.textContent = `Levanta tu mano abierta... calibrando en ${remaining}s`;
    }
    this.appendLog("CALIBRACION", "Esperando mano frente a la cámara (3 s) para calibrar automáticamente...", "info");

    this.calibrationTimer = setInterval(() => {
      remaining -= 1;
      const latest = this.lastEvaluation;
      if (latest && (latest.leftHand || latest.rightHand)) {
        this.applyCalibrationFromEvaluation(latest);
        return;
      }
      if (remaining > 0) {
        if (calEl) calEl.textContent = `Levanta tu mano abierta... calibrando en ${remaining}s`;
      } else {
        this.cancelPendingCalibration();
        this.pendingAutoCalibration = true;
        if (calEl) calEl.textContent = "Listo: muestra tu mano abierta para fijar centro";
        setTimeout(() => {
          if (this.pendingAutoCalibration) {
            this.pendingAutoCalibration = false;
            if (calEl && !this.calibration.calibratedAt) {
              calEl.textContent = "Sin calibrar (0°)";
            }
            showErrorBanner("No se detectó ninguna mano durante la calibración. Mejora la luz frontal e inténtalo de nuevo.");
          }
        }, 4000);
      }
    }, 1000);
  }

  syncCanvasSize(width, height) {
    if (!this.canvasEl || !width || !height) return;
    if (this.canvasEl.width !== width || this.canvasEl.height !== height) {
      this.canvasEl.width = width;
      this.canvasEl.height = height;
    }
  }

  clearCanvas() {
    if (!this.ctx || !this.canvasEl) return;
    this.ctx.clearRect(0, 0, this.canvasEl.width, this.canvasEl.height);
  }

  drawHands(rawHands, evaluation) {
    if (!this.ctx || !this.canvasEl) return;
    if (this.videoEl?.videoWidth && this.videoEl?.videoHeight) {
      this.syncCanvasSize(this.videoEl.videoWidth, this.videoEl.videoHeight);
    }
    const w = this.canvasEl.width;
    const h = this.canvasEl.height;
    this.ctx.clearRect(0, 0, w, h);

    if (!Array.isArray(rawHands) || rawHands.length === 0) return;

    const mirrorMode = this.gestureConfig.mirrorMode;
    const toPx = (lm) => ({
      x: (mirrorMode ? 1 - lm.x : lm.x) * w,
      y: lm.y * h,
    });

    rawHands.forEach((rawHand, idx) => {
      const lms = rawHand.landmarks;
      if (!lms || lms.length < 21) return;

      const analyzed = evaluation?.hands?.[idx];
      const isLeft = (analyzed?.side || "RIGHT") === "LEFT";
      const lineColor = isLeft ? "#00e5ff" : "#f59e0b";
      const pointColor = isLeft ? "#67e8f9" : "#fcd34d";
      const tipColor = isLeft ? "#10b981" : "#fb7185";

      this.ctx.lineWidth = Math.max(2, w * 0.0032);
      this.ctx.strokeStyle = lineColor;
      this.ctx.beginPath();
      for (const [a, b] of HAND_CONNECTIONS) {
        const p1 = toPx(lms[a]);
        const p2 = toPx(lms[b]);
        this.ctx.moveTo(p1.x, p1.y);
        this.ctx.lineTo(p2.x, p2.y);
      }
      this.ctx.stroke();

      // Vector 0 -> 9
      const pWrist = toPx(lms[LANDMARK_INDEX.WRIST]);
      const pMidMcp = toPx(lms[LANDMARK_INDEX.MIDDLE_MCP]);
      this.ctx.save();
      this.ctx.setLineDash([6, 4]);
      this.ctx.lineWidth = 2.5;
      this.ctx.strokeStyle = "#ffffff";
      this.ctx.beginPath();
      this.ctx.moveTo(pWrist.x, pWrist.y);
      this.ctx.lineTo(pMidMcp.x, pMidMcp.y);
      this.ctx.stroke();
      this.ctx.restore();

      // Línea pinza 4-8 en mano derecha
      if (!isLeft) {
        const pThumb = toPx(lms[LANDMARK_INDEX.THUMB_TIP]);
        const pIndex = toPx(lms[LANDMARK_INDEX.INDEX_TIP]);
        this.ctx.save();
        this.ctx.lineWidth = 2;
        this.ctx.strokeStyle = analyzed?.isPinch ? "#10b981" : "rgba(255,255,255,0.45)";
        this.ctx.beginPath();
        this.ctx.moveTo(pThumb.x, pThumb.y);
        this.ctx.lineTo(pIndex.x, pIndex.y);
        this.ctx.stroke();
        this.ctx.restore();
      }

      const tips = new Set([4, 8, 12, 16, 20]);
      const radius = Math.max(3.5, w * 0.0052);
      lms.forEach((lm, ptIdx) => {
        const p = toPx(lm);
        this.ctx.beginPath();
        this.ctx.arc(p.x, p.y, ptIdx === 0 || tips.has(ptIdx) ? radius * 1.25 : radius, 0, Math.PI * 2);
        this.ctx.fillStyle = ptIdx === 0 ? "#ffffff" : tips.has(ptIdx) ? tipColor : pointColor;
        this.ctx.fill();
        this.ctx.lineWidth = 1.4;
        this.ctx.strokeStyle = "#060a12";
        this.ctx.stroke();

        if (ptIdx === 0 || ptIdx === 9 || tips.has(ptIdx)) {
          this.ctx.font = `700 ${Math.max(10, Math.round(w * 0.015))}px "JetBrains Mono", monospace`;
          this.ctx.fillStyle = "#ffffff";
          this.ctx.fillText(String(ptIdx), p.x + 5, p.y - 4);
        }
      });

      const labelText = isLeft
        ? `IZQUIERDA · ${analyzed?.tiltDeg ?? 0}°`
        : `DERECHA · Pinza ${analyzed?.pinchRatio ?? "--"}`;

      this.ctx.font = `800 ${Math.max(12, Math.round(w * 0.018))}px "Inter", sans-serif`;
      const tw = this.ctx.measureText(labelText).width;
      const bx = Math.max(8, Math.min(w - tw - 24, pWrist.x - tw / 2));
      const by = Math.min(h - 14, Math.max(26, pWrist.y + 24));

      this.ctx.fillStyle = "rgba(6, 10, 18, 0.85)";
      this.ctx.fillRect(bx - 6, by - 16, tw + 12, 22);
      this.ctx.strokeStyle = lineColor;
      this.ctx.lineWidth = 1.5;
      this.ctx.strokeRect(bx - 6, by - 16, tw + 12, 22);
      this.ctx.fillStyle = lineColor;
      this.ctx.fillText(labelText, bx, by - 1);
    });
  }

  updateCameraBadge(level, label) {
    const el = document.getElementById("cv-cam-badge");
    if (!el) return;
    el.className = `status-badge ${level}`;
    el.textContent = `Cámara: ${label}`;
  }

  updateStateBadge(state) {
    const el = document.getElementById("cv-system-state-badge");
    if (el) {
      el.textContent = state;
      el.className = `cv-state-pill state-${String(state).toLowerCase()}`;
    }

    const btnArm = document.getElementById("btn-cv-toggle-arm");
    if (btnArm) {
      const armed = state === SYSTEM_STATES.ARMADO || state === SYSTEM_STATES.ENVIANDO;
      btnArm.classList.toggle("armed", armed);
      btnArm.textContent = "";
      const ic = document.createElement("i");
      ic.className = armed ? "bi bi-shield-fill-check" : "bi bi-broadcast-pin";
      const sp = document.createElement("span");
      sp.textContent = armed ? "Desarmar Envío" : "Habilitar Envío Real";
      btnArm.append(ic, sp);
    }
  }

  updateTelemetry(evaluation, step) {
    const gestureEl = document.getElementById("cv-live-gesture");
    const scoreEl = document.getElementById("cv-heuristic-score");
    const leftEl = document.getElementById("cv-left-meta");
    const rightEl = document.getElementById("cv-right-meta");
    const barEl = document.getElementById("cv-stability-bar");

    if (gestureEl) gestureEl.textContent = evaluation?.gestureName || "Sin manos detectadas";
    if (scoreEl) scoreEl.textContent = `Heurístico: ${Math.round((evaluation?.heuristicScore || 0) * 100)}%`;
    if (leftEl) {
      const lh = evaluation?.leftHand;
      leftEl.textContent = lh
        ? `0→9: ${lh.tiltDeg}° · Dedos: ${lh.extendedTotalCount} · MP: ${Math.round(lh.handednessScore * 100)}%`
        : "No detectada";
    }
    if (rightEl) {
      const rh = evaluation?.rightHand;
      rightEl.textContent = rh
        ? `4–8/0–9: ${rh.pinchRatio} · Dedos: ${rh.extendedTotalCount} · MP: ${Math.round(rh.handednessScore * 100)}%`
        : "No detectada";
    }
    if (barEl) barEl.style.width = `${Math.round((step?.stabilityProgress || 0) * 100)}%`;
  }

  updatePipeline(stage, text, tone = "neutral") {
    const el = document.getElementById(`cv-pipe-${stage}`);
    if (!el) return;
    el.textContent = text;
    el.className = `cv-pipe-val tone-${tone}`;
  }

  renderLegend() {
    const tbody = document.getElementById("cv-legend-tbody");
    if (!tbody) return;
    tbody.textContent = "";

    const items = Array.from(this.symbolMap.values()).sort((a, b) => a.id - b.id);
    const frag = document.createDocumentFragment();
    for (const item of items) {
      const tr = document.createElement("tr");
      tr.dataset.symbol = item.symbol;

      const tdHand = document.createElement("td");
      const tag = document.createElement("span");
      tag.className =
        item.mano === "Izquierda"
          ? "cv-hand-tag hand-left"
          : item.mano === "Derecha"
            ? "cv-hand-tag hand-right"
            : "cv-hand-tag hand-both";
      tag.textContent = item.mano;
      tdHand.appendChild(tag);

      const tdGesture = document.createElement("td");
      tdGesture.textContent = item.gesto;

      const tdCmd = document.createElement("td");
      tdCmd.className = "fw-bold";
      tdCmd.textContent = item.nombre;

      const tdCode = document.createElement("td");
      tdCode.className = "font-monospace text-info text-center";
      tdCode.textContent = `#${item.id}`;

      tr.append(tdHand, tdGesture, tdCmd, tdCode);
      frag.appendChild(tr);
    }
    tbody.appendChild(frag);
  }

  highlightLegendSymbol(symbol) {
    document.querySelectorAll("#cv-legend-tbody tr").forEach((tr) => {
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

  syncVideoMirror() {
    if (this.videoEl) {
      this.videoEl.classList.toggle("mirrored", Boolean(this.gestureConfig.mirrorMode));
    }
  }

  bindEvents() {
    document.getElementById("btn-cv-start-cam")?.addEventListener("click", () => this.startCamera());
    document.getElementById("btn-cv-stop-cam")?.addEventListener("click", () => this.stopCamera("CIERRE_MANUAL"));
    document.getElementById("btn-cv-calibrate")?.addEventListener("click", () => this.calibrate());

    const chkLocal = document.getElementById("chk-cv-local-mode");
    chkLocal?.addEventListener("change", async (e) => {
      const enabled = e.target.checked;
      if (enabled) {
        const infra = this.getInfrastructureStatus();
        await this.controller.disarm({
          reason: "CAMBIO_A_LOCAL",
          sendStopIfReachable: infra.apiOnline && navigator.onLine,
        });
        this.controller.setLocalSimulationMode(true);
      } else {
        this.controller.setLocalSimulationMode(false);
      }
    });

    document.getElementById("btn-cv-toggle-arm")?.addEventListener("click", async () => {
      hideErrorBanner();
      if (this.isArmed()) {
        const infra = this.getInfrastructureStatus();
        await this.controller.disarm({
          reason: "DESARME_MANUAL",
          sendStopIfReachable: infra.apiOnline && navigator.onLine,
        });
        return;
      }

      const infra = this.getInfrastructureStatus();
      const res = this.controller.arm({
        cameraReady: this.cameraActive,
        apiReady: infra.apiOnline,
        wsReady: infra.wsOnline,
      });

      if (!res.ok) {
        showErrorBanner(res.reason);
      } else if (chkLocal) {
        chkLocal.checked = false;
      }
    });

    document.getElementById("btn-cv-emergency-stop")?.addEventListener("click", () => {
      this.controller.triggerEmergencyStop("BOTON_DETENER_CV");
    });

    document.getElementById("chk-cv-mirror")?.addEventListener("change", (e) => {
      this.gestureConfig.mirrorMode = e.target.checked;
      this.syncVideoMirror();
    });

    document.getElementById("chk-cv-swap")?.addEventListener("change", (e) => {
      this.gestureConfig.swapHandedness = e.target.checked;
    });

    const bindRange = (id, labelId, suffix, fn) => {
      const el = document.getElementById(id);
      const lb = document.getElementById(labelId);
      el?.addEventListener("input", () => {
        const v = Number(el.value);
        if (lb) lb.textContent = `${v}${suffix}`;
        fn(v);
      });
    };

    bindRange("rng-cv-stability", "val-cv-stability", " ms", (v) => {
      this.gestureConfig.stabilityMs = v;
      this.controller.updateTimings({ stabilityMs: v });
    });
    bindRange("rng-cv-loss", "val-cv-loss", " ms", (v) => {
      this.gestureConfig.lossTimeoutMs = v;
      this.controller.updateTimings({ lossTimeoutMs: v });
    });
    bindRange("rng-cv-tilt", "val-cv-tilt", "°", (v) => {
      this.gestureConfig.tiltThresholdDeg = v;
    });
    bindRange("rng-cv-pinch", "val-cv-pinch", "", (v) => {
      this.gestureConfig.pinchRatioThreshold = v;
    });

    document.getElementById("btn-cv-sim-ws-drop")?.addEventListener("click", () => {
      this.appendLog("PRUEBA_D", "Simulando desconexión WSS...", "warn");
      if (typeof this.onSimulateWsDrop === "function") {
        this.onSimulateWsDrop();
      }
    });

    document.getElementById("btn-cv-clear-console")?.addEventListener("click", () => {
      if (this.consoleEl) this.consoleEl.textContent = "";
    });

    // Atajo Escape cuando la vista VISIÓN CV está visible
    window.addEventListener("keydown", (e) => {
      const viewVision = document.getElementById("view-vision");
      if (!viewVision || viewVision.classList.contains("d-none")) return;
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Escape" || e.code === "Space") {
        e.preventDefault();
        this.controller.triggerEmergencyStop(`TECLA_${e.code}`);
      }
    });

    document.addEventListener("visibilitychange", async () => {
      if (document.hidden && this.isArmed()) {
        await this.handleSafetyDisarm("PAGINA_OCULTA");
      }
    });

    window.addEventListener("beforeunload", () => {
      this.stopLoop();
      this.camera.stop();
      this.tracker.dispose();
    });
  }
}
