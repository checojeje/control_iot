/**
 * @file audio-manager.js
 * @description Captura segura de audio desde micrófono (getUserMedia + MediaRecorder),
 * visualización de onda en tiempo real (AnalyserNode + Canvas), límite estricto de 8 s y 2 MB,
 * y liberación garantizada de pistas al detener o cancelar.
 */

import { VOICE_CONFIG } from "./voice-config.js?v=8";

export class AudioManager {
  constructor({ canvasEl = null, onTick = null, onAutoStop = null } = {}) {
    this.canvasEl = canvasEl;
    this.ctx = canvasEl ? canvasEl.getContext("2d") : null;
    this.onTick = onTick;
    this.onAutoStop = onAutoStop;

    this.stream = null;
    this.recorder = null;
    this.audioCtx = null;
    this.analyser = null;
    this.chunks = [];
    this.mimeType = "audio/webm";
    this.isRecording = false;
    this.startedAtMs = 0;
    this.waveRafId = null;
    this.timerInterval = null;
    this.autoStopTimeout = null;
  }

  static checkSupport() {
    const isSecure =
      window.isSecureContext ||
      location.hostname === "localhost" ||
      location.hostname === "127.0.0.1";
    if (!isSecure) {
      return { supported: false, reason: "El micrófono requiere contexto seguro HTTPS (o localhost)." };
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
      return { supported: false, reason: "Tu navegador no soporta navigator.mediaDevices.getUserMedia." };
    }
    if (typeof window.MediaRecorder !== "function") {
      return { supported: false, reason: "Tu navegador no soporta MediaRecorder para grabar audio." };
    }
    return { supported: true };
  }

  static pickSupportedMimeType() {
    if (typeof window.MediaRecorder?.isTypeSupported !== "function") {
      return "";
    }
    for (const mime of VOICE_CONFIG.PREFERRED_MIME_TYPES) {
      if (window.MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    }
    return "";
  }

  async startRecording() {
    const sup = AudioManager.checkSupport();
    if (!sup.supported) {
      throw new Error(sup.reason);
    }

    this.cancelRecording();

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
    } catch (err) {
      if (err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError") {
        throw new Error(
          "Permiso de micrófono denegado. Autorízalo en tu navegador o usa la entrada de texto de prueba."
        );
      }
      if (err?.name === "NotFoundError" || err?.name === "DevicesNotFoundError") {
        throw new Error(
          "No se detectó ningún micrófono disponible. Puedes usar la entrada de texto de prueba."
        );
      }
      throw new Error(`No se pudo abrir el micrófono: ${err?.message || err?.name || "Error"}`);
    }

    const chosenMime = AudioManager.pickSupportedMimeType();
    this.mimeType = chosenMime || "audio/webm";
    this.chunks = [];

    try {
      this.recorder = chosenMime
        ? new MediaRecorder(this.stream, { mimeType: chosenMime })
        : new MediaRecorder(this.stream);
      if (this.recorder.mimeType) {
        this.mimeType = this.recorder.mimeType;
      }
    } catch (err) {
      this.releaseResources();
      throw new Error(`Error creando MediaRecorder: ${err?.message || err}`);
    }

    this.recorder.addEventListener("dataavailable", (evt) => {
      if (evt.data && evt.data.size > 0) {
        this.chunks.push(evt.data);
      }
    });

    this.setupWaveformAnalyser();
    this.startedAtMs = performance.now();
    this.isRecording = true;
    this.recorder.start(200);
    this.startWaveformLoop();

    this.timerInterval = setInterval(() => {
      const elapsedSec = Math.min(
        VOICE_CONFIG.MAX_DURATION_SEC,
        (performance.now() - this.startedAtMs) / 1000
      );
      if (typeof this.onTick === "function") {
        this.onTick(elapsedSec);
      }
    }, 80);

    // Límite estricto de 8 segundos (punto 5.1)
    this.autoStopTimeout = setTimeout(async () => {
      if (!this.isRecording) return;
      const recorded = await this.stopRecording();
      if (typeof this.onAutoStop === "function") {
        this.onAutoStop(recorded);
      }
    }, VOICE_CONFIG.MAX_DURATION_SEC * 1000);

    return { mimeType: this.mimeType };
  }

  async stopRecording() {
    if (!this.isRecording || !this.recorder) {
      this.releaseResources();
      return null;
    }

    const elapsedSec = Number(((performance.now() - this.startedAtMs) / 1000).toFixed(2));
    this.clearTimers();
    this.isRecording = false;

    const recorderRef = this.recorder;
    const blob = await new Promise((resolve) => {
      const onStop = () => {
        const finalType = (this.mimeType || "audio/webm").split(";")[0];
        resolve(new Blob(this.chunks, { type: finalType }));
      };
      if (recorderRef.state === "inactive") {
        onStop();
        return;
      }
      recorderRef.addEventListener("stop", onStop, { once: true });
      try {
        recorderRef.stop();
      } catch (_) {
        onStop();
      }
    });

    this.releaseResources();

    if (blob.size > VOICE_CONFIG.MAX_AUDIO_BYTES) {
      throw new Error(
        `El audio grabado (${(blob.size / (1024 * 1024)).toFixed(2)} MB) supera el máximo permitido de 2 MB.`
      );
    }

    if (blob.size < 120) {
      throw new Error("Audio demasiado corto o vacío. Intenta hablar claramente durante 1 a 4 segundos.");
    }

    const ext = blob.type.includes("mp4")
      ? "m4a"
      : blob.type.includes("ogg")
        ? "ogg"
        : blob.type.includes("wav")
          ? "wav"
          : "webm";

    return {
      blob,
      mimeType: blob.type || "audio/webm",
      filename: `voz.${ext}`,
      durationSec: elapsedSec,
      sizeBytes: blob.size,
    };
  }

  cancelRecording() {
    this.clearTimers();
    this.isRecording = false;
    if (this.recorder && this.recorder.state !== "inactive") {
      try {
        this.recorder.stop();
      } catch (_) {
        // Ignorar
      }
    }
    this.chunks = [];
    this.releaseResources();
  }

  setupWaveformAnalyser() {
    if (!this.stream || !this.canvasEl) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      this.audioCtx = new AudioCtx();
      const source = this.audioCtx.createMediaStreamSource(this.stream);
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 256;
      source.connect(this.analyser);
    } catch (_) {
      this.analyser = null;
    }
  }

  startWaveformLoop() {
    this.stopWaveformLoop();
    if (!this.ctx || !this.canvasEl) return;

    const draw = () => {
      if (!this.isRecording) {
        this.drawIdleWave();
        return;
      }
      this.waveRafId = requestAnimationFrame(draw);

      const w = this.canvasEl.width;
      const h = this.canvasEl.height;
      this.ctx.clearRect(0, 0, w, h);

      if (!this.analyser) {
        this.drawIdleWave(true);
        return;
      }

      const bufLen = this.analyser.frequencyBinCount;
      const dataArray = new Uint8Array(bufLen);
      this.analyser.getByteTimeDomainData(dataArray);

      this.ctx.lineWidth = 2.4;
      this.ctx.strokeStyle = "#00e5ff";
      this.ctx.beginPath();

      const sliceWidth = w / bufLen;
      let x = 0;
      for (let i = 0; i < bufLen; i++) {
        const v = dataArray[i] / 128.0;
        const y = (v * h) / 2;
        if (i === 0) this.ctx.moveTo(x, y);
        else this.ctx.lineTo(x, y);
        x += sliceWidth;
      }
      this.ctx.lineTo(w, h / 2);
      this.ctx.stroke();
    };
    this.waveRafId = requestAnimationFrame(draw);
  }

  drawIdleWave(recordingPulse = false) {
    if (!this.ctx || !this.canvasEl) return;
    const w = this.canvasEl.width;
    const h = this.canvasEl.height;
    this.ctx.clearRect(0, 0, w, h);
    this.ctx.lineWidth = 1.6;
    this.ctx.strokeStyle = recordingPulse ? "#10b981" : "rgba(148, 163, 184, 0.35)";
    this.ctx.beginPath();
    this.ctx.moveTo(0, h / 2);
    this.ctx.lineTo(w, h / 2);
    this.ctx.stroke();
  }

  stopWaveformLoop() {
    if (this.waveRafId !== null) {
      cancelAnimationFrame(this.waveRafId);
      this.waveRafId = null;
    }
  }

  clearTimers() {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
    if (this.autoStopTimeout) {
      clearTimeout(this.autoStopTimeout);
      this.autoStopTimeout = null;
    }
  }

  releaseResources() {
    this.stopWaveformLoop();
    this.drawIdleWave(false);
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
    if (this.audioCtx) {
      try {
        this.audioCtx.close();
      } catch (_) {
        // Ignorar
      }
      this.audioCtx = null;
    }
    this.analyser = null;
    this.recorder = null;
  }
}
