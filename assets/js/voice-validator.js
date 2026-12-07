/**
 * @file voice-validator.js
 * @description Validador PURO de propuestas JSON de IA e intérprete local de pruebas (sin DOM ni red).
 * Rechaza códigos inventados, duraciones negativas/excesivas, tipos erróneos, SQL/rutas,
 * negaciones explícitas, silencio y órdenes múltiples independientemente del modelo IA.
 */

import { VOICE_CONFIG } from "./voice-config.js?v=8";

export const DEFAULT_ALLOWED_SYMBOLS = Object.freeze([
  "AVANZAR",
  "RETROCEDER",
  "GIRAR_IZQUIERDA",
  "GIRAR_DERECHA",
  "CABINA_IZQUIERDA",
  "CABINA_DERECHA",
  "SUBIR_GARRA",
  "BAJAR_GARRA",
  "LUZ",
  "SONIDO",
  "VELOCIDAD",
  "DETENER",
]);

const CODE_ALIASES = {
  ADELANTE: "AVANZAR",
  CAMINAR: "AVANZAR",
  FRENTE: "AVANZAR",
  ENFRENTE: "AVANZAR",
  ATRAS: "RETROCEDER",
  REVERSA: "RETROCEDER",
  IZQUIERDA: "GIRAR_IZQUIERDA",
  DERECHA: "GIRAR_DERECHA",
  TORRETA_IZQUIERDA: "CABINA_IZQUIERDA",
  TORRETA_DERECHA: "CABINA_DERECHA",
  SUBIR_PALA: "SUBIR_GARRA",
  BAJAR_PALA: "BAJAR_GARRA",
  SUBIR_BRAZO: "SUBIR_GARRA",
  BAJAR_BRAZO: "BAJAR_GARRA",
  SUBIR_CUCHARA: "SUBIR_GARRA",
  BAJAR_CUCHARA: "BAJAR_GARRA",
  LEVANTAR_BRAZO: "SUBIR_GARRA",
  EXCAVAR: "BAJAR_GARRA",
  LUCES: "LUZ",
  FAROS: "LUZ",
  CLAXON: "SONIDO",
  BOCINA: "SONIDO",
  ACELERAR: "VELOCIDAD",
  STOP: "DETENER",
  ALTO: "DETENER",
  PARAR: "DETENER",
  PARO: "DETENER",
  DETENTE: "DETENER",
  FRENAR: "DETENER",
};

const FORBIDDEN_PATTERN =
  /(\bSELECT\b|\bINSERT\b|\bUPDATE\b|\bDELETE\b|\bDROP\b|--|;|<script|https?:\/\/|\/api\/|\/voice\/)/i;

const NEGATION_PATTERN =
  /\b(no|nunca|jamas|jamás|tampoco|sin|dejes de|evita|ni)\s+(avanc|retroc|gir|sub|baj|muev|prend|enciend|apag|aceler|activ|toqu|son|pit|rot|deten|par)/i;

const MULTI_CONNECTOR_PATTERN =
  /\b(y luego|despu[eé]s|y despu[eé]s|adem[aá]s|luego|y tambi[eé]n|mientras)\b/i;

const TRAILING_CONDITION_PATTERN = /\bhasta\s+que\b.*$/i;

const INTENT_RULES = [
  {
    group: "CABINA_IZQUIERDA",
    symbol: "CABINA_IZQUIERDA",
    re: /\b(cabina|torreta)\b.*\b(izquierd|izq)\w*\b|\b(izquierd|izq)\w*\b.*\b(cabina|torreta)\b/i,
    duration: 700,
  },
  {
    group: "CABINA_DERECHA",
    symbol: "CABINA_DERECHA",
    re: /\b(cabina|torreta)\b.*\b(derech|der)\w*\b|\b(derech|der)\w*\b.*\b(cabina|torreta)\b/i,
    duration: 700,
  },
  {
    group: "GIRAR_IZQUIERDA",
    symbol: "GIRAR_IZQUIERDA",
    re: /\b(gir|dobl|vuelt|volte|vir)\w*\b.*\b(izquierd|izq)\w*\b|\b(a|para|hacia)\s+la\s+izquierda\b|\bizquierda\b/i,
    duration: 700,
  },
  {
    group: "GIRAR_DERECHA",
    symbol: "GIRAR_DERECHA",
    re: /\b(gir|dobl|vuelt|volte|vir)\w*\b.*\b(derech|der)\w*\b|\b(a|para|hacia)\s+la\s+derecha\b|\bderecha\b/i,
    duration: 700,
  },
  {
    group: "AVANZAR",
    symbol: "AVANZAR",
    re: /\b(avanz\w*|adelante|enfrente|al frente|hacia adelante|camina\w*|anda\b|arranca\w*|sigue\s+derecho|ve\s+derecho)\b/i,
    duration: 700,
  },
  {
    group: "RETROCEDER",
    symbol: "RETROCEDER",
    re: /\b(retroc\w*|atr[aá]s|reversa|regres\w*|recul\w*)\b/i,
    duration: 700,
  },
  {
    group: "SUBIR_GARRA",
    symbol: "SUBIR_GARRA",
    re: /\b(sube|subir|levant\w*|elev\w*|alz\w*|arriba)\b.*(\bgarra\b|\bpala\b|\bbrazo\b|\bcuchar[aó]n?\b)?|\b(garra|pala|brazo|cuchar[aó]n?)\b.*\b(arriba|sube)\b/i,
    duration: 600,
  },
  {
    group: "BAJAR_GARRA",
    symbol: "BAJAR_GARRA",
    re: /\b(baja|bajar|desciend\w*|excav\w*|escarb\w*|abajo)\b.*(\bgarra\b|\bpala\b|\bbrazo\b|\bcuchar[aó]n?\b)?|\b(garra|pala|brazo|cuchar[aó]n?)\b.*\b(abajo|baja)\b/i,
    duration: 600,
  },
  {
    group: "LUZ",
    symbol: "LUZ",
    re: /\b(luz|luces|faro|faros|foco|focos|l[aá]mpara|alumbr\w*|ilumin\w*)\b/i,
    duration: 500,
  },
  {
    group: "SONIDO",
    symbol: "SONIDO",
    re: /\b(sonido|claxon|bocina|pito|pita\w*|pitazo|alerta|alarma|suena|ruido)\b/i,
    duration: 500,
  },
  {
    group: "VELOCIDAD",
    symbol: "VELOCIDAD",
    re: /\b(velocidad|potencia|marcha|turbo|aceler\w*)\b/i,
    duration: 500,
  },
  {
    group: "DETENER",
    symbol: "DETENER",
    re: /\b(det[eé]n\w*|detener\w*|detente|alto|parar\w*|p[aá]rate|p[aá]rale|stop|fren\w*|quieto)\b|\bpara\b(?!\s+(?:adelante|atr[aá]s|enfrente|frente|arriba|abajo|la|el|las|los|un|una|all[aá]|ac[aá]|izquierd\w*|derech\w*|m[ií]|ti|eso|que|ver))/i,
    duration: 500,
  },
];

function detectDistinctIntents(text) {
  // Ignorar cláusula condicional final de duración («camina hasta que te pida detener»)
  const coreText = String(text || "").replace(TRAILING_CONDITION_PATTERN, "").trim() || String(text || "");
  const matched = new Set();
  const hasCabin = /\b(cabina|torreta)\b/i.test(coreText);
  const hasSpeedNoun = /\b(velocidad|potencia|marcha|turbo)\b/i.test(coreText);
  const hasArmNoun = /\b(garra|pala|brazo|cuchar[aó]n?)\b/i.test(coreText);
  for (const rule of INTENT_RULES) {
    if (rule.re.test(coreText)) {
      // "sube/baja la velocidad" no debe chocar con SUBIR_GARRA / BAJAR_GARRA
      if (hasSpeedNoun && !hasArmNoun && (rule.symbol === "SUBIR_GARRA" || rule.symbol === "BAJAR_GARRA")) {
        continue;
      }
      // Evitar doble conteo de GIRAR_IZQUIERDA cuando la frase habla de CABINA_IZQUIERDA
      if (hasCabin && (rule.symbol === "GIRAR_IZQUIERDA" || rule.symbol === "GIRAR_DERECHA")) {
        continue;
      }
      matched.add(rule.symbol);
    }
  }
  return Array.from(matched);
}

/**
 * Valida estrictamente un objeto JSON de propuesta IA (ya sea desde Gemini, Groq o pruebas sintéticas).
 */
export function validateAIProposal(raw, allowedSymbols = DEFAULT_ALLOWED_SYMBOLS) {
  const allowedSet = new Set(
    (Array.isArray(allowedSymbols) && allowedSymbols.length > 0
      ? allowedSymbols
      : DEFAULT_ALLOWED_SYMBOLS
    ).map((s) => String(s).trim().toUpperCase())
  );

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      valido: false,
      transcripcion: "",
      codigo: null,
      duracion_ms: VOICE_CONFIG.MIN_PULSE_MS,
      motivo_rechazo: "JSON inválido: se esperaba un objeto con contrato de propuesta.",
    };
  }

  if (typeof raw.valido !== "boolean") {
    return {
      valido: false,
      transcripcion: typeof raw.transcripcion === "string" ? raw.transcripcion : "",
      codigo: null,
      duracion_ms: VOICE_CONFIG.MIN_PULSE_MS,
      motivo_rechazo: "Tipo erróneo: el campo «valido» debe ser booleano.",
    };
  }

  if (typeof raw.transcripcion !== "string") {
    return {
      valido: false,
      transcripcion: "",
      codigo: null,
      duracion_ms: VOICE_CONFIG.MIN_PULSE_MS,
      motivo_rechazo: "Tipo erróneo: el campo «transcripcion» debe ser texto.",
    };
  }

  const transcripcion = raw.transcripcion.trim();

  if (raw.codigo !== null && raw.codigo !== undefined && typeof raw.codigo !== "string") {
    return {
      valido: false,
      transcripcion,
      codigo: null,
      duracion_ms: VOICE_CONFIG.MIN_PULSE_MS,
      motivo_rechazo: "Tipo erróneo: «codigo» debe ser cadena o null.",
    };
  }

  if (typeof raw.duracion_ms !== "number" || !Number.isFinite(raw.duracion_ms) || !Number.isInteger(raw.duracion_ms)) {
    return {
      valido: false,
      transcripcion,
      codigo: null,
      duracion_ms: VOICE_CONFIG.MIN_PULSE_MS,
      motivo_rechazo: "Tipo erróneo: «duracion_ms» debe ser un entero.",
    };
  }

  const rawCodeClean =
    typeof raw.codigo === "string" && raw.codigo.trim()
      ? raw.codigo.trim().toUpperCase().replace(/\s+/g, "_")
      : null;

  if (FORBIDDEN_PATTERN.test(transcripcion) || (rawCodeClean && FORBIDDEN_PATTERN.test(rawCodeClean))) {
    return {
      valido: false,
      transcripcion,
      codigo: null,
      duracion_ms: VOICE_CONFIG.MIN_PULSE_MS,
      motivo_rechazo: "Rechazado por seguridad: contiene SQL, rutas o código no permitido.",
    };
  }

  if (!transcripcion) {
    return {
      valido: false,
      transcripcion: "",
      codigo: null,
      duracion_ms: VOICE_CONFIG.MIN_PULSE_MS,
      motivo_rechazo: raw.motivo_rechazo || "Audio en silencio o transcripción vacía.",
    };
  }

  if (NEGATION_PATTERN.test(transcripcion)) {
    return {
      valido: false,
      transcripcion,
      codigo: null,
      duracion_ms: VOICE_CONFIG.MIN_PULSE_MS,
      motivo_rechazo: "Orden rechazada: contiene una negación explícita.",
    };
  }

  const detectedList = detectDistinctIntents(transcripcion);
  if (MULTI_CONNECTOR_PATTERN.test(transcripcion) || detectedList.length > 1) {
    return {
      valido: false,
      transcripcion,
      codigo: null,
      duracion_ms: VOICE_CONFIG.MIN_PULSE_MS,
      motivo_rechazo: "Orden rechazada: se detectaron múltiples comandos en una misma frase.",
    };
  }

  if (!raw.valido || !rawCodeClean) {
    return {
      valido: false,
      transcripcion,
      codigo: null,
      duracion_ms: VOICE_CONFIG.MIN_PULSE_MS,
      motivo_rechazo: raw.motivo_rechazo || "Instrucción ambigua o fuera del catálogo autorizado.",
    };
  }

  const canonical = CODE_ALIASES[rawCodeClean] || rawCodeClean;
  if (!allowedSet.has(canonical)) {
    return {
      valido: false,
      transcripcion,
      codigo: null,
      duracion_ms: VOICE_CONFIG.MIN_PULSE_MS,
      motivo_rechazo: `Código «${rawCodeClean}» desconocido o no habilitado en el catálogo real.`,
    };
  }

  if (raw.duracion_ms < VOICE_CONFIG.MIN_PULSE_MS || raw.duracion_ms > VOICE_CONFIG.MAX_PULSE_MS) {
    return {
      valido: false,
      transcripcion,
      codigo: null,
      duracion_ms: VOICE_CONFIG.MIN_PULSE_MS,
      motivo_rechazo: `Duración ${raw.duracion_ms} ms fuera del rango seguro (${VOICE_CONFIG.MIN_PULSE_MS}-${VOICE_CONFIG.MAX_PULSE_MS} ms).`,
    };
  }

  return {
    valido: true,
    transcripcion,
    codigo: canonical,
    duracion_ms: raw.duracion_ms,
    motivo_rechazo: null,
  };
}

/**
 * Intérprete determinista local en español para modo simulación sin cuota IA o pruebas sin conexión al servicio auxiliar.
 */
export function interpretLocallyForTesting(text, allowedSymbols = DEFAULT_ALLOWED_SYMBOLS) {
  const clean = String(text || "").trim();
  if (!clean) {
    return validateAIProposal(
      {
        valido: false,
        transcripcion: "",
        codigo: null,
        duracion_ms: 500,
        motivo_rechazo: "Entrada vacía o silencio.",
      },
      allowedSymbols
    );
  }

  const intents = detectDistinctIntents(clean);
  if (intents.length !== 1) {
    return validateAIProposal(
      {
        valido: false,
        transcripcion: clean,
        codigo: null,
        duracion_ms: 500,
        motivo_rechazo:
          intents.length > 1
            ? `Se detectaron múltiples órdenes (${intents.join(" + ")}).`
            : "Frase ambigua o sin coincidencia clara en el catálogo.",
      },
      allowedSymbols
    );
  }

  const symbol = intents[0];
  const rule = INTENT_RULES.find((r) => r.symbol === symbol);
  return validateAIProposal(
    {
      valido: true,
      transcripcion: clean,
      codigo: symbol,
      duracion_ms: rule?.duration || 650,
      motivo_rechazo: null,
    },
    allowedSymbols
  );
}
