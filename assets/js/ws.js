/**
 * @file ws.js
 * @description Cliente WebSocket (WSS) compartido por CONTROL, MONITOREO, ADMINISTRACIÓN y VISIÓN CV.
 * Soporta cambio dinámico de unidad física cancelando la suscripción anterior y notificación de desconexión.
 */

import { CONFIG, getActiveWsUrl } from "./api.js?v=4";
import { setIndicatorState } from "./ui.js?v=4";

export class VehicleWebSocket {
  constructor({ onEventCallback, onOpenCallback, onReconnectCallback, onDisconnectCallback }) {
    this.socket = null;
    this.subscribedVehicleId = CONFIG.VEHICULO_ID;
    this.onEventCallback = onEventCallback;
    this.onOpenCallback = onOpenCallback;
    this.onReconnectCallback = onReconnectCallback;
    this.onDisconnectCallback = onDisconnectCallback;
    this.reconnectAttempts = 0;
    this.hasConnectedBefore = false;
    this.maxReconnectDelay = 8000;
    this.reconnectTimer = null;
    this.heartbeatTimer = null;
    this.isManualClose = false;
  }

  connect() {
    this.isManualClose = false;
    this.clearReconnectTimer();
    this.subscribedVehicleId = CONFIG.VEHICULO_ID;

    if (
      this.socket &&
      (this.socket.readyState === WebSocket.OPEN ||
        this.socket.readyState === WebSocket.CONNECTING)
    ) {
      if (this.socket.readyState === WebSocket.OPEN) {
        setIndicatorState("ws", "online", "En línea");
      }
      return;
    }

    const statusText = this.reconnectAttempts > 0 ? "Reconectando" : "Conectando";
    setIndicatorState("ws", "checking", statusText);

    let currentSocket;
    try {
      currentSocket = new WebSocket(getActiveWsUrl());
      this.socket = currentSocket;
    } catch (_) {
      setIndicatorState("ws", "offline", "Desconectado");
      this.scheduleReconnect();
      return;
    }

    currentSocket.addEventListener("open", () => {
      if (this.socket !== currentSocket) return;
      const isReconnection = this.hasConnectedBefore || this.reconnectAttempts > 0;
      this.hasConnectedBefore = true;
      this.reconnectAttempts = 0;

      setIndicatorState("ws", "online", "En línea");
      this.startHeartbeat();

      if (typeof this.onOpenCallback === "function") {
        this.onOpenCallback({ isReconnection });
      }
      if (isReconnection && typeof this.onReconnectCallback === "function") {
        this.onReconnectCallback();
      }
    });

    currentSocket.addEventListener("message", (event) => {
      if (this.socket !== currentSocket) return;
      setIndicatorState("ws", "online", "En línea");

      try {
        const payload = JSON.parse(event.data);
        this.handleIncomingPayload(payload);
      } catch (_) {
        // Ignorar tramas no JSON
      }
    });

    currentSocket.addEventListener("close", () => {
      if (this.socket !== currentSocket) return;
      this.stopHeartbeat();
      this.socket = null;
      setIndicatorState("ws", "offline", "Desconectado");
      if (!this.isManualClose) {
        if (typeof this.onDisconnectCallback === "function") {
          this.onDisconnectCallback({ simulated: false });
        }
        this.scheduleReconnect();
      }
    });

    currentSocket.addEventListener("error", () => {
      if (this.socket !== currentSocket) return;
    });
  }

  /**
   * Cancela la suscripción WSS de la unidad anterior y abre canal hacia la nueva unidad seleccionada
   */
  switchVehicle(newVehicleId) {
    const numericId = Number(newVehicleId);
    if (this.subscribedVehicleId === numericId && this.socket?.readyState === WebSocket.OPEN) {
      return;
    }
    this.subscribedVehicleId = numericId;
    this.reconnectNow();
  }

  startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        try {
          this.socket.send("PING");
        } catch (_) {
          // Ignorar
        }
      }
    }, 25000);
  }

  stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  handleIncomingPayload(payload) {
    if (!payload || typeof payload !== "object") return;

    // Filtrar estrictamente eventos que no correspondan a la unidad actualmente suscrita
    if (
      payload.vehiculo_id !== undefined &&
      Number(payload.vehiculo_id) !== Number(CONFIG.VEHICULO_ID)
    ) {
      return;
    }

    if (typeof this.onEventCallback === "function") {
      this.onEventCallback(payload);
    }
  }

  scheduleReconnect() {
    if (this.reconnectTimer || this.isManualClose) return;
    this.reconnectAttempts += 1;
    const delay = Math.min(
      1800 * Math.pow(1.4, this.reconnectAttempts - 1),
      this.maxReconnectDelay
    );

    setIndicatorState("ws", "checking", "Reconectando");

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  disconnect({ allowReconnect = false, simulated = false } = {}) {
    this.isManualClose = !allowReconnect;
    this.clearReconnectTimer();
    this.stopHeartbeat();
    const oldSocket = this.socket;
    this.socket = null;
    if (oldSocket) {
      try {
        oldSocket.close(1000, simulated ? "Simulación de caída WSS" : "Cierre manual");
      } catch (_) {
        // Ignorar
      }
    }
    setIndicatorState("ws", "offline", "Desconectado");
    if (typeof this.onDisconnectCallback === "function") {
      this.onDisconnectCallback({ simulated });
    }
  }

  reconnectNow() {
    this.clearReconnectTimer();
    this.stopHeartbeat();
    const oldSocket = this.socket;
    this.socket = null;
    if (oldSocket) {
      try {
        oldSocket.close(1000, "Cambio de unidad o reconexión manual");
      } catch (_) {
        // Ignorar
      }
    }
    this.reconnectAttempts = 0;
    this.connect();
  }
}
