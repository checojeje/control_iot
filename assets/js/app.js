/**
 * @file app.js
 * @description Orquestador principal de la plataforma comercial multiusuario:
 * CONTROL (4.1) + MONITOREO (4.2) + ADMINISTRACIÓN (4.3) + VISIÓN CV (5.1) + SENSORES (5.2) + VOZ IA (5.3) + GEMELO 3D (5.4).
 */

import {
  CONFIG,
  setActiveVehicleId,
  checkApiHealth,
  checkRdsHealth,
  fetchVehicleInfo,
  fetchVehicleCommands,
  fetchDemos,
  fetchDemoMovements,
  sendMovement,
  startDemoOnBackend,
} from "./api.js?v=8";

import {
  switchActiveView,
  notifyUnreadMonitoringEvent,
  setIndicatorState,
  showErrorBanner,
  hideErrorBanner,
  updateActiveCommandBadge,
  updateJoystickTelemetry,
  renderActionButtons,
  populateDemoSelect,
  setDemoProgressUI,
  setControlsDisabled,
  highlightActiveButton,
} from "./ui.js?v=13";

import { VirtualJoystick } from "./joystick.js?v=8";
import { VehicleWebSocket } from "./ws.js?v=8";
import { MonitoringManager } from "./monitoring.js?v=13";
import { AdminManager } from "./admin.js?v=8";
import { VisionManager } from "./vision.js?v=8";
import { SensorViewManager } from "./sensors.js?v=8";
import { VoiceViewManager } from "./voice.js?v=10";
import { DigitalTwinManager } from "./twin.js?v=13";

let activateMainViewGlobal = null;

const state = {
  activeView: "control",
  commands: [],
  stopCommandId: 13,
  isDemoRunning: false,
  demoCancelRequested: false,
  demoSleepTimer: null,
  joystick: null,
  wsClient: null,
  monitoring: null,
  admin: null,
  vision: null,
  sensors: null,
  voice: null,
  twin: null,
  apiOnline: false,
  rdsOnline: false,
  wsOnline: false,
  hasVerifiedOnce: false,
};

const FALLBACK_CATALOG = [
  { id: 1, codigo: "1", nombre: "Avanzar", activo: true },
  { id: 2, codigo: "2", nombre: "Retroceder", activo: true },
  { id: 3, codigo: "3", nombre: "Cabina Izquierda", activo: true },
  { id: 4, codigo: "4", nombre: "Cabina Derecha", activo: true },
  { id: 5, codigo: "5", nombre: "Girar Derecha", activo: true },
  { id: 6, codigo: "6", nombre: "Girar Izquierda", activo: true },
  { id: 7, codigo: "7", nombre: "Bajar Garra", activo: true },
  { id: 8, codigo: "8", nombre: "Subir Garra", activo: true },
  { id: 9, codigo: "9", nombre: "Luz", activo: true },
  { id: 10, codigo: "10", nombre: "Sonido", activo: true },
  { id: 11, codigo: "11", nombre: "Velocidad", activo: true },
  { id: 12, codigo: "12", nombre: "Demo", activo: true },
  { id: 13, codigo: "13", nombre: "Detener", activo: true },
];

document.addEventListener("DOMContentLoaded", async () => {
  initNavigationAndButtons();
  initJoystickControl();

  // Inicializar módulo de VISIÓN CV (5.1) reutilizando REST, WSS y catálogo activo
  state.vision = new VisionManager({
    getCatalogCommands: () => state.commands,
    getInfrastructureStatus: () => ({
      apiOnline: state.apiOnline,
      rdsOnline: state.rdsOnline,
      wsOnline: state.wsOnline,
    }),
    onDispatchSymbol: async (entry, meta) => {
      if (state.isDemoRunning) {
        if (meta?.priorityStop) {
          await executePriorityStop("VISION_CV_STOP");
          return;
        }
        throw new Error("Hay una DEMO en curso. Cancélala o haz ambos puños para DETENER primero.");
      }
      await dispatchVehicleCommand(
        entry.id,
        entry.nombre,
        meta?.priorityStop ? "VISION_CV_STOP" : "VISION_CV",
        { rethrow: true }
      );
    },
    onSimulateWsDrop: () => {
      state.wsClient?.disconnect({ allowReconnect: false, simulated: true });
    },
  });
  state.vision.init();

  // Inicializar módulo de ELECTRÓNICA SENSORIAL (5.2) reutilizando REST, WSS y catálogo activo
  state.sensors = new SensorViewManager({
    getCatalogCommands: () => state.commands,
    getInfrastructureStatus: () => ({
      apiOnline: state.apiOnline,
      rdsOnline: state.rdsOnline,
      wsOnline: state.wsOnline,
    }),
    onDispatchSymbol: async (entry, meta) => {
      const originTag = meta?.originTag || (meta?.priorityStop ? "SENSOR_STOP" : "SENSOR_INCLINACION");
      if (state.isDemoRunning) {
        if (meta?.priorityStop) {
          await executePriorityStop("SENSOR_STOP");
          return;
        }
        throw new Error("Hay una DEMO en curso. Cancélala o pulsa DETENER primero.");
      }
      await dispatchVehicleCommand(entry.id, entry.nombre, originTag, { rethrow: true });
    },
    onSimulateWsDrop: () => {
      state.wsClient?.disconnect({ allowReconnect: false, simulated: true });
    },
  });
  state.sensors.init();

  // Inicializar módulo de IA POR VOZ (5.3) reutilizando REST, WSS y catálogo activo
  state.voice = new VoiceViewManager({
    getCatalogCommands: () => state.commands,
    getInfrastructureStatus: () => ({
      apiOnline: state.apiOnline,
      rdsOnline: state.rdsOnline,
      wsOnline: state.wsOnline,
    }),
    onDispatchSymbol: async (entry, meta) => {
      const originTag = meta?.originTag || (meta?.priorityStop ? "VOZ_IA_STOP" : "VOZ_IA");
      if (state.isDemoRunning) {
        if (meta?.priorityStop) {
          await executePriorityStop("VOZ_IA_STOP");
          return;
        }
        throw new Error("Hay una DEMO en curso. Cancélala o pulsa DETENER primero.");
      }
      await dispatchVehicleCommand(entry.id, entry.nombre, originTag, { rethrow: true });
    },
    onSimulateWsDrop: () => {
      state.wsClient?.disconnect({ allowReconnect: false, simulated: true });
    },
  });
  state.voice.init();

  // Inicializar módulo de GEMELO DIGITAL 3D (5.4) reutilizando REST, WSS y las 4 fuentes existentes
  state.twin = new DigitalTwinManager({
    getInfrastructureStatus: () => ({
      apiOnline: state.apiOnline,
      rdsOnline: state.rdsOnline,
      wsOnline: state.wsOnline,
    }),
    getActiveVehicleId: () => CONFIG.VEHICULO_ID,
    getCommandNameById: (id) => getCommandNameById(id),
    onSendRestCommand: async ({ comandoId, nombreComando, origen }) => {
      if (state.isDemoRunning && Number(comandoId) !== state.stopCommandId) {
        throw new Error("Hay una DEMO en curso. Cancélala o pulsa DETENER primero.");
      }
      await dispatchVehicleCommand(comandoId, nombreComando, origen || "GEMELO_3D", { rethrow: true });
    },
    onSimulateWsDrop: () => {
      state.wsClient?.disconnect({ allowReconnect: false, simulated: true });
    },
    onSwitchSourceView: (targetView) => {
      if (typeof activateMainViewGlobal === "function") {
        activateMainViewGlobal(targetView);
      }
    },
  });
  state.twin.init();

  applyCommandCatalog(FALLBACK_CATALOG);

  // Inicializar módulo de MONITOREO (4.2)
  state.monitoring = new MonitoringManager({
    getCommandNameById: (id) => getCommandNameById(id),
    onSyncStatusChange: ({ ok }) => {
      if (ok) {
        state.apiOnline = true;
        state.rdsOnline = true;
        setIndicatorState("api", "online", "Disponible");
        setIndicatorState("rds", "online", "Disponible");
      }
    },
  });

  // Inicializar módulo de ADMINISTRACIÓN (4.3)
  state.admin = new AdminManager({
    onUnitChanged: async (newVehicleId) => {
      await handleActiveUnitSwitch(newVehicleId);
    },
    onDemosUpdated: async () => {
      await loadCatalogAndDemos();
    },
  });

  // Iniciar conexión WSS única compartida entre las 4 vistas
  initSharedWebSocketChannel();
  initLifecycleListeners();

  // Inicializar sesión y datos de las 4 vistas
  await state.admin.init();
  await Promise.all([
    verifyBackendAndDatabaseHealth(false),
    loadCatalogAndDemos(),
    state.monitoring.syncFromBackend({ reason: "CARGA_INICIAL", silent: false }),
  ]);

  setInterval(() => {
    verifyBackendAndDatabaseHealth(true);
  }, 25000);
});

/**
 * Cambia la unidad física activa en toda la aplicación (CONTROL, MONITOREO, VISIÓN CV, SENSORES y suscripción WSS)
 */
async function handleActiveUnitSwitch(newVehicleId) {
  await Promise.all([
    state.vision?.handleSafetyDisarm("CAMBIO_DE_UNIDAD", { isError: false }),
    state.sensors?.handleSafetyDisarm("CAMBIO_DE_UNIDAD", { isError: false }),
    state.voice?.handleSafetyDisarm("CAMBIO_DE_UNIDAD", { isError: false }),
    state.twin?.handleSafetyDisarm("CAMBIO_DE_UNIDAD", { isError: false }),
  ]);

  setActiveVehicleId(newVehicleId);
  state.twin?.handleVehicleChanged(newVehicleId);
  const unitSel = document.getElementById("active-unit-select");
  if (unitSel) unitSel.value = String(newVehicleId);

  // Cancelar suscripción WSS del vehículo anterior y conectar al nuevo
  state.wsClient?.switchVehicle(newVehicleId);

  // Actualizar catálogo de botones en CONTROL, leyenda en VISIÓN CV / SENSORES y estado/historial en MONITOREO
  await Promise.all([
    loadCatalogAndDemos(),
    state.monitoring?.syncFromBackend({ reason: "CAMBIO_UNIDAD", silent: false }),
  ]);
}

function initLifecycleListeners() {
  window.addEventListener("offline", () => {
    state.apiOnline = false;
    state.rdsOnline = false;
    state.vision?.handleSafetyDisarm("PERDIDA_DE_RED", { isError: true });
    state.sensors?.handleSafetyDisarm("PERDIDA_DE_RED", { isError: true });
    state.voice?.handleSafetyDisarm("PERDIDA_DE_RED", { isError: true });
    state.twin?.handleSafetyDisarm("PERDIDA_DE_RED", { isError: true });
  });

  window.addEventListener("online", () => {
    hideErrorBanner();
    if (!state.wsClient?.socket || state.wsClient.socket.readyState !== WebSocket.OPEN) {
      state.wsClient?.connect();
    }
    verifyBackendAndDatabaseHealth(true);
    state.monitoring?.syncFromBackend({ reason: "RECUPERACION_RED", silent: true });
  });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      if (!state.wsClient?.socket || state.wsClient.socket.readyState !== WebSocket.OPEN) {
        state.wsClient?.connect();
      }
      verifyBackendAndDatabaseHealth(true);
      state.monitoring?.syncFromBackend({ reason: "CAMBIO_VISIBILIDAD", silent: true });
    }
  });
}

function initNavigationAndButtons() {
  const tabControl = document.getElementById("tab-btn-control");
  const tabMonitoreo = document.getElementById("tab-btn-monitoreo");
  const tabAdministracion = document.getElementById("tab-btn-administracion");
  const tabVision = document.getElementById("tab-btn-vision");
  const tabSensors = document.getElementById("tab-btn-sensors");
  const tabVoice = document.getElementById("tab-btn-voice");
  const tabTwin = document.getElementById("tab-btn-twin");

  const activateMainView = async (targetView) => {
    // Selección exclusiva de fuente de control: desarmar y enviar STOP al salir de CV, SENSORES, VOZ IA o GEMELO 3D
    if (state.activeView === "vision" && targetView !== "vision") {
      await state.vision?.handleSafetyDisarm("CAMBIO_DE_PESTANA", { isError: false });
    }
    if (state.activeView === "sensors" && targetView !== "sensors") {
      await state.sensors?.handleSafetyDisarm("CAMBIO_DE_PESTANA", { isError: false });
    }
    if (state.activeView === "voice" && targetView !== "voice") {
      await state.voice?.handleSafetyDisarm("CAMBIO_DE_PESTANA", { isError: false });
    }
    if (state.activeView === "twin" && targetView !== "twin") {
      await state.twin?.handleSafetyDisarm("CAMBIO_DE_PESTANA", { isError: false });
      state.twin?.onViewDeactivated();
    }
    if (targetView !== "control") {
      state.joystick?.resetToCenter(false);
    }
    state.joystick?.setDisabled(targetView !== "control" || state.isDemoRunning);
    state.activeView = targetView;
    switchActiveView(targetView);

    const sourceNames = {
      control: "JOYSTICK",
      vision: "VISION_CV",
      sensors: "SENSORES",
      voice: "VOZ_IA",
      twin: "GEMELO_3D",
    };
    if (sourceNames[targetView]) {
      state.twin?.notifyActiveSource(sourceNames[targetView]);
    }

    if (targetView === "vision") {
      state.vision?.onViewActivated();
    }
    if (targetView === "voice") {
      state.voice?.refreshAiHealth();
    }
    if (targetView === "twin") {
      state.twin?.onViewActivated();
    }
  };
  activateMainViewGlobal = activateMainView;

  if (tabControl) {
    tabControl.addEventListener("click", () => {
      activateMainView("control");
    });
  }

  if (tabMonitoreo) {
    tabMonitoreo.addEventListener("click", () => {
      activateMainView("monitoreo");
      state.monitoring?.syncFromBackend({ reason: "ABRIR_MONITOREO", silent: true });
    });
  }

  if (tabAdministracion) {
    tabAdministracion.addEventListener("click", () => {
      activateMainView("administracion");
      state.admin?.refreshAllAdminData();
    });
  }

  if (tabVision) {
    tabVision.addEventListener("click", () => {
      activateMainView("vision");
    });
  }

  if (tabSensors) {
    tabSensors.addEventListener("click", () => {
      activateMainView("sensors");
    });
  }

  if (tabVoice) {
    tabVoice.addEventListener("click", () => {
      activateMainView("voice");
    });
  }

  if (tabTwin) {
    tabTwin.addEventListener("click", () => {
      activateMainView("twin");
    });
  }

  const btnCloseError = document.getElementById("btn-close-error");
  if (btnCloseError) {
    btnCloseError.addEventListener("click", () => hideErrorBanner());
  }

  const btnRefresh = document.getElementById("btn-refresh-health");
  if (btnRefresh) {
    btnRefresh.addEventListener("click", async () => {
      hideErrorBanner();
      if (!state.wsClient?.socket || state.wsClient.socket.readyState !== WebSocket.OPEN) {
        state.wsClient?.reconnectNow();
      } else {
        setIndicatorState("ws", "online", "En línea");
      }
      await Promise.all([
        verifyBackendAndDatabaseHealth(false),
        loadCatalogAndDemos(),
        state.monitoring?.syncFromBackend({ reason: "BOTON_SINCRONIZAR", silent: false }),
        state.admin?.refreshAllAdminData(),
      ]);
    });
  }

  const btnPriorityStop = document.getElementById("btn-priority-stop");
  if (btnPriorityStop) {
    btnPriorityStop.addEventListener("click", () => {
      executePriorityStop("BOTÓN DETENER");
    });
  }

  const btnStartDemo = document.getElementById("btn-start-demo");
  if (btnStartDemo) {
    btnStartDemo.addEventListener("click", () => {
      const selectEl = document.getElementById("select-demo");
      const demoId = selectEl ? Number(selectEl.value) : 1;
      if (!demoId) {
        showErrorBanner("Selecciona una DEMO válida antes de iniciar.");
        return;
      }
      runDemoSequence(demoId);
    });
  }

  const btnCancelDemo = document.getElementById("btn-cancel-demo");
  if (btnCancelDemo) {
    btnCancelDemo.addEventListener("click", () => {
      executePriorityStop("CANCELAR DEMO");
    });
  }
}

function initJoystickControl() {
  const baseEl = document.getElementById("joystick-base");
  const handleEl = document.getElementById("joystick-handle");

  state.joystick = new VirtualJoystick({
    baseEl,
    handleEl,
    onDirectionChange: async (direction) => {
      if (state.isDemoRunning && direction.key !== "NEUTRAL") {
        showErrorBanner("Hay una DEMO en curso. Cancélala o presiona DETENER primero.");
        return;
      }
      await dispatchVehicleCommand(direction.id, direction.label, "WEB_JOYSTICK");
    },
  });
}

function getCommandNameById(comandoId) {
  const numericId = Number(comandoId);
  const found =
    state.commands.find((c) => Number(c.id) === numericId) ||
    FALLBACK_CATALOG.find((c) => Number(c.id) === numericId);
  return found ? found.nombre : "En espera";
}

function initSharedWebSocketChannel() {
  state.wsClient = new VehicleWebSocket({
    onOpenCallback: () => {
      state.wsOnline = true;
      setIndicatorState("ws", "online", "En línea");
    },
    onReconnectCallback: () => {
      state.wsOnline = true;
      state.monitoring?.syncFromBackend({ reason: "RECONEXION_WSS", silent: true });
      state.twin?.handleWsReconnected();
    },
    onDisconnectCallback: ({ simulated } = {}) => {
      state.wsOnline = false;
      const reason = simulated ? "WSS_DESCONECTADO_SIMULADO" : "WSS_DESCONECTADO";
      state.vision?.handleSafetyDisarm(reason, { isError: true });
      state.sensors?.handleSafetyDisarm(reason, { isError: true });
      state.voice?.handleSafetyDisarm(reason, { isError: true });
      state.twin?.handleWsDisconnected(reason);
    },
    onEventCallback: (payload) => {
      const evento = String(payload.evento || "");
      state.vision?.handleSharedWsEvent(payload, getCommandNameById);
      state.sensors?.handleSharedWsEvent(payload, getCommandNameById);
      state.voice?.handleSharedWsEvent(payload, getCommandNameById);
      state.twin?.handleSharedWsEvent(payload);

      if (evento === "CONEXION_ESTABLECIDA") {
        state.wsOnline = true;
        setIndicatorState("ws", "online", "En línea");
        return;
      }

      state.monitoring?.handleRealtimeWsEvent(payload);

      if (state.activeView !== "monitoreo") {
        notifyUnreadMonitoringEvent();
      }

      if (evento === "NUEVO_MOVIMIENTO") {
        const cmdId = Number(payload.comando_id ?? payload.datos?.comando_id);
        const nombreCmd = payload.datos?.comando || getCommandNameById(cmdId);
        const isStop = cmdId === state.stopCommandId;
        updateActiveCommandBadge(nombreCmd, isStop);
        highlightActiveButton(cmdId);
        if (!state.joystick?.isDragging) {
          updateJoystickTelemetry({
            angle: 0,
            distancePercent: isStop ? 0 : 100,
            directionLabel: nombreCmd,
          });
        }
        return;
      }

      if (evento === "MOVIMIENTO_DEMO") {
        const cmdId = Number(payload.comando_id);
        const nombreCmd = getCommandNameById(cmdId);
        updateActiveCommandBadge(`DEMO · ${nombreCmd}`, false);
        highlightActiveButton(cmdId);
        updateJoystickTelemetry({
          angle: 0,
          distancePercent: 100,
          directionLabel: `DEMO: ${nombreCmd}`,
        });
        return;
      }

      if (evento === "FIN_DEMO") {
        updateActiveCommandBadge("Detener", true);
        updateJoystickTelemetry({
          angle: 0,
          distancePercent: 0,
          directionLabel: "En espera",
        });
      }
    },
  });

  state.wsClient.connect();
}

async function verifyBackendAndDatabaseHealth(silent = false) {
  if (!silent && !state.hasVerifiedOnce) {
    setIndicatorState("api", "checking", "Comprobando");
    setIndicatorState("rds", "checking", "Sin verificar");
  }

  const [rdsResult, apiResult] = await Promise.all([
    checkRdsHealth(),
    checkApiHealth(),
  ]);

  state.hasVerifiedOnce = true;

  if (rdsResult.ok) {
    state.apiOnline = true;
    state.rdsOnline = true;
    setIndicatorState("api", "online", "Disponible");
    setIndicatorState("rds", "online", "Disponible");

    const estado = rdsResult.data;
    if (estado?.vehiculo) {
      const titleEl = document.getElementById("vehicle-title");
      if (titleEl) titleEl.textContent = String(estado.vehiculo).toUpperCase();
    }
    if (estado?.comando && !state.isDemoRunning && !state.joystick?.isDragging) {
      const cmdName = String(estado.comando);
      const isStop =
        Number(estado.id_comando) === state.stopCommandId ||
        cmdName.toLowerCase().includes("detener");
      updateActiveCommandBadge(cmdName, isStop);
    }
    return true;
  }

  if (apiResult.ok) {
    state.apiOnline = true;
    state.rdsOnline = false;
    setIndicatorState("api", "online", "Disponible");
    setIndicatorState("rds", "offline", "No disponible");
    return false;
  }

  state.apiOnline = false;
  state.rdsOnline = false;
  setIndicatorState("api", "offline", "No disponible");
  setIndicatorState("rds", "offline", "No disponible");
  return false;
}

async function loadCatalogAndDemos() {
  try {
    const vehicle = await fetchVehicleInfo(CONFIG.VEHICULO_ID);
    if (vehicle && vehicle.nombre) {
      const titleEl = document.getElementById("vehicle-title");
      if (titleEl) titleEl.textContent = String(vehicle.nombre).toUpperCase();
    }
  } catch (_) {
    // Mantener título
  }

  try {
    const commands = await fetchVehicleCommands(CONFIG.VEHICULO_ID);
    if (Array.isArray(commands) && commands.length > 0) {
      applyCommandCatalog(commands);
      state.apiOnline = true;
      state.rdsOnline = true;
      setIndicatorState("api", "online", "Disponible");
      setIndicatorState("rds", "online", "Disponible");
    }
  } catch (_) {
    // Mantener catálogo actual
  }

  try {
    const demos = await fetchDemos(CONFIG.VEHICULO_ID);
    if (Array.isArray(demos) && demos.length > 0) {
      populateDemoSelect(demos);
    } else {
      populateDemoSelect([{ id: 1, nombre: "Demo principal" }]);
    }
  } catch (_) {
    populateDemoSelect([{ id: 1, nombre: "Demo principal" }]);
  }
}

function applyCommandCatalog(commands) {
  state.commands = commands.filter((c) => c.activo !== false);

  const findCmd = (keywords, fallbackId) =>
    state.commands.find((c) =>
      keywords.some(
        (kw) =>
          c.nombre.toLowerCase().includes(kw) ||
          (c.codigo && String(c.codigo).toLowerCase().includes(kw))
      )
    ) || state.commands.find((c) => Number(c.id) === fallbackId);

  const cmdUp = findCmd(["avanzar", "adelante"], 1);
  const cmdDown = findCmd(["retroceder", "atras"], 2);
  const cmdRight = findCmd(["girar derecha", "girar_derecha"], 5);
  const cmdLeft = findCmd(["girar izquierda", "girar_izquierda"], 6);
  const cmdStop = findCmd(["detener", "stop", "paro"], 13);
  const cmdDemo = findCmd(["demo"], 12);

  if (cmdStop) state.stopCommandId = Number(cmdStop.id);

  state.joystick?.setCommandMapping({
    UP: cmdUp,
    DOWN: cmdDown,
    LEFT: cmdLeft,
    RIGHT: cmdRight,
    NEUTRAL: cmdStop,
  });

  const excludedIds = new Set(
    [cmdUp?.id, cmdDown?.id, cmdLeft?.id, cmdRight?.id, cmdStop?.id, cmdDemo?.id]
      .filter(Boolean)
      .map(Number)
  );

  const secondaryCommands = state.commands.filter((c) => !excludedIds.has(Number(c.id)));

  renderActionButtons(
    secondaryCommands,
    async (cmd) => {
      if (state.isDemoRunning) {
        showErrorBanner("No puedes enviar comandos manuales mientras se ejecuta una DEMO.");
        return;
      }
      await dispatchVehicleCommand(cmd.id, cmd.nombre, "WEB_BOTON");
    },
    async () => {
      if (state.isDemoRunning) return;
      // Al soltar el botón táctil o clic, enviar automáticamente Detener igual que el joystick
      await dispatchVehicleCommand(state.stopCommandId, "Detener", "WEB_BOTON");
    }
  );

  // Sincronizar también el catálogo real de comandos en VISIÓN CV, SENSORES, VOZ IA y GEMELO 3D
  state.vision?.syncCatalog(state.commands);
  state.sensors?.syncCatalog(state.commands);
  state.voice?.syncCatalog(state.commands);
  state.twin?.syncCatalog(state.commands);
}

async function dispatchVehicleCommand(
  comandoId,
  nombreComando,
  origen = "WEB_CONTROL",
  { rethrow = false } = {}
) {
  hideErrorBanner();
  const isStop = Number(comandoId) === state.stopCommandId;

  updateActiveCommandBadge(nombreComando, isStop);
  highlightActiveButton(comandoId);

  // Registrar el origen exacto en MONITOREO para reflejar Joystick, Botón, Visión CV o Sensores
  state.monitoring?.registerLocalDispatch({
    comandoId,
    nombreComando,
    origen,
    vehiculoId: CONFIG.VEHICULO_ID,
  });

  try {
    await sendMovement(comandoId, origen, CONFIG.VEHICULO_ID);
    state.apiOnline = true;
    state.rdsOnline = true;
    setIndicatorState("api", "online", "Disponible");
    setIndicatorState("rds", "online", "Disponible");
    state.monitoring?.scheduleRestReconciliation("COMANDO_LOCAL_CONFIRMADO");
  } catch (err) {
    const msg = err?.message || "";
    if (!msg || msg === "SUPERSEDED" || msg === "undefined") {
      return;
    }
    showErrorBanner(`Operación rechazada (${err?.status || "Error"}): ${msg}`);
    if (rethrow) {
      throw err;
    }
  }
}

async function executePriorityStop(motivo = "DETENCIÓN PRIORITARIA") {
  hideErrorBanner();

  if (state.isDemoRunning) {
    state.demoCancelRequested = true;
    if (state.demoSleepTimer) {
      clearTimeout(state.demoSleepTimer);
      state.demoSleepTimer = null;
    }
    state.isDemoRunning = false;
    state.joystick?.setDisabled(false);
    setControlsDisabled(false);
    setDemoProgressUI({
      active: false,
      stepText: "Secuencia cancelada",
      percent: 0,
    });
  }

  state.joystick?.resetToCenter(false);
  const cleanOrigin =
    motivo === "VISION_CV_STOP" || motivo === "SENSOR_STOP" || motivo === "VOZ_IA_STOP"
      ? motivo
      : "PRIORIDAD_STOP";
  await dispatchVehicleCommand(state.stopCommandId, "Detener", cleanOrigin);
}

async function runDemoSequence(demoId) {
  if (state.isDemoRunning) {
    showErrorBanner("Ya hay una secuencia DEMO en ejecución.");
    return;
  }

  hideErrorBanner();
  state.isDemoRunning = true;
  state.demoCancelRequested = false;
  state.joystick?.setDisabled(true);
  setControlsDisabled(true);

  setDemoProgressUI({
    active: true,
    stepText: "Ejecutando secuencia DEMO...",
    percent: 15,
  });

  try {
    const backendDemoPromise = startDemoOnBackend(demoId, CONFIG.VEHICULO_ID);
    const steps = await fetchDemoMovements(demoId).catch(() => []);

    if (Array.isArray(steps) && steps.length > 0) {
      const sortedSteps = [...steps].sort((a, b) => (a.orden || 0) - (b.orden || 0));
      const total = sortedSteps.length;

      for (let i = 0; i < total; i++) {
        if (state.demoCancelRequested) break;

        const step = sortedSteps[i];
        const stepNum = i + 1;
        const pct = Math.round((stepNum / total) * 100);
        const cmdName = step.comando || getCommandNameById(step.id_comando);
        const durationMs = Number(step.duracion_ms) || (Number(step.duracion_segundos) || 1) * 1000;
        const pauseMs = Number(step.pausa_ms) || (Number(step.pausa_segundos) || 0) * 1000;

        if (pauseMs > 0) {
          await waitInterruptible(pauseMs);
          if (state.demoCancelRequested) break;
        }

        setDemoProgressUI({
          active: true,
          stepText: `Paso ${stepNum}/${total}: ${cmdName}`,
          percent: pct,
        });
        updateActiveCommandBadge(`DEMO · ${cmdName}`, false);

        await waitInterruptible(durationMs);
      }
    } else {
      await backendDemoPromise;
    }

    await backendDemoPromise.catch(() => {});

    if (!state.demoCancelRequested) {
      updateActiveCommandBadge("Detener", true);
      state.monitoring?.scheduleRestReconciliation("FIN_DEMO_CONFIRMADO");
    }
  } catch (err) {
    if (!state.demoCancelRequested) {
      showErrorBanner(`Error durante la DEMO: ${err?.message || "Error de conexión"}`);
    }
  } finally {
    state.isDemoRunning = false;
    state.demoCancelRequested = false;
    state.joystick?.setDisabled(false);
    setControlsDisabled(false);
    setDemoProgressUI({ active: false });
  }
}

function waitInterruptible(ms) {
  return new Promise((resolve) => {
    state.demoSleepTimer = setTimeout(() => {
      state.demoSleepTimer = null;
      resolve();
    }, ms);
  });
}
