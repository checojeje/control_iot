/**
 * @file ai-client.js
 * @description Cliente Fetch async/await para el servicio auxiliar FastAPI (/voice/health y /voice/interpret).
 * - Envía FormData sin fijar manualmente Content-Type multipart.
 * - Mide latencia real, maneja HTTP 429 (cuota gratuita agotada), timeout y errores de red/JSON.
 * - Nunca contiene ni expone claves API de Gemini o Groq en el navegador.
 */

import { VOICE_CONFIG } from "./voice-config.js?v=8";
import { CONFIG } from "./api.js?v=8";

export class VoiceAIClient {
  constructor() {
    this.customBaseUrl = "";
  }

  getBaseUrl() {
    if (this.customBaseUrl && this.customBaseUrl.trim()) {
      return this.customBaseUrl.trim().replace(/\/+$/, "");
    }
    return CONFIG.USE_LOCAL_BACKEND
      ? VOICE_CONFIG.LOCAL_AI_BASE_URL
      : VOICE_CONFIG.DEFAULT_AI_BASE_URL;
  }

  setCustomBaseUrl(url) {
    this.customBaseUrl = String(url || "").trim();
  }

  async checkHealth() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const url = `${this.getBaseUrl()}/voice/health`;

    try {
      const resp = await fetch(url, {
        method: "GET",
        mode: "cors",
        cache: "no-store",
        signal: controller.signal,
        headers: { Accept: "application/json" },
      });
      clearTimeout(timer);

      if (!resp.ok) {
        return { ok: false, status: resp.status, detail: `HTTP ${resp.status}` };
      }

      const data = await resp.json();
      const gemOk = Boolean(data?.providers?.gemini?.configured);
      const groqOk = Boolean(data?.providers?.groq?.configured);
      return {
        ok: true,
        configuredAny: gemOk || groqOk,
        providers: data?.providers || {},
        data,
      };
    } catch (err) {
      clearTimeout(timer);
      return {
        ok: false,
        configuredAny: false,
        detail: err?.name === "AbortError" ? "Timeout" : err?.message || "No disponible",
      };
    }
  }

  async interpret({
    audioBlob = null,
    filename = "voz.webm",
    durationSec = 0,
    textInput = null,
    provider = "gemini",
    vehiculoId = CONFIG.VEHICULO_ID,
    allowedCodes = [],
    externalSignal = null,
  }) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), VOICE_CONFIG.REQUEST_TIMEOUT_MS);

    if (externalSignal) {
      externalSignal.addEventListener("abort", () => controller.abort(), { once: true });
    }

    const formData = new FormData();
    formData.append("provider", String(provider));
    formData.append("vehiculo_id", String(Number(vehiculoId) || 1));
    formData.append("duration_sec", String(Number(durationSec) || 0));
    if (Array.isArray(allowedCodes) && allowedCodes.length > 0) {
      formData.append("allowed_codes", JSON.stringify(allowedCodes));
    }

    if (audioBlob) {
      formData.append("audio", audioBlob, filename);
    } else if (textInput && textInput.trim()) {
      formData.append("text_input", textInput.trim());
    } else {
      clearTimeout(timer);
      throw new Error("No se proporcionó audio ni texto de prueba para interpretar.");
    }

    const headers = { Accept: "application/json" };
    if (CONFIG.AUTH_TOKEN) {
      headers["Authorization"] = `Bearer ${CONFIG.AUTH_TOKEN}`;
    }
    if (CONFIG.CURRENT_ROLE) {
      headers["X-Session-Role"] = CONFIG.CURRENT_ROLE;
    }

    const startedAt = performance.now();
    const url = `${this.getBaseUrl()}/voice/interpret`;

    try {
      // Importante: NO establecer Content-Type manualmente con FormData para preservar el boundary multipart
      const response = await fetch(url, {
        method: "POST",
        mode: "cors",
        cache: "no-store",
        signal: controller.signal,
        headers,
        body: formData,
      });

      clearTimeout(timer);
      const latencyMs = Math.round(performance.now() - startedAt);

      let data = null;
      const ct = response.headers.get("content-type") || "";
      if (ct.includes("application/json")) {
        data = await response.json();
      } else {
        const rawText = await response.text();
        throw new Error(`Respuesta no JSON del servicio IA (HTTP ${response.status}): ${rawText.slice(0, 120)}`);
      }

      if (!response.ok) {
        const detail = data?.detail || `Error HTTP ${response.status} del servicio IA`;
        const err = new Error(String(detail));
        err.status = response.status;
        err.isQuota = response.status === 429;
        throw err;
      }

      return {
        ...data,
        latencia_ms: Number.isFinite(data?.latencia_ms) ? data.latencia_ms : latencyMs,
        client_latency_ms: latencyMs,
      };
    } catch (err) {
      clearTimeout(timer);
      if (err?.name === "AbortError") {
        const timeoutErr = new Error("Tiempo de espera agotado o interpretación cancelada.");
        timeoutErr.isTimeout = true;
        throw timeoutErr;
      }
      throw err;
    }
  }
}
