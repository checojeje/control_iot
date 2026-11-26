/**
 * @file camera.js
 * @description Gestión de cámara local mediante MediaDevices API (getUserMedia).
 * Procesamiento 100% local en el navegador: nunca graba ni transmite video.
 */

export class CameraManager {
  constructor(videoEl) {
    this.videoEl = videoEl;
    this.stream = null;
    this.isActive = false;
  }

  static checkSupport() {
    if (!window.isSecureContext && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") {
      return {
        supported: false,
        reason: "La cámara requiere un contexto seguro (HTTPS o localhost).",
      };
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
      return {
        supported: false,
        reason: "Tu navegador no soporta navigator.mediaDevices.getUserMedia.",
      };
    }
    return { supported: true };
  }

  async start({ facingMode = "user" } = {}) {
    const support = CameraManager.checkSupport();
    if (!support.supported) {
      throw new Error(support.reason);
    }

    if (this.isActive && this.stream) {
      return this.getDimensions();
    }

    const constraints = {
      video: {
        facingMode,
        width: { ideal: 1280, max: 1920 },
        height: { ideal: 720, max: 1080 },
      },
      audio: false,
    };

    try {
      this.stream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err) {
      if (err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError") {
        throw new Error("Permiso de cámara denegado. Autoriza el acceso a la cámara en tu navegador.");
      }
      if (err?.name === "NotFoundError" || err?.name === "DevicesNotFoundError") {
        throw new Error("No se detectó ninguna cámara disponible en este dispositivo.");
      }
      if (err?.name === "NotReadableError") {
        throw new Error("La cámara está siendo utilizada por otra aplicación.");
      }
      throw new Error(`No se pudo iniciar la cámara: ${err?.message || err?.name || "Error"}`);
    }

    this.videoEl.srcObject = this.stream;
    this.videoEl.playsInline = true;
    this.videoEl.muted = true;

    await new Promise((resolve, reject) => {
      const onLoaded = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error("Error al cargar los metadatos del video."));
      };
      const cleanup = () => {
        this.videoEl.removeEventListener("loadedmetadata", onLoaded);
        this.videoEl.removeEventListener("error", onError);
      };
      if (this.videoEl.readyState >= 1 && this.videoEl.videoWidth > 0) {
        resolve();
        return;
      }
      this.videoEl.addEventListener("loadedmetadata", onLoaded, { once: true });
      this.videoEl.addEventListener("error", onError, { once: true });
    });

    await this.videoEl.play();
    this.isActive = true;
    return this.getDimensions();
  }

  getDimensions() {
    return {
      width: this.videoEl?.videoWidth || 640,
      height: this.videoEl?.videoHeight || 480,
    };
  }

  stop() {
    if (this.stream) {
      this.stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch (_) {
          // Ignorar
        }
      });
      this.stream = null;
    }
    if (this.videoEl) {
      try {
        this.videoEl.pause();
      } catch (_) {
        // Ignorar
      }
      this.videoEl.srcObject = null;
    }
    this.isActive = false;
  }
}
