/**
 * @file twin-model.js
 * @description Constructor PBR articulado en Three.js de la Mini Excavadora RC 1:64
 * «970 TOP · TRUCK» (Modelo 555-104) con jerarquía cinemática estable, pasadores locales reales,
 * orugas animadas por banda continua, pistones telescópicos sincronizados, baliza LED funcional
 * y soporte opcional de GLTFLoader.
 */

import * as THREE from "three";
import { TWIN_NODE_NAMES, TWIN_VEHICLE_SPEC } from "./twin-config.js?v=11";

/**
 * Crea textura procedural de alta resolución para los costados del chasis superior ("970 TOP" + franja curva).
 */
function createTurretFlankTexture(isLeftSide = true) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");

  // Fondo naranja construcción cálido
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, "#f29d22");
  grad.addColorStop(0.55, "#ea9119");
  grad.addColorStop(1, "#d97f10");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  // Líneas sutiles de paneles moldeados ABS
  ctx.strokeStyle = "rgba(35, 25, 10, 0.35)";
  ctx.lineWidth = 4;
  ctx.strokeRect(8, 8, 496, 240);
  ctx.beginPath();
  ctx.moveTo(185, 12);
  ctx.lineTo(185, 244);
  ctx.moveTo(355, 12);
  ctx.lineTo(355, 244);
  ctx.stroke();

  // Franja gris carbón superior-trasera
  ctx.fillStyle = "#32353a";
  ctx.fillRect(0, 0, 512, 26);

  if (isLeftSide) {
    // Lado izquierdo (+X): izquierda de textura = frente (junto a cabina), derecha = contrapeso trasero
    ctx.strokeStyle = "#2d3138";
    ctx.lineWidth = 11;
    ctx.beginPath();
    ctx.moveTo(195, 76);
    ctx.lineTo(435, 76);
    ctx.quadraticCurveTo(478, 76, 478, 125);
    ctx.lineTo(478, 226);
    ctx.stroke();

    ctx.fillStyle = "#1d2026";
    ctx.font = "900 76px Inter, Arial, sans-serif";
    ctx.textBaseline = "middle";
    ctx.fillText("970", 26, 134);

    ctx.font = "800 28px Inter, Arial, sans-serif";
    ctx.fillStyle = "#2b2f36";
    ctx.fillText("TOP", 104, 184);

    ctx.beginPath();
    ctx.moveTo(232, 114);
    ctx.lineTo(256, 158);
    ctx.lineTo(208, 158);
    ctx.closePath();
    ctx.fillStyle = "#ffd43b";
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#1f2329";
    ctx.stroke();
    ctx.fillStyle = "#1f2329";
    ctx.font = "900 26px Arial, sans-serif";
    ctx.fillText("!", 227, 145);

    ctx.fillStyle = "#23262c";
    for (let i = 0; i < 6; i++) {
      ctx.fillRect(392, 108 + i * 19, 54, 9);
    }
  } else {
    // Lado derecho (-X): izquierda de textura = contrapeso trasero, derecha = frente (texto legible sin espejo)
    ctx.strokeStyle = "#2d3138";
    ctx.lineWidth = 11;
    ctx.beginPath();
    ctx.moveTo(317, 76);
    ctx.lineTo(77, 76);
    ctx.quadraticCurveTo(34, 76, 34, 125);
    ctx.lineTo(34, 226);
    ctx.stroke();

    ctx.fillStyle = "#1d2026";
    ctx.font = "900 76px Inter, Arial, sans-serif";
    ctx.textBaseline = "middle";
    ctx.fillText("970", 336, 134);

    ctx.font = "800 28px Inter, Arial, sans-serif";
    ctx.fillStyle = "#2b2f36";
    ctx.fillText("TOP", 342, 184);

    ctx.beginPath();
    ctx.moveTo(280, 114);
    ctx.lineTo(304, 158);
    ctx.lineTo(256, 158);
    ctx.closePath();
    ctx.fillStyle = "#ffd43b";
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#1f2329";
    ctx.stroke();
    ctx.fillStyle = "#1f2329";
    ctx.font = "900 26px Arial, sans-serif";
    ctx.fillText("!", 275, 145);

    ctx.fillStyle = "#23262c";
    for (let i = 0; i < 6; i++) {
      ctx.fillRect(66, 108 + i * 19, 54, 9);
    }
  }

  // Remaches / tornillos sutiles en esquinas de tapas
  ctx.fillStyle = "rgba(40, 35, 30, 0.55)";
  [
    [22, 42],
    [168, 42],
    [22, 224],
    [168, 224],
    [204, 224],
    [340, 224],
  ].forEach(([bx, by]) => {
    ctx.beginPath();
    ctx.arc(bx, by, 5, 0, Math.PI * 2);
    ctx.fill();
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Crea la textura del logotipo rojo "TRUCK" del brazo principal (igual al vehículo 1:64 de referencia).
 */
function createBoomTruckDecalTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");

  ctx.clearRect(0, 0, 256, 64);
  // Fondo naranja semitransparente para integrarse limpio al brazo
  ctx.fillStyle = "#ea931b";
  ctx.fillRect(0, 0, 256, 64);

  // Texto rojo "TRUCK" en estilo industrial inclinado
  ctx.save();
  ctx.font = "italic 900 44px Inter, Arial, sans-serif";
  ctx.fillStyle = "#c92525";
  ctx.strokeStyle = "#5c1111";
  ctx.lineWidth = 2;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.strokeText("TRUCK", 128, 34);
  ctx.fillText("TRUCK", 128, 34);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Crea textura del tapete técnico de taller con cuadrícula métrica real (cm / dm) para escala 1:64.
 */
export function createWorkshopFloorTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#0b1220";
  ctx.fillRect(0, 0, 1024, 1024);

  // Cuadrícula menor (2.5 cm) y mayor (10 cm) en tapete de 1.2 m × 1.2 m
  const cells = 24; // 5 cm por cuadro
  const step = 1024 / cells;

  ctx.strokeStyle = "rgba(56, 189, 248, 0.10)";
  ctx.lineWidth = 1;
  for (let i = 0; i <= cells; i++) {
    const p = i * step;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, 1024);
    ctx.moveTo(0, p);
    ctx.lineTo(1024, p);
    ctx.stroke();
  }

  // Líneas mayores cada 2 cuadros (10 cm)
  ctx.strokeStyle = "rgba(56, 189, 248, 0.24)";
  ctx.lineWidth = 2;
  for (let i = 0; i <= cells; i += 2) {
    const p = i * step;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, 1024);
    ctx.moveTo(0, p);
    ctx.lineTo(1024, p);
    ctx.stroke();
  }

  // Círculo central de referencia de giro (diámetro 20 cm)
  ctx.strokeStyle = "rgba(234, 147, 27, 0.38)";
  ctx.lineWidth = 2.5;
  ctx.setLineDash([12, 8]);
  ctx.beginPath();
  ctx.arc(512, 512, step * 2.1, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Eje frontal +Z destacado
  ctx.strokeStyle = "rgba(16, 185, 129, 0.45)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(512, 512);
  ctx.lineTo(512, 512 + step * 4.5);
  ctx.stroke();

  // Etiquetas de escala
  ctx.fillStyle = "rgba(148, 163, 184, 0.65)";
  ctx.font = "700 22px JetBrains Mono, monospace";
  ctx.fillText("ESCALA 1:64 · CUADRO = 5 cm (0.05 m)", 36, 46);
  ctx.fillStyle = "rgba(16, 185, 129, 0.8)";
  ctx.fillText("FRENTE (+Z)", 526, 512 + step * 4.2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Construye una unidad de oruga izquierda o derecha con banda continua, tacos móviles animados,
 * rueda tensora delantera, rueda motriz trasera y carcasa gris carbón con 4 ranuras rectangulares.
 */
function buildTrackAssembly({ name, xPos, materials }) {
  const trackGroup = new THREE.Group();
  trackGroup.name = name;
  trackGroup.position.set(xPos, 0, 0);

  const trackLen = 0.072; // 72 mm
  const trackH = 0.017; // 17 mm
  const beltW = 0.011; // 11 mm
  const wheelR = 0.0072;
  const halfStraight = (trackLen - trackH) * 0.5; // 0.0275 m
  const centerY = trackH * 0.5; // 0.0085 m

  // 1. Forma de estadio (cápsula) para la banda continua de goma
  const outerShape = new THREE.Shape();
  outerShape.absarc(halfStraight, centerY, centerY, -Math.PI / 2, Math.PI / 2, false);
  outerShape.absarc(-halfStraight, centerY, centerY, Math.PI / 2, (3 * Math.PI) / 2, false);
  outerShape.closePath();

  const innerHole = new THREE.Path();
  const innerR = centerY - 0.0018;
  innerHole.absarc(halfStraight, centerY, innerR, -Math.PI / 2, Math.PI / 2, false);
  innerHole.absarc(-halfStraight, centerY, innerR, Math.PI / 2, (3 * Math.PI) / 2, false);
  innerHole.closePath();
  outerShape.holes.push(innerHole);

  const beltGeo = new THREE.ExtrudeGeometry(outerShape, {
    depth: beltW,
    bevelEnabled: true,
    bevelThickness: 0.0004,
    bevelSize: 0.0004,
    bevelSegments: 2,
    curveSegments: 20,
  });
  // ExtrudeGeometry se crea en XY y se extruye en +Z; rotamos para que longitud quede en Z y ancho en X
  beltGeo.translate(0, 0, -beltW * 0.5);
  beltGeo.rotateY(-Math.PI / 2);

  const beltMesh = new THREE.Mesh(beltGeo, materials.trackRubber);
  beltMesh.castShadow = true;
  beltMesh.receiveShadow = true;
  trackGroup.add(beltMesh);

  // 2. Tacos/eslabones físicos sobre el perímetro de la banda (se deslizan al mover la oruga)
  const cleatCount = 26;
  const perimeter = 2 * (halfStraight * 2) + 2 * Math.PI * centerY;
  const cleatGeo = new THREE.BoxGeometry(beltW + 0.0006, 0.0011, 0.0022);
  const cleats = [];
  for (let i = 0; i < cleatCount; i++) {
    const m = new THREE.Mesh(cleatGeo, materials.trackCleat);
    m.castShadow = true;
    trackGroup.add(m);
    cleats.push({ mesh: m, baseS: (i / cleatCount) * perimeter });
  }

  // 3. Núcleo estructural interno del bastidor de oruga
  const coreFrame = new THREE.Mesh(
    new THREE.BoxGeometry(beltW - 0.0014, trackH - 0.0044, halfStraight * 2),
    materials.charcoal
  );
  coreFrame.position.set(0, centerY, 0);
  coreFrame.castShadow = true;
  coreFrame.receiveShadow = true;
  trackGroup.add(coreFrame);

  // 4. Rueda tensora delantera (+Z) y rueda motriz trasera (-Z) con tornillo central visible
  const createWheel = (zPos, isFront) => {
    const wg = new THREE.Group();
    wg.position.set(0, centerY, zPos);

    const rim = new THREE.Mesh(
      new THREE.CylinderGeometry(wheelR, wheelR, beltW - 0.001, 20),
      materials.charcoalLight
    );
    rim.rotation.z = Math.PI / 2;
    rim.castShadow = true;
    wg.add(rim);

    // Tapa central con ranura/tornillo que permite ver la rotación real de la rueda
    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(wheelR * 0.48, wheelR * 0.48, beltW + 0.0004, 14),
      materials.charcoal
    );
    hub.rotation.z = Math.PI / 2;
    wg.add(hub);

    const bolt = new THREE.Mesh(
      new THREE.BoxGeometry(beltW + 0.0012, wheelR * 0.72, 0.0014),
      isFront ? materials.pistonChrome : materials.charcoalLight
    );
    wg.add(bolt);

    const bolt2 = new THREE.Mesh(
      new THREE.BoxGeometry(beltW + 0.0012, 0.0014, wheelR * 0.72),
      isFront ? materials.pistonChrome : materials.charcoalLight
    );
    wg.add(bolt2);

    trackGroup.add(wg);
    return wg;
  };

  const frontWheel = createWheel(halfStraight, true);
  const rearWheel = createWheel(-halfStraight, false);

  // 5. Protector lateral característico de la 970 TOP con 4 huecos rectangulares en la viga media
  const sideSign = xPos >= 0 ? 1 : -1;
  const guardX = sideSign * (beltW * 0.5 + 0.0005);

  const sideGuard = new THREE.Mesh(
    new THREE.BoxGeometry(0.0018, 0.0095, 0.046),
    materials.charcoalLight
  );
  sideGuard.position.set(guardX, centerY - 0.0006, 0);
  sideGuard.castShadow = true;
  trackGroup.add(sideGuard);

  // 4 huecos/rebajes rectangulares oscuros (idénticos a la fotografía de referencia)
  const cutoutPositions = [-0.0155, -0.0055, 0.0055, 0.0155];
  for (const cz of cutoutPositions) {
    const cutout = new THREE.Mesh(
      new THREE.BoxGeometry(0.0012, 0.0046, 0.0044),
      materials.trackRubber
    );
    cutout.position.set(guardX + sideSign * 0.0005, centerY - 0.0008, cz);
    trackGroup.add(cutout);
  }

  // Función que posiciona los 26 tacos alrededor del perímetro según el desplazamiento real de la banda
  const updateTrackMotion = (offsetMeters, wheelAngleRad) => {
    frontWheel.rotation.x = wheelAngleRad;
    rearWheel.rotation.x = wheelAngleRad;

    const topLen = halfStraight * 2;
    const arcLen = Math.PI * centerY;
    const r = centerY + 0.0002;

    for (let i = 0; i < cleats.length; i++) {
      let s = (cleats[i].baseS + offsetMeters) % perimeter;
      if (s < 0) s += perimeter;

      let z = 0;
      let y = centerY;
      let pitch = 0;

      if (s < topLen) {
        // Tramo superior: de atrás (-halfStraight) hacia adelante (+halfStraight)
        z = -halfStraight + s;
        y = centerY + r;
        pitch = 0;
      } else if (s < topLen + arcLen) {
        // Semicírculo delantero (+Z)
        const a = ((s - topLen) / arcLen) * Math.PI;
        z = halfStraight + Math.sin(a) * r;
        y = centerY + Math.cos(a) * r;
        pitch = a;
      } else if (s < 2 * topLen + arcLen) {
        // Tramo inferior en contacto con el suelo: de adelante hacia atrás
        const d = s - (topLen + arcLen);
        z = halfStraight - d;
        y = centerY - r;
        pitch = Math.PI;
      } else {
        // Semicírculo trasero (-Z)
        const a = ((s - (2 * topLen + arcLen)) / arcLen) * Math.PI;
        z = -halfStraight - Math.sin(a) * r;
        y = centerY - Math.cos(a) * r;
        pitch = Math.PI + a;
      }

      cleats[i].mesh.position.set(0, y, z);
      cleats[i].mesh.rotation.x = pitch;
    }
  };

  updateTrackMotion(0, 0);

  return { group: trackGroup, updateTrackMotion };
}

/**
 * Crea un par de cilindro + vástago cromado telescópico que se alinea dinámicamente entre dos anclajes.
 */
function createHydraulicPiston({ barrelLength, barrelRadius, rodRadius, materials }) {
  const barrelGroup = new THREE.Group();
  const barrel = new THREE.Mesh(
    new THREE.CylinderGeometry(barrelRadius, barrelRadius, barrelLength, 12),
    materials.charcoal
  );
  barrel.position.y = barrelLength * 0.5;
  barrel.castShadow = true;
  barrelGroup.add(barrel);

  const collar = new THREE.Mesh(
    new THREE.CylinderGeometry(barrelRadius * 1.22, barrelRadius * 1.22, 0.0022, 12),
    materials.charcoalLight
  );
  collar.position.y = barrelLength;
  barrelGroup.add(collar);

  const rodGroup = new THREE.Group();
  const rodLength = barrelLength * 0.96;
  const rod = new THREE.Mesh(
    new THREE.CylinderGeometry(rodRadius, rodRadius, rodLength, 10),
    materials.pistonChrome
  );
  rod.position.y = rodLength * 0.5;
  rod.castShadow = true;
  rodGroup.add(rod);

  const eyeCap = new THREE.Mesh(
    new THREE.CylinderGeometry(barrelRadius * 1.1, barrelRadius * 1.1, barrelRadius * 2.2, 10),
    materials.charcoal
  );
  eyeCap.rotation.z = Math.PI / 2;
  rodGroup.add(eyeCap);

  return { barrelGroup, rodGroup };
}

/**
 * Alinea un cilindro telescópico entre dos nodos de anclaje (en espacio local de un padre común).
 */
const _tmpWorldA = new THREE.Vector3();
const _tmpWorldB = new THREE.Vector3();
const _tmpLocalA = new THREE.Vector3();
const _tmpLocalB = new THREE.Vector3();
const _tmpDir = new THREE.Vector3();
const _upAxis = new THREE.Vector3(0, 1, 0);

function alignHydraulicPiston(parentFrame, piston, anchorA, anchorB) {
  anchorA.getWorldPosition(_tmpWorldA);
  anchorB.getWorldPosition(_tmpWorldB);

  _tmpLocalA.copy(_tmpWorldA);
  _tmpLocalB.copy(_tmpWorldB);
  parentFrame.worldToLocal(_tmpLocalA);
  parentFrame.worldToLocal(_tmpLocalB);

  _tmpDir.subVectors(_tmpLocalB, _tmpLocalA);
  const dist = _tmpDir.length();
  if (dist < 1e-5) return;
  _tmpDir.divideScalar(dist);

  piston.barrelGroup.position.copy(_tmpLocalA);
  piston.barrelGroup.quaternion.setFromUnitVectors(_upAxis, _tmpDir);

  piston.rodGroup.position.copy(_tmpLocalB);
  piston.rodGroup.quaternion.setFromUnitVectors(_upAxis, _tmpDir.clone().negate());
}

/**
 * Construye el modelo completo articulado de la Mini Excavadora RC 1:64 «970 TOP · TRUCK».
 * Devuelve la raíz Three.js, el mapa de nodos estables y el método applyMotionSnapshot().
 */
export function buildExcavatorTwinModel() {
  const c = TWIN_VEHICLE_SPEC.colors;

  // Materiales PBR realistas
  const materials = {
    bodyOrange: new THREE.MeshStandardMaterial({
      color: c.bodyOrange,
      roughness: 0.34,
      metalness: 0.08,
    }),
    bodyOrangeDark: new THREE.MeshStandardMaterial({
      color: c.bodyOrangeDark,
      roughness: 0.42,
      metalness: 0.1,
    }),
    cabWhite: new THREE.MeshStandardMaterial({
      color: c.cabWhite,
      roughness: 0.28,
      metalness: 0.04,
    }),
    charcoal: new THREE.MeshStandardMaterial({
      color: c.charcoal,
      roughness: 0.56,
      metalness: 0.24,
    }),
    charcoalLight: new THREE.MeshStandardMaterial({
      color: c.charcoalLight,
      roughness: 0.48,
      metalness: 0.32,
    }),
    trackRubber: new THREE.MeshStandardMaterial({
      color: c.trackRubber,
      roughness: 0.88,
      metalness: 0.04,
    }),
    trackCleat: new THREE.MeshStandardMaterial({
      color: 0x16181c,
      roughness: 0.92,
      metalness: 0.02,
    }),
    glassTint: new THREE.MeshPhysicalMaterial({
      color: c.glassTint,
      roughness: 0.1,
      metalness: 0.15,
      clearcoat: 0.95,
      clearcoatRoughness: 0.08,
    }),
    bucketAlloy: new THREE.MeshStandardMaterial({
      color: c.bucketAlloy,
      roughness: 0.32,
      metalness: 0.78,
    }),
    pistonChrome: new THREE.MeshStandardMaterial({
      color: c.pistonChrome,
      roughness: 0.14,
      metalness: 0.92,
    }),
    beaconAmber: new THREE.MeshStandardMaterial({
      color: c.beaconAmber,
      emissive: 0xffb300,
      emissiveIntensity: 1.6,
      roughness: 0.18,
      metalness: 0.05,
      transparent: true,
      opacity: 0.92,
    }),
    flankLeft: new THREE.MeshStandardMaterial({
      map: createTurretFlankTexture(true),
      roughness: 0.34,
      metalness: 0.08,
    }),
    flankRight: new THREE.MeshStandardMaterial({
      map: createTurretFlankTexture(false),
      roughness: 0.34,
      metalness: 0.08,
    }),
    truckDecal: new THREE.MeshStandardMaterial({
      map: createBoomTruckDecalTexture(),
      roughness: 0.35,
      metalness: 0.06,
    }),
  };

  // =========================================================================
  // 1. RAÍZ Y CHASIS INFERIOR (excavator_root -> chassis -> tracks + turret_pivot)
  // =========================================================================
  const root = new THREE.Group();
  root.name = TWIN_NODE_NAMES.ROOT;

  const chassis = new THREE.Group();
  chassis.name = TWIN_NODE_NAMES.CHASSIS;
  root.add(chassis);

  const halfSep = TWIN_VEHICLE_SPEC.dimensionsM.trackSeparation * 0.5; // 0.017 m
  const trackLeft = buildTrackAssembly({
    name: TWIN_NODE_NAMES.TRACK_LEFT,
    xPos: halfSep,
    materials,
  });
  const trackRight = buildTrackAssembly({
    name: TWIN_NODE_NAMES.TRACK_RIGHT,
    xPos: -halfSep,
    materials,
  });
  chassis.add(trackLeft.group, trackRight.group);

  // Viga central X del tren de rodaje
  const crossBeam = new THREE.Mesh(
    new THREE.BoxGeometry(0.032, 0.0062, 0.034),
    materials.charcoal
  );
  crossBeam.position.set(0, 0.0098, 0);
  crossBeam.castShadow = true;
  crossBeam.receiveShadow = true;
  chassis.add(crossBeam);

  // Guardabarros frontales suaves sobre el chasis inferior (como en la 970 TOP)
  const deckBridge = new THREE.Mesh(
    new THREE.BoxGeometry(0.036, 0.0032, 0.052),
    materials.charcoalLight
  );
  deckBridge.position.set(0, 0.0138, 0);
  deckBridge.castShadow = true;
  chassis.add(deckBridge);

  // Corona giratoria (pedestal del giro de 330°)
  const slewRing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0145, 0.016, 0.0055, 24),
    materials.charcoal
  );
  slewRing.position.set(0, 0.0165, -0.001);
  slewRing.castShadow = true;
  chassis.add(slewRing);

  // =========================================================================
  // 2. PLATAFORMA GIRATORIA Y CONTRAPESO (turret_pivot · eje Y ±165°)
  // =========================================================================
  const turretPivot = new THREE.Group();
  turretPivot.name = TWIN_NODE_NAMES.TURRET_PIVOT;
  turretPivot.position.set(0, 0.0185, -0.002);
  chassis.add(turretPivot);

  // Falda inferior gris carbón del cuerpo superior (borde oscuro característico)
  const turretSkirt = new THREE.Mesh(
    new THREE.BoxGeometry(0.0415, 0.0038, 0.062),
    materials.charcoalLight
  );
  turretSkirt.position.set(0, 0.002, -0.005);
  turretSkirt.castShadow = true;
  turretSkirt.receiveShadow = true;
  turretPivot.add(turretSkirt);

  // Cuerpo trasero y contrapeso redondeado naranja ("970 TOP")
  // Con rotateX(-PI/2): z_world = -y_shape -> y_shape=-0.008 queda en +Z (frente) y y_shape=+0.035 en -Z (contrapeso trasero)
  const cwShape = new THREE.Shape();
  const cwW = 0.0205; // semi-ancho X
  const cwFrontY = -0.008;
  const cwBackY = 0.035;
  cwShape.moveTo(-cwW, cwFrontY);
  cwShape.lineTo(cwW, cwFrontY);
  cwShape.lineTo(cwW, cwBackY - 0.008);
  cwShape.quadraticCurveTo(cwW, cwBackY, cwW - 0.008, cwBackY);
  cwShape.lineTo(-cwW + 0.008, cwBackY);
  cwShape.quadraticCurveTo(-cwW, cwBackY, -cwW, cwBackY - 0.008);
  cwShape.closePath();

  const cwGeo = new THREE.ExtrudeGeometry(cwShape, {
    depth: 0.0185,
    bevelEnabled: true,
    bevelThickness: 0.0012,
    bevelSize: 0.001,
    bevelSegments: 3,
  });
  cwGeo.rotateX(-Math.PI / 2);
  const counterweight = new THREE.Mesh(cwGeo, materials.bodyOrange);
  counterweight.position.set(0, 0.004, 0);
  counterweight.castShadow = true;
  counterweight.receiveShadow = true;
  turretPivot.add(counterweight);

  // Paneles laterales texturizados con "970 TOP" + triángulo advertencia + franja curva
  const flankGeo = new THREE.PlaneGeometry(0.038, 0.0175);
  const leftFlank = new THREE.Mesh(flankGeo, materials.flankLeft);
  leftFlank.position.set(0.0216, 0.0135, -0.012);
  leftFlank.rotation.y = Math.PI / 2;
  turretPivot.add(leftFlank);

  const rightFlank = new THREE.Mesh(flankGeo, materials.flankRight);
  rightFlank.position.set(-0.0216, 0.0135, -0.012);
  rightFlank.rotation.y = -Math.PI / 2;
  turretPivot.add(rightFlank);

  // Base frontal derecha (debajo de la zona del brazo)
  const rightFrontDeck = new THREE.Mesh(
    new THREE.BoxGeometry(0.021, 0.014, 0.021),
    materials.bodyOrange
  );
  rightFrontDeck.position.set(-0.01, 0.011, 0.0155);
  rightFrontDeck.castShadow = true;
  turretPivot.add(rightFrontDeck);

  // Capó escalonado gris carbón superior del motor + rejillas + escape trasero
  const engineHood = new THREE.Mesh(
    new THREE.BoxGeometry(0.031, 0.0062, 0.031),
    materials.charcoalLight
  );
  engineHood.position.set(0, 0.0265, -0.0135);
  engineHood.castShadow = true;
  turretPivot.add(engineHood);

  const engineTopCap = new THREE.Mesh(
    new THREE.BoxGeometry(0.022, 0.0026, 0.022),
    materials.charcoal
  );
  engineTopCap.position.set(0, 0.0306, -0.014);
  turretPivot.add(engineTopCap);

  // Rejillas moldeadas sobre el capó
  for (let i = 0; i < 4; i++) {
    const louver = new THREE.Mesh(
      new THREE.BoxGeometry(0.026, 0.0009, 0.0022),
      materials.trackRubber
    );
    louver.position.set(0, 0.0302, -0.023 + i * 0.0055);
    turretPivot.add(louver);
  }

  // Pequeño tubo de escape trasero inclinado (visible en la fotografía)
  const exhaust = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0014, 0.0016, 0.0065, 10),
    materials.charcoal
  );
  exhaust.position.set(-0.004, 0.032, -0.027);
  exhaust.rotation.x = -0.45;
  turretPivot.add(exhaust);

  // =========================================================================
  // 3. CABINA BLANCA IZQUIERDA + JAULA FOPS + BALIZA LED ÁMBAR (cab)
  // =========================================================================
  const cabGroup = new THREE.Group();
  cabGroup.name = TWIN_NODE_NAMES.CAB;
  cabGroup.position.set(0.0102, 0.004, 0.012);
  turretPivot.add(cabGroup);

  // Silueta lateral de cabina blanca con frente ligeramente inclinado
  const cabSideShape = new THREE.Shape();
  cabSideShape.moveTo(-0.012, 0);
  cabSideShape.lineTo(0.013, 0);
  cabSideShape.lineTo(0.013, 0.009);
  cabSideShape.lineTo(0.0085, 0.0245);
  cabSideShape.lineTo(-0.012, 0.0245);
  cabSideShape.closePath();

  const cabGeo = new THREE.ExtrudeGeometry(cabSideShape, {
    depth: 0.0186,
    bevelEnabled: true,
    bevelThickness: 0.0007,
    bevelSize: 0.0006,
    bevelSegments: 2,
  });
  cabGeo.translate(0, 0, -0.0093);
  cabGeo.rotateY(-Math.PI / 2);

  const cabShell = new THREE.Mesh(cabGeo, materials.cabWhite);
  cabShell.castShadow = true;
  cabShell.receiveShadow = true;
  cabGroup.add(cabShell);

  // Ventana lateral izquierda oscura con parteluz vertical blanco (como la foto)
  const leftWindow = new THREE.Mesh(
    new THREE.BoxGeometry(0.0012, 0.0145, 0.0165),
    materials.glassTint
  );
  leftWindow.position.set(0.0096, 0.0142, 0.0005);
  cabGroup.add(leftWindow);

  const doorMullion = new THREE.Mesh(
    new THREE.BoxGeometry(0.0016, 0.0155, 0.0016),
    materials.cabWhite
  );
  doorMullion.position.set(0.0097, 0.0142, -0.0012);
  cabGroup.add(doorMullion);

  // Ventana derecha oscura
  const rightWindow = new THREE.Mesh(
    new THREE.BoxGeometry(0.0012, 0.0135, 0.015),
    materials.glassTint
  );
  rightWindow.position.set(-0.0096, 0.0142, 0.0005);
  cabGroup.add(rightWindow);

  // Parabrisas frontal inclinado oscuro
  const frontWindshield = new THREE.Mesh(
    new THREE.BoxGeometry(0.0155, 0.0145, 0.0014),
    materials.glassTint
  );
  frontWindshield.position.set(0, 0.0162, 0.0112);
  frontWindshield.rotation.x = -0.28;
  cabGroup.add(frontWindshield);

  // Jaula protectora frontal FOPS/ROPS gris carbón (4 barrotes verticales + marco de techo)
  const guardFrame = new THREE.Group();
  const guardTopBar = new THREE.Mesh(
    new THREE.BoxGeometry(0.0195, 0.0014, 0.014),
    materials.charcoalLight
  );
  guardTopBar.position.set(0, 0.0258, 0.004);
  guardFrame.add(guardTopBar);

  const guardBottomBar = new THREE.Mesh(
    new THREE.BoxGeometry(0.0195, 0.0018, 0.0022),
    materials.charcoalLight
  );
  guardBottomBar.position.set(0, 0.0085, 0.0138);
  guardFrame.add(guardBottomBar);

  // 4 barrotes verticales protectores del parabrisas (idénticos al modelo real)
  [-0.0072, -0.0024, 0.0024, 0.0072].forEach((bx) => {
    const bar = new THREE.Mesh(
      new THREE.BoxGeometry(0.0012, 0.018, 0.0014),
      materials.charcoalLight
    );
    bar.position.set(bx, 0.0168, 0.0124);
    bar.rotation.x = -0.26;
    guardFrame.add(bar);
  });

  // Moldura inferior gris en el frente de cabina
  const cabLowerGrill = new THREE.Mesh(
    new THREE.BoxGeometry(0.0192, 0.0068, 0.0022),
    materials.charcoalLight
  );
  cabLowerGrill.position.set(0, 0.0042, 0.0132);
  guardFrame.add(cabLowerGrill);
  cabGroup.add(guardFrame);

  // Baliza LED ámbar sobre el techo de la cabina blanca (cab_beacon_light)
  const beaconGroup = new THREE.Group();
  beaconGroup.name = TWIN_NODE_NAMES.CAB_BEACON;
  beaconGroup.position.set(0, 0.0266, -0.002);
  cabGroup.add(beaconGroup);

  const beaconBase = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0026, 0.003, 0.0014, 14),
    materials.charcoal
  );
  beaconGroup.add(beaconBase);

  const beaconDome = new THREE.Mesh(
    new THREE.SphereGeometry(0.0024, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.65),
    materials.beaconAmber
  );
  beaconDome.position.y = 0.0006;
  beaconGroup.add(beaconDome);

  const beaconPointLight = new THREE.PointLight(0xffbe2e, 0.14, 0.24, 1.8);
  beaconPointLight.position.set(0, 0.005, 0);
  beaconGroup.add(beaconPointLight);

  // Anillo visual de onda acústica (se expande al disparar comando SONIDO)
  const soundRingMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
  });
  const soundRing = new THREE.Mesh(new THREE.RingGeometry(0.012, 0.015, 32), soundRingMat);
  soundRing.rotation.x = -Math.PI / 2;
  soundRing.position.set(0, 0.031, 0);
  cabGroup.add(soundRing);

  // Anclajes inferiores en torreta para los dos pistones del brazo principal
  const boomCylTurretL = new THREE.Object3D();
  boomCylTurretL.position.set(-0.0028, 0.0115, 0.0245);
  turretPivot.add(boomCylTurretL);

  const boomCylTurretR = new THREE.Object3D();
  boomCylTurretR.position.set(-0.0152, 0.0115, 0.0245);
  turretPivot.add(boomCylTurretR);

  // Orejas soporte del pasador del brazo principal
  const boomClevisL = new THREE.Mesh(
    new THREE.BoxGeometry(0.0022, 0.012, 0.012),
    materials.bodyOrangeDark
  );
  boomClevisL.position.set(-0.0026, 0.016, 0.021);
  turretPivot.add(boomClevisL);

  const boomClevisR = boomClevisL.clone();
  boomClevisR.position.x = -0.0154;
  turretPivot.add(boomClevisR);

  // =========================================================================
  // 4. BRAZO PRINCIPAL CUELLO DE GANSO (boom_pivot · eje X local)
  // =========================================================================
  const boomPivot = new THREE.Group();
  boomPivot.name = TWIN_NODE_NAMES.BOOM_PIVOT;
  boomPivot.position.set(-0.009, 0.0175, 0.0235);
  turretPivot.add(boomPivot);

  // Perfil real cuello de ganso en plano local (z -> X2D, y -> Y2D)
  // Pasador base = (0, 0); Pasador punta (stick_pivot) = (z = 0.060, y = 0.052)
  const boomShape = new THREE.Shape();
  boomShape.moveTo(-0.0045, -0.0045);
  boomShape.lineTo(0.005, -0.004);
  boomShape.lineTo(0.021, 0.032);
  boomShape.lineTo(0.062, 0.048);
  boomShape.lineTo(0.063, 0.0545);
  boomShape.lineTo(0.058, 0.0565);
  boomShape.lineTo(0.014, 0.045);
  boomShape.quadraticCurveTo(0.007, 0.042, 0.004, 0.033);
  boomShape.lineTo(-0.0055, 0.004);
  boomShape.closePath();

  const boomWidth = 0.0105;
  const boomGeo = new THREE.ExtrudeGeometry(boomShape, {
    depth: boomWidth,
    bevelEnabled: true,
    bevelThickness: 0.0008,
    bevelSize: 0.0007,
    bevelSegments: 2,
  });
  // Mapear shape X -> +Z, shape Y -> +Y, extrusión -> X centrado
  boomGeo.translate(0, 0, -boomWidth * 0.5);
  boomGeo.rotateY(-Math.PI / 2);

  const boomMesh = new THREE.Mesh(boomGeo, materials.bodyOrange);
  boomMesh.castShadow = true;
  boomMesh.receiveShadow = true;
  boomPivot.add(boomMesh);

  // Pasador cilíndrico metálico en boom_pivot (origen local)
  const boomBasePin = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0024, 0.0024, boomWidth + 0.006, 14),
    materials.charcoal
  );
  boomBasePin.rotation.z = Math.PI / 2;
  boomPivot.add(boomBasePin);

  // Logotipos rojos "TRUCK" a ambos lados del segmento superior del brazo principal
  const truckPlaneGeo = new THREE.PlaneGeometry(0.025, 0.0066);
  const truckLeft = new THREE.Mesh(truckPlaneGeo, materials.truckDecal);
  truckLeft.position.set(boomWidth * 0.5 + 0.0009, 0.0442, 0.0375);
  truckLeft.rotation.order = "YXZ";
  truckLeft.rotation.y = Math.PI / 2;
  truckLeft.rotation.z = -0.22;
  boomPivot.add(truckLeft);

  const truckRight = new THREE.Mesh(truckPlaneGeo, materials.truckDecal);
  truckRight.position.set(-(boomWidth * 0.5 + 0.0009), 0.0442, 0.0375);
  truckRight.rotation.order = "YXZ";
  truckRight.rotation.y = -Math.PI / 2;
  truckRight.rotation.z = 0.22;
  boomPivot.add(truckRight);

  // Detalle distintivo real del lado izquierdo del brazo: bloque negro rectangular + pivote naranja
  const boomSideBlock = new THREE.Mesh(
    new THREE.BoxGeometry(0.0024, 0.0068, 0.0046),
    materials.charcoal
  );
  boomSideBlock.position.set(boomWidth * 0.5 + 0.001, 0.038, 0.022);
  boomSideBlock.rotation.x = -0.35;
  boomPivot.add(boomSideBlock);

  const boomSideBoss = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0022, 0.0022, 0.0032, 12),
    materials.bodyOrangeDark
  );
  boomSideBoss.rotation.z = Math.PI / 2;
  boomSideBoss.position.set(boomWidth * 0.5 + 0.0012, 0.029, 0.0155);
  boomPivot.add(boomSideBoss);

  // Anclajes en brazo principal para los pistones de elevación (izq/der) y para el pistón del brazo secundario
  const boomCylBoomL = new THREE.Object3D();
  boomCylBoomL.position.set(0.0062, 0.032, 0.0215);
  boomPivot.add(boomCylBoomL);

  const boomCylBoomR = new THREE.Object3D();
  boomCylBoomR.position.set(-0.0062, 0.032, 0.0215);
  boomPivot.add(boomCylBoomR);

  const stickCylBaseAnchor = new THREE.Object3D();
  stickCylBaseAnchor.position.set(0, 0.045, 0.021);
  boomPivot.add(stickCylBaseAnchor);

  // =========================================================================
  // 5. BRAZO SECUNDARIO / DIPPER STICK (stick_pivot en punta del brazo principal)
  // =========================================================================
  const stickPivot = new THREE.Group();
  stickPivot.name = TWIN_NODE_NAMES.STICK_PIVOT;
  stickPivot.position.set(0, 0.052, 0.06);
  boomPivot.add(stickPivot);

  // Pasador metálico en el codo brazo principal -> brazo secundario
  const stickPinMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0024, 0.0024, boomWidth + 0.0035, 14),
    materials.charcoal
  );
  stickPinMesh.rotation.z = Math.PI / 2;
  stickPivot.add(stickPinMesh);

  // Silueta del brazo secundario con cuerno superior para el pistón y punta en (z=0.016, y=-0.043)
  const stickShape = new THREE.Shape();
  stickShape.moveTo(-0.0055, 0.013); // cuerno superior
  stickShape.lineTo(0.0035, 0.0135);
  stickShape.lineTo(0.0072, 0.002);
  stickShape.lineTo(0.0195, -0.0425);
  stickShape.lineTo(0.0135, -0.0455);
  stickShape.lineTo(-0.0042, -0.003);
  stickShape.closePath();

  const stickWidth = 0.0086;
  const stickGeo = new THREE.ExtrudeGeometry(stickShape, {
    depth: stickWidth,
    bevelEnabled: true,
    bevelThickness: 0.0006,
    bevelSize: 0.0006,
    bevelSegments: 2,
  });
  stickGeo.translate(0, 0, -stickWidth * 0.5);
  stickGeo.rotateY(-Math.PI / 2);

  const stickMesh = new THREE.Mesh(stickGeo, materials.bodyOrange);
  stickMesh.castShadow = true;
  stickMesh.receiveShadow = true;
  stickPivot.add(stickMesh);

  // Anclaje superior del cuerno para el pistón del brazo secundario
  const stickCylRodAnchor = new THREE.Object3D();
  stickCylRodAnchor.position.set(0, 0.0115, -0.002);
  stickPivot.add(stickCylRodAnchor);

  // Anclaje frontal del brazo secundario para el pistón del cucharón
  const bucketCylBaseAnchor = new THREE.Object3D();
  bucketCylBaseAnchor.position.set(0, 0.008, 0.0062);
  stickPivot.add(bucketCylBaseAnchor);

  // =========================================================================
  // 6. CUCHARÓN METÁLICO DE 5 DIENTES + BIELETA H (bucket_pivot)
  // =========================================================================
  const bucketPivot = new THREE.Group();
  bucketPivot.name = TWIN_NODE_NAMES.BUCKET_PIVOT;
  bucketPivot.position.set(0, -0.043, 0.016);
  stickPivot.add(bucketPivot);

  // Pasador negro en la unión stick -> cucharón
  const bucketPinMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.002, 0.002, stickWidth + 0.0045, 14),
    materials.charcoal
  );
  bucketPinMesh.rotation.z = Math.PI / 2;
  bucketPivot.add(bucketPinMesh);

  // Bieleta negra H-link superior característica en el pivote del cucharón
  const rockerBracket = new THREE.Mesh(
    new THREE.BoxGeometry(0.0098, 0.0048, 0.0125),
    materials.charcoal
  );
  rockerBracket.position.set(0, 0.0038, 0.0038);
  rockerBracket.rotation.x = 0.4;
  rockerBracket.castShadow = true;
  bucketPivot.add(rockerBracket);

  const bucketCylRodAnchor = new THREE.Object3D();
  bucketCylRodAnchor.position.set(0, 0.0068, 0.0082);
  bucketPivot.add(bucketCylRodAnchor);

  // Cucharón de aleación metálica gris cepillada (cuerpo curvo hueco + paredes laterales + 5 dientes)
  const bucketW = 0.0185;
  const bucketBackShape = new THREE.Shape();
  bucketBackShape.moveTo(-0.004, 0.003);
  bucketBackShape.lineTo(0.007, 0.002);
  bucketBackShape.lineTo(0.011, -0.006);
  bucketBackShape.quadraticCurveTo(0.012, -0.019, -0.001, -0.0235);
  bucketBackShape.lineTo(-0.016, -0.0175);
  bucketBackShape.lineTo(-0.0145, -0.0145);
  bucketBackShape.lineTo(-0.001, -0.0192);
  bucketBackShape.quadraticCurveTo(0.0075, -0.016, 0.0065, -0.0065);
  bucketBackShape.lineTo(0.003, -0.001);
  bucketBackShape.lineTo(-0.004, 0.0);
  bucketBackShape.closePath();

  const bucketShellGeo = new THREE.ExtrudeGeometry(bucketBackShape, {
    depth: bucketW,
    bevelEnabled: true,
    bevelThickness: 0.0005,
    bevelSize: 0.0004,
    bevelSegments: 2,
  });
  bucketShellGeo.translate(0, 0, -bucketW * 0.5);
  bucketShellGeo.rotateY(-Math.PI / 2);

  const bucketShell = new THREE.Mesh(bucketShellGeo, materials.bucketAlloy);
  bucketShell.castShadow = true;
  bucketShell.receiveShadow = true;
  bucketPivot.add(bucketShell);

  // Paredes laterales de la cuchara (para formar la cavidad realista de excavación)
  const cheekShape = new THREE.Shape();
  cheekShape.moveTo(-0.003, 0.002);
  cheekShape.lineTo(0.009, -0.006);
  cheekShape.quadraticCurveTo(0.011, -0.019, -0.001, -0.023);
  cheekShape.lineTo(-0.0155, -0.017);
  cheekShape.lineTo(-0.007, -0.004);
  cheekShape.closePath();

  const cheekGeo = new THREE.ExtrudeGeometry(cheekShape, { depth: 0.0016, bevelEnabled: false });
  cheekGeo.rotateY(-Math.PI / 2);

  const leftCheek = new THREE.Mesh(cheekGeo, materials.bucketAlloy);
  leftCheek.position.x = bucketW * 0.5 + 0.0008;
  leftCheek.castShadow = true;
  bucketPivot.add(leftCheek);

  const rightCheek = new THREE.Mesh(cheekGeo, materials.bucketAlloy);
  rightCheek.position.x = -bucketW * 0.5 + 0.0008;
  rightCheek.castShadow = true;
  bucketPivot.add(rightCheek);

  // 5 dientes metálicos afilados en el labio de corte apuntando hacia -Z (idénticos al modelo 970 TOP real)
  const toothGeo = new THREE.ConeGeometry(0.0016, 0.0078, 4);
  toothGeo.rotateX(-Math.PI / 2);
  for (let i = 0; i < 5; i++) {
    const tx = -0.0074 + i * 0.0037;
    const tooth = new THREE.Mesh(toothGeo, materials.bucketAlloy);
    tooth.position.set(tx, -0.0156, -0.0192);
    tooth.rotation.x = 0.38;
    tooth.castShadow = true;
    bucketPivot.add(tooth);
  }

  // =========================================================================
  // 7. PISTONES TELESCÓPICOS COORDINADOS ENTRE ANCLAJES REALES
  // =========================================================================
  const boomPistonL = createHydraulicPiston({
    barrelLength: 0.021,
    barrelRadius: 0.0019,
    rodRadius: 0.0011,
    materials,
  });
  const boomPistonR = createHydraulicPiston({
    barrelLength: 0.021,
    barrelRadius: 0.0019,
    rodRadius: 0.0011,
    materials,
  });
  const stickPiston = createHydraulicPiston({
    barrelLength: 0.028,
    barrelRadius: 0.0021,
    rodRadius: 0.0012,
    materials,
  });
  const bucketPiston = createHydraulicPiston({
    barrelLength: 0.025,
    barrelRadius: 0.0017,
    rodRadius: 0.001,
    materials,
  });

  turretPivot.add(
    boomPistonL.barrelGroup,
    boomPistonL.rodGroup,
    boomPistonR.barrelGroup,
    boomPistonR.rodGroup,
    stickPiston.barrelGroup,
    stickPiston.rodGroup,
    bucketPiston.barrelGroup,
    bucketPiston.rodGroup
  );

  // =========================================================================
  // 8. ACTUALIZACIÓN CINEMÁTICA Y DE EFECTOS EN CADA FRAME
  // =========================================================================
  let pulsePhase = 0;

  function applyMotionSnapshot(snapshot, dtSec = 0.016) {
    if (!snapshot) return;

    // Pose global del chasis
    chassis.position.set(snapshot.chassis.x, 0, snapshot.chassis.z);
    chassis.rotation.y = snapshot.chassis.heading;

    // Movimiento independiente de cada oruga y ruedas
    trackLeft.updateTrackMotion(snapshot.tracks.offsetL, snapshot.tracks.wheelAngleL);
    trackRight.updateTrackMotion(snapshot.tracks.offsetR, snapshot.tracks.wheelAngleR);

    // Rotaciones locales en pasadores reales (eje Y en torreta, eje X en brazo/secundario/cucharón)
    turretPivot.rotation.y = snapshot.joints.turret;
    boomPivot.rotation.x = snapshot.joints.boom;
    stickPivot.rotation.x = snapshot.joints.stick;
    bucketPivot.rotation.x = snapshot.joints.bucket;

    // Actualizar matrices del árbol para alinear pistones con precisión mecánica exacta
    root.updateMatrixWorld(true);
    alignHydraulicPiston(turretPivot, boomPistonL, boomCylTurretL, boomCylBoomL);
    alignHydraulicPiston(turretPivot, boomPistonR, boomCylTurretR, boomCylBoomR);
    alignHydraulicPiston(turretPivot, stickPiston, stickCylBaseAnchor, stickCylRodAnchor);
    alignHydraulicPiston(turretPivot, bucketPiston, bucketCylBaseAnchor, bucketCylRodAnchor);

    // Baliza LED ámbar sobre la cabina blanca (comando LUZ)
    pulsePhase += dtSec * 6.0;
    if (snapshot.lightOn) {
      const shimmer = 1.25 + Math.sin(pulsePhase) * 0.45;
      materials.beaconAmber.emissiveIntensity = shimmer;
      beaconPointLight.intensity = 0.12 + Math.sin(pulsePhase) * 0.04;
    } else {
      materials.beaconAmber.emissiveIntensity = 0.05;
      beaconPointLight.intensity = 0;
    }

    // Onda visual de claxon (comando SONIDO)
    if (snapshot.soundPulseSec > 0) {
      const p = 1 - snapshot.soundPulseSec / 0.85;
      const sc = 0.8 + p * 3.4;
      soundRing.scale.set(sc, sc, 1);
      soundRingMat.opacity = Math.max(0, (1 - p) * 0.85);
    } else {
      soundRingMat.opacity = 0;
    }
  }

  return {
    root,
    nodes: {
      [TWIN_NODE_NAMES.ROOT]: root,
      [TWIN_NODE_NAMES.CHASSIS]: chassis,
      [TWIN_NODE_NAMES.TRACK_LEFT]: trackLeft.group,
      [TWIN_NODE_NAMES.TRACK_RIGHT]: trackRight.group,
      [TWIN_NODE_NAMES.TURRET_PIVOT]: turretPivot,
      [TWIN_NODE_NAMES.CAB]: cabGroup,
      [TWIN_NODE_NAMES.CAB_BEACON]: beaconGroup,
      [TWIN_NODE_NAMES.BOOM_PIVOT]: boomPivot,
      [TWIN_NODE_NAMES.STICK_PIVOT]: stickPivot,
      [TWIN_NODE_NAMES.BUCKET_PIVOT]: bucketPivot,
    },
    applyMotionSnapshot,
    dispose() {
      root.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => {
              if (m.map) m.map.dispose();
              m.dispose();
            });
          } else {
            if (obj.material.map) obj.material.map.dispose();
            obj.material.dispose();
          }
        }
      });
    },
  };
}
