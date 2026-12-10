/**
 * @file twin-motion.js
 * @description Motor cinemático PURO del Gemelo Digital (Práctica 5.4, SIN DOM ni Three.js).
 * - Integra desplazamiento diferencial v=(vR+vL)/2 y giro=(vR-vL)/separación por delta de tiempo acotado.
 * - Aplica límites angulares seguros en cada articulación (plataforma, brazo principal, secundario y cucharón).
 * - Acota toda acción por duración autorizada: se detiene al recibir STOP, agotar plazo o alcanzar límite.
 * - Distingue explícitamente pose estimada (DEMO / WSS sin sensores), pose desconocida y telemetría medida.
 */

import {
  TWIN_KINEMATICS,
  TWIN_COMMAND_MAP,
  TWIN_POSE_STATUS,
  TWIN_MODES,
} from "./twin-config.js?v=13";

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

export class TwinMotionEngine {
  constructor({ onStateEvent = null } = {}) {
    this.onStateEvent = onStateEvent;
    this.speedGearIndex = 1; // Normal (1.0x)
    this.lightOn = true; // Baliza ámbar visible al encender, alternable con comando LUZ
    this.soundPulseSec = 0;

    this.chassis = { x: 0, z: 0, heading: 0 };
    this.tracks = {
      vL: 0,
      vR: 0,
      offsetL: 0,
      offsetR: 0,
      wheelAngleL: 0,
      wheelAngleR: 0,
      linearVel: 0,
      angularVel: 0,
    };
    this.joints = {
      turret: TWIN_KINEMATICS.JOINTS.turret.initialRad,
      boom: TWIN_KINEMATICS.JOINTS.boom.initialRad,
      stick: TWIN_KINEMATICS.JOINTS.stick.initialRad,
      bucket: TWIN_KINEMATICS.JOINTS.bucket.initialRad,
    };
    this.jointVel = {
      turret: 0,
      boom: 0,
      stick: 0,
      bucket: 0,
    };

    this.poseStatus = TWIN_POSE_STATUS.ESTIMADA_DEMO;
    this.activeCommand = null;
    this.lastCommandSummary = "En espera";
    this.lastStopReason = "INICIO";
    this.limitHitJoint = null;
  }

  getSpeedGear() {
    return TWIN_KINEMATICS.SPEED_GEARS[this.speedGearIndex] || TWIN_KINEMATICS.SPEED_GEARS[1];
  }

  /**
   * Aplica un comando real del catálogo de la excavadora por una duración acotada.
   * Nunca ejecuta animaciones fijas infinitas; siempre tiene tiempo límite y respeta topes mecánicos.
   */
  applyCommand({
    symbol,
    commandId = null,
    label = "",
    durationMs = null,
    mode = TWIN_MODES.DEMO,
    source = "DEMO",
    isTelemetry = false,
  }) {
    const cleanSymbol = String(symbol || "").trim().toUpperCase();
    const cfg = TWIN_COMMAND_MAP[cleanSymbol];
    if (!cfg) {
      return { ok: false, reason: `Código «${cleanSymbol}» no existe en el catálogo de la excavadora.` };
    }

    // Actualizar etiqueta de confianza de pose (sin mentir que es telemetría física real)
    if (isTelemetry) {
      this.poseStatus = TWIN_POSE_STATUS.TELEMETRIA_MEDIDA;
    } else if (mode === TWIN_MODES.REAL) {
      this.poseStatus = TWIN_POSE_STATUS.ESTIMADA_WSS;
    } else {
      this.poseStatus = TWIN_POSE_STATUS.ESTIMADA_DEMO;
    }

    const mult = this.getSpeedGear().multiplier;
    const cmdLabel = label || cfg.nombre;
    this.limitHitJoint = null;

    // Paro prioritario inmediato
    if (cleanSymbol === "DETENER") {
      this.stop("COMANDO_DETENER");
      this.lastCommandSummary = `${cmdLabel} (#${commandId ?? cfg.id})`;
      this._emit("STOP", { symbol: "DETENER", source, mode });
      return { ok: true, symbol: "DETENER", stopped: true };
    }

    // Comandos auxiliares (no requieren desplazamiento continuo infinito)
    if (cleanSymbol === "LUZ") {
      this.lightOn = !this.lightOn;
      this.lastCommandSummary = `${cmdLabel} (${this.lightOn ? "ON" : "OFF"})`;
      this._emit("AUX", { symbol: "LUZ", lightOn: this.lightOn, source, mode });
      return { ok: true, symbol: "LUZ", lightOn: this.lightOn };
    }

    if (cleanSymbol === "SONIDO") {
      this.soundPulseSec = 0.85;
      this.lastCommandSummary = `${cmdLabel} (Claxon)`;
      this._emit("AUX", { symbol: "SONIDO", source, mode });
      return { ok: true, symbol: "SONIDO" };
    }

    if (cleanSymbol === "VELOCIDAD") {
      this.speedGearIndex = (this.speedGearIndex + 1) % TWIN_KINEMATICS.SPEED_GEARS.length;
      const gear = this.getSpeedGear();
      this.lastCommandSummary = `Velocidad · ${gear.label}`;
      this._emit("AUX", { symbol: "VELOCIDAD", gear, source, mode });
      return { ok: true, symbol: "VELOCIDAD", gear };
    }

    // Limpiar velocidades previas antes de activar el nuevo movimiento acotado
    this._zeroVelocities();

    const safeDurationMs = clamp(
      Number(durationMs ?? cfg.durationMs ?? TWIN_KINEMATICS.DEFAULT_MOVE_DURATION_MS),
      TWIN_KINEMATICS.MIN_DURATION_MS,
      TWIN_KINEMATICS.MAX_DURATION_MS
    );

    const vBase = TWIN_KINEMATICS.BASE_TRACK_SPEED_MPS * mult;
    const vTurn = TWIN_KINEMATICS.TURN_TRACK_SPEED_MPS * mult;
    const jCfg = TWIN_KINEMATICS.JOINTS;

    switch (cleanSymbol) {
      case "AVANZAR":
        this.tracks.vL = vBase;
        this.tracks.vR = vBase;
        break;
      case "RETROCEDER":
        this.tracks.vL = -vBase;
        this.tracks.vR = -vBase;
        break;
      case "GIRAR_IZQUIERDA":
        // vR > vL -> ω = (vR - vL) / L > 0 (giro antihorario hacia +X / izquierda vista superior)
        this.tracks.vL = -vTurn;
        this.tracks.vR = vTurn;
        break;
      case "GIRAR_DERECHA":
        // vL > vR -> ω = (vR - vL) / L < 0 (giro horario hacia derecha)
        this.tracks.vL = vTurn;
        this.tracks.vR = -vTurn;
        break;
      case "CABINA_IZQUIERDA":
        this.jointVel.turret = jCfg.turret.speedRadPerSec * mult;
        break;
      case "CABINA_DERECHA":
        this.jointVel.turret = -jCfg.turret.speedRadPerSec * mult;
        break;
      case "SUBIR_GARRA":
        // Coordinación mecánica natural al elevar la garra (brazo arriba + secundario abre suave + cuchara nivela)
        this.jointVel.boom = -jCfg.boom.speedRadPerSec * mult;
        this.jointVel.stick = -jCfg.stick.speedRadPerSec * 0.45 * mult;
        this.jointVel.bucket = jCfg.bucket.speedRadPerSec * 0.35 * mult;
        break;
      case "BAJAR_GARRA":
        // Descenso coordinado de excavación (brazo abajo + secundario recoge + cuchara cierra)
        this.jointVel.boom = jCfg.boom.speedRadPerSec * mult;
        this.jointVel.stick = jCfg.stick.speedRadPerSec * 0.45 * mult;
        this.jointVel.bucket = -jCfg.bucket.speedRadPerSec * 0.4 * mult;
        break;
      default:
        return { ok: false, reason: `Comando no mapeado: ${cleanSymbol}` };
    }

    this.activeCommand = {
      symbol: cleanSymbol,
      commandId: commandId ?? cfg.id,
      label: cmdLabel,
      remainingMs: safeDurationMs,
      maxDurationMs: safeDurationMs,
      source,
      mode,
    };
    this.lastCommandSummary = `${cmdLabel} (#${this.activeCommand.commandId})`;
    this._emit("MOVE_START", { ...this.activeCommand });
    return { ok: true, symbol: cleanSymbol, durationMs: safeDurationMs };
  }

  /**
   * Prueba individual de una articulación o una sola oruga en modo DEMO (Puntos 5.4, 6.3 y 12.2).
   */
  applyManualJointPulse({ target, direction = 1, durationMs = 700 }) {
    const dir = direction >= 0 ? 1 : -1;
    const mult = this.getSpeedGear().multiplier;
    const safeDuration = clamp(durationMs, 250, 1800);
    this._zeroVelocities();
    this.limitHitJoint = null;
    this.poseStatus = TWIN_POSE_STATUS.ESTIMADA_DEMO;

    const jCfg = TWIN_KINEMATICS.JOINTS;
    if (target === "turret" || target === "boom" || target === "stick" || target === "bucket") {
      this.jointVel[target] = jCfg[target].speedRadPerSec * dir * mult;
    } else if (target === "track_left") {
      this.tracks.vL = TWIN_KINEMATICS.TURN_TRACK_SPEED_MPS * dir * mult;
    } else if (target === "track_right") {
      this.tracks.vR = TWIN_KINEMATICS.TURN_TRACK_SPEED_MPS * dir * mult;
    } else {
      return { ok: false, reason: `Articulación desconocida: ${target}` };
    }

    this.activeCommand = {
      symbol: `TEST_${target.toUpperCase()}`,
      commandId: null,
      label: `Prueba ${target} (${dir > 0 ? "+" : "-"})`,
      remainingMs: safeDuration,
      maxDurationMs: safeDuration,
      source: "DEMO_JOINT_TEST",
      mode: TWIN_MODES.DEMO,
    };
    this.lastCommandSummary = this.activeCommand.label;
    return { ok: true, target, direction: dir };
  }

  /**
   * Ajuste directo de ángulo de articulación en modo DEMO (slider de inspección mecánica con tope seguro).
   */
  setJointAngleSafe(jointKey, radValue) {
    const cfg = TWIN_KINEMATICS.JOINTS[jointKey];
    if (!cfg || !Number.isFinite(radValue)) return false;
    this.joints[jointKey] = clamp(radValue, cfg.minRad, cfg.maxRad);
    return true;
  }

  /**
   * Integra la cinemática diferencial y articular por delta de tiempo en segundos.
   * Acota dt a MAX_DT_SEC (0.05 s) tras pausas de pestaña para evitar saltos bruscos (Punto 7.2).
   */
  step(rawDeltaSec) {
    const dt = clamp(Number(rawDeltaSec) || 0, 0, TWIN_KINEMATICS.MAX_DT_SEC);
    if (dt <= 0) return this.getSnapshot();

    if (this.soundPulseSec > 0) {
      this.soundPulseSec = Math.max(0, this.soundPulseSec - dt);
    }

    const hasTrackMotion = Math.abs(this.tracks.vL) > 1e-6 || Math.abs(this.tracks.vR) > 1e-6;
    const hasJointMotion =
      Math.abs(this.jointVel.turret) > 1e-6 ||
      Math.abs(this.jointVel.boom) > 1e-6 ||
      Math.abs(this.jointVel.stick) > 1e-6 ||
      Math.abs(this.jointVel.bucket) > 1e-6;

    if (!hasTrackMotion && !hasJointMotion) {
      this.tracks.linearVel = 0;
      this.tracks.angularVel = 0;
      return this.getSnapshot();
    }

    // 1. Cinemática diferencial de orugas: v = (vR + vL) / 2 y ω = (vR - vL) / separación (Punto 7.4)
    const vL = this.tracks.vL;
    const vR = this.tracks.vR;
    const vLinear = (vR + vL) * 0.5;
    const omega = (vR - vL) / TWIN_KINEMATICS.TRACK_SEPARATION_M;

    this.tracks.linearVel = vLinear;
    this.tracks.angularVel = omega;

    // Integración de pose del chasis (+Z es frente local de la excavadora)
    this.chassis.heading += omega * dt;
    // Normalizar heading a [-PI, PI] para evitar deriva numérica
    if (this.chassis.heading > Math.PI) this.chassis.heading -= Math.PI * 2;
    if (this.chassis.heading < -Math.PI) this.chassis.heading += Math.PI * 2;

    const nextX = this.chassis.x + Math.sin(this.chassis.heading) * vLinear * dt;
    const nextZ = this.chassis.z + Math.cos(this.chassis.heading) * vLinear * dt;
    const limit = TWIN_KINEMATICS.ARENA_LIMIT_M;
    const hitArenaEdge =
      Math.abs(vLinear) > 1e-6 && (Math.abs(nextX) >= limit || Math.abs(nextZ) >= limit);
    this.chassis.x = clamp(nextX, -limit, limit);
    this.chassis.z = clamp(nextZ, -limit, limit);

    if (hitArenaEdge && Math.abs(omega) < 1e-5) {
      this.stop("LIMITE_AREA_VIRTUAL");
      this._emit("LIMIT_REACHED", { joint: "borde_tapete" });
      return this.getSnapshot();
    }

    // Avance independiente de cada banda de oruga y rotación de ruedas tensoras/motrices
    this.tracks.offsetL += vL * dt;
    this.tracks.offsetR += vR * dt;
    this.tracks.wheelAngleL += (vL * dt) / TWIN_KINEMATICS.WHEEL_RADIUS_M;
    this.tracks.wheelAngleR += (vR * dt) / TWIN_KINEMATICS.WHEEL_RADIUS_M;

    // 2. Integración articular con límites angulares estrictos (Punto 5.4 y 7.3)
    let activeJointsCount = 0;
    let jointsAtLimitCount = 0;
    let hitJointName = null;

    for (const key of ["turret", "boom", "stick", "bucket"]) {
      const vel = this.jointVel[key];
      if (Math.abs(vel) <= 1e-6) continue;
      activeJointsCount += 1;
      const cfg = TWIN_KINEMATICS.JOINTS[key];
      const target = this.joints[key] + vel * dt;
      const clamped = clamp(target, cfg.minRad, cfg.maxRad);
      this.joints[key] = clamped;
      if ((vel > 0 && clamped >= cfg.maxRad - 1e-5) || (vel < 0 && clamped <= cfg.minRad + 1e-5)) {
        jointsAtLimitCount += 1;
        hitJointName = key;
      }
    }

    if (activeJointsCount > 0 && jointsAtLimitCount === activeJointsCount) {
      this.limitHitJoint = hitJointName;
      this.stop(`LIMITE_MECANICO_${String(hitJointName).toUpperCase()}`);
      this._emit("LIMIT_REACHED", { joint: hitJointName });
      return this.getSnapshot();
    }

    // 3. Control de duración acotada (nunca prolongar movimiento infinito por ausencia de STOP)
    if (this.activeCommand) {
      this.activeCommand.remainingMs -= dt * 1000;
      if (this.activeCommand.remainingMs <= 0) {
        const finishedSymbol = this.activeCommand.symbol;
        this.stop("DURACION_AUTORIZADA_COMPLETADA");
        this.lastCommandSummary = `En espera (fin ${finishedSymbol})`;
        this._emit("DURATION_END", { symbol: finishedSymbol });
      }
    }

    return this.getSnapshot();
  }

  stop(reason = "STOP") {
    const hadActive = Boolean(this.activeCommand);
    this._zeroVelocities();
    this.activeCommand = null;
    this.lastStopReason = reason;
    if (hadActive && reason === "BOTON_LIBERADO") {
      this.lastCommandSummary = "Detenido (En espera)";
    }
  }

  /**
   * Restablecimiento estrictamente visual de la pose virtual (no envía ningún reset físico al vehículo).
   */
  resetVisualPose(mode = TWIN_MODES.DEMO) {
    this.stop("RESET_VISUAL_SOLO_LOCAL");
    this.chassis.x = 0;
    this.chassis.z = 0;
    this.chassis.heading = 0;
    this.joints.turret = TWIN_KINEMATICS.JOINTS.turret.initialRad;
    this.joints.boom = TWIN_KINEMATICS.JOINTS.boom.initialRad;
    this.joints.stick = TWIN_KINEMATICS.JOINTS.stick.initialRad;
    this.joints.bucket = TWIN_KINEMATICS.JOINTS.bucket.initialRad;
    this.limitHitJoint = null;
    this.poseStatus =
      mode === TWIN_MODES.REAL ? TWIN_POSE_STATUS.DESCONOCIDA : TWIN_POSE_STATUS.ESTIMADA_DEMO;
    this.lastCommandSummary = "Pose visual reiniciada";
  }

  /**
   * Al reconectar WSS sin telemetría de sensores, marca pose desconocida y detiene animaciones (Punto 8.5).
   */
  markPoseUnknown(reason = "RECONEXION_SIN_TELEMETRIA") {
    this.stop(reason);
    this.poseStatus = TWIN_POSE_STATUS.DESCONOCIDA;
  }

  _zeroVelocities() {
    this.tracks.vL = 0;
    this.tracks.vR = 0;
    this.tracks.linearVel = 0;
    this.tracks.angularVel = 0;
    this.jointVel.turret = 0;
    this.jointVel.boom = 0;
    this.jointVel.stick = 0;
    this.jointVel.bucket = 0;
  }

  _emit(type, detail) {
    if (typeof this.onStateEvent === "function") {
      this.onStateEvent(type, detail);
    }
  }

  getSnapshot() {
    return {
      chassis: { ...this.chassis },
      tracks: { ...this.tracks },
      joints: { ...this.joints },
      lightOn: this.lightOn,
      soundPulseSec: this.soundPulseSec,
      speedGear: this.getSpeedGear(),
      poseStatus: this.poseStatus,
      isMoving: Boolean(this.activeCommand),
      activeCommand: this.activeCommand ? { ...this.activeCommand } : null,
      lastCommandSummary: this.lastCommandSummary,
      limitHitJoint: this.limitHitJoint,
    };
  }
}
