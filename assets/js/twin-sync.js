/**
 * @file twin-sync.js
 * @description Controlador PURO de sincronización REST/WSS, arbitraje DEMO vs REAL y seguridad
 * del Gemelo Digital (Práctica 5.4, SIN DOM ni Three.js).
 * - DEMO predeterminado: completamente local, sin peticiones de movimiento físico a AWS.
 * - REAL desarmado por defecto: exige autorización explícita, API + WSS en línea y solo anima
 *   a partir de eventos WSS válidos (nunca por clic local ni HTTP 200 solo).
 * - Filtra vehículo y tipo de evento, deduplica, descarta eventos obsoletos o desconocidos,
 *   mide latencia recepción→renderizado y jamás reproduce órdenes antiguas al reconectar.
 */

import {
  TWIN_MODES,
  TWIN_POSE_STATUS,
  TWIN_COMMAND_MAP,
  resolveTwinSymbol,
} from "./twin-config.js?v=13";
import { TwinMotionEngine } from "./twin-motion.js?v=13";

export class TwinSyncController {
  constructor({
    motionEngine = null,
    onSendRestCommand = null,
    onLog = null,
    onSyncStateChange = null,
  } = {}) {
    this.motion = motionEngine || new TwinMotionEngine();
    this.onSendRestCommand = onSendRestCommand;
    this.onLog = onLog;
    this.onSyncStateChange = onSyncStateChange;

    // DEMO es el modo predeterminado seguro (Punto 9.1)
    this.mode = TWIN_MODES.DEMO;
    this.realArmed = false;
    this.activeVehicleId = 1;
    this.activeSource = "GEMELO_DEMO";

    // Mapeo dinámico de IDs reales por vehículo (ej. EXC-001: 1..13, EXH-002: 14..26)
    this.symbolToId = new Map();
    this.idToSymbol = new Map();
    this.realAutoStopTimer = null;
    this.activeRealMoveSymbol = null;

    // Deduplicación y control de orden temporal WSS (Punto 8.3)
    this.seenEventKeys = new Set();
    this.seenEventQueue = [];
    this.maxSeenKeys = 160;
    this.lastEventTimestampMs = 0;
    this.lastSequenceNum = -1;
    this.reconnectedAtMs = 0;

    // Trazabilidad solicitada / aceptada / reportada + latencia (Puntos 8.4 y 9.4)
    this.pipeline = {
      requested: "En espera (Modo DEMO local)",
      httpAccepted: "Sin peticiones (DEMO aislado)",
      wsReported: "Esperando evento WSS...",
      eventSemantics: "SIMULACION_LOCAL",
      lastWsReceivedAtMs: 0,
      lastRenderLatencyMs: null,
    };

    this.metrics = {
      wsAcceptedCount: 0,
      wsDuplicatesIgnored: 0,
      wsStaleIgnored: 0,
      wsUnknownIgnored: 0,
      wsOtherVehicleIgnored: 0,
      restDispatchedCount: 0,
    };
  }

  setActiveVehicleId(vehicleId) {
    const nextId = Number(vehicleId) || 1;
    if (nextId !== this.activeVehicleId) {
      this._clearRealAutoStopTimer();
      this.activeVehicleId = nextId;
      this.seenEventKeys.clear();
      this.seenEventQueue = [];
      this.lastEventTimestampMs = 0;
      this.lastSequenceNum = -1;
      if (this.mode === TWIN_MODES.REAL) {
        this.disarmReal("CAMBIO_DE_VEHICULO");
        this.motion.markPoseUnknown("CAMBIO_DE_VEHICULO");
      }
      this._notifyState();
    }
  }

  /**
   * Sincroniza los IDs reales del catálogo del vehículo activo (ej. #1..#13 o #14..#26).
   */
  syncCatalog(commands = []) {
    this.symbolToId.clear();
    this.idToSymbol.clear();
    if (!Array.isArray(commands)) return;
    for (const cmd of commands) {
      const id = Number(cmd?.id ?? cmd?.id_comando);
      const sym = resolveTwinSymbol(cmd?.codigo, cmd?.nombre) || resolveTwinSymbol(id, cmd?.nombre);
      if (Number.isFinite(id) && id > 0 && sym) {
        this.symbolToId.set(sym, id);
        this.idToSymbol.set(id, sym);
      }
    }
  }

  getCommandIdForSymbol(symbol) {
    return this.symbolToId.get(symbol) ?? TWIN_COMMAND_MAP[symbol]?.id ?? null;
  }

  _clearRealAutoStopTimer() {
    if (this.realAutoStopTimer) {
      clearTimeout(this.realAutoStopTimer);
      this.realAutoStopTimer = null;
    }
    this.activeRealMoveSymbol = null;
  }

  setActiveSource(sourceName) {
    this.activeSource = String(sourceName || "GEMELO_DEMO");
    this._notifyState();
  }

  switchToDemo(reason = "CAMBIO_A_DEMO") {
    this._clearRealAutoStopTimer();
    this.realArmed = false;
    this.mode = TWIN_MODES.DEMO;
    this.motion.stop(reason);
    this.motion.poseStatus = TWIN_POSE_STATUS.ESTIMADA_DEMO;
    this.pipeline.requested = "Listo en Modo DEMO (local)";
    this.pipeline.httpAccepted = "Bloqueado (sin tráfico físico)";
    this.pipeline.eventSemantics = "SIMULACION_LOCAL";
    this._log("MODO", "Modo DEMO activado: todos los comandos se ejecutan localmente sin escribir en AWS.");
    this._notifyState();
    return { ok: true, mode: this.mode };
  }

  /**
   * Habilita modo REAL solo bajo autorización explícita y conectividad verificada (Punto 9.2).
   */
  armReal({ apiOnline, wsOnline, vehicleId = this.activeVehicleId }) {
    if (!apiOnline || !wsOnline) {
      this.realArmed = false;
      this._log(
        "SEGURIDAD",
        "No se puede habilitar REAL: API AWS o WebSocket WSS no disponibles."
      );
      return {
        ok: false,
        reason: "API AWS y WebSocket WSS deben estar en línea para habilitar modo REAL.",
      };
    }

    this.activeVehicleId = Number(vehicleId) || this.activeVehicleId;
    this.mode = TWIN_MODES.REAL;
    this.realArmed = true;
    this.motion.stop("ARMADO_REAL");
    this.motion.poseStatus = TWIN_POSE_STATUS.DESCONOCIDA;
    this.pipeline.requested = `REAL armado (Vehículo #${this.activeVehicleId})`;
    this.pipeline.httpAccepted = "Esperando orden autorizada...";
    this.pipeline.eventSemantics = "ESPERANDO_WSS_VALIDO";
    this._log(
      "REAL",
      `Modo REAL habilitado para Vehículo #${this.activeVehicleId}. El gemelo 3D se moverá únicamente con eventos WSS válidos.`
    );
    this._notifyState();
    return { ok: true, mode: this.mode, armed: true };
  }

  disarmReal(reason = "DESARME_SEGURIDAD") {
    this._clearRealAutoStopTimer();
    const wasArmed = this.realArmed;
    this.realArmed = false;
    this.motion.stop(reason);
    if (this.mode === TWIN_MODES.REAL) {
      this.pipeline.requested = `REAL desarmado (${reason})`;
    }
    if (wasArmed) {
      this._log("SEGURIDAD", `Modo REAL desarmado (${reason}). Requiere rearmado manual.`);
    }
    this._notifyState();
    return { ok: true, wasArmed };
  }

  /**
   * Ejecuta una solicitud desde el panel del gemelo:
   * - DEMO: anima localmente y jamás llama a REST (Punto 9.1).
   * - REAL: valida armado y envía REST, pero NO anima hasta recibir el evento WSS válido (Punto 8.2).
   */
  async requestCommand({
    symbol,
    commandId = null,
    label = "",
    durationMs = null,
    originTag = "GEMELO_3D",
    autoStopRealAfterMs = null,
  }) {
    const cleanSymbol = String(symbol || "").trim().toUpperCase();
    const cfg = TWIN_COMMAND_MAP[cleanSymbol];
    if (!cfg) {
      return { ok: false, reason: `Comando no autorizado: ${cleanSymbol}` };
    }

    const cmdId = commandId ?? this.getCommandIdForSymbol(cleanSymbol);
    const cmdLabel = label || cfg.nombre;
    const isContinuousMove =
      cfg.category === "orugas" || cfg.category === "plataforma" || cfg.category === "brazo";

    // 1. MODO DEMO (100% local, cero peticiones HTTP a AWS)
    if (this.mode === TWIN_MODES.DEMO) {
      this.pipeline.requested = `${cmdLabel} (#${cmdId}) [DEMO]`;
      this.pipeline.httpAccepted = "Omitido (DEMO sin tráfico físico)";
      this.pipeline.eventSemantics = "SIMULACION_LOCAL";
      const res = this.motion.applyCommand({
        symbol: cleanSymbol,
        commandId: cmdId,
        label: cmdLabel,
        durationMs: durationMs ?? cfg.durationMs,
        mode: TWIN_MODES.DEMO,
        source: "DEMO_LOCAL",
      });
      this._log("DEMO", `Simulación local -> ${cmdLabel} (#${cmdId})`);
      this._notifyState();
      return { ...res, mode: TWIN_MODES.DEMO, restSent: false };
    }

    // 2. MODO REAL (exige autorización explícita; REST no anima por sí solo)
    if (!this.realArmed) {
      const msg = "Modo REAL está DESARMADO. Habilita autorización explícita antes de enviar comandos.";
      this._log("SEGURIDAD", msg);
      return { ok: false, reason: msg, restSent: false };
    }

    if (typeof this.onSendRestCommand !== "function") {
      return { ok: false, reason: "Cliente REST no configurado.", restSent: false };
    }

    this._clearRealAutoStopTimer();
    this.pipeline.requested = `${cmdLabel} (#${cmdId}) → enviando REST...`;
    this.pipeline.httpAccepted = "Enviando POST /api/vehiculos/movimiento...";
    this._notifyState();

    try {
      await this.onSendRestCommand({
        comandoId: cmdId,
        nombreComando: cmdLabel,
        origen: cleanSymbol === "DETENER" ? "GEMELO_3D_STOP" : originTag,
        vehiculoId: this.activeVehicleId,
      });
      this.metrics.restDispatchedCount += 1;
      this.pipeline.httpAccepted = `HTTP 200 Aceptado · ${cmdLabel} (esperando WSS)`;
      this._log(
        "REST",
        `Aceptado HTTP 200: ${cmdLabel} (#${cmdId}). Esperando evento WSS para animar gemelo.`
      );

      // Si es un movimiento continuo y se pidió watchdog de pulso (autoStopRealAfterMs > 0), programar DETENER seguro
      if (isContinuousMove && Number(autoStopRealAfterMs) > 0) {
        this.activeRealMoveSymbol = cleanSymbol;
        const watchdogMs = Math.min(Math.max(Number(autoStopRealAfterMs), 350), 2200);
        this.realAutoStopTimer = setTimeout(() => {
          this.realAutoStopTimer = null;
          if (this.mode === TWIN_MODES.REAL && this.realArmed && this.activeRealMoveSymbol === cleanSymbol) {
            this.releaseActiveMove("FIN_PULSO_SEGURO");
          }
        }, watchdogMs);
      }

      this._notifyState();
      // IMPORTANTE (Punto 8.2): NO llamamos a this.motion.applyCommand aquí; solo al llegar WSS válido.
      return { ok: true, mode: TWIN_MODES.REAL, restSent: true, awaitingWss: true };
    } catch (err) {
      this._clearRealAutoStopTimer();
      const errMsg = err?.message || "Error REST / red";
      this.pipeline.httpAccepted = `Error REST: ${errMsg}`;
      this.disarmReal(`ERROR_REST_${err?.status || "NET"}`);
      this._log("ERROR", `Fallo REST en ${cmdLabel}: ${errMsg}. Modo REAL desarmado.`);
      this._notifyState();
      return { ok: false, reason: errMsg, restSent: false };
    }
  }

  /**
   * Detiene limpiamente el movimiento continuo al soltar el botón táctil/clic (sin desarmar REAL).
   */
  async releaseActiveMove(reason = "BOTON_LIBERADO") {
    this._clearRealAutoStopTimer();

    if (this.mode === TWIN_MODES.DEMO) {
      if (this.motion.activeCommand) {
        this.motion.stop("BOTON_LIBERADO");
        this.pipeline.requested = "Detenido (En espera · DEMO)";
        this._notifyState();
      }
      return { ok: true, mode: TWIN_MODES.DEMO };
    }

    if (this.mode === TWIN_MODES.REAL && this.realArmed && typeof this.onSendRestCommand === "function") {
      const stopId = this.getCommandIdForSymbol("DETENER");
      try {
        this.pipeline.requested = `Detener (#${stopId}) [${reason}]`;
        await this.onSendRestCommand({
          comandoId: stopId,
          nombreComando: "Detener",
          origen: "GEMELO_3D",
          vehiculoId: this.activeVehicleId,
        });
        this.metrics.restDispatchedCount += 1;
        this.pipeline.httpAccepted = "HTTP 200 · Detener enviado";
        this._notifyState();
        return { ok: true, mode: TWIN_MODES.REAL, stopSent: true };
      } catch (_) {
        this.motion.stop(reason);
        this._notifyState();
      }
    }
    return { ok: true };
  }

  /**
   * Paro prioritario (Punto 9.5): detiene animaciones al instante; si está en REAL solicita STOP físico
   * y advierte honestamente si no se pudo confirmar por falta de conexión.
   */
  async triggerPriorityStop({ reason = "STOP_PRIORITARIO", apiOnline = false } = {}) {
    this._clearRealAutoStopTimer();
    this.motion.stop(reason);
    const wasReal = this.mode === TWIN_MODES.REAL;
    const wasArmed = this.realArmed;
    this.realArmed = false;

    if (!wasReal) {
      this.pipeline.requested = `DETENER (#13) [DEMO · ${reason}]`;
      this._log("STOP", `Paro local inmediato (${reason}).`);
      this._notifyState();
      return { ok: true, localStopped: true, physicalRequested: false, physicalConfirmed: false };
    }

    if (!apiOnline || typeof this.onSendRestCommand !== "function") {
      this.pipeline.requested = `DETENER local (${reason})`;
      this.pipeline.httpAccepted = "ADVERTENCIA: Sin red — parada física NO confirmada";
      this._log(
        "STOP",
        `Animación detenida (${reason}), pero SIN CONEXIÓN: no se garantiza parada física del vehículo.`
      );
      this._notifyState();
      return {
        ok: true,
        localStopped: true,
        physicalRequested: false,
        physicalConfirmed: false,
        warning: "Sin conectividad: la parada física no está confirmada.",
      };
    }

    try {
      const stopId = this.getCommandIdForSymbol("DETENER");
      await this.onSendRestCommand({
        comandoId: stopId,
        nombreComando: "Detener",
        origen: "GEMELO_3D_STOP",
        vehiculoId: this.activeVehicleId,
      });
      this.pipeline.requested = `DETENER (#13) [REAL · ${reason}]`;
      this.pipeline.httpAccepted = "HTTP 200 STOP solicitado en AWS (desarmado)";
      this._log("STOP", `STOP prioritario enviado a AWS (${reason}). Modo REAL desarmado.`);
      this._notifyState();
      return { ok: true, localStopped: true, physicalRequested: true, physicalConfirmed: true, wasArmed };
    } catch (err) {
      this.pipeline.httpAccepted = `STOP físico NO confirmado: ${err?.message || "Error"}`;
      this._log("ERROR", `No se pudo confirmar STOP físico: ${err?.message || "Error"}`);
      this._notifyState();
      return {
        ok: false,
        localStopped: true,
        physicalRequested: true,
        physicalConfirmed: false,
        warning: err?.message || "Error al confirmar STOP físico.",
      };
    }
  }

  /**
   * Procesa un evento WSS entrante aplicando filtro de vehículo, tipo, deduplicación,
   * rechazo de eventos obsoletos y actualización del gemelo en REAL (Puntos 8.2, 8.3, 8.4).
   */
  handleIncomingWsEvent(payload, { receivedAtMs = Date.now(), resolveCommandName = null } = {}) {
    if (!payload || typeof payload !== "object") {
      this.metrics.wsUnknownIgnored += 1;
      return { accepted: false, reason: "PAYLOAD_INVALIDO" };
    }

    const evento = String(payload.evento || "").trim().toUpperCase();
    if (!evento) {
      this.metrics.wsUnknownIgnored += 1;
      return { accepted: false, reason: "SIN_TIPO_EVENTO" };
    }

    if (evento === "CONEXION_ESTABLECIDA") {
      this.pipeline.wsReported = "WSS conectado (esperando eventos)";
      this._notifyState();
      return { accepted: true, type: evento, animated: false };
    }

    if (evento === "FIN_DEMO") {
      if (this.mode === TWIN_MODES.REAL) {
        this.motion.stop("WSS_FIN_DEMO");
      }
      this.pipeline.wsReported = "FIN_DEMO recibido por WSS";
      this._notifyState();
      return { accepted: true, type: evento, animated: this.mode === TWIN_MODES.REAL };
    }

    const supportedEvents = new Set(["NUEVO_MOVIMIENTO", "MOVIMIENTO_DEMO", "TELEMETRIA"]);
    if (!supportedEvents.has(evento)) {
      this.metrics.wsUnknownIgnored += 1;
      this._log("WSS", `Evento de tipo desconocido ignorado: «${evento}».`);
      return { accepted: false, reason: "TIPO_NO_SOPORTADO" };
    }

    // 1. Filtro estricto por vehículo activo (Punto 8.3)
    const evVehicleId = Number(payload.vehiculo_id ?? payload.datos?.vehiculo_id);
    if (Number.isFinite(evVehicleId) && evVehicleId !== Number(this.activeVehicleId)) {
      this.metrics.wsOtherVehicleIgnored += 1;
      return { accepted: false, reason: "OTRO_VEHICULO" };
    }

    // 2. Identificar comando real y validar contra catálogo (soporta IDs dinámicos por vehículo ej. 14..26)
    const cmdId = Number(payload.comando_id ?? payload.datos?.comando_id);
    const cmdName =
      payload.datos?.comando ||
      (typeof resolveCommandName === "function" ? resolveCommandName(cmdId) : "");
    const symbol = this.idToSymbol.get(cmdId) || resolveTwinSymbol(cmdId, cmdName);

    if (!symbol) {
      this.metrics.wsUnknownIgnored += 1;
      this._log("WSS", `Código de comando desconocido (#${cmdId || "?"}) ignorado.`);
      return { accepted: false, reason: "CODIGO_DESCONOCIDO" };
    }

    // 3. Correlación de secuencia / tiempo y rechazo de obsoletos (Punto 8.3)
    const seqNum = Number(payload.secuencia ?? payload.seq ?? payload.id_historial ?? payload.datos?.id_historial);
    const rawTs = payload.fecha_hora || payload.timestamp || payload.datos?.fecha_hora || "";
    const parsedTsMs = rawTs ? Date.parse(String(rawTs).replace(" ", "T")) : NaN;

    if (Number.isFinite(seqNum) && seqNum > 0 && this.lastSequenceNum > 0 && seqNum < this.lastSequenceNum) {
      this.metrics.wsStaleIgnored += 1;
      this._log("WSS", `Evento obsoleto descartado (secuencia #${seqNum} < #${this.lastSequenceNum}).`);
      return { accepted: false, reason: "OBSOLETO_SECUENCIA" };
    }

    if (Number.isFinite(parsedTsMs)) {
      if (this.reconnectedAtMs > 0 && parsedTsMs < this.reconnectedAtMs - 1000) {
        this.metrics.wsStaleIgnored += 1;
        this._log("WSS", "Evento anterior a la reconexión descartado (sin replay).");
        return { accepted: false, reason: "REPLAY_ANTIGUO" };
      }
      if (this.lastEventTimestampMs > 0 && parsedTsMs < this.lastEventTimestampMs - 250) {
        this.metrics.wsStaleIgnored += 1;
        this._log("WSS", `Evento con marca temporal obsoleta descartado (${rawTs}).`);
        return { accepted: false, reason: "OBSOLETO_TIEMPO" };
      }
    }

    // 4. Deduplicación por ID de evento/historial o huella de trama (Punto 8.3)
    const explicitId =
      payload.evento_id ?? payload.event_id ?? payload.id_historial ?? payload.datos?.id_historial ?? null;
    const dedupKey = explicitId
      ? `ID:${evVehicleId || this.activeVehicleId}:${explicitId}`
      : `FP:${evVehicleId || this.activeVehicleId}:${evento}:${cmdId}:${rawTs || Math.floor(receivedAtMs / 80)}`;

    if (this.seenEventKeys.has(dedupKey)) {
      this.metrics.wsDuplicatesIgnored += 1;
      this._log("WSS", `Evento duplicado ignorado (${dedupKey}).`);
      return { accepted: false, reason: "DUPLICADO" };
    }
    this._rememberEventKey(dedupKey);

    if (Number.isFinite(seqNum) && seqNum > this.lastSequenceNum) {
      this.lastSequenceNum = seqNum;
    }
    if (Number.isFinite(parsedTsMs) && parsedTsMs > this.lastEventTimestampMs) {
      this.lastEventTimestampMs = parsedTsMs;
    }

    // 5. Clasificación de semántica del evento (Punto 1.5)
    const isTelemetry = evento === "TELEMETRIA";
    const semantics = isTelemetry ? "TELEMETRIA_MEDIDA" : "ACEPTACION_REPLICADA_WSS";

    this.metrics.wsAcceptedCount += 1;
    this.pipeline.wsReported = `${evento}: ${TWIN_COMMAND_MAP[symbol].nombre} (#${cmdId || TWIN_COMMAND_MAP[symbol].id})`;
    this.pipeline.eventSemantics = semantics;
    this.pipeline.lastWsReceivedAtMs = receivedAtMs;

    // 6. En modo DEMO aislado no se mezclan eventos externos con la simulación local
    if (this.mode !== TWIN_MODES.REAL) {
      this._log(
        "WSS",
        `Observado en segundo plano (${evento}: ${symbol}), sin alterar simulación DEMO aislada.`
      );
      this._notifyState();
      return { accepted: true, symbol, animated: false, semantics };
    }

    // 7. En modo REAL, el evento WSS válido es la ÚNICA fuente que mueve el gemelo 3D (Punto 8.2)
    const durationMs = Number(payload.duracion_ms ?? payload.datos?.duracion_ms) || null;
    this.motion.applyCommand({
      symbol,
      commandId: cmdId || TWIN_COMMAND_MAP[symbol].id,
      label: cmdName || TWIN_COMMAND_MAP[symbol].nombre,
      durationMs,
      mode: TWIN_MODES.REAL,
      source: payload.origen || payload.datos?.origen || "WSS_REMOTO",
      isTelemetry,
    });

    this._log(
      "WSS",
      `Gemelo REAL sincronizado (${semantics}): ${symbol} (#${cmdId || TWIN_COMMAND_MAP[symbol].id})`
    );
    this._notifyState();
    return { accepted: true, symbol, animated: true, semantics };
  }

  /**
   * Registra la latencia exacta entre la recepción del evento WSS y el primer frame renderizado (Punto 8.4).
   */
  markFrameRendered(renderedAtMs = Date.now()) {
    if (this.pipeline.lastWsReceivedAtMs > 0) {
      const lat = Math.max(0, Math.round(renderedAtMs - this.pipeline.lastWsReceivedAtMs));
      this.pipeline.lastRenderLatencyMs = lat;
      this.pipeline.lastWsReceivedAtMs = 0;
      return lat;
    }
    return null;
  }

  handleWsDisconnected(reason = "WSS_DESCONECTADO") {
    this.disarmReal(reason);
    this.pipeline.wsReported = `Desconectado (${reason})`;
    this._notifyState();
  }

  /**
   * Al reconectar WSS: marca pose desconocida y nunca reproduce órdenes viejas (Punto 8.5).
   */
  handleWsReconnected(nowMs = Date.now()) {
    this.reconnectedAtMs = nowMs;
    this.realArmed = false;
    this.motion.markPoseUnknown("RECONEXION_WSS");
    this.pipeline.wsReported = "WSS reconectado · Pose desconocida (sin replay)";
    this.pipeline.eventSemantics = "POSE_DESCONOCIDA_SIN_TELEMETRIA";
    this._log(
      "WSS",
      "Reconexión WSS detectada: pose marcada como DESCONOCIDA (sin sensores) y sin reproducir órdenes antiguas. Rearme manual requerido."
    );
    this._notifyState();
  }

  _rememberEventKey(key) {
    this.seenEventKeys.add(key);
    this.seenEventQueue.push(key);
    while (this.seenEventQueue.length > this.maxSeenKeys) {
      const oldest = this.seenEventQueue.shift();
      this.seenEventKeys.delete(oldest);
    }
  }

  _log(tag, msg) {
    if (typeof this.onLog === "function") {
      this.onLog(tag, msg);
    }
  }

  _notifyState() {
    if (typeof this.onSyncStateChange === "function") {
      this.onSyncStateChange(this.getStatusSnapshot());
    }
  }

  getStatusSnapshot() {
    return {
      mode: this.mode,
      realArmed: this.realArmed,
      activeVehicleId: this.activeVehicleId,
      activeSource: this.activeSource,
      pipeline: { ...this.pipeline },
      metrics: { ...this.metrics },
      motion: this.motion.getSnapshot(),
    };
  }
}
