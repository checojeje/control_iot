/**
 * @file twin-config.js
 * @description Especificaciones físicas, tabla dimensional (referencia 1:64 Modelo 555-104 «970 TOP · TRUCK»),
 * límites angulares seguros, nombres estables de nodos Three.js y mapeo del catálogo real de 12 comandos.
 */

export const TWIN_NODE_NAMES = Object.freeze({
  ROOT: "excavator_root",
  CHASSIS: "chassis",
  TRACK_LEFT: "track_left",
  TRACK_RIGHT: "track_right",
  TURRET_PIVOT: "turret_pivot",
  CAB: "cab",
  CAB_BEACON: "cab_beacon_light",
  BOOM_PIVOT: "boom_pivot",
  STICK_PIVOT: "stick_pivot",
  BUCKET_PIVOT: "bucket_pivot",
});

export const TWIN_MODES = Object.freeze({
  DEMO: "DEMO",
  REAL: "REAL",
});

export const TWIN_POSE_STATUS = Object.freeze({
  ESTIMADA_DEMO: "ESTIMADA_DEMO",
  ESTIMADA_WSS: "ESTIMADA_WSS",
  DESCONOCIDA: "DESCONOCIDA_SIN_TELEMETRIA",
  TELEMETRIA_MEDIDA: "TELEMETRIA_MEDIDA",
});

export const TWIN_VEHICLE_SPEC = Object.freeze({
  modelName: "Mini Excavadora RC 1:64 · 970 TOP «TRUCK» (Modelo 555-104)",
  scaleRatio: "1:64",
  unit: "metros (m)",
  assumptionNote:
    "Dimensiones basadas en especificación comercial y referencia visual del modelo 1:64 «970 TOP · TRUCK» (170 × 45 × 80 mm); sujetas a calibración física con vernier cuando el hardware esté presente.",
  colors: {
    bodyOrange: 0xea931b,
    bodyOrangeDark: 0xc97610,
    cabWhite: 0xeeede8,
    charcoal: 0x383b40,
    charcoalLight: 0x4f5359,
    trackRubber: 0x1e2024,
    glassTint: 0x111824,
    bucketAlloy: 0x9ea4ac,
    pistonChrome: 0xdbe2ea,
    beaconAmber: 0xffcf24,
    truckRed: 0xc92a2a,
  },
  // Escala real en metros (1:64)
  dimensionsM: {
    totalLength: 0.17,
    totalWidth: 0.045,
    totalHeight: 0.08,
    trackLength: 0.072,
    trackHeight: 0.017,
    trackBeltWidth: 0.011,
    trackSeparation: 0.034, // distancia entre centros de oruga (34 mm)
    turretLength: 0.064,
    turretWidth: 0.042,
    turretHeight: 0.025,
    turretPivotY: 0.0175,
    cabLength: 0.025,
    cabWidth: 0.019,
    cabHeight: 0.024,
    boomPinToPin: 0.074,
    stickPinToPin: 0.046,
    bucketLength: 0.028,
    bucketWidth: 0.019,
    bucketTeethCount: 5,
    wheelRadius: 0.0075,
  },
});

/**
 * Tabla dimensional real (referencia comercial 1:64) vs. modelo virtual Three.js (Prueba A / Punto 3.2 y 12.1).
 */
export const TWIN_DIMENSIONS_TABLE = Object.freeze([
  { parte: "Longitud total (pose estándar)", refMm: 170.0, virtualMm: 168.5, nota: "Chasis + brazo extendido medio" },
  { parte: "Ancho total (orugas)", refMm: 45.0, virtualMm: 45.0, nota: "Separación 34 mm + 2 × 5.5 mm" },
  { parte: "Altura total (a techo/brazo)", refMm: 80.0, virtualMm: 79.2, nota: "Desde suelo Y=0 hasta codo superior" },
  { parte: "Longitud de oruga", refMm: 72.0, virtualMm: 72.0, nota: "Oruga continua de goma acanalada" },
  { parte: "Altura de oruga", refMm: 17.0, virtualMm: 17.0, nota: "Incluye rueda tensora y motriz" },
  { parte: "Separación entre centros de oruga", refMm: 34.0, virtualMm: 34.0, nota: "Usada en giro diferencial ω=(vR-vL)/L" },
  { parte: "Longitud de plataforma / contrapeso", refMm: 64.0, virtualMm: 64.0, nota: "Rotación segura ±165° (330°)" },
  { parte: "Cabina blanca (L × A × H)", refMm: 25.0, virtualMm: 25.0, nota: "Jaula FOPS frontal + baliza LED ámbar" },
  { parte: "Brazo principal (pasador a pasador)", refMm: 74.0, virtualMm: 74.0, nota: "Cuello de ganso naranja + logo TRUCK" },
  { parte: "Brazo secundario (pasador a pasador)", refMm: 46.0, virtualMm: 46.0, nota: "Con pistón superior y bieleta H" },
  { parte: "Cucharón metálico (5 dientes)", refMm: 28.0, virtualMm: 28.0, nota: "Aleación gris cepillada + 5 dientes" },
]);

/**
 * Límites angulares seguros, pose inicial y velocidades calibrables (Puntos 5.4, 7.3 y 7.4).
 * Todos los ángulos están en radianes.
 */
export const TWIN_KINEMATICS = Object.freeze({
  MAX_DT_SEC: 0.05, // Límite estricto tras pausas de pestaña (Punto 7.2)
  ARENA_LIMIT_M: 0.48, // Radio seguro sobre tapete de pruebas (±48 cm)
  MIN_DURATION_MS: 350,
  MAX_DURATION_MS: 2500,
  DEFAULT_MOVE_DURATION_MS: 1100,
  DEFAULT_PULSE_DURATION_MS: 650,
  TRACK_SEPARATION_M: TWIN_VEHICLE_SPEC.dimensionsM.trackSeparation, // 0.034 m
  WHEEL_RADIUS_M: TWIN_VEHICLE_SPEC.dimensionsM.wheelRadius, // 0.0075 m
  BASE_TRACK_SPEED_MPS: 0.095, // ~9.5 cm/s en escala 1:64 (calibrable en Prueba F)
  TURN_TRACK_SPEED_MPS: 0.055, // Velocidad diferencial por oruga en giro en sitio
  SPEED_GEARS: [
    { label: "Lenta (0.7×)", multiplier: 0.7 },
    { label: "Normal (1.0×)", multiplier: 1.0 },
    { label: "Alta (1.45×)", multiplier: 1.45 },
  ],
  JOINTS: {
    turret: {
      node: TWIN_NODE_NAMES.TURRET_PIVOT,
      axis: "y",
      initialRad: 0.0,
      minRad: (-165 * Math.PI) / 180, // 330° total igual que el modelo 1:64 real
      maxRad: (165 * Math.PI) / 180,
      speedRadPerSec: 1.15,
    },
    boom: {
      node: TWIN_NODE_NAMES.BOOM_PIVOT,
      axis: "x",
      initialRad: 0.16, // Brazo principal en pose de trabajo media
      minRad: -0.44, // Elevación máxima segura
      maxRad: 0.56, // Descenso máximo sin colisionar con el chasis/suelo
      speedRadPerSec: 0.68,
    },
    stick: {
      node: TWIN_NODE_NAMES.STICK_PIVOT,
      axis: "x",
      initialRad: -0.32,
      minRad: -1.05, // Extensión máxima
      maxRad: 0.55, // Recogido máximo sin chocar con cabina
      speedRadPerSec: 0.85,
    },
    bucket: {
      node: TWIN_NODE_NAMES.BUCKET_PIVOT,
      axis: "x",
      initialRad: -0.24,
      minRad: -1.18, // Apertura de cuchara
      maxRad: 0.78, // Cierre/excavación máxima
      speedRadPerSec: 1.2,
    },
  },
});

/**
 * Mapeo exacto del catálogo real de 12 comandos de la Excavadora IoT (sin inventar comandos).
 */
export const TWIN_COMMAND_MAP = Object.freeze({
  AVANZAR: {
    id: 1,
    nombre: "Avanzar",
    category: "orugas",
    durationMs: 1100,
    description: "Ambas orugas hacia adelante (+vL, +vR)",
  },
  RETROCEDER: {
    id: 2,
    nombre: "Retroceder",
    category: "orugas",
    durationMs: 1100,
    description: "Ambas orugas en reversa (-vL, -vR)",
  },
  CABINA_IZQUIERDA: {
    id: 3,
    nombre: "Cabina Izquierda",
    category: "plataforma",
    durationMs: 950,
    description: "Giro de plataforma en eje vertical +Y (hasta +165°)",
  },
  CABINA_DERECHA: {
    id: 4,
    nombre: "Cabina Derecha",
    category: "plataforma",
    durationMs: 950,
    description: "Giro de plataforma en eje vertical -Y (hasta -165°)",
  },
  GIRAR_DERECHA: {
    id: 5,
    nombre: "Girar Derecha",
    category: "orugas",
    durationMs: 900,
    description: "Giro diferencial derecho (+vL, -vR)",
  },
  GIRAR_IZQUIERDA: {
    id: 6,
    nombre: "Girar Izquierda",
    category: "orugas",
    durationMs: 900,
    description: "Giro diferencial izquierdo (-vL, +vR)",
  },
  BAJAR_GARRA: {
    id: 7,
    nombre: "Bajar Garra",
    category: "brazo",
    durationMs: 950,
    description: "Descenso coordinado de brazo principal, secundario y cucharón",
  },
  SUBIR_GARRA: {
    id: 8,
    nombre: "Subir Garra",
    category: "brazo",
    durationMs: 950,
    description: "Elevación coordinada de brazo principal, secundario y cucharón",
  },
  LUZ: {
    id: 9,
    nombre: "Luz",
    category: "auxiliar",
    durationMs: 500,
    description: "Alterna baliza LED ámbar sobre la cabina blanca",
  },
  SONIDO: {
    id: 10,
    nombre: "Sonido",
    category: "auxiliar",
    durationMs: 650,
    description: "Pulso de alerta acústica y onda visual en cabina",
  },
  VELOCIDAD: {
    id: 11,
    nombre: "Velocidad",
    category: "auxiliar",
    durationMs: 500,
    description: "Alterna marcha del modelo (0.7× / 1.0× / 1.45×)",
  },
  DETENER: {
    id: 13,
    nombre: "Detener",
    category: "stop",
    durationMs: 0,
    description: "Paro prioritario inmediato de orugas y articulaciones",
  },
});

/**
 * Resuelve símbolo canónico desde un ID numérico o nombre del catálogo real.
 */
export function resolveTwinSymbol(comandoId, nombre = "") {
  const num = Number(comandoId);
  const byId = Object.entries(TWIN_COMMAND_MAP).find(([, cfg]) => cfg.id === num);
  if (byId) return byId[0];

  const lower = String(nombre || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

  if (lower.includes("detener") || lower.includes("stop") || lower.includes("paro")) return "DETENER";
  if (lower.includes("cabina") && lower.includes("izq")) return "CABINA_IZQUIERDA";
  if (lower.includes("cabina") && lower.includes("der")) return "CABINA_DERECHA";
  if (lower.includes("girar") && lower.includes("der")) return "GIRAR_DERECHA";
  if (lower.includes("girar") && lower.includes("izq")) return "GIRAR_IZQUIERDA";
  if (lower.includes("avanzar") || lower.includes("adelante")) return "AVANZAR";
  if (lower.includes("retroceder") || lower.includes("atras")) return "RETROCEDER";
  if (lower.includes("bajar") || lower.includes("cerrar")) return "BAJAR_GARRA";
  if (lower.includes("subir") || lower.includes("abrir")) return "SUBIR_GARRA";
  if (lower.includes("luz")) return "LUZ";
  if (lower.includes("sonido")) return "SONIDO";
  if (lower.includes("velocidad")) return "VELOCIDAD";
  return null;
}

/**
 * 6 vistas equivalentes para contraste visual contra fotografías de referencia (Puntos 4.4 y 12.1).
 */
export const TWIN_CAMERA_PRESETS = Object.freeze({
  iso45: { label: "45° Iso", pos: [0.19, 0.125, 0.19], target: [0.0, 0.042, 0.02] },
  front: { label: "Frente", pos: [0.0, 0.068, 0.25], target: [0.0, 0.042, 0.01] },
  back: { label: "Atrás", pos: [0.0, 0.068, -0.22], target: [0.0, 0.042, 0.0] },
  left: { label: "Lateral Izq.", pos: [0.24, 0.068, 0.02], target: [0.0, 0.042, 0.02] },
  right: { label: "Lateral Der.", pos: [-0.24, 0.068, 0.02], target: [0.0, 0.042, 0.02] },
  top: { label: "Superior", pos: [0.0, 0.29, 0.025], target: [0.0, 0.03, 0.02] },
});
