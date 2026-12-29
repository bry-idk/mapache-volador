import * as THREE from 'three/webgpu';
import {
  Fn,
  uniform,
  float,
  vec2,
  vec3,
  vec4,
  mix,
  smoothstep,
  clamp,
  dot,
  normalize,
  pow,
  sin,
  cos,
  abs,
  uv,
  positionLocal,
  positionViewDirection,
  normalWorld,
  mx_noise_float,
  mx_worley_noise_float
} from 'three/tsl';

function smoothstepJS(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Crea la geometría aerodinámica asimétrica de un ala de libélula con punta redondeada suave.
 */
function buildWingGeometry({ span = 3.45, maxChord = 0.78, isHind = false, side = 1 }) {
  const segU = 30;
  const segV = 12;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= segU; i++) {
    const u = i / segU;
    const x = side * u * span;

    const sweepBack = Math.pow(u, 1.5) * (isHind ? 0.30 : 0.22) - Math.sin(u * Math.PI) * 0.08;
    const leadingZ = -0.15 + sweepBack * 0.34;

    // Perfil redondeado elegante hasta la punta (sin corte recto)
    const tipRound = Math.sqrt(Math.max(0.008, 1.0 - Math.pow(Math.max(0, (u - 0.80) / 0.20), 2)));
    let chordProfile;
    if (isHind) {
      const baseBulge = Math.sin(Math.min(1, u * 1.12) * Math.PI);
      const wideRoot = Math.exp(-Math.pow((u - 0.22) / 0.25, 2)) * 0.36;
      chordProfile = Math.max(0.03, (baseBulge * 0.86 + wideRoot) * tipRound);
    } else {
      const slender = Math.sin(Math.pow(u, 0.76) * Math.PI);
      chordProfile = Math.max(0.03, (slender * 0.94 + Math.sin(u * Math.PI * 2) * 0.03) * tipRound);
    }

    const rootPinch = smoothstepJS(0.0, 0.09, u);
    const chord = maxChord * chordProfile * (0.28 + 0.72 * rootPinch);

    for (let j = 0; j <= segV; j++) {
      const v = j / segV;
      const z = leadingZ + v * chord;
      const camber = Math.sin(v * Math.PI) * 0.034 * (1.0 - u * 0.45);
      const corrugation = Math.sin(v * Math.PI * 6.0) * 0.009 * smoothstepJS(0.05, 0.3, u) * (1.0 - u * 0.4);
      const y = camber + corrugation;
      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  for (let i = 0; i < segU; i++) {
    for (let j = 0; j < segV; j++) {
      const a = i * (segV + 1) + j;
      const b = (i + 1) * (segV + 1) + j;
      const c = (i + 1) * (segV + 1) + (j + 1);
      const d = i * (segV + 1) + (j + 1);
      if (side > 0) indices.push(a, d, b, b, d, c);
      else indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildBlurFanGeometry({ span = 3.35, chord = 0.72, side = 1 }) {
  const segU = 16;
  const segA = 8;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= segU; i++) {
    const u = i / segU;
    const x = side * u * span;
    const w = chord * Math.sin(Math.pow(u, 0.85) * Math.PI) * 0.92;
    for (let j = 0; j <= segA; j++) {
      const a = j / segA;
      const angle = (a - 0.5) * 0.78;
      const y = Math.sin(angle) * u * span * 0.25;
      const z = Math.cos(angle) * 0.04 + (a - 0.5) * 0.30 + Math.pow(u, 1.3) * 0.14 - 0.06 + (0.25 * w);
      positions.push(x, y, z);
      uvs.push(u, a);
    }
  }

  for (let i = 0; i < segU; i++) {
    for (let j = 0; j < segA; j++) {
      const a = i * (segA + 1) + j;
      const b = (i + 1) * (segA + 1) + j;
      const c = (i + 1) * (segA + 1) + (j + 1);
      const d = i * (segA + 1) + (j + 1);
      if (side > 0) indices.push(a, d, b, b, d, c);
      else indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Libélula gigante mejorada con:
 * - Caparazón tipo joya con iridiscencia estructural Fresnel (zafiro -> esmeralda -> turquesa -> oro)
 * - Ojos compuestos fotorrealistas con ommatidia hexagonal y pseudopupila óptica que sigue la cámara
 * - Tórax musculoso multicapa, abdomen de 10 segmentos con marcas laterales luminosas y 3 apéndices caudales
 * - Montura detallada con cojín cosido, petate enrollado, estribos y cinchas
 * - 4 alas de punta redondeada con venación Voronoi fina, iridiscencia vívida y biomecánica de sprint / tonel 360°
 */
export function createDragonfly(sunDirUniform) {
  const root = new THREE.Group();
  root.name = 'dragonflyRoot';

  const uMagicGlow = uniform(0.0);

  // --- Material PBR iridiscente tipo joya (shift Fresnel en TSL) ---
  const carapaceMat = new THREE.MeshPhysicalNodeMaterial({
    metalness: 0.56,
    roughness: 0.20,
    clearcoat: 1.0,
    clearcoatRoughness: 0.10,
    iridescence: 1.0,
    iridescenceIOR: 1.54,
    iridescenceThicknessMinimum: 200,
    iridescenceThicknessMaximum: 600
  });

  carapaceMat.colorNode = Fn(() => {
    const p = positionLocal;
    const micro = mx_noise_float(p.mul(22.0)).mul(0.5).add(0.5);
    const ndv = clamp(abs(dot(normalize(normalWorld), normalize(positionViewDirection))), 0.0, 1.0);
    const fresnel = pow(float(1.0).sub(ndv), 1.85);

    const sapphire = vec3(0.05, 0.20, 0.52);
    const emerald = vec3(0.06, 0.56, 0.44);
    const aqua = vec3(0.16, 0.80, 0.76);
    const goldMark = vec3(0.86, 0.68, 0.24);

    const dorsal = smoothstep(-0.08, 0.28, p.y);
    const col = mix(sapphire, emerald, dorsal.mul(0.68).add(micro.mul(0.18))).toVar();
    col.assign(mix(col, aqua, fresnel.mul(0.75)));
    // Filigrana dorada sutil en la cresta dorsal
    const ridge = smoothstep(0.76, 0.92, sin(p.z.mul(20.0)).mul(0.5).add(0.5)).mul(smoothstep(0.18, 0.34, p.y));
    col.assign(mix(col, goldMark, ridge.mul(0.36)));
    return col;
  })();
  carapaceMat.emissiveNode = Fn(() => {
    const ndv = clamp(abs(dot(normalize(normalWorld), normalize(positionViewDirection))), 0.0, 1.0);
    const rim = pow(float(1.0).sub(ndv), 2.6);
    return vec3(0.58, 0.18, 1.0).mul(rim.mul(uMagicGlow).mul(0.42));
  })();

  const darkChitinMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0x0a161d,
    metalness: 0.42,
    roughness: 0.28,
    clearcoat: 0.75,
    clearcoatRoughness: 0.20,
    iridescence: 0.7,
    iridescenceThicknessMinimum: 160,
    iridescenceThicknessMaximum: 420
  });

  const goldRingMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0xcfa04c,
    metalness: 0.92,
    roughness: 0.22,
    clearcoat: 0.40
  });

  const glowSpotMat = new THREE.MeshBasicNodeMaterial({
    color: new THREE.Color(0x5ff0dc).multiplyScalar(1.35)
  });

  const leatherMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0x32180c,
    roughness: 0.54,
    metalness: 0.04,
    clearcoat: 0.20,
    clearcoatRoughness: 0.44
  });
  leatherMat.colorNode = Fn(() => {
    const grain = mx_noise_float(positionLocal.mul(28.0)).mul(0.12);
    return vec3(0.15, 0.072, 0.036).add(grain.mul(0.6));
  })();

  const bedrollMat = new THREE.MeshStandardNodeMaterial({
    color: 0x2c423b,
    roughness: 0.88
  });

  // --- Ojos compuestos tipo joya con micro-ommatidia fina y pseudopupila óptica ---
  const eyeMat = new THREE.MeshPhysicalNodeMaterial({
    metalness: 0.38,
    roughness: 0.05,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    iridescence: 1.0,
    iridescenceIOR: 1.48,
    iridescenceThicknessMinimum: 240,
    iridescenceThicknessMaximum: 560
  });
  eyeMat.colorNode = Fn(() => {
    const p = positionLocal;
    const cell = mx_worley_noise_float(p.mul(112.0));
    const facet = smoothstep(0.10, 0.42, cell).mul(0.14).add(0.88);
    const upper = smoothstep(-0.20, 0.26, p.y);
    const ndv = clamp(dot(normalize(normalWorld), normalize(positionViewDirection)), 0.0, 1.0);

    const amber = vec3(0.96, 0.64, 0.16);
    const deepTeal = vec3(0.02, 0.24, 0.26);
    const brightEmerald = vec3(0.08, 0.74, 0.56);
    const col = mix(deepTeal, brightEmerald, upper.mul(0.76).add(cell.mul(0.18))).toVar();

    const frontWarm = smoothstep(-0.02, -0.32, p.z).mul(upper);
    col.assign(mix(col, amber, frontWarm.mul(0.72)));
    col.mulAssign(facet);

    // Pseudopupila óptica oscura que sigue la mirada del espectador
    const pseudoPupil = smoothstep(0.78, 0.94, ndv);
    col.assign(mix(col, col.mul(0.12), pseudoPupil));
    return col;
  })();

  // --- TÓRAX MUSCULAR MULTICAPA ---
  const thoraxGroup = new THREE.Group();
  root.add(thoraxGroup);

  const thoraxCore = new THREE.Mesh(new THREE.SphereGeometry(0.40, 30, 22), carapaceMat);
  thoraxCore.scale.set(0.96, 0.98, 1.50);
  thoraxCore.position.set(0, 0.02, -0.06);
  thoraxCore.castShadow = true;
  thoraxCore.receiveShadow = true;
  thoraxGroup.add(thoraxCore);

  const dorsalPlate = new THREE.Mesh(new THREE.SphereGeometry(0.34, 24, 16), carapaceMat);
  dorsalPlate.scale.set(0.88, 0.68, 1.28);
  dorsalPlate.position.set(0, 0.21, -0.10);
  dorsalPlate.castShadow = true;
  dorsalPlate.receiveShadow = true;
  thoraxGroup.add(dorsalPlate);

  // Placas laterales acorazadas con costura dorada
  for (const side of [-1, 1]) {
    const flank = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 12), darkChitinMat);
    flank.scale.set(0.42, 0.85, 1.55);
    flank.position.set(side * 0.31, -0.02, -0.08);
    thoraxGroup.add(flank);

    const seam = new THREE.Mesh(new THREE.TorusGeometry(0.23, 0.012, 6, 20, Math.PI * 0.9), goldRingMat);
    seam.position.set(side * 0.315, 0.02, -0.08);
    seam.rotation.y = Math.PI / 2;
    seam.rotation.z = -0.35;
    thoraxGroup.add(seam);
  }

  const collarPlate = new THREE.Mesh(new THREE.SphereGeometry(0.28, 18, 14), darkChitinMat);
  collarPlate.scale.set(0.92, 0.85, 0.62);
  collarPlate.position.set(0, 0.04, -0.62);
  collarPlate.castShadow = true;
  thoraxGroup.add(collarPlate);

  const wingSocketPositions = [
    [0.25, 0.29, -0.18],
    [-0.25, 0.29, -0.18],
    [0.25, 0.26, 0.16],
    [-0.25, 0.26, 0.16]
  ];
  for (const [sx, sy, sz] of wingSocketPositions) {
    const socket = new THREE.Mesh(new THREE.SphereGeometry(0.092, 12, 10), goldRingMat);
    socket.scale.set(0.92, 0.72, 1.32);
    socket.position.set(sx, sy, sz);
    socket.castShadow = true;
    thoraxGroup.add(socket);
  }

  // --- CABEZA ARTICULADA CON OJOS COMPUESTOS MÁS GRANDES ---
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.08, -0.80);
  root.add(headPivot);

  const headSkull = new THREE.Mesh(new THREE.SphereGeometry(0.29, 24, 18), darkChitinMat);
  headSkull.scale.set(1.14, 0.94, 0.88);
  headSkull.position.set(0, 0, -0.14);
  headSkull.castShadow = true;
  headPivot.add(headSkull);

  const frons = new THREE.Mesh(new THREE.SphereGeometry(0.185, 18, 14), carapaceMat);
  frons.scale.set(1.08, 0.72, 0.92);
  frons.position.set(0, -0.05, -0.29);
  headPivot.add(frons);

  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.275, 30, 22), eyeMat);
    eye.scale.set(0.94, 1.10, 1.06);
    eye.position.set(side * 0.215, 0.06, -0.18);
    eye.castShadow = true;
    headPivot.add(eye);

    const antCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.08, 0.14, -0.35),
      new THREE.Vector3(side * 0.17, 0.23, -0.52),
      new THREE.Vector3(side * 0.25, 0.20, -0.66)
    ]);
    headPivot.add(new THREE.Mesh(new THREE.TubeGeometry(antCurve, 10, 0.012, 5, false), darkChitinMat));
  }

  const jaw = new THREE.Mesh(new THREE.SphereGeometry(0.115, 12, 10), darkChitinMat);
  jaw.scale.set(1.18, 0.65, 0.85);
  jaw.position.set(0, -0.185, -0.29);
  headPivot.add(jaw);

  // --- 6 PATAS ARTICULADAS Y CONECTADAS ---
  const legsGroup = new THREE.Group();
  root.add(legsGroup);
  const legPairs = [];
  const legConfigs = [
    { z: -0.36, fLen: 0.24, tLen: 0.28 },
    { z: -0.10, fLen: 0.28, tLen: 0.34 },
    { z: 0.14, fLen: 0.32, tLen: 0.38 }
  ];

  for (let p = 0; p < legConfigs.length; p++) {
    const cfg = legConfigs[p];
    for (const side of [-1, 1]) {
      const legRoot = new THREE.Group();
      legRoot.position.set(side * 0.17, -0.22, cfg.z);
      legRoot.rotation.set(0.32, 0, side * 0.22);

      const femurGeo = new THREE.CylinderGeometry(0.023, 0.017, cfg.fLen, 7);
      femurGeo.translate(0, -cfg.fLen * 0.5, 0);
      const femur = new THREE.Mesh(femurGeo, darkChitinMat);
      femur.castShadow = true;
      legRoot.add(femur);

      const kneePivot = new THREE.Group();
      kneePivot.position.set(0, -cfg.fLen, 0);
      kneePivot.rotation.set(-0.98, 0, side * -0.18);
      legRoot.add(kneePivot);

      kneePivot.add(new THREE.Mesh(new THREE.SphereGeometry(0.020, 8, 6), goldRingMat));

      const tibiaGeo = new THREE.CylinderGeometry(0.017, 0.010, cfg.tLen, 6);
      tibiaGeo.translate(0, -cfg.tLen * 0.5, 0);
      const tibia = new THREE.Mesh(tibiaGeo, carapaceMat);
      tibia.castShadow = true;
      kneePivot.add(tibia);

      const anklePivot = new THREE.Group();
      anklePivot.position.set(0, -cfg.tLen, 0);
      anklePivot.rotation.set(-0.62, 0, 0);
      kneePivot.add(anklePivot);

      const tarsusGeo = new THREE.ConeGeometry(0.011, 0.15, 5);
      tarsusGeo.rotateX(Math.PI);
      tarsusGeo.translate(0, -0.075, 0);
      anklePivot.add(new THREE.Mesh(tarsusGeo, darkChitinMat));

      legsGroup.add(legRoot);
      legPairs.push({ legRoot, baseRotX: legRoot.rotation.x, side, idx: p });
    }
  }

  // --- ABDOMEN DE 10 SEGMENTOS CON PLACAS TERGITE, ACENTOS LUMINOSOS Y 3 APÉNDICES ---
  const abdomenSegments = [];
  let prevParent = root;
  const segSpecs = [
    { len: 0.28, r0: 0.245, r1: 0.195, zOffset: 0.44, yOffset: -0.02 },
    { len: 0.30, r0: 0.185, r1: 0.155, zOffset: 0.25, yOffset: 0 },
    { len: 0.34, r0: 0.150, r1: 0.136, zOffset: 0.28, yOffset: 0 },
    { len: 0.35, r0: 0.136, r1: 0.128, zOffset: 0.31, yOffset: 0 },
    { len: 0.35, r0: 0.128, r1: 0.122, zOffset: 0.32, yOffset: 0 },
    { len: 0.34, r0: 0.122, r1: 0.118, zOffset: 0.32, yOffset: 0 },
    { len: 0.32, r0: 0.118, r1: 0.112, zOffset: 0.31, yOffset: 0 },
    { len: 0.29, r0: 0.114, r1: 0.102, zOffset: 0.29, yOffset: 0 },
    { len: 0.26, r0: 0.100, r1: 0.084, zOffset: 0.26, yOffset: 0 },
    { len: 0.24, r0: 0.082, r1: 0.058, zOffset: 0.23, yOffset: 0 }
  ];

  for (let i = 0; i < segSpecs.length; i++) {
    const s = segSpecs[i];
    const pivot = new THREE.Group();
    pivot.position.set(0, s.yOffset, s.zOffset);
    prevParent.add(pivot);

    const joint = new THREE.Mesh(
      new THREE.SphereGeometry(s.r0 * 0.92, 14, 10),
      i % 2 === 0 ? goldRingMat : darkChitinMat
    );
    joint.scale.set(1.0, 0.92, 0.65);
    pivot.add(joint);

    const bodyGeo = new THREE.CylinderGeometry(s.r1, s.r0, s.len, 20, 2);
    bodyGeo.rotateX(Math.PI / 2);
    const bodyMesh = new THREE.Mesh(bodyGeo, carapaceMat);
    bodyMesh.position.set(0, 0, s.len * 0.5);
    bodyMesh.scale.set(1.0, 0.90, 1.0);
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    pivot.add(bodyMesh);

    // Puntos cian luminosos laterales sutiles que realzan velocidad en vuelo
    if (i >= 1 && i <= 8) {
      for (const side of [-1, 1]) {
        const spot = new THREE.Mesh(new THREE.SphereGeometry(0.020, 8, 6), glowSpotMat);
        spot.scale.set(0.45, 0.85, 2.2);
        spot.position.set(side * (s.r0 * 0.94), 0.015, s.len * 0.52);
        pivot.add(spot);
      }
    }

    const band = new THREE.Mesh(
      new THREE.TorusGeometry(s.r1 * 1.0, 0.014, 6, 18),
      i % 2 === 0 ? goldRingMat : darkChitinMat
    );
    band.position.set(0, 0, s.len * 0.88);
    pivot.add(band);

    abdomenSegments.push(pivot);
    prevParent = pivot;
  }

  // 3 apéndices caudales (2 cercos curvos + epiprocto central)
  for (const side of [-1, 1]) {
    const cercusGeo = new THREE.ConeGeometry(0.026, 0.30, 8);
    cercusGeo.rotateX(Math.PI / 2);
    const cercus = new THREE.Mesh(cercusGeo, darkChitinMat);
    cercus.position.set(side * 0.056, 0.016, 0.35);
    cercus.rotation.y = side * 0.28;
    cercus.castShadow = true;
    prevParent.add(cercus);
  }
  const epiproctGeo = new THREE.ConeGeometry(0.020, 0.24, 7);
  epiproctGeo.rotateX(Math.PI / 2);
  const epiproct = new THREE.Mesh(epiproctGeo, goldRingMat);
  epiproct.position.set(0, -0.018, 0.32);
  prevParent.add(epiproct);

  // --- MONTURA DE CUERO DETALLADA, PETATE Y ARNÉS DE LATÓN ---
  const saddleGroup = new THREE.Group();
  saddleGroup.position.set(0, 0.34, -0.08);
  root.add(saddleGroup);

  const saddleBase = new THREE.Mesh(new THREE.SphereGeometry(0.30, 22, 16), leatherMat);
  saddleBase.scale.set(1.06, 0.38, 1.34);
  saddleBase.castShadow = true;
  saddleBase.receiveShadow = true;
  saddleGroup.add(saddleBase);

  // Petate enrollado de explorador detrás del respaldo
  const bedroll = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.072, 0.44, 14), bedrollMat);
  bedroll.rotation.z = Math.PI / 2;
  bedroll.position.set(0, 0.09, 0.33);
  bedroll.castShadow = true;
  saddleGroup.add(bedroll);
  for (const sx of [-0.14, 0.14]) {
    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.076, 0.010, 6, 16), leatherMat);
    strap.rotation.y = Math.PI / 2;
    strap.position.set(sx, 0.09, 0.33);
    saddleGroup.add(strap);
  }

  const pommel = new THREE.Mesh(new THREE.TorusGeometry(0.145, 0.032, 10, 20, Math.PI), leatherMat);
  pommel.position.set(0, 0.08, -0.24);
  pommel.rotation.x = -0.35;
  pommel.castShadow = true;
  saddleGroup.add(pommel);

  const cantle = new THREE.Mesh(new THREE.TorusGeometry(0.165, 0.036, 10, 20, Math.PI), leatherMat);
  cantle.position.set(0, 0.09, 0.22);
  cantle.rotation.x = 0.42;
  cantle.castShadow = true;
  saddleGroup.add(cantle);

  for (const sz of [-0.30, 0.26]) {
    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.365, 0.024, 8, 28), leatherMat);
    strap.position.set(0, -0.29, sz);
    strap.scale.set(0.95, 1.05, 1.0);
    strap.castShadow = true;
    saddleGroup.add(strap);
  }

  const collarAnchor = new THREE.Group();
  collarAnchor.position.set(0, 0.28, -0.68);
  root.add(collarAnchor);

  const collarArc = new THREE.Mesh(new THREE.TorusGeometry(0.245, 0.024, 8, 20, Math.PI * 1.15), leatherMat);
  collarArc.rotation.z = Math.PI * -0.075;
  collarArc.rotation.x = 0.25;
  collarArc.position.set(0, -0.14, 0.05);
  collarAnchor.add(collarArc);

  const reinAnchors = [];
  for (const side of [1, -1]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.044, 0.011, 8, 16), goldRingMat);
    ring.position.set(side * 0.24, 0.0, 0.0);
    ring.rotation.y = side * 0.4;
    collarAnchor.add(ring);
    reinAnchors.push(ring);

    const stirrup = new THREE.Mesh(new THREE.TorusGeometry(0.052, 0.009, 6, 14), goldRingMat);
    stirrup.position.set(side * 0.35, -0.14, 0.02);
    stirrup.rotation.y = Math.PI / 2;
    saddleGroup.add(stirrup);
  }

  const studGeo = new THREE.SphereGeometry(0.018, 8, 8);
  for (const side of [-1, 1]) {
    for (const tz of [-0.14, 0.02, 0.16]) {
      const stud = new THREE.Mesh(studGeo, goldRingMat);
      stud.position.set(side * 0.25, 0.04, tz);
      saddleGroup.add(stud);
    }
  }

  // --- 4 ALAS DE PUNTA REDONDEADA CON VENACIÓN FINA E IRIDISCENCIA (1 solo material físico compartido) ---
  const uWingBend = uniform(0.0);
  const uWingTwist = uniform(0.0);
  const uBlurOpacity = uniform(0.0);

  const sharedWingMat = new THREE.MeshPhysicalNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    metalness: 0.14,
    roughness: 0.12,
    clearcoat: 0.95,
    clearcoatRoughness: 0.08,
    iridescence: 1.0,
    iridescenceIOR: 1.40,
    iridescenceThicknessMinimum: 160,
    iridescenceThicknessMaximum: 650
  });

  sharedWingMat.positionNode = Fn(() => {
    const p = positionLocal;
    const uVal = uv().x;
    const vVal = uv().y;
    const bendY = uWingBend.mul(uVal.mul(uVal)).mul(0.58);
    const twistY = uWingTwist.mul(uVal).mul(vVal.sub(0.25)).mul(0.45);
    return vec3(p.x, p.y.add(bendY).add(twistY), p.z);
  })();

  const wingData = Fn(() => {
    const uCoord = uv().x;
    const vCoord = uv().y;

    const costa = smoothstep(0.10, 0.016, vCoord);
    const subCostal = smoothstep(0.042, 0.008, abs(vCoord.sub(0.16))).mul(smoothstep(0.95, 0.1, uCoord));
    const radial1 = smoothstep(0.032, 0.006, abs(vCoord.sub(float(0.36).add(sin(uCoord.mul(3.5)).mul(0.03)))));
    const radial2 = smoothstep(0.028, 0.006, abs(vCoord.sub(float(0.62).add(uCoord.mul(0.06)))));
    const trailingEdge = smoothstep(0.91, 0.99, vCoord);

    const cellScale = vec2(uCoord.mul(26.0), vCoord.mul(9.0));
    const cA = mx_worley_noise_float(vec3(cellScale.x, cellScale.y, 1.5));
    const cB = mx_worley_noise_float(vec3(cellScale.x.mul(1.85).add(3.1), cellScale.y.mul(1.65), 4.0));
    const veinNetA = smoothstep(0.17, 0.025, cA);
    const veinNetB = smoothstep(0.15, 0.03, cB).mul(0.55);

    const totalVein = clamp(
      costa.add(subCostal.mul(0.95)).add(radial1.mul(0.85)).add(radial2.mul(0.68)).add(trailingEdge.mul(0.75)).add(veinNetA.mul(0.82)).add(veinNetB.mul(0.52)),
      0.0,
      1.0
    );

    const stigmaU = smoothstep(0.68, 0.71, uCoord).mul(smoothstep(0.87, 0.84, uCoord));
    const stigmaV = smoothstep(0.02, 0.05, vCoord).mul(smoothstep(0.23, 0.17, vCoord));
    const pterostigma = stigmaU.mul(stigmaV);
    const nodus = smoothstep(0.045, 0.0, abs(uCoord.sub(0.46))).mul(smoothstep(0.24, 0.0, vCoord));

    return vec3(totalVein, pterostigma, nodus);
  });

  sharedWingMat.colorNode = Fn(() => {
    const wd = wingData();
    const vein = wd.x;
    const stigma = wd.y;
    const nodus = wd.z;
    const uCoord = uv().x;

    const ndv = abs(dot(normalize(normalWorld), normalize(positionViewDirection)));
    const fresnel = pow(float(1.0).sub(clamp(ndv, 0.0, 1.0)), 2.0);
    const sunDot = clamp(dot(normalize(normalWorld), sunDirUniform).mul(0.5).add(0.5), 0.0, 1.0);
    const iridPhase = fresnel.mul(6.4).add(uCoord.mul(3.8)).add(sunDot.mul(2.4));
    const iridCol = vec3(
      sin(iridPhase).mul(0.40).add(0.56),
      sin(iridPhase.add(2.05)).mul(0.40).add(0.70),
      sin(iridPhase.add(4.15)).mul(0.44).add(0.84)
    );

    const baseAmber = mix(vec3(0.95, 0.68, 0.24), vec3(0.48, 0.90, 0.96), smoothstep(0.0, 0.36, uCoord));
    const memCol = mix(baseAmber, iridCol, fresnel.mul(0.86).add(0.32));
    const veinCol = vec3(0.06, 0.042, 0.030);
    const col = mix(memCol, veinCol, vein.mul(0.94).add(nodus.mul(0.58)));
    return mix(col, vec3(0.14, 0.05, 0.02), stigma.mul(0.96));
  })();

  // Contraluz solar translúcido + destello violeta sutil al conjurar con el grimorio
  sharedWingMat.emissiveNode = Fn(() => {
    const uCoord = uv().x;
    const N = normalize(normalWorld);
    const V = normalize(positionViewDirection);
    const ndv = abs(dot(N, V));
    const fresnel = pow(float(1.0).sub(clamp(ndv, 0.0, 1.0)), 2.2);
    const backSun = pow(clamp(dot(V.negate(), sunDirUniform), 0.0, 1.0), 3.0);
    const solarGlint = vec3(0.96, 0.80, 0.52).mul(backSun.mul(0.22).add(fresnel.mul(0.08)));
    const magicSheen = vec3(0.62, 0.22, 1.0).mul(uMagicGlow).mul(smoothstep(0.75, 0.0, uCoord).mul(0.28).add(fresnel.mul(0.18)));
    return solarGlint.add(magicSheen);
  })();

  sharedWingMat.opacityNode = Fn(() => {
    const wd = wingData();
    const vein = wd.x;
    const stigma = wd.y;
    const uCoord = uv().x;
    const ndv = abs(dot(normalize(normalWorld), normalize(positionViewDirection)));
    const fresnel = pow(float(1.0).sub(clamp(ndv, 0.0, 1.0)), 2.0);
    const baseAlpha = mix(0.26, 0.56, fresnel).add(smoothstep(0.24, 0.0, uCoord).mul(0.20));
    return clamp(baseAlpha.add(vein.mul(0.68)).add(stigma.mul(0.95)), 0.0, 0.98);
  })();

  const blurFanMat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  blurFanMat.colorNode = Fn(() => {
    const uCoord = uv().x;
    const vCoord = uv().y;
    const edgeFade = smoothstep(0.0, 0.35, vCoord).mul(smoothstep(1.0, 0.65, vCoord));
    const spanFade = smoothstep(0.04, 0.25, uCoord).mul(smoothstep(1.0, 0.72, uCoord));
    const bands = sin(vCoord.mul(24.0)).mul(0.18).add(0.82);
    const tint = mix(vec3(0.98, 0.86, 0.64), vec3(0.56, 0.96, 1.0), uCoord);
    return vec4(tint, edgeFade.mul(spanFade).mul(bands).mul(uBlurOpacity));
  })();

  const wingPivots = {
    foreR: new THREE.Group(),
    foreL: new THREE.Group(),
    hindR: new THREE.Group(),
    hindL: new THREE.Group()
  };

  wingPivots.foreR.position.set(0.25, 0.29, -0.18);
  wingPivots.foreL.position.set(-0.25, 0.29, -0.18);
  wingPivots.hindR.position.set(0.25, 0.26, 0.16);
  wingPivots.hindL.position.set(-0.25, 0.26, 0.16);

  wingPivots.foreR.add(
    new THREE.Mesh(buildWingGeometry({ span: 4.25, maxChord: 0.94, isHind: false, side: 1 }), sharedWingMat),
    new THREE.Mesh(buildBlurFanGeometry({ span: 4.15, chord: 0.84, side: 1 }), blurFanMat)
  );
  wingPivots.foreL.add(
    new THREE.Mesh(buildWingGeometry({ span: 4.25, maxChord: 0.94, isHind: false, side: -1 }), sharedWingMat),
    new THREE.Mesh(buildBlurFanGeometry({ span: 4.15, chord: 0.84, side: -1 }), blurFanMat)
  );
  wingPivots.hindR.add(
    new THREE.Mesh(buildWingGeometry({ span: 3.88, maxChord: 1.18, isHind: true, side: 1 }), sharedWingMat),
    new THREE.Mesh(buildBlurFanGeometry({ span: 3.76, chord: 1.04, side: 1 }), blurFanMat)
  );
  wingPivots.hindL.add(
    new THREE.Mesh(buildWingGeometry({ span: 3.88, maxChord: 1.18, isHind: true, side: -1 }), sharedWingMat),
    new THREE.Mesh(buildBlurFanGeometry({ span: 3.76, chord: 1.04, side: -1 }), blurFanMat)
  );

  const wingTips = [new THREE.Object3D(), new THREE.Object3D(), new THREE.Object3D(), new THREE.Object3D()];
  wingTips[0].position.set(4.12, 0.0, 0.10);
  wingTips[1].position.set(-4.12, 0.0, 0.10);
  wingTips[2].position.set(3.74, 0.0, 0.17);
  wingTips[3].position.set(-3.74, 0.0, 0.17);
  wingPivots.foreR.add(wingTips[0]);
  wingPivots.foreL.add(wingTips[1]);
  wingPivots.hindR.add(wingTips[2]);
  wingPivots.hindL.add(wingTips[3]);

  root.add(wingPivots.foreR, wingPivots.foreL, wingPivots.hindR, wingPivots.hindL);

  // Congelar mallas estáticas de la libélula (solo pivotes animados actualizan matriz cada frame)
  const animPivots = new Set([
    root,
    headPivot,
    wingPivots.foreR,
    wingPivots.foreL,
    wingPivots.hindR,
    wingPivots.hindL,
    ...abdomenSegments,
    ...legPairs.map((lp) => lp.legRoot)
  ]);
  root.traverse((obj) => {
    if (!animPivots.has(obj)) {
      obj.updateMatrix();
      obj.matrixAutoUpdate = false;
    }
  });

  let wingPhase = 0;
  let glideBlend = 0;
  let wingVelPrev = 0;

  function update(dt, elapsed, flightState) {
    const speedRatio = THREE.MathUtils.clamp((flightState.speed - 8) / 28, 0, 1.5);
    const isGliding = flightState.isGliding;
    const sprintEnergy = flightState.sprintEnergy || 0;
    const turnRate = flightState.turnRate || 0;
    const pitchRate = flightState.pitchRate || 0;
    const rollRate = flightState.rollRate || 0;

    const targetGlide = isGliding ? 1.0 : 0.0;
    glideBlend = THREE.MathUtils.lerp(glideBlend, targetGlide, Math.min(1, dt * 6.5));

    const flapFreq = THREE.MathUtils.lerp(24.0, 34.0, THREE.MathUtils.clamp(speedRatio, 0, 1)) + sprintEnergy * 10.0;
    wingPhase += dt * flapFreq * (1.0 - glideBlend * 0.85);

    const phaseLag = THREE.MathUtils.lerp(Math.PI, Math.PI * 0.68, THREE.MathUtils.clamp(speedRatio, 0, 1));
    const amp = THREE.MathUtils.lerp(0.58, 0.42, THREE.MathUtils.clamp(speedRatio, 0, 1)) * (1.0 + sprintEnergy * 0.22);

    const foreStrokeRaw = Math.sin(wingPhase);
    const hindStrokeRaw = Math.sin(wingPhase + phaseLag);

    const foreFlapZ = foreStrokeRaw * amp + 0.14;
    const hindFlapZ = hindStrokeRaw * amp * 0.94 + 0.06;

    const forePitchX = Math.cos(wingPhase) * 0.28 + 0.08;
    const hindPitchX = Math.cos(wingPhase + phaseLag) * 0.25 + 0.06;

    // Flex diferencial durante giros y toneles 360°
    const rollBias = THREE.MathUtils.clamp(rollRate * 0.055, -0.22, 0.22);
    const shimmer = Math.sin(elapsed * 46.0) * (0.018 + sprintEnergy * 0.025) * (0.5 + speedRatio);

    wingPivots.foreR.rotation.z = THREE.MathUtils.lerp(foreFlapZ, 0.14 + shimmer, glideBlend) - rollBias;
    wingPivots.foreL.rotation.z = THREE.MathUtils.lerp(-foreFlapZ, -0.14 - shimmer, glideBlend) - rollBias;
    wingPivots.foreR.rotation.x = THREE.MathUtils.lerp(forePitchX, 0.05, glideBlend);
    wingPivots.foreL.rotation.x = THREE.MathUtils.lerp(forePitchX, 0.05, glideBlend);

    const sweep = speedRatio * 0.10 + sprintEnergy * 0.12;
    wingPivots.foreR.rotation.y = -0.06 - sweep;
    wingPivots.foreL.rotation.y = 0.06 + sweep;

    wingPivots.hindR.rotation.z = THREE.MathUtils.lerp(hindFlapZ, 0.06 - shimmer, glideBlend) - rollBias * 0.8;
    wingPivots.hindL.rotation.z = THREE.MathUtils.lerp(-hindFlapZ, -0.06 + shimmer, glideBlend) - rollBias * 0.8;
    wingPivots.hindR.rotation.x = THREE.MathUtils.lerp(hindPitchX, 0.03, glideBlend);
    wingPivots.hindL.rotation.x = THREE.MathUtils.lerp(hindPitchX, 0.03, glideBlend);
    wingPivots.hindR.rotation.y = -0.14 - sweep * 0.85;
    wingPivots.hindL.rotation.y = 0.14 + sweep * 0.85;

    const wingVel = Math.cos(wingPhase) * (1.0 - glideBlend);
    wingVelPrev = THREE.MathUtils.lerp(wingVelPrev, wingVel, 0.35);
    uWingBend.value = -wingVelPrev * (0.36 + sprintEnergy * 0.24) + glideBlend * (0.14 + shimmer * 3.0);
    uWingTwist.value = Math.sin(wingPhase) * (1.0 - glideBlend) * (0.42 + sprintEnergy * 0.18);

    const targetBlur = (1.0 - glideBlend) * (0.045 + sprintEnergy * 0.22);
    uBlurOpacity.value = THREE.MathUtils.lerp(uBlurOpacity.value, targetBlur, Math.min(1, dt * 9));

    headPivot.rotation.y = THREE.MathUtils.lerp(headPivot.rotation.y, THREE.MathUtils.clamp(turnRate * 0.24, -0.28, 0.28), Math.min(1, dt * 7.5));
    headPivot.rotation.x = THREE.MathUtils.lerp(headPivot.rotation.x, THREE.MathUtils.clamp(pitchRate * 0.16, -0.18, 0.18), Math.min(1, dt * 7.5));

    for (let i = 0; i < abdomenSegments.length; i++) {
      const seg = abdomenSegments[i];
      const frac = i / (abdomenSegments.length - 1);
      const liftArch = (1.0 - Math.min(1, speedRatio)) * 0.045 * (1.0 - frac * 0.5);
      const beatBob = Math.sin(wingPhase - i * 0.35) * 0.015 * (1.0 - glideBlend) * (0.4 + frac * 0.8);
      const pitchLag = -pitchRate * 0.052 * (0.5 + frac * 0.7);
      const yawLag = -turnRate * 0.060 * (0.5 + frac * 0.8) - rollRate * 0.014 * frac;

      seg.rotation.x = THREE.MathUtils.lerp(seg.rotation.x, liftArch + beatBob + pitchLag, Math.min(1, dt * 10));
      seg.rotation.y = THREE.MathUtils.lerp(seg.rotation.y, yawLag + Math.sin(elapsed * 2.2 + i * 0.4) * 0.006, Math.min(1, dt * 10));
    }

    const legTuck = THREE.MathUtils.clamp(speedRatio * 0.30 + sprintEnergy * 0.22, 0, 0.52);
    for (const lp of legPairs) {
      lp.legRoot.rotation.x = THREE.MathUtils.lerp(lp.legRoot.rotation.x, lp.baseRotX - legTuck, Math.min(1, dt * 8));
    }

    return {
      wingPhase,
      flapEnergy: 1.0 - glideBlend,
      downwashPulse: (Math.sin(wingPhase) * 0.5 + 0.5) * (1.0 - glideBlend)
    };
  }

  return {
    root,
    reinAnchors,
    wingTips,
    saddleGroup,
    setMagicGlow(v) {
      uMagicGlow.value = v;
    },
    update
  };
}
