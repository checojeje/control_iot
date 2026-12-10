/**
 * @file twin.js
 * @description Controlador visual Three.js del Gemelo Digital (Práctica 5.4).
 * - Escena PBR con iluminación de estudio, sombras suaves, suelo métrico 1:64 y OrbitControls 360°.
 * - Bucle único requestAnimationFrame con delta de tiempo acotado, medidor real de FPS y pausa al ocultar vista.
 * - Vistas rápidas de contraste (6 vistas equivalentes), zoom, pantalla completa, restablecimiento visual
 *   (separado de STOP físico), modo DEMO aislado y modo REAL sincronizado exclusivamente por WSS.
 * - Panel de pruebas individuales de articulaciones, tabla dimensional Real vs. Virtual y simuladores Prueba D.
 */

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {
  TWIN_MODES,
  TWIN_POSE_STATUS,
  TWIN_KINEMATICS,
  TWIN_COMMAND_MAP,
  TWIN_DIMENSIONS_TABLE,
  TWIN_CAMERA_PRESETS,
  TWIN_VEHICLE_SPEC,
} from "./twin-config.js?v=13";
import { buildExcavatorTwinModel, createWorkshopFloorTexture } from "./twin-model.js?v=13";
import { TwinMotionEngine } from "./twin-motion.js?v=13";
import { TwinSyncController } from "./twin-sync.js?v=13";
import { showErrorBanner, hideErrorBanner } from "./ui.js?v=13";

export class DigitalTwinManager {
  constructor({
    getInfrastructureStatus,
    getActiveVehicleId,
    getCommandNameById,
    onSendRestCommand,
    onSimulateWsDrop,
    onSwitchSourceView,
  }) {
    this.getInfrastructureStatus = getInfrastructureStatus;
    this.getActiveVehicleId = getActiveVehicleId;
    this.getCommandNameById = getCommandNameById;
    this.onSendRestCommand = onSendRestCommand;
    this.onSimulateWsDrop = onSimulateWsDrop;
    this.onSwitchSourceView = onSwitchSourceView;

    this.stageEl = document.getElementById("twin-canvas-host");
    this.loadingEl = document.getElementById("twin-loading-overlay");
    this.consoleEl = document.getElementById("twin-console");

    this.motion = new TwinMotionEngine({
      onStateEvent: (type, detail) => this.handleMotionEvent(type, detail),
    });

    this.sync = new TwinSyncController({
      motionEngine: this.motion,
      onSendRestCommand: (args) => this.onSendRestCommand(args),
      onLog: (tag, msg) => this.appendLog(tag, msg, this.toneForTag(tag)),
      onSyncStateChange: (snap) => this.renderSyncHUD(snap),
    });

    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;
    this.modelBundle = null;
    this.resizeObserver = null;

    this.isInitialized = false;
    this.isViewVisible = false;
    this.rafId = null;
    this.lastFrameTimeMs = 0;
    this.fpsFrames = 0;
    this.fpsSampleStartMs = 0;
    this.currentFps = 0;
    this.lastHudUpdateMs = 0;
  }

  init() {
    this.renderDimensionsTable();
    this.renderCommandPad();
    this.bindEvents();
    this.renderSyncHUD(this.sync.getStatusSnapshot());
    this.appendLog(
      "GEMELO",
      `Gemelo Digital 5.4 listo (${TWIN_VEHICLE_SPEC.modelName}). Modo DEMO local activo por defecto.`,
      "info"
    );
  }

  /**
   * Se invoca al abrir la pestaña GEMELO 3D: inicializa WebGL/Three.js bajo demanda y arranca el único bucle rAF.
   */
  onViewActivated() {
    this.isViewVisible = true;
    const activeVeh = this.getActiveVehicleId ? this.getActiveVehicleId() : 1;
    this.sync.setActiveVehicleId(activeVeh);

    if (!this.isInitialized) {
      this.setupThreeScene();
    }
    this.handleResize();
    this.startRenderLoop();
    this.renderSyncHUD(this.sync.getStatusSnapshot());
  }

  onViewDeactivated() {
    this.isViewVisible = false;
    this.stopRenderLoop();
  }

  isRealArmed() {
    return this.sync.mode === TWIN_MODES.REAL && this.sync.realArmed;
  }

  async handleSafetyDisarm(reason = "CAMBIO_DE_VISTA", { isError = false } = {}) {
    if (this.isRealArmed()) {
      const infra = this.getInfrastructureStatus();
      await this.sync.triggerPriorityStop({
        reason,
        apiOnline: Boolean(infra?.apiOnline && navigator.onLine && !isError),
      });
    } else {
      this.motion.stop(reason);
      this.renderSyncHUD(this.sync.getStatusSnapshot());
    }
  }

  handleVehicleChanged(newVehicleId) {
    this.sync.setActiveVehicleId(newVehicleId);
  }

  syncCatalog(commands = []) {
    this.sync.syncCatalog(commands);
    this.renderCommandPad();
  }

  handleWsDisconnected(reason = "WSS_DESCONECTADO") {
    this.sync.handleWsDisconnected(reason);
  }

  handleWsReconnected() {
    this.sync.handleWsReconnected(Date.now());
  }

  handleSharedWsEvent(payload) {
    const activeVeh = this.getActiveVehicleId ? this.getActiveVehicleId() : 1;
    this.sync.activeVehicleId = Number(activeVeh) || 1;
    this.sync.handleIncomingWsEvent(payload, {
      receivedAtMs: Date.now(),
      resolveCommandName: (id) =>
        typeof this.getCommandNameById === "function" ? this.getCommandNameById(id) : "",
    });
  }

  notifyActiveSource(sourceLabel) {
    this.sync.setActiveSource(sourceLabel);
  }

  // ===========================================================================
  // ESCENA THREE.JS, ILUMINACIÓN PBR, SOMBRAS, SUELO MÉTRICO Y ORBITCONTROLS
  // ===========================================================================
  setupThreeScene() {
    if (!this.stageEl) return;
    this.setLoadingState(true, "Inicializando motor WebGL PBR y excavadora 1:64...");

    try {
      const width = Math.max(this.stageEl.clientWidth || 640, 300);
      const height = Math.max(this.stageEl.clientHeight || 420, 260);

      this.scene = new THREE.Scene();
      this.scene.background = new THREE.Color(0x070d18);
      this.scene.fog = new THREE.Fog(0x070d18, 0.72, 2.2);

      this.camera = new THREE.PerspectiveCamera(40, width / height, 0.005, 8);
      const p0 = TWIN_CAMERA_PRESETS.iso45;
      this.camera.position.set(...p0.pos);

      this.renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: "high-performance",
      });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.setSize(width, height);
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.15;

      this.stageEl.textContent = "";
      this.stageEl.appendChild(this.renderer.domElement);

      // OrbitControls suaves 360° + zoom con límites seguros para no traspasar el suelo
      this.controls = new OrbitControls(this.camera, this.renderer.domElement);
      this.controls.target.set(...p0.target);
      this.controls.enableDamping = true;
      this.controls.dampingFactor = 0.08;
      this.controls.minDistance = 0.095;
      this.controls.maxDistance = 0.95;
      this.controls.maxPolarAngle = Math.PI * 0.485;
      this.controls.update();

      // Iluminación de estudio de 3 puntos (Hemisférica + Key cálida con sombra + Rim cian)
      const hemi = new THREE.HemisphereLight(0xe2eeff, 0x162033, 0.95);
      hemi.position.set(0, 1.2, 0);
      this.scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xfff5e4, 2.1);
      keyLight.position.set(0.32, 0.55, 0.28);
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.width = 1024;
      keyLight.shadow.mapSize.height = 1024;
      keyLight.shadow.camera.near = 0.05;
      keyLight.shadow.camera.far = 1.8;
      const sc = 0.42;
      keyLight.shadow.camera.left = -sc;
      keyLight.shadow.camera.right = sc;
      keyLight.shadow.camera.top = sc;
      keyLight.shadow.camera.bottom = -sc;
      keyLight.shadow.bias = -0.0004;
      this.scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.85);
      rimLight.position.set(-0.35, 0.26, -0.32);
      this.scene.add(rimLight);

      const fillLight = new THREE.DirectionalLight(0xfef3c7, 0.45);
      fillLight.position.set(0.28, 0.14, -0.22);
      this.scene.add(fillLight);

      // Suelo técnico con tapete de taller a escala métrica real (1.2 m × 1.2 m)
      const floorTex = createWorkshopFloorTexture();
      const floorMat = new THREE.MeshStandardMaterial({
        map: floorTex,
        roughness: 0.84,
        metalness: 0.1,
      });
      const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.2), floorMat);
      floorMesh.rotation.x = -Math.PI / 2;
      floorMesh.position.y = -0.0004;
      floorMesh.receiveShadow = true;
      this.scene.add(floorMesh);

      // Modelo 3D PBR articulado de la Mini Excavadora 1:64 «970 TOP · TRUCK»
      this.modelBundle = buildExcavatorTwinModel();
      this.scene.add(this.modelBundle.root);
      this.modelBundle.applyMotionSnapshot(this.motion.getSnapshot(), 0);

      // ResizeObserver para escritorio, móvil y pantalla completa
      if (typeof ResizeObserver !== "undefined") {
        this.resizeObserver = new ResizeObserver(() => this.handleResize());
        this.resizeObserver.observe(this.stageEl);
      }
      window.addEventListener("resize", () => this.handleResize());

      this.isInitialized = true;
      this.setLoadingState(false);
      this.appendLog(
        "THREE",
        "Escena Three.js PBR cargada (jerarquía 7 nodos + 4 pistones telescópicos + orugas animadas).",
        "success"
      );
    } catch (err) {
      this.setLoadingState(true, `Error WebGL: ${err?.message || "Tu navegador no soporta WebGL"}`);
      showErrorBanner(`No se pudo inicializar el visor 3D WebGL: ${err?.message || err}`);
      this.appendLog("ERROR", `Fallo inicializando Three.js: ${err?.message || err}`, "error");
    }
  }

  handleResize() {
    if (!this.renderer || !this.camera || !this.stageEl) return;
    const width = Math.max(this.stageEl.clientWidth || 320, 240);
    const height = Math.max(this.stageEl.clientHeight || 280, 220);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  applyCameraPreset(presetKey) {
    const preset = TWIN_CAMERA_PRESETS[presetKey] || TWIN_CAMERA_PRESETS.iso45;
    if (!this.camera || !this.controls) return;
    const snap = this.motion.getSnapshot();
    const cx = snap.chassis.x;
    const cz = snap.chassis.z;
    this.camera.position.set(cx + preset.pos[0], preset.pos[1], cz + preset.pos[2]);
    this.controls.target.set(cx + preset.target[0], preset.target[1], cz + preset.target[2]);
    this.controls.update();

    document.querySelectorAll(".twin-cam-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.cam === presetKey);
    });
  }

  /**
   * Bucle único requestAnimationFrame con delta de tiempo en segundos acotado (Punto 7.2).
   */
  startRenderLoop() {
    if (this.rafId !== null || !this.isInitialized) return;
    this.lastFrameTimeMs = performance.now();
    this.fpsSampleStartMs = this.lastFrameTimeMs;
    this.fpsFrames = 0;

    const tick = (nowMs) => {
      if (!this.isViewVisible) {
        this.rafId = null;
        return;
      }
      this.rafId = requestAnimationFrame(tick);

      try {
        const rawDtSec = Math.max(0, (nowMs - this.lastFrameTimeMs) / 1000);
        this.lastFrameTimeMs = nowMs;
        const safeDt = Math.min(rawDtSec, TWIN_KINEMATICS.MAX_DT_SEC);

        // Integrar cinemática continua por delta de tiempo
        const snapshot = this.motion.step(safeDt);

        // Aplicar pose a nodos 3D, orugas y pistones
        if (this.modelBundle) {
          this.modelBundle.applyMotionSnapshot(snapshot, safeDt);
        }

        this.controls?.update();
        this.renderer?.render(this.scene, this.camera);

        // Medir latencia recepción WSS -> primer renderizado (Punto 8.4)
        const latMs = this.sync.markFrameRendered(Date.now());
        if (latMs !== null) {
          const latEl = document.getElementById("twin-latency-val");
          if (latEl) latEl.textContent = `${latMs} ms`;
        }

        // Medir FPS en vivo (Punto 11.4)
        this.fpsFrames += 1;
        if (nowMs - this.fpsSampleStartMs >= 650) {
          this.currentFps = Math.round((this.fpsFrames * 1000) / (nowMs - this.fpsSampleStartMs));
          this.fpsFrames = 0;
          this.fpsSampleStartMs = nowMs;
          const fpsEl = document.getElementById("twin-fps-val");
          if (fpsEl) fpsEl.textContent = `${this.currentFps} FPS`;
        }

        // Refrescar telemetría articular cada ~110 ms sin saturar DOM
        if (nowMs - this.lastHudUpdateMs >= 110) {
          this.lastHudUpdateMs = nowMs;
          this.renderKinematicTelemetry(snapshot);
        }
      } catch (err) {
        this.appendLog("ERROR", `Error en frame 3D: ${err?.message || err}`, "error");
      }
    };

    this.rafId = requestAnimationFrame(tick);
  }

  stopRenderLoop() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  handleMotionEvent(type, detail) {
    if (type === "LIMIT_REACHED") {
      this.appendLog(
        "LIMITE",
        `Tope angular seguro alcanzado en «${detail.joint}»; articulación detenida sin forzar mecanismo.`,
        "warn"
      );
    } else if (type === "DURATION_END") {
      this.appendLog(
        "CINEMATICA",
        `Pulso acotado finalizado automáticamente para ${detail.symbol} (protección contra ausencia de STOP).`,
        "info"
      );
    } else if (type === "AUX" && detail?.symbol === "SONIDO") {
      this.playSubtleHornBeep();
    }
    this.renderSyncHUD(this.sync.getStatusSnapshot());
  }

  playSubtleHornBeep() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = 520;
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.24);
      setTimeout(() => ctx.close().catch(() => {}), 320);
    } catch (_) {
      // Navegador puede bloquear audio sin gesto previo
    }
  }

  // ===========================================================================
  // RENDERIZADO DE HUD, TELEMETRÍA ARTICULAR, TABLA DIMENSIONAL Y BOTONERA
  // ===========================================================================
  setLoadingState(visible, message = "") {
    if (!this.loadingEl) return;
    this.loadingEl.classList.toggle("d-none", !visible);
    if (message) {
      const span = this.loadingEl.querySelector("span");
      if (span) span.textContent = message;
    }
  }

  renderSyncHUD(snap) {
    if (!snap) return;

    const modeBadge = document.getElementById("twin-mode-badge");
    if (modeBadge) {
      if (snap.mode === TWIN_MODES.DEMO) {
        modeBadge.textContent = "DEMO · LOCAL";
        modeBadge.className = "cv-state-pill state-propuesta";
      } else if (snap.realArmed) {
        modeBadge.textContent = "REAL · ARMADO (WSS)";
        modeBadge.className = "cv-state-pill state-confirmado";
      } else {
        modeBadge.textContent = "REAL · DESARMADO";
        modeBadge.className = "cv-state-pill state-desarmado";
      }
    }

    const poseBadge = document.getElementById("twin-pose-badge");
    if (poseBadge) {
      const p = snap.motion.poseStatus;
      if (p === TWIN_POSE_STATUS.TELEMETRIA_MEDIDA) {
        poseBadge.textContent = "Telemetría Medida";
        poseBadge.className = "status-badge online";
      } else if (p === TWIN_POSE_STATUS.ESTIMADA_WSS) {
        poseBadge.textContent = "Pose Estimada (WSS · Sin sensores)";
        poseBadge.className = "status-badge checking";
      } else if (p === TWIN_POSE_STATUS.DESCONOCIDA) {
        poseBadge.textContent = "Pose Desconocida (Sin telemetría)";
        poseBadge.className = "status-badge offline";
      } else {
        poseBadge.textContent = "Pose Estimada (DEMO Local)";
        poseBadge.className = "status-badge online";
      }
    }

    const btnDemo = document.getElementById("btn-twin-mode-demo");
    const btnReal = document.getElementById("btn-twin-mode-real");
    if (btnDemo) btnDemo.classList.toggle("active", snap.mode === TWIN_MODES.DEMO);
    if (btnReal) btnReal.classList.toggle("active", snap.mode === TWIN_MODES.REAL);

    const btnArm = document.getElementById("btn-twin-arm-real");
    if (btnArm) {
      const isReal = snap.mode === TWIN_MODES.REAL;
      btnArm.disabled = !isReal;
      btnArm.classList.toggle("armed", isReal && snap.realArmed);
      btnArm.textContent = "";
      const ic = document.createElement("i");
      ic.className = snap.realArmed ? "bi bi-shield-fill-check" : "bi bi-broadcast-pin";
      const sp = document.createElement("span");
      sp.textContent = snap.realArmed ? "Desarmar REAL" : "Autorizar Envío REAL";
      btnArm.append(ic, sp);
    }

    const jointPanel = document.getElementById("twin-demo-joints-panel");
    if (jointPanel) {
      jointPanel.classList.toggle("opacity-50", snap.mode !== TWIN_MODES.DEMO);
    }

    const semanticsFriendly = {
      SIMULACION_LOCAL: "DEMO Local",
      ACEPTACION_REPLICADA_WSS: "WSS Replicado",
      ESPERANDO_WSS_VALIDO: "En espera",
      POSE_DESCONOCIDA_SIN_TELEMETRIA: "Sin telemetría",
      TELEMETRIA_MEDIDA: "Telemetría",
    };

    const setPipe = (id, text) => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };
    setPipe("twin-pipe-requested", snap.pipeline.requested);
    setPipe("twin-pipe-http", snap.pipeline.httpAccepted);
    setPipe("twin-pipe-wss", snap.pipeline.wsReported);
    setPipe("twin-last-cmd-val", snap.motion.lastCommandSummary);
    setPipe("twin-source-val", snap.activeSource);
    setPipe("twin-vehicle-val", `Vehículo #${snap.activeVehicleId}`);
    setPipe(
      "twin-semantics-val",
      semanticsFriendly[snap.pipeline.eventSemantics] || snap.pipeline.eventSemantics
    );

    const metricsEl = document.getElementById("twin-sync-counters");
    if (metricsEl) {
      const m = snap.metrics;
      metricsEl.textContent = `WSS OK: ${m.wsAcceptedCount} · Duplicados: ${m.wsDuplicatesIgnored} · Obsoletos: ${m.wsStaleIgnored} · Desconocidos: ${m.wsUnknownIgnored}`;
    }

    this.renderKinematicTelemetry(snap.motion);
  }

  renderKinematicTelemetry(m) {
    if (!m) return;
    const deg = (rad) => `${Math.round((rad * 180) / Math.PI)}°`;
    const set = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    set("twin-val-turret", deg(m.joints.turret));
    set("twin-val-boom", deg(m.joints.boom));
    set("twin-val-stick", deg(m.joints.stick));
    set("twin-val-bucket", deg(m.joints.bucket));
    set("twin-val-pos", `${(m.chassis.x * 100).toFixed(1)}, ${(m.chassis.z * 100).toFixed(1)} cm`);
    set("twin-val-heading", deg(m.chassis.heading));
    set("twin-val-vel", `${(m.tracks.linearVel * 100).toFixed(1)} cm/s`);
    set("twin-val-gear", m.speedGear?.label || "Normal (1.0×)");
    set("twin-val-light", m.lightOn ? "Baliza ON" : "Baliza OFF");

    // Sincronizar sliders de inspección si no los está arrastrando el usuario
    const syncSlider = (id, rad) => {
      const sl = document.getElementById(id);
      if (sl && document.activeElement !== sl) {
        sl.value = String(Math.round((rad * 180) / Math.PI));
      }
    };
    syncSlider("rng-twin-turret", m.joints.turret);
    syncSlider("rng-twin-boom", m.joints.boom);
    syncSlider("rng-twin-stick", m.joints.stick);
    syncSlider("rng-twin-bucket", m.joints.bucket);
  }

  renderCommandPad() {
    const grid = document.getElementById("twin-cmd-grid");
    if (!grid) return;
    grid.textContent = "";

    const groups = [
      {
        title: "Tracción (Mantén pulsado o toca)",
        items: [
          { sym: "AVANZAR", icon: "bi-arrow-up-circle-fill", cls: "twin-btn-drive", holdable: true },
          { sym: "RETROCEDER", icon: "bi-arrow-down-circle-fill", cls: "twin-btn-drive", holdable: true },
          { sym: "GIRAR_IZQUIERDA", icon: "bi-arrow-left-circle-fill", cls: "twin-btn-drive", holdable: true },
          { sym: "GIRAR_DERECHA", icon: "bi-arrow-right-circle-fill", cls: "twin-btn-drive", holdable: true },
        ],
      },
      {
        title: "Torreta 330° y Brazo Excavador",
        items: [
          { sym: "CABINA_IZQUIERDA", icon: "bi-arrow-counterclockwise", cls: "twin-btn-turret", holdable: true },
          { sym: "CABINA_DERECHA", icon: "bi-arrow-clockwise", cls: "twin-btn-turret", holdable: true },
          { sym: "SUBIR_GARRA", icon: "bi-box-arrow-up", cls: "twin-btn-arm", holdable: true },
          { sym: "BAJAR_GARRA", icon: "bi-box-arrow-in-down", cls: "twin-btn-arm", holdable: true },
        ],
      },
      {
        title: "Sistemas Auxiliares",
        cols3: true,
        items: [
          { sym: "LUZ", icon: "bi-lightbulb-fill", cls: "twin-btn-aux", holdable: false },
          { sym: "SONIDO", icon: "bi-volume-up-fill", cls: "twin-btn-aux", holdable: false },
          { sym: "VELOCIDAD", icon: "bi-speedometer2", cls: "twin-btn-aux", holdable: false },
        ],
      },
    ];

    const frag = document.createDocumentFragment();
    for (const grp of groups) {
      const block = document.createElement("div");
      block.className = "twin-cmd-group";

      const lbl = document.createElement("div");
      lbl.className = "twin-cmd-group-title";
      lbl.textContent = grp.title;
      block.appendChild(lbl);

      const subGrid = document.createElement("div");
      subGrid.className = grp.cols3 ? "twin-cmd-subgrid cols-3" : "twin-cmd-subgrid cols-4";

      for (const item of grp.items) {
        const cfg = TWIN_COMMAND_MAP[item.sym];
        const realId = this.sync.getCommandIdForSymbol(item.sym);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `twin-cmd-btn ${item.cls}`;
        btn.dataset.symbol = item.sym;
        btn.title = `${cfg.nombre} (#${realId}) — ${cfg.description}`;

        const ic = document.createElement("i");
        ic.className = `bi ${item.icon}`;
        const sp = document.createElement("span");
        sp.textContent = cfg.nombre;
        const tag = document.createElement("small");
        tag.textContent = `#${realId}`;

        btn.append(ic, sp, tag);

        if (!item.holdable) {
          btn.addEventListener("click", async () => {
            hideErrorBanner();
            const res = await this.sync.requestCommand({ symbol: item.sym });
            if (!res.ok && res.reason) showErrorBanner(res.reason);
          });
        } else {
          let isHolding = false;
          let pressAt = 0;
          let releaseTimer = null;

          const startHold = async (e) => {
            if (e && e.type === "pointerdown" && e.button !== 0 && e.pointerType === "mouse") return;
            if (isHolding) return;
            if (e) e.preventDefault();
            if (releaseTimer) {
              clearTimeout(releaseTimer);
              releaseTimer = null;
            }
            isHolding = true;
            pressAt = Date.now();
            btn.classList.add("holding");
            if (e?.pointerId !== undefined) {
              try {
                btn.setPointerCapture(e.pointerId);
              } catch (_) {}
            }
            hideErrorBanner();
            const res = await this.sync.requestCommand({
              symbol: item.sym,
              durationMs: 1800,
              autoStopRealAfterMs: 1800,
            });
            if (!res.ok && res.reason) {
              isHolding = false;
              btn.classList.remove("holding");
              showErrorBanner(res.reason);
            }
          };

          const endHold = (e) => {
            if (!isHolding) return;
            if (e) e.preventDefault();
            isHolding = false;
            const elapsed = Date.now() - pressAt;
            // Si fue un toque corto, dejar un pulso limpio de 380 ms y detener automáticamente
            const waitMs = Math.max(0, 380 - elapsed);
            releaseTimer = setTimeout(() => {
              releaseTimer = null;
              btn.classList.remove("holding");
              this.sync.releaseActiveMove("BOTON_LIBERADO");
            }, waitMs);
          };

          btn.addEventListener("pointerdown", startHold);
          btn.addEventListener("pointerup", endHold);
          btn.addEventListener("pointercancel", endHold);
          btn.addEventListener("lostpointercapture", endHold);
          btn.addEventListener("keydown", (e) => {
            if ((e.code === "Space" || e.code === "Enter") && !e.repeat) startHold(e);
          });
          btn.addEventListener("keyup", (e) => {
            if (e.code === "Space" || e.code === "Enter") endHold(e);
          });
          btn.addEventListener("blur", () => {
            if (isHolding) endHold();
          });
        }

        subGrid.appendChild(btn);
      }

      block.appendChild(subGrid);
      frag.appendChild(block);
    }
    grid.appendChild(frag);
  }

  renderDimensionsTable() {
    const tbody = document.getElementById("twin-dimensions-tbody");
    if (!tbody) return;
    tbody.textContent = "";

    const frag = document.createDocumentFragment();
    for (const row of TWIN_DIMENSIONS_TABLE) {
      const relErr = Math.abs((row.virtualMm - row.refMm) / row.refMm) * 100;
      const tr = document.createElement("tr");

      const c1 = document.createElement("td");
      c1.className = "fw-semibold";
      c1.textContent = row.parte;

      const c2 = document.createElement("td");
      c2.className = "font-monospace text-end";
      c2.textContent = `${row.refMm.toFixed(1)} mm`;

      const c3 = document.createElement("td");
      c3.className = "font-monospace text-end text-info";
      c3.textContent = `${row.virtualMm.toFixed(1)} mm`;

      const c4 = document.createElement("td");
      c4.className = "font-monospace text-end text-success";
      c4.textContent = `${relErr.toFixed(2)} %`;

      const c5 = document.createElement("td");
      c5.className = "small text-secondary";
      c5.textContent = row.nota;

      tr.append(c1, c2, c3, c4, c5);
      frag.appendChild(tr);
    }
    tbody.appendChild(frag);
  }

  toneForTag(tag) {
    if (tag === "ERROR") return "error";
    if (tag === "STOP" || tag === "SEGURIDAD" || tag === "LIMITE") return "warn";
    if (tag === "REAL" || tag === "THREE" || tag === "REST") return "success";
    return "info";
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

    while (this.consoleEl.children.length > 70) {
      this.consoleEl.removeChild(this.consoleEl.lastElementChild);
    }
  }

  // ===========================================================================
  // EVENTOS DE INTERFAZ, CÁMARA, PRUEBA DE ARTICULACIONES Y SIMULADORES PRUEBA D
  // ===========================================================================
  bindEvents() {
    // Sub-pestañas organizadas del panel derecho del Gemelo 3D
    document.querySelectorAll(".twin-subtab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.twinTab;
        document.querySelectorAll(".twin-subtab-btn").forEach((b) => {
          b.classList.toggle("active", b.dataset.twinTab === target);
        });
        ["controls", "joints", "specs"].forEach((paneKey) => {
          document.getElementById(`twin-pane-${paneKey}`)?.classList.toggle("d-none", paneKey !== target);
        });
      });
    });

    // Cambio DEMO / REAL
    document.getElementById("btn-twin-mode-demo")?.addEventListener("click", async () => {
      hideErrorBanner();
      if (this.isRealArmed()) {
        const infra = this.getInfrastructureStatus();
        await this.sync.triggerPriorityStop({
          reason: "CAMBIO_REAL_A_DEMO",
          apiOnline: Boolean(infra?.apiOnline && navigator.onLine),
        });
      }
      this.sync.switchToDemo("SELECCION_DEMO");
    });

    document.getElementById("btn-twin-mode-real")?.addEventListener("click", () => {
      hideErrorBanner();
      this.sync.mode = TWIN_MODES.REAL;
      this.sync.realArmed = false;
      this.motion.markPoseUnknown("ENTRADA_MODO_REAL_DESARMADO");
      this.sync.pipeline.requested = "Modo REAL desarmado (autoriza explícitamente)";
      this.sync.pipeline.httpAccepted = "Bloqueado hasta pulsar «Autorizar Envío REAL»";
      this.sync.pipeline.eventSemantics = "ESPERANDO_WSS_VALIDO";
      this.appendLog(
        "SEGURIDAD",
        "Modo REAL seleccionado en estado DESARMADO. Verifica zona despejada, parada local y watchdog físico antes de autorizar.",
        "warn"
      );
      this.renderSyncHUD(this.sync.getStatusSnapshot());
    });

    document.getElementById("btn-twin-arm-real")?.addEventListener("click", async () => {
      hideErrorBanner();
      if (this.sync.realArmed) {
        const infra = this.getInfrastructureStatus();
        await this.sync.triggerPriorityStop({
          reason: "DESARME_MANUAL",
          apiOnline: Boolean(infra?.apiOnline && navigator.onLine),
        });
        return;
      }

      const infra = this.getInfrastructureStatus();
      const activeVeh = this.getActiveVehicleId ? this.getActiveVehicleId() : 1;
      const res = this.sync.armReal({
        apiOnline: Boolean(infra?.apiOnline),
        wsOnline: Boolean(infra?.wsOnline),
        vehicleId: activeVeh,
      });
      if (!res.ok && res.reason) {
        showErrorBanner(res.reason);
      }
    });

    // Paro prioritario accesible
    document.getElementById("btn-twin-stop")?.addEventListener("click", async () => {
      hideErrorBanner();
      const infra = this.getInfrastructureStatus();
      const res = await this.sync.triggerPriorityStop({
        reason: "BOTON_STOP_GEMELO",
        apiOnline: Boolean(infra?.apiOnline && navigator.onLine),
      });
      if (res?.warning) {
        showErrorBanner(res.warning);
      }
    });

    // Botones de 6 vistas equivalentes + restablecimiento visual + pantalla completa
    document.querySelectorAll(".twin-cam-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.applyCameraPreset(btn.dataset.cam);
      });
    });

    document.getElementById("btn-twin-reset-view")?.addEventListener("click", () => {
      this.motion.resetVisualPose(this.sync.mode);
      this.applyCameraPreset("iso45");
      this.appendLog(
        "VISUAL",
        "Restablecimiento estrictamente VISUAL (cámara y pose virtual). No se envió ningún reset físico.",
        "info"
      );
      this.renderSyncHUD(this.sync.getStatusSnapshot());
    });

    document.getElementById("btn-twin-fullscreen")?.addEventListener("click", async () => {
      const container = document.getElementById("twin-viewport-card");
      if (!container) return;
      try {
        if (!document.fullscreenElement && container.requestFullscreen) {
          await container.requestFullscreen();
        } else if (document.fullscreenElement && document.exitFullscreen) {
          await document.exitFullscreen();
        }
      } catch (_) {
        this.appendLog("VISUAL", "Pantalla completa no compatible en este navegador.", "warn");
      }
    });

    // Sliders de inspección articular individual (SOLO DEMO)
    [
      { id: "rng-twin-turret", joint: "turret" },
      { id: "rng-twin-boom", joint: "boom" },
      { id: "rng-twin-stick", joint: "stick" },
      { id: "rng-twin-bucket", joint: "bucket" },
    ].forEach(({ id, joint }) => {
      document.getElementById(id)?.addEventListener("input", (e) => {
        if (this.sync.mode !== TWIN_MODES.DEMO) return;
        const rad = (Number(e.target.value) * Math.PI) / 180;
        this.motion.stop("INSPECCION_MANUAL_DEMO");
        this.motion.setJointAngleSafe(joint, rad);
        this.renderKinematicTelemetry(this.motion.getSnapshot());
      });
    });

    // Botones de prueba individual de oruga izquierda / derecha (SOLO DEMO — Punto 6.3)
    document.getElementById("btn-twin-test-track-l")?.addEventListener("click", () => {
      if (this.sync.mode !== TWIN_MODES.DEMO) {
        showErrorBanner("La prueba individual de orugas está restringida al modo DEMO.");
        return;
      }
      this.motion.applyManualJointPulse({ target: "track_left", direction: 1, durationMs: 850 });
      this.appendLog("DEMO", "Prueba individual de oruga IZQUIERDA (giro diferencial horario).", "info");
    });

    document.getElementById("btn-twin-test-track-r")?.addEventListener("click", () => {
      if (this.sync.mode !== TWIN_MODES.DEMO) {
        showErrorBanner("La prueba individual de orugas está restringida al modo DEMO.");
        return;
      }
      this.motion.applyManualJointPulse({ target: "track_right", direction: 1, durationMs: 850 });
      this.appendLog("DEMO", "Prueba individual de oruga DERECHA (giro diferencial antihorario).", "info");
    });

    // Accesos rápidos a las 4 fuentes centralizadas (con cambio seguro + STOP)
    document.querySelectorAll(".twin-source-jump-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.jumpView;
        if (target && typeof this.onSwitchSourceView === "function") {
          this.onSwitchSourceView(target);
        }
      });
    });

    // Simuladores obligatorios de Prueba D (Punto 12.4)
    document.getElementById("btn-twin-sim-ws-drop")?.addEventListener("click", () => {
      this.appendLog("PRUEBA_D", "Simulando caída de WebSocket WSS...", "warn");
      if (typeof this.onSimulateWsDrop === "function") {
        this.onSimulateWsDrop();
      }
    });

    document.getElementById("btn-twin-sim-dup")?.addEventListener("click", () => {
      const veh = this.sync.activeVehicleId;
      const dupPayload = {
        evento: "NUEVO_MOVIMIENTO",
        evento_id: "SIM_DUP_504",
        vehiculo_id: veh,
        comando_id: 4,
        datos: { comando: "Cabina Derecha", origen: "PRUEBA_D" },
        fecha_hora: new Date().toISOString(),
      };
      const first = this.sync.handleIncomingWsEvent(dupPayload);
      const second = this.sync.handleIncomingWsEvent(dupPayload);
      this.appendLog(
        "PRUEBA_D",
        `Evento duplicado SIM_DUP_504: 1°=${first.accepted ? "ACEPTADO" : first.reason} | 2°=${second.accepted ? "ACEPTADO" : second.reason}`,
        "warn"
      );
    });

    document.getElementById("btn-twin-sim-stale")?.addEventListener("click", () => {
      const veh = this.sync.activeVehicleId;
      const oldTs = new Date(Date.now() - 120000).toISOString();
      const res = this.sync.handleIncomingWsEvent({
        evento: "NUEVO_MOVIMIENTO",
        vehiculo_id: veh,
        comando_id: 1,
        secuencia: 1,
        fecha_hora: oldTs,
        datos: { comando: "Avanzar", origen: "PRUEBA_D_OBSOLETO" },
      });
      this.appendLog(
        "PRUEBA_D",
        `Evento obsoleto (-120 s): ${res.accepted ? "ACEPTADO" : `RECHAZADO (${res.reason})`}`,
        "warn"
      );
    });

    document.getElementById("btn-twin-sim-unknown")?.addEventListener("click", () => {
      const res = this.sync.handleIncomingWsEvent({
        evento: "NUEVO_MOVIMIENTO",
        vehiculo_id: this.sync.activeVehicleId,
        comando_id: 999,
        datos: { comando: "VOLAR_TURBO" },
      });
      this.appendLog(
        "PRUEBA_D",
        `Código desconocido (#999 VOLAR_TURBO): ${res.accepted ? "ACEPTADO" : `RECHAZADO (${res.reason})`}`,
        "warn"
      );
    });

    document.getElementById("btn-twin-clear-console")?.addEventListener("click", () => {
      if (this.consoleEl) this.consoleEl.textContent = "";
    });

    // Atajo Escape en vista GEMELO 3D para STOP prioritario
    window.addEventListener("keydown", (e) => {
      const viewTwin = document.getElementById("view-twin");
      if (!viewTwin || viewTwin.classList.contains("d-none")) return;
      if (e.code === "Escape") {
        e.preventDefault();
        const infra = this.getInfrastructureStatus();
        this.sync.triggerPriorityStop({
          reason: "TECLA_ESCAPE",
          apiOnline: Boolean(infra?.apiOnline && navigator.onLine),
        });
      }
    });

    document.addEventListener("visibilitychange", async () => {
      if (document.hidden && this.isViewVisible) {
        this.stopRenderLoop();
        if (this.isRealArmed()) {
          await this.handleSafetyDisarm("PAGINA_OCULTA", { isError: false });
        }
      } else if (!document.hidden && this.isViewVisible) {
        this.startRenderLoop();
      }
    });
  }
}
