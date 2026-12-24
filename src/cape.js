import * as THREE from 'three/webgpu';
import {
  Fn,
  uniform,
  float,
  vec3,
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
  positionViewDirection,
  normalWorld,
  frontFacing,
  select,
  mx_noise_float
} from 'three/tsl';
import { PARAMS } from './config.js';

/**
 * Construye una capa de tela Verlet independiente con malla, restricciones de distancia/flexión y buffers dinámicos.
 */
function createClothLayer({
  cols,
  rows,
  topWidth,
  bottomWidth,
  length,
  widthExp = 0.84,
  anchorOffsetFn,
  hemShapeFn,
  initialDrop = 0.16,
  bendUStiffness = 0.15,
  bendVStiffness = 0.26,
  material,
  castShadow = true
}) {
  const totalVerts = cols * rows;
  const localAnchors = [];
  for (let i = 0; i < cols; i++) {
    const u = i / (cols - 1);
    localAnchors.push(anchorOffsetFn(u));
  }

  const positions = new Float32Array(totalVerts * 3);
  const prevPositions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices = [];

  for (let j = 0; j < rows; j++) {
    const v = j / (rows - 1);
    const rowWidth = THREE.MathUtils.lerp(topWidth, bottomWidth, Math.pow(v, widthExp));
    for (let i = 0; i < cols; i++) {
      const u = i / (cols - 1);
      const idx = j * cols + i;
      uvs[idx * 2 + 0] = u;
      uvs[idx * 2 + 1] = v;

      const hemZ = hemShapeFn ? hemShapeFn(u, v) : 0;
      const anchor = localAnchors[i];
      const x = anchor.x + (u - 0.5) * (rowWidth - topWidth);
      const y = 0.96 + anchor.y - v * initialDrop;
      const z = 0.06 + anchor.z + v * length + hemZ;

      positions[idx * 3 + 0] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;
      prevPositions[idx * 3 + 0] = x;
      prevPositions[idx * 3 + 1] = y;
      prevPositions[idx * 3 + 2] = z;
    }
  }

  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const a = j * cols + i;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const constraints = [];
  const addConstraint = (a, b, stiffness) => {
    const dx = positions[b * 3] - positions[a * 3];
    const dy = positions[b * 3 + 1] - positions[a * 3 + 1];
    const dz = positions[b * 3 + 2] - positions[a * 3 + 2];
    constraints.push({ a, b, rest: Math.sqrt(dx * dx + dy * dy + dz * dz), stiffness });
  };

  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const id = j * cols + i;
      if (i + 1 < cols) addConstraint(id, id + 1, 1.0);
      if (j + 1 < rows) addConstraint(id, id + cols, 1.0);
      if (i + 1 < cols && j + 1 < rows) {
        addConstraint(id, id + cols + 1, 0.42);
        addConstraint(id + 1, id + cols, 0.42);
      }
      if (i + 2 < cols) addConstraint(id, id + 2, bendUStiffness);
      if (j + 2 < rows) addConstraint(id, id + cols * 2, bendVStiffness);
    }
  }

  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;

  return {
    cols,
    rows,
    topWidth,
    bottomWidth,
    length,
    widthExp,
    initialDrop,
    hemShapeFn,
    localAnchors,
    positions,
    prevPositions,
    posAttr,
    geo,
    constraints,
    mesh
  };
}

/**
 * Capa imperial multicapa de diseño complejo (4 paños Verlet independientes + herrajes de latón):
 * 1) Manto principal de terciopelo morado oscuro (4.45 m, 22×38) con brocado jacquard,
 *    medallón estelar sutil y triple ribete metálico dorado sobre corte cola de golondrina.
 * 2) Esclavina/manto superior de hombros (1.45 m, 18×16) con borde festoneado de 5 puntas y filigrana dorada.
 * 3) Dos cintas/banderolas de seda violácea y oro (3.75 m y 3.45 m) que ondean de forma independiente.
 * 4) Cuello alto ribeteado, hombreras con gemas amatista, cadenas doradas y broche de brújula.
 *
 * Física de viento mejorada:
 * - Envolvente de ráfagas coherentes + ondas S viajeras + rizos oblicuos + aleteo Kármán en los bordes
 * - Arrastre cuadrático y fricción tangencial relativos a la velocidad real de cada vértice
 * - Separación entre capas para que la esclavina y cintas floten limpiamente sin atravesarse
 */
export function createPurpleCape(scene, riderSpinePivot, sunDirUniform) {
  // --- 1. CUELLO REAL, HOMBRERAS, CADENAS Y BROCHE DE BRÚJULA ---
  const mantleGroup = new THREE.Group();
  mantleGroup.position.set(0, 0.505, 0.01);
  riderSpinePivot.add(mantleGroup);

  const velvetTrimMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0x160529,
    roughness: 0.78,
    metalness: 0.05,
    sheen: 0.78,
    sheenRoughness: 0.42,
    sheenColor: 0x5c1c90
  });

  const goldMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0xd6a545,
    metalness: 0.94,
    roughness: 0.20,
    clearcoat: 0.50
  });

  const amethystGemMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0x8932d6,
    emissive: new THREE.Color(0x3a0f66),
    metalness: 0.12,
    roughness: 0.06,
    clearcoat: 1.0
  });

  // Cuello principal acolchado + ribete dorado superior
  const collarMesh = new THREE.Mesh(new THREE.TorusGeometry(0.268, 0.050, 12, 28), velvetTrimMat);
  collarMesh.rotation.x = Math.PI / 2 + 0.16;
  collarMesh.scale.set(1.08, 0.96, 1.0);
  collarMesh.position.set(0, 0.02, -0.02);
  collarMesh.castShadow = true;
  collarMesh.receiveShadow = true;
  mantleGroup.add(collarMesh);

  // Cuello alto trasero erguido estilo aventurero real (perfil estilizado que deja ver la hebilla de los lentes)
  const highCollar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.288, 0.264, 0.088, 22, 1, true, -Math.PI * 0.58, Math.PI * 1.16),
    velvetTrimMat
  );
  highCollar.position.set(0, 0.056, 0.018);
  highCollar.rotation.x = -0.16;
  highCollar.castShadow = true;
  mantleGroup.add(highCollar);

  const collarPiping = new THREE.Mesh(
    new THREE.TorusGeometry(0.286, 0.008, 8, 22, Math.PI * 1.16),
    goldMat
  );
  collarPiping.rotation.x = Math.PI / 2 - 0.16;
  collarPiping.rotation.z = -Math.PI * 0.08;
  collarPiping.position.set(0, 0.098, 0.026);
  mantleGroup.add(collarPiping);

  // Hombreras metálicas bordadas con gemas amatista y cadenas doradas hacia el broche central
  for (const side of [-1, 1]) {
    const epaulette = new THREE.Mesh(new THREE.SphereGeometry(0.088, 14, 10), goldMat);
    epaulette.scale.set(1.05, 0.42, 1.38);
    epaulette.position.set(side * 0.265, 0.032, -0.005);
    epaulette.rotation.z = side * -0.26;
    epaulette.castShadow = true;
    mantleGroup.add(epaulette);

    const epGem = new THREE.Mesh(new THREE.OctahedronGeometry(0.022, 1), amethystGemMat);
    epGem.scale.set(0.9, 0.6, 1.2);
    epGem.position.set(side * 0.272, 0.052, -0.005);
    mantleGroup.add(epGem);

    // Cadena dorada colgante desde cada hombrera al broche frontal
    const chainCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.245, 0.022, -0.065),
      new THREE.Vector3(side * 0.165, -0.032, -0.215),
      new THREE.Vector3(side * 0.052, -0.014, -0.268)
    ]);
    const chain = new THREE.Mesh(new THREE.TubeGeometry(chainCurve, 12, 0.0068, 6, false), goldMat);
    mantleGroup.add(chain);
  }

  // Broche frontal dorado de estrella/brújula con gema amatista
  const clasp = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.056, 0.022, 16), goldMat);
  clasp.rotation.x = Math.PI / 2;
  clasp.position.set(0, -0.01, -0.268);
  mantleGroup.add(clasp);

  const claspGem = new THREE.Mesh(new THREE.OctahedronGeometry(0.026, 1), amethystGemMat);
  claspGem.position.set(0, -0.01, -0.285);
  mantleGroup.add(claspGem);

  const claspRim = new THREE.Mesh(new THREE.TorusGeometry(0.058, 0.010, 8, 20), goldMat);
  claspRim.position.set(0, -0.01, -0.276);
  mantleGroup.add(claspRim);

  // --- 2. MATERIALES TSL MULTICAPA (BROCADO REAL + ESCLAVINA + CINTAS DE SEDA) ---
  const uMagicGlow = uniform(0.0);

  // A. Material del manto principal: terciopelo imperial + brocado jacquard + triple borde metálico dorado
  const mainClothMat = new THREE.MeshPhysicalNodeMaterial({
    roughness: 0.84,
    metalness: 0.03,
    sheen: 0.80,
    sheenRoughness: 0.40,
    sheenColor: 0x62209a,
    side: THREE.DoubleSide
  });

  const computeMainTrimMask = Fn(() => {
    const uC = uv().x;
    const vC = uv().y;
    const hemDist = float(1.0).sub(vC);
    const sideDist = mix(uC, float(1.0).sub(uC), smoothstep(0.49, 0.51, uC));

    // Triple ribete ornamental en el borde inferior
    const goldBand1 = smoothstep(0.054, 0.040, hemDist).mul(smoothstep(0.018, 0.029, hemDist));
    const goldBand2 = smoothstep(0.082, 0.073, hemDist).mul(smoothstep(0.063, 0.070, hemDist));
    const goldBand3 = smoothstep(0.112, 0.104, hemDist).mul(smoothstep(0.095, 0.101, hemDist)).mul(0.75);
    const goldSide = smoothstep(0.030, 0.015, sideDist).mul(smoothstep(0.005, 0.011, sideDist));
    // Filigrana geométrica entre bandas 1 y 2
    const chevronWave = abs(sin(uC.mul(44.0))).mul(0.018);
    const filigree = smoothstep(0.009, 0.002, abs(hemDist.sub(float(0.050).add(chevronWave)))).mul(0.85);
    // Motivo central sutil de brújula/estrella en la espalda baja del manto
    const du = uC.sub(0.5).mul(2.4);
    const dv = vC.sub(0.62).mul(4.0);
    const rStar = pow(du.mul(du).add(dv.mul(dv)).max(0.0001), 0.5);
    const starRing = smoothstep(0.036, 0.010, abs(rStar.sub(0.24)))
      .mul(smoothstep(0.32, 0.18, rStar));
    const crossAxis = smoothstep(0.028, 0.006, abs(du)).add(smoothstep(0.028, 0.006, abs(dv)))
      .mul(smoothstep(0.34, 0.04, rStar));
    const emblem = clamp(starRing.add(crossAxis.mul(0.75)), 0.0, 1.0).mul(0.72);

    return clamp(
      goldBand1.add(goldBand2.mul(0.85)).add(goldBand3).add(goldSide.mul(0.82)).add(filigree).add(emblem),
      0.0,
      1.0
    );
  });

  mainClothMat.colorNode = Fn(() => {
    const uC = uv().x;
    const vC = uv().y;

    const weave = mx_noise_float(vec3(uC.mul(58.0), vC.mul(96.0), 1.5)).mul(0.09).add(0.95);
    // Brocado jacquard sutil de hojas/rombos en el terciopelo
    const damask = sin(uC.mul(32.0).add(sin(vC.mul(48.0)).mul(0.7))).mul(cos(vC.mul(42.0))).mul(0.5).add(0.5);
    const brocadeLift = mix(float(0.86), float(1.16), smoothstep(0.38, 0.78, damask));

    const outerPurple = mix(vec3(0.028, 0.006, 0.068), vec3(0.088, 0.019, 0.174), smoothstep(0.0, 0.90, vC));
    const innerWine = mix(vec3(0.042, 0.007, 0.046), vec3(0.082, 0.014, 0.072), vC);
    const baseVelvet = select(frontFacing, outerPurple.mul(brocadeLift), innerWine).mul(weave).toVar();

    const trimMask = computeMainTrimMask();
    const diamondPattern = sin(uC.mul(72.0)).mul(sin(vC.mul(104.0))).mul(0.5).add(0.5);
    const goldCol = mix(vec3(0.58, 0.40, 0.13), vec3(0.96, 0.78, 0.30), diamondPattern);
    baseVelvet.assign(mix(baseVelvet, goldCol, trimMask.mul(0.96)));

    const N = normalize(normalWorld);
    const V = normalize(positionViewDirection);
    const ndv = clamp(dot(N, V).abs(), 0.0, 1.0);
    const sheenRim = pow(float(1.0).sub(ndv), 2.9).mul(0.18);
    const backLight = pow(clamp(dot(V.negate(), sunDirUniform), 0.0, 1.0), 3.0).mul(smoothstep(0.18, 0.92, vC));
    const sssAmethyst = vec3(0.32, 0.08, 0.48).mul(backLight.mul(0.40));

    return baseVelvet.add(vec3(0.25, 0.09, 0.42).mul(sheenRim).mul(float(1.0).sub(trimMask))).add(sssAmethyst);
  })();
  mainClothMat.emissiveNode = Fn(() => {
    const vC = uv().y;
    const upperGlow = smoothstep(0.62, 0.0, vC).mul(uMagicGlow);
    return vec3(0.56, 0.18, 1.0).mul(upperGlow.mul(0.42));
  })();
  mainClothMat.metalnessNode = Fn(() => mix(float(0.03), float(0.90), computeMainTrimMask()))();
  mainClothMat.roughnessNode = Fn(() => mix(float(0.84), float(0.22), computeMainTrimMask()))();

  // B. Material de la esclavina superior (capa intermedia más oscura con filigrana dorada de cheurón)
  const mantleClothMat = new THREE.MeshPhysicalNodeMaterial({
    roughness: 0.78,
    metalness: 0.04,
    sheen: 0.85,
    sheenRoughness: 0.36,
    sheenColor: 0x7b33bf,
    side: THREE.DoubleSide
  });

  const computeMantleTrimMask = Fn(() => {
    const uC = uv().x;
    const vC = uv().y;
    const hemDist = float(1.0).sub(vC);
    const sideDist = mix(uC, float(1.0).sub(uC), smoothstep(0.49, 0.51, uC));
    const hemGold = smoothstep(0.088, 0.062, hemDist).mul(smoothstep(0.018, 0.042, hemDist));
    const innerLine = smoothstep(0.145, 0.130, hemDist).mul(smoothstep(0.112, 0.125, hemDist)).mul(0.82);
    const sideGold = smoothstep(0.042, 0.020, sideDist).mul(smoothstep(0.004, 0.014, sideDist));
    return clamp(hemGold.add(innerLine).add(sideGold.mul(0.85)), 0.0, 1.0);
  });

  mantleClothMat.colorNode = Fn(() => {
    const uC = uv().x;
    const vC = uv().y;
    const weave = mx_noise_float(vec3(uC.mul(48.0), vC.mul(48.0), 3.1)).mul(0.08).add(0.95);
    const indigoVelvet = mix(vec3(0.020, 0.008, 0.056), vec3(0.052, 0.015, 0.128), vC);
    const lining = vec3(0.056, 0.012, 0.068);
    const baseCol = select(frontFacing, indigoVelvet, lining).mul(weave).toVar();

    const trimMask = computeMantleTrimMask();
    const sparkle = sin(uC.mul(58.0)).mul(cos(vC.mul(42.0))).mul(0.5).add(0.5);
    const goldCol = mix(vec3(0.62, 0.44, 0.14), vec3(0.98, 0.82, 0.34), sparkle);
    baseCol.assign(mix(baseCol, goldCol, trimMask.mul(0.96)));

    const N = normalize(normalWorld);
    const V = normalize(positionViewDirection);
    const ndv = clamp(dot(N, V).abs(), 0.0, 1.0);
    const rim = pow(float(1.0).sub(ndv), 2.7).mul(0.22);
    return baseCol.add(vec3(0.32, 0.12, 0.52).mul(rim).mul(float(1.0).sub(trimMask)));
  })();
  mantleClothMat.metalnessNode = Fn(() => mix(float(0.04), float(0.92), computeMantleTrimMask()))();
  mantleClothMat.roughnessNode = Fn(() => mix(float(0.78), float(0.20), computeMantleTrimMask()))();

  // C. Material de las cintas/banderolas inferiores de seda amatista con borde dorado
  const ribbonMat = new THREE.MeshPhysicalNodeMaterial({
    roughness: 0.46,
    metalness: 0.08,
    sheen: 0.90,
    sheenRoughness: 0.30,
    sheenColor: 0x9b4de0,
    side: THREE.DoubleSide
  });

  const computeRibbonTrim = Fn(() => {
    const uC = uv().x;
    const vC = uv().y;
    const edge = mix(uC, float(1.0).sub(uC), smoothstep(0.49, 0.51, uC));
    const sideLine = smoothstep(0.18, 0.06, edge);
    const tipBand = smoothstep(0.90, 0.96, vC).mul(smoothstep(1.0, 0.97, vC));
    return clamp(sideLine.mul(0.75).add(tipBand), 0.0, 1.0);
  });

  ribbonMat.colorNode = Fn(() => {
    const vC = uv().y;
    const silkCol = mix(vec3(0.068, 0.015, 0.145), vec3(0.155, 0.036, 0.275), smoothstep(0.0, 0.95, vC));
    const trim = computeRibbonTrim();
    const gold = vec3(0.92, 0.72, 0.25);
    const base = mix(silkCol, gold, trim.mul(0.90));
    const N = normalize(normalWorld);
    const V = normalize(positionViewDirection);
    const backLight = pow(clamp(dot(V.negate(), sunDirUniform), 0.0, 1.0), 2.4).mul(smoothstep(0.15, 0.9, vC));
    return base.add(vec3(0.42, 0.14, 0.62).mul(backLight.mul(0.45)));
  })();
  ribbonMat.metalnessNode = Fn(() => mix(float(0.08), float(0.86), computeRibbonTrim()))();
  ribbonMat.roughnessNode = Fn(() => mix(float(0.46), float(0.24), computeRibbonTrim()))();

  // --- 3. CONSTRUCCIÓN DE LOS 4 PAÑOS VERLET ---

  // Capa 1: Manto principal (4.45 m) — seda/terciopelo fluido con pliegues vivos
  const mainLayer = createClothLayer({
    cols: 22,
    rows: 38,
    topWidth: 0.58,
    bottomWidth: 1.98,
    length: 4.45,
    widthExp: 0.84,
    initialDrop: 0.28,
    bendUStiffness: 0.045,
    bendVStiffness: 0.055,
    material: mainClothMat,
    castShadow: true,
    anchorOffsetFn: (u) => new THREE.Vector3(
      (u - 0.5) * 0.58,
      0.035 - Math.pow(Math.abs(u - 0.5) * 2.0, 2) * 0.026,
      0.12 + Math.cos((u - 0.5) * Math.PI) * 0.06
    ),
    hemShapeFn: (u, v) => {
      const centerPeak = Math.sin(u * Math.PI) * 0.34;
      const tailNotch = Math.exp(-Math.pow((u - 0.5) / 0.12, 2)) * 0.22;
      const sideWings = Math.exp(-Math.pow((Math.abs(u - 0.5) - 0.34) / 0.10, 2)) * 0.12;
      return v * (centerPeak - tailNotch + sideWings);
    }
  });

  // Capa 2: Esclavina superior festoneada de 5 puntas (1.68 m) sobre los hombros
  const shoulderLayer = createClothLayer({
    cols: 18,
    rows: 16,
    topWidth: 0.62,
    bottomWidth: 1.48,
    length: 1.68,
    widthExp: 0.80,
    initialDrop: 0.20,
    bendUStiffness: 0.06,
    bendVStiffness: 0.07,
    material: mantleClothMat,
    castShadow: true,
    anchorOffsetFn: (u) => new THREE.Vector3(
      (u - 0.5) * 0.62,
      0.052 - Math.pow(Math.abs(u - 0.5) * 2.0, 2) * 0.024,
      0.132 + Math.cos((u - 0.5) * Math.PI) * 0.055
    ),
    hemShapeFn: (u, v) => {
      // 5 puntas festoneadas estilo pétalo/ala de explorador real
      const scallops = Math.pow(Math.abs(Math.sin(u * Math.PI * 2.5)), 1.25) * 0.26;
      const centerDrop = Math.sin(u * Math.PI) * 0.16;
      return v * (scallops + centerDrop);
    }
  });

  // Capa 3A & 3B: Dos cintas/banderolas de seda muy fluidas e independientes
  const makeRibbonLayer = (side, len) =>
    createClothLayer({
      cols: 5,
      rows: 26,
      topWidth: 0.15,
      bottomWidth: 0.26,
      length: len,
      widthExp: 0.72,
      initialDrop: 0.36,
      bendUStiffness: 0.06,
      bendVStiffness: 0.045,
      material: ribbonMat,
      castShadow: false,
      anchorOffsetFn: (u) => new THREE.Vector3(
        side * 0.26 + (u - 0.5) * 0.15,
        0.002,
        0.12 + (1.0 - Math.abs(u - 0.5) * 2.0) * 0.03
      ),
      hemShapeFn: (u, v) => v * (side > 0 ? u : 1.0 - u) * 0.28
    });

  const ribbonLeft = makeRibbonLayer(-1, 3.72);
  const ribbonRight = makeRibbonLayer(1, 3.42);

  const allLayers = [mainLayer, shoulderLayer, ribbonLeft, ribbonRight];

  // Colisionadores a lo largo de cabeza, cuerpo, montura y abdomen de la libélula
  const colliders = [
    { x: 0, y: 1.08, z: -0.08, r: 0.34 },
    { x: 0, y: 0.72, z: 0.08, r: 0.29 },
    { x: 0, y: 0.44, z: 0.06, r: 0.34 },
    { x: 0, y: 0.24, z: 0.36, r: 0.28 },
    { x: 0, y: 0.12, z: 1.08, r: 0.22 },
    { x: 0, y: 0.08, z: 1.90, r: 0.19 },
    { x: 0, y: 0.06, z: 2.75, r: 0.15 }
  ];

  const tmpAnchor = new THREE.Vector3();
  const tmpInvRoot = new THREE.Matrix4();
  let attached = false;
  let prevSpeed = 16.5;

  function resetLayer(layer, yBias = 0, xBias = 0) {
    const { cols, rows, topWidth, bottomWidth, length, widthExp, initialDrop, hemShapeFn, localAnchors, positions, prevPositions } = layer;
    for (let j = 0; j < rows; j++) {
      const v = j / (rows - 1);
      const rowWidth = THREE.MathUtils.lerp(topWidth, bottomWidth, Math.pow(v, widthExp));
      for (let i = 0; i < cols; i++) {
        const u = i / (cols - 1);
        const idx = j * cols + i;
        tmpAnchor.copy(localAnchors[i]).applyMatrix4(mantleGroup.matrixWorld).applyMatrix4(tmpInvRoot);
        const hemZ = hemShapeFn ? hemShapeFn(u, v) : 0;
        const drape = Math.sin(u * Math.PI * 5.0 + v * 3.8) * 0.11 * v;
        const waveY = Math.sin(v * Math.PI * 2.8) * 0.22 * v;
        const x = tmpAnchor.x + (u - 0.5) * (rowWidth - topWidth) + xBias * v;
        const y = tmpAnchor.y - v * initialDrop + yBias * v + waveY + drape;
        const z = tmpAnchor.z + v * length + hemZ;

        positions[idx * 3 + 0] = x;
        positions[idx * 3 + 1] = y;
        positions[idx * 3 + 2] = z;
        prevPositions[idx * 3 + 0] = x;
        prevPositions[idx * 3 + 1] = y;
        prevPositions[idx * 3 + 2] = z;
      }
    }
    layer.posAttr.needsUpdate = true;
    layer.geo.computeVertexNormals();
  }

  function resetToAnchors(dragonflyRoot) {
    if (!attached) {
      for (const layer of allLayers) dragonflyRoot.add(layer.mesh);
      attached = true;
    }
    dragonflyRoot.updateMatrixWorld(true);
    mantleGroup.updateMatrixWorld(true);
    tmpInvRoot.copy(dragonflyRoot.matrixWorld).invert();

    resetLayer(mainLayer, 0.0, 0.0);
    resetLayer(shoulderLayer, 0.08, 0.0);
    resetLayer(ribbonLeft, -0.18, -0.38);
    resetLayer(ribbonRight, -0.18, 0.38);
  }

  /**
   * Solver Verlet aerodinámico suave: tela viva que cae, ondea en crestas profundas y reacciona al viento.
   */
  function stepLayer(layer, params) {
    const {
      subSteps,
      iterations,
      safeDt,
      elapsed,
      relSpeed,
      speedNorm,
      sprintEnergy,
      windMul,
      gustEnv,
      downwash,
      turnInertX,
      rollRate,
      pitchInertY,
      speedAccel,
      damping,
      phaseShift,
      waveScale,
      flutterAmp,
      liftBias,
      lateralSplay,
      zTensionScale,
      minFloorYOffset,
      overLayer,
      underLayer
    } = params;

    const { cols, rows, localAnchors, positions, prevPositions, constraints } = layer;
    const subDt = safeDt / subSteps;
    const dtSq = subDt * subDt;
    const invSubDt = 1.0 / Math.max(0.002, subDt);
    const waveSpeed = (6.6 + relSpeed * 0.19 * windMul) * (0.90 + gustEnv * 0.22);

    for (let s = 0; s < subSteps; s++) {
      for (let j = 1; j < rows; j++) {
        const v = j / (rows - 1);
        const env = Math.pow(v, 0.92);
        const edgeTailEnv = Math.pow(v, 1.35);

        for (let i = 0; i < cols; i++) {
          const u = i / (cols - 1);
          const edgeDist = Math.abs(u - 0.5) * 2.0; // 0 centro -> 1 borde lateral
          const idx = j * cols + i;
          const p3 = idx * 3;

          const px = positions[p3];
          const py = positions[p3 + 1];
          const pz = positions[p3 + 2];

          const rawVx = px - prevPositions[p3];
          const rawVy = py - prevPositions[p3 + 1];
          const rawVz = pz - prevPositions[p3 + 2];

          const vx = rawVx * damping;
          const vy = rawVy * damping;
          const vz = rawVz * damping;

          const vClothX = rawVx * invSubDt;
          const vClothY = rawVy * invSubDt;
          const vClothZ = rawVz * invSubDt;

          prevPositions[p3] = px;
          prevPositions[p3 + 1] = py;
          prevPositions[p3 + 2] = pz;

          // Normal local por diferencias finitas
          const iL = Math.max(0, i - 1);
          const iR = Math.min(cols - 1, i + 1);
          const jU = Math.max(0, j - 1);
          const jD = Math.min(rows - 1, j + 1);

          const pL = (j * cols + iL) * 3;
          const pR = (j * cols + iR) * 3;
          const pU = (jU * cols + i) * 3;
          const pD = (jD * cols + i) * 3;

          const tx = positions[pR] - positions[pL];
          const ty = positions[pR + 1] - positions[pL + 1];
          const tz = positions[pR + 2] - positions[pL + 2];
          const bx = positions[pD] - positions[pU];
          const by = positions[pD + 1] - positions[pU + 1];
          const bz = positions[pD + 2] - positions[pU + 2];

          let nx = ty * bz - tz * by;
          let ny = tz * bx - tx * bz;
          let nz = tx * by - ty * bx;
          const nLen = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1.0;
          nx /= nLen;
          ny /= nLen;
          nz /= nLen;

          // Campo de viento orgánico y expresivo: ondas S profundas + pliegues diagonales + látigo Kármán
          const tPhase = elapsed * waveSpeed + phaseShift;
          const sWave =
            (Math.sin(tPhase - v * 7.6) * (9.2 + sprintEnergy * 5.2) +
              Math.sin(tPhase * 0.56 - v * 4.2 + 0.9) * (4.6 + sprintEnergy * 2.2)) *
            waveScale *
            gustEnv *
            env;
          const obliqueCrease =
            Math.sin(tPhase * 0.92 - v * 10.4 + (u - 0.5) * 6.8) *
            (6.4 + sprintEnergy * 3.8) *
            waveScale *
            gustEnv *
            env;
          const karmanWhip =
            Math.sin(elapsed * (15.5 + speedNorm * 8.5) + phaseShift * 1.7 - v * 15.8 + (u - 0.5) * 7.2) *
            flutterAmp *
            (0.45 + edgeDist * 0.90) *
            (1.0 + sprintEnergy * 0.72) *
            gustEnv *
            edgeTailEnv;
          const softPleat =
            Math.sin(u * Math.PI * 6.0 + elapsed * 2.6 - v * 4.2 + phaseShift) *
            (4.8 + sprintEnergy * 2.4) *
            waveScale *
            env;
          const lateralRipple =
            Math.sin(tPhase * 0.72 - v * 7.0 + u * 4.2) *
            (4.4 + sprintEnergy * 2.8) *
            waveScale *
            gustEnv *
            env;
          const flapVortex = Math.sin(elapsed * 22.0 - v * 5.8 + phaseShift) * downwash * 3.8 * env;

          // Tensión +Z moderada: permite que la tela forme arcos, valles y olas fluidas en vez de tensarse como tabla
          const relAirX =
            turnInertX * 0.52 +
            lateralSplay * env +
            lateralRipple -
            vClothX * 0.26;
          const relAirY =
            (sWave * 0.55 + obliqueCrease * 0.50 + karmanWhip * 0.45) -
            vClothY * 0.26;
          const relAirZ =
            (7.4 + relSpeed * 0.24 + speedAccel * 0.22) * windMul * zTensionScale * (0.82 + gustEnv * 0.26) -
            vClothZ * 0.28;

          // Arrastre aerodinámico suave + sustentación local sobre las caras plegadas
          const vDotN = relAirX * nx + relAirY * ny + relAirZ * nz;
          const dragScale = (0.48 + 0.52 * v) * 0.46;
          const pressX = nx * vDotN * dragScale + (relAirX - nx * vDotN) * 0.06;
          const pressY = ny * vDotN * dragScale + (relAirY - ny * vDotN) * 0.06;
          const pressZ = nz * vDotN * dragScale * 0.30 + (relAirZ - nz * vDotN) * 0.12;

          // Inercia helicoidal y expansión centrífuga en toneles 360°
          const spiralX = -rollRate * (py - 0.85) * 5.2 * env + Math.abs(rollRate) * (u - 0.5) * 5.4 * env;
          const spiralY = rollRate * px * 5.2 * env;

          const fx =
            turnInertX * 1.15 * env +
            lateralSplay * env +
            pressX +
            spiralX +
            karmanWhip * 0.55 +
            lateralRipple * windMul;
          const fy =
            -4.25 +
            liftBias +
            1.65 * (0.30 + 0.70 * speedNorm) +
            pitchInertY * env +
            pressY +
            spiralY +
            (sWave + obliqueCrease * 0.82 + karmanWhip * 0.72 + softPleat + flapVortex) * windMul;
          const fz =
            (7.8 + relSpeed * 0.25 + speedAccel * 0.22) * windMul * zTensionScale * (0.52 + 0.48 * v) +
            pressZ;

          positions[p3] = px + vx + fx * dtSq;
          positions[p3 + 1] = py + vy + fy * dtSq;
          positions[p3 + 2] = pz + vz + fz * dtSq;
        }
      }

      // Iteraciones de restricciones + colisiones + separación orgánica sin aplanar la tela
      for (let iter = 0; iter < iterations; iter++) {
        for (let i = 0; i < cols; i++) {
          tmpAnchor.copy(localAnchors[i]).applyMatrix4(mantleGroup.matrixWorld).applyMatrix4(tmpInvRoot);
          positions[i * 3 + 0] = tmpAnchor.x;
          positions[i * 3 + 1] = tmpAnchor.y;
          positions[i * 3 + 2] = tmpAnchor.z;
        }

        for (let k = 0; k < constraints.length; k++) {
          const con = constraints[k];
          const a3 = con.a * 3;
          const b3 = con.b * 3;
          const dx = positions[b3] - positions[a3];
          const dy = positions[b3 + 1] - positions[a3 + 1];
          const dz = positions[b3 + 2] - positions[a3 + 2];
          const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dist < 1e-5) continue;

          const diff = ((dist - con.rest) / dist) * con.stiffness;
          const pinA = con.a < cols;
          const pinB = con.b < cols;

          if (pinA && !pinB) {
            positions[b3] -= dx * diff;
            positions[b3 + 1] -= dy * diff;
            positions[b3 + 2] -= dz * diff;
          } else if (!pinA && pinB) {
            positions[a3] += dx * diff;
            positions[a3 + 1] += dy * diff;
            positions[a3 + 2] += dz * diff;
          } else if (!pinA && !pinB) {
            const half = diff * 0.5;
            positions[a3] += dx * half;
            positions[a3 + 1] += dy * half;
            positions[a3 + 2] += dz * half;
            positions[b3] -= dx * half;
            positions[b3 + 1] -= dy * half;
            positions[b3 + 2] -= dz * half;
          }
        }

        for (let j = 1; j < rows; j++) {
          const v = j / (rows - 1);
          const minCenterFloorY = 0.20 + minFloorYOffset - v * 0.14;
          const refLayer = overLayer || underLayer;
          const refJ = refLayer ? Math.min(refLayer.rows - 1, Math.round(v * (layer.length / refLayer.length) * (refLayer.rows - 1))) : 0;

          for (let i = 0; i < cols; i++) {
            const p3 = (j * cols + i) * 3;
            let px = positions[p3];
            let py = positions[p3 + 1];
            let pz = positions[p3 + 2];

            // Evita únicamente que la tela regrese hacia delante sobre la cara/nuca
            const minZ = 0.08 + v * 0.24;
            if (pz < minZ) pz = minZ;

            for (let c = 0; c < colliders.length; c++) {
              const col = colliders[c];
              const dx = px - col.x;
              const dy = py - col.y;
              const dz = pz - col.z;
              const dSq = dx * dx + dy * dy + dz * dz;
              if (dSq < col.r * col.r && dSq > 1e-6) {
                const d = Math.sqrt(dSq);
                const push = col.r - d;
                px += (dx / d) * push;
                py += (dy / d) * push;
                pz += (dz / d) * push;
              }
            }

            if (Math.abs(px) < 0.35 && pz > 0.2 && pz < 3.4 && py < minCenterFloorY) {
              py = minCenterFloorY;
            }

            // Esclavina superior: cascada sedosa sobre el manto principal sin inflarse hacia arriba
            if (overLayer) {
              const u = i / (cols - 1);
              const mainI = Math.min(overLayer.cols - 1, Math.round(u * (overLayer.cols - 1)));
              const m3 = (refJ * overLayer.cols + mainI) * 3;
              const minClearY = overLayer.positions[m3 + 1] + 0.045 + v * 0.050;
              const softMaxY = overLayer.positions[m3 + 1] + 0.20 + v * 0.28;
              if (py < minClearY) {
                py = minClearY;
              } else if (py > softMaxY) {
                py += (softMaxY - py) * 0.42;
              }
            }

            // Cintas inferiores: amplísima libertad lateral y vertical con solo un freno suave sobre el manto
            if (underLayer) {
              const sideU = lateralSplay < 0 ? 0.12 : 0.88;
              const mainI = Math.min(underLayer.cols - 1, Math.round(sideU * (underLayer.cols - 1)));
              const m3 = (refJ * underLayer.cols + mainI) * 3;
              const softCeilY = underLayer.positions[m3 + 1] + 0.24 + v * 0.30;
              if (py > softCeilY) {
                py += (softCeilY - py) * 0.24;
              }
            }

            if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) {
              px = positions[p3];
              py = positions[p3 + 1];
              pz = positions[p3 + 2];
            } else {
              positions[p3] = px;
              positions[p3 + 1] = py;
              positions[p3 + 2] = pz;
            }
          }
        }
      }
    }

    layer.posAttr.needsUpdate = true;
    layer.geo.computeVertexNormals();
  }

  function update(dt, elapsed, dragonflyRoot, riderRoot, flightState, wingState) {
    if (!attached) resetToAnchors(dragonflyRoot);
    const safeDt = Math.min(dt, 0.033);

    // dragonflyRoot.matrixWorld y mantleGroup.matrixWorld ya vienen actualizados por raccoon.update()
    tmpInvRoot.copy(dragonflyRoot.matrixWorld).invert();

    const relSpeed = Math.max(10, flightState.speed);
    const speedNorm = THREE.MathUtils.clamp((relSpeed - 10) / 26, 0, 1.4);
    const sprintEnergy = flightState.sprintEnergy || 0;
    const windMul = PARAMS.capeWind;
    const downwash = wingState ? wingState.downwashPulse : 0;
    const turnInertX = THREE.MathUtils.clamp(-(flightState.turnRate || 0) * 10.5, -16.0, 16.0);
    const rollRate = flightState.rollRate || 0;
    const pitchInertY = THREE.MathUtils.clamp(-(flightState.pitchRate || 0) * 5.2, -7.5, 7.5);
    const speedAccel = THREE.MathUtils.clamp((relSpeed - prevSpeed) / Math.max(0.008, safeDt), -18, 28);
    prevSpeed = relSpeed;

    // Envolvente orgánica de ráfagas de viento de alta altitud (respira y acelera con sprint)
    const gustEnv =
      0.84 +
      0.28 * Math.sin(elapsed * 1.55) * Math.cos(elapsed * 0.87) +
      0.16 * Math.sin(elapsed * 3.3) +
      sprintEnergy * 0.48;

    const shared = {
      safeDt,
      elapsed,
      relSpeed,
      speedNorm,
      sprintEnergy,
      windMul,
      gustEnv,
      downwash,
      turnInertX,
      rollRate,
      pitchInertY,
      speedAccel
    };

    // 1. Manto imperial principal: seda pesada y fluida con grandes crestas S viajeras
    stepLayer(mainLayer, {
      ...shared,
      subSteps: 3,
      iterations: 3,
      damping: 0.985,
      phaseShift: 0.0,
      waveScale: 1.18,
      flutterAmp: 7.4,
      liftBias: 0.15,
      lateralSplay: 0.0,
      zTensionScale: 0.92,
      minFloorYOffset: 0.0,
      overLayer: null,
      underLayer: null
    });

    // 2. Esclavina superior festoneada: ondea suave y pegada al flujo del manto sin abombarse
    stepLayer(shoulderLayer, {
      ...shared,
      subSteps: 2,
      iterations: 2,
      damping: 0.978,
      phaseShift: 1.35,
      waveScale: 0.62,
      flutterAmp: 4.6,
      liftBias: -0.95,
      lateralSplay: 0.0,
      zTensionScale: 1.08,
      minFloorYOffset: 0.08,
      overLayer: mainLayer,
      underLayer: null
    });

    // 3. Cintas de seda izquierda y derecha: ligeras y serpentinas a los flancos
    stepLayer(ribbonLeft, {
      ...shared,
      subSteps: 2,
      iterations: 2,
      damping: 0.988,
      phaseShift: 2.35,
      waveScale: 1.25,
      flutterAmp: 8.6,
      liftBias: -0.25,
      lateralSplay: -3.1 - sprintEnergy * 1.3,
      zTensionScale: 0.88,
      minFloorYOffset: -0.18,
      overLayer: null,
      underLayer: mainLayer
    });

    stepLayer(ribbonRight, {
      ...shared,
      subSteps: 2,
      iterations: 2,
      damping: 0.988,
      phaseShift: 3.85,
      waveScale: 1.25,
      flutterAmp: 8.6,
      liftBias: -0.25,
      lateralSplay: 3.1 + sprintEnergy * 1.3,
      zTensionScale: 0.88,
      minFloorYOffset: -0.18,
      overLayer: null,
      underLayer: mainLayer
    });
  }

  return {
    mesh: mainLayer.mesh,
    shoulderMesh: shoulderLayer.mesh,
    ribbons: [ribbonLeft.mesh, ribbonRight.mesh],
    mantleGroup,
    resetToAnchors,
    setMagicGlow(v) {
      uMagicGlow.value = v;
    },
    update
  };
}
