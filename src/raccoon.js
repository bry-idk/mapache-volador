import * as THREE from 'three/webgpu';
import {
  Fn,
  uniform,
  attribute,
  float,
  vec2,
  vec3,
  mix,
  smoothstep,
  clamp,
  dot,
  normalize,
  pow,
  sin,
  atan,
  length,
  abs,
  min,
  max,
  texture,
  positionLocal,
  positionViewDirection,
  normalLocal,
  normalWorld,
  uv,
  time,
  Discard
} from 'three/tsl';
import { PARAMS } from './config.js';

/**
 * Construye una geometría multi-capa (shells) en UN SOLO draw call para pelaje volumétrico TSL.
 */
function buildFurShellGeometry(baseGeo, layers, colorFn, scaleFn) {
  const srcPos = baseGeo.attributes.position;
  const srcNorm = baseGeo.attributes.normal;
  const srcUv = baseGeo.attributes.uv;
  const srcIdx = baseGeo.index;

  const vCount = srcPos.count;
  const iCount = srcIdx ? srcIdx.count : vCount;

  const positions = new Float32Array(vCount * layers * 3);
  const normals = new Float32Array(vCount * layers * 3);
  const uvs = new Float32Array(vCount * layers * 2);
  const shellHeight = new Float32Array(vCount * layers);
  const furScale = new Float32Array(vCount * layers);
  const furColor = new Float32Array(vCount * layers * 3);
  const indices = new Uint32Array(iCount * layers);

  const tmpColor = new THREE.Color();
  const baseColors = new Float32Array(vCount * 3);
  const baseScales = new Float32Array(vCount);

  for (let v = 0; v < vCount; v++) {
    const x = srcPos.getX(v);
    const y = srcPos.getY(v);
    const z = srcPos.getZ(v);
    const nx = srcNorm.getX(v);
    const ny = srcNorm.getY(v);
    const nz = srcNorm.getZ(v);

    const [r, g, b] = colorFn(x, y, z, nx, ny, nz);
    tmpColor.setRGB(r, g, b, THREE.SRGBColorSpace);
    baseColors[v * 3 + 0] = tmpColor.r;
    baseColors[v * 3 + 1] = tmpColor.g;
    baseColors[v * 3 + 2] = tmpColor.b;
    baseScales[v] = scaleFn ? scaleFn(x, y, z, nx, ny, nz) : 1.0;
  }

  for (let l = 0; l < layers; l++) {
    const h = l / (layers - 1);
    const vOff = l * vCount;

    for (let v = 0; v < vCount; v++) {
      const dst = vOff + v;
      positions[dst * 3 + 0] = srcPos.getX(v);
      positions[dst * 3 + 1] = srcPos.getY(v);
      positions[dst * 3 + 2] = srcPos.getZ(v);

      normals[dst * 3 + 0] = srcNorm.getX(v);
      normals[dst * 3 + 1] = srcNorm.getY(v);
      normals[dst * 3 + 2] = srcNorm.getZ(v);

      if (srcUv) {
        uvs[dst * 2 + 0] = srcUv.getX(v);
        uvs[dst * 2 + 1] = srcUv.getY(v);
      } else {
        uvs[dst * 2 + 0] = srcPos.getX(v) * 2.0 + srcPos.getZ(v) * 2.0;
        uvs[dst * 2 + 1] = srcPos.getY(v) * 2.0;
      }

      shellHeight[dst] = h;
      furScale[dst] = baseScales[v];
      furColor[dst * 3 + 0] = baseColors[v * 3 + 0];
      furColor[dst * 3 + 1] = baseColors[v * 3 + 1];
      furColor[dst * 3 + 2] = baseColors[v * 3 + 2];
    }

    const iOff = l * iCount;
    if (srcIdx) {
      for (let i = 0; i < iCount; i++) indices[iOff + i] = srcIdx.getX(i) + vOff;
    } else {
      for (let i = 0; i < iCount; i++) indices[iOff + i] = i + vOff;
    }
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  out.setAttribute('aShellHeight', new THREE.BufferAttribute(shellHeight, 1));
  out.setAttribute('aFurScale', new THREE.BufferAttribute(furScale, 1));
  out.setAttribute('aFurColor', new THREE.BufferAttribute(furColor, 3));
  out.setIndex(new THREE.BufferAttribute(indices, 1));
  return out;
}

function buildFurredPart(baseGeo, furMaterial, coreMaterial, colorFn, scaleFn, layers = 14) {
  baseGeo.computeVertexNormals();

  const vCount = baseGeo.attributes.position.count;
  const baseColAttr = new Float32Array(vCount * 3);
  const tmpColor = new THREE.Color();
  for (let v = 0; v < vCount; v++) {
    const [r, g, b] = colorFn(
      baseGeo.attributes.position.getX(v),
      baseGeo.attributes.position.getY(v),
      baseGeo.attributes.position.getZ(v),
      baseGeo.attributes.normal.getX(v),
      baseGeo.attributes.normal.getY(v),
      baseGeo.attributes.normal.getZ(v)
    );
    tmpColor.setRGB(r * 0.62, g * 0.60, b * 0.60, THREE.SRGBColorSpace);
    baseColAttr[v * 3 + 0] = tmpColor.r;
    baseColAttr[v * 3 + 1] = tmpColor.g;
    baseColAttr[v * 3 + 2] = tmpColor.b;
  }

  const coreGeo = baseGeo.clone();
  coreGeo.setAttribute('color', new THREE.BufferAttribute(baseColAttr, 3));
  const coreMesh = new THREE.Mesh(coreGeo, coreMaterial);
  coreMesh.castShadow = true;
  coreMesh.receiveShadow = true;

  const shellGeo = buildFurShellGeometry(baseGeo, layers, colorFn, scaleFn);
  const shellMesh = new THREE.Mesh(shellGeo, furMaterial);
  shellMesh.castShadow = false;
  shellMesh.receiveShadow = true;
  shellMesh.frustumCulled = false;

  const group = new THREE.Group();
  group.add(coreMesh, shellMesh);
  return group;
}

function createFurTuft(length, width, mat) {
  const geo = new THREE.ConeGeometry(width, length, 8, 2);
  geo.scale(1.0, 1.0, 0.48);
  geo.translate(0, length * 0.42, 0);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Mapache antropomórfico estilizado-realista con:
 * - Antifaz carbón icónico, cejas plateadas y franja frontal oscura
 * - Ojos avellana-ámbar empotrados con pestañas y parpadeo suave
 * - Orejas redondeadas con borde blanco-plata y física de resorte-amortiguador (2.º orden)
 * - Pelaje volumétrico peinado de 18 capas (TSL) con puntas plateadas guard-hair y contraluz
 * - Chaleco explorador de cuero caoba e índigo + correa cruzada
 * - Cola esponjosa anillada de 7 segmentos con inercia de giro, sprint y tonel 360°
 */
export function createRaccoonRider(furStrandTex, sunDirUniform, reinAnchors) {
  const root = new THREE.Group();
  root.name = 'raccoonRoot';
  root.position.set(0, 0.47, -0.06);

  const uFurLength = uniform(PARAMS.furLength);
  const uWindVec = uniform(new THREE.Vector3(0, -0.018, 0.088));
  const uFurTimeScale = uniform(1.0);
  const uMagicGlow = uniform(0.0);

  const coreMat = new THREE.MeshStandardNodeMaterial({
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.28
  });
  coreMat.colorNode = attribute('color', 'vec3');

  // --- SHADER AAA DE PELAJE PEINADO TSL (18/14 shells, Marschner sheen + guard-hair tips) ---
  const createShellFurMaterial = (tileU = 6.2, tileV = 4.2, shellMultiplier = 1.0) => {
    const mat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.88,
      metalness: 0.0,
      envMapIntensity: 0.30,
      side: THREE.DoubleSide
    });

    const aH = attribute('aShellHeight', 'float');
    const aScale = attribute('aFurScale', 'float');
    const aCol = attribute('aFurColor', 'vec3');

    mat.positionNode = Fn(() => {
      const h = aH;
      const ext = h.mul(aScale).mul(uFurLength).mul(shellMultiplier);
      // Peinado aerodinámico tangencial: evita que el viento meta las capas frontales dentro del cráneo/cuerpo
      const flutter = sin(
        time.mul(10.5).mul(uFurTimeScale)
          .add(positionLocal.x.mul(13.0))
          .add(positionLocal.z.mul(10.0))
          .add(positionLocal.y.mul(7.0))
      ).mul(0.014).mul(h.mul(h));

      const N = normalize(normalLocal);
      const rawFlow = uWindVec.add(vec3(0.0, -0.016, 0.022));
      const nDotFlow = dot(rawFlow, N);
      // Elimina cualquier penetración hacia adentro del cráneo/cuerpo y modera el abultamiento trasero
      const safeFlow = rawFlow
        .sub(N.mul(min(nDotFlow, float(0.0))))
        .sub(N.mul(max(nDotFlow, float(0.0)).mul(0.55)));
      const windPull = safeFlow.mul(h.mul(h)).mul(aScale).add(vec3(flutter, flutter.mul(0.35), float(0.0)));
      return positionLocal.add(N.mul(ext)).add(windPull);
    })();

    mat.colorNode = Fn(() => {
      const h = aH;
      const tileUV = uv().mul(vec2(tileU, tileV));
      const texSample = texture(furStrandTex, tileUV);
      const strandH = texSample.r;
      const clump = texSample.g;
      const fiberSheen = texSample.b;

      const threshold = pow(h, 1.02).mul(0.76).add(0.04);
      Discard(strandH.lessThan(threshold).and(h.greaterThan(0.03)));

      // Oclusión suave de subpelaje a puntas definidas (evita aspecto de hollín granulado en bandas oscuras)
      const rootAO = mix(float(0.46), float(1.06), pow(h, 0.62));
      const clumpShade = mix(float(0.82), float(1.12), clump);

      // Puntas plateadas SOLO en pelaje gris/claro: el antifaz, orejas y anillos carbón se mantienen aterciopelados
      const aLum = dot(aCol, vec3(0.2126, 0.7152, 0.0722));
      const lightFurGate = smoothstep(0.04, 0.22, aLum);
      const guardMask = smoothstep(0.62, 0.96, h).mul(smoothstep(0.42, 0.88, fiberSheen)).mul(lightFurGate);
      const tipTone = mix(aCol, mix(aCol, vec3(0.78, 0.77, 0.75), 0.24), guardMask);

      return tipTone.mul(rootAO).mul(clumpShade);
    })();

    // Contraluz dorado fino + rebote violeta mágico del grimorio al lanzar hechizos
    mat.emissiveNode = Fn(() => {
      const h = aH;
      const N = normalize(normalWorld);
      const V = normalize(positionViewDirection);
      const ndv = clamp(dot(N, V), 0.0, 1.0);
      const rim = pow(float(1.0).sub(ndv), 3.2);
      const backSun = clamp(dot(V.negate(), sunDirUniform).mul(0.55).add(0.45), 0.0, 1.0);
      const aLum = dot(aCol, vec3(0.2126, 0.7152, 0.0722));
      const rimScale = mix(float(0.44), float(1.0), smoothstep(0.04, 0.22, aLum));
      const sunRim = vec3(1.0, 0.79, 0.52).mul(rim).mul(backSun.mul(0.85).add(0.20)).mul(mix(0.18, 1.0, h)).mul(0.18).mul(rimScale);
      // Luz mágica violeta reactiva al grimorio (más intensa en la silueta y lado izquierdo/frontal)
      const spellRim = vec3(0.64, 0.22, 1.0).mul(rim.mul(0.85).add(0.15)).mul(uMagicGlow).mul(mix(0.25, 1.0, h)).mul(0.38);
      return sunRim.add(spellRim);
    })();

    return mat;
  };

  const furHeadMat = createShellFurMaterial(8.4, 5.6, 0.82);
  const furBodyMat = createShellFurMaterial(7.0, 4.8, 0.94);
  const furTailMat = createShellFurMaterial(6.4, 4.4, 1.12);

  // Materiales de acento
  const charcoalTuftMat = new THREE.MeshStandardNodeMaterial({ color: 0x16151a, roughness: 0.86 });
  const silverTuftMat = new THREE.MeshStandardNodeMaterial({ color: 0xe2dfd8, roughness: 0.86 });
  const whiteTuftMat = new THREE.MeshStandardNodeMaterial({ color: 0xf4f1ea, roughness: 0.85 });
  const darkPawMat = new THREE.MeshStandardNodeMaterial({ color: 0x151318, roughness: 0.78 });
  const noseMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0x0e0c0f,
    roughness: 0.10,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05
  });
  const vestMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0x4a291a, // cuero caoba cálido que contrasta con el pelaje gris-plata y la capa morada
    roughness: 0.68,
    sheen: 0.45,
    sheenRoughness: 0.58,
    sheenColor: 0x855840
  });
  const trimIndigoMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0x262945,
    roughness: 0.72,
    sheen: 0.6,
    sheenColor: 0x555c8f
  });
  const beltMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0x2c1b12,
    roughness: 0.52,
    clearcoat: 0.18
  });
  const brassMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0xd1a24b,
    metalness: 0.90,
    roughness: 0.24
  });
  const reinMat = new THREE.MeshStandardNodeMaterial({
    color: 0x3b2214,
    roughness: 0.60,
    side: THREE.DoubleSide
  });

  // Paleta anatómica de mapache con alto contraste realista-estilizado
  const rcGray = [0.42, 0.41, 0.40];      // Gris-pizarra plateado principal
  const rcSilver = [0.80, 0.79, 0.76];    // Plata luminosa (mejillas, borde orejas, anillos cola)
  const rcWarmTaupe = [0.50, 0.45, 0.40]; // Matiz cálido natural en hombros/coronilla
  const rcCream = [0.96, 0.95, 0.92];     // Blanco crema nítido (cejas, hocico, pechera, borde oreja)
  const rcCharcoal = [0.032, 0.030, 0.042]; // Carbón aterciopelado profundo (antifaz, orejas, anillos cola, patas)
  const rcEarInner = [0.56, 0.44, 0.44];

  const mixRGB = (a, b, t) => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t
  ];
  const sStep = (e0, e1, x) => {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };

  // --- TORSO ÁGIL CON CHALECO EXPLORADOR DE CUERO CAOBA E ÍNDIGO ---
  const pelvisGroup = new THREE.Group();
  root.add(pelvisGroup);

  const spinePivot = new THREE.Group();
  spinePivot.position.set(0, 0.12, -0.02);
  spinePivot.rotation.x = -0.42;
  pelvisGroup.add(spinePivot);

  const pelvisGeo = new THREE.SphereGeometry(0.255, 22, 18);
  pelvisGeo.scale(1.08, 0.84, 1.06);
  const pelvis = buildFurredPart(
    pelvisGeo,
    furBodyMat,
    coreMat,
    (x, y) => (y < -0.05 ? mixRGB(rcGray, rcSilver, sStep(-0.05, -0.18, y)) : mixRGB(rcGray, rcWarmTaupe, 0.35)),
    () => 0.85,
    14
  );
  pelvis.position.set(0, -0.02, 0.02);
  pelvisGroup.add(pelvis);

  // Chaleco aventurero ligeramente más robusto
  const torsoMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.21, 0.30, 8, 22), vestMat);
  torsoMesh.position.set(0, 0.28, -0.02);
  torsoMesh.scale.set(1.10, 1.0, 0.86);
  torsoMesh.castShadow = true;
  torsoMesh.receiveShadow = true;
  spinePivot.add(torsoMesh);

  // Cuello/solapa índigo sutil bajo la capa
  const vestTrim = new THREE.Mesh(new THREE.TorusGeometry(0.20, 0.028, 10, 22), trimIndigoMat);
  vestTrim.position.set(0, 0.41, -0.02);
  vestTrim.rotation.x = Math.PI / 2;
  vestTrim.scale.set(1.08, 0.86, 1.0);
  spinePivot.add(vestTrim);

  // Bandolera cruzada y hebilla de latón
  const bandolier = new THREE.Mesh(new THREE.TorusGeometry(0.228, 0.020, 8, 24), beltMat);
  bandolier.position.set(0, 0.29, -0.02);
  bandolier.rotation.set(0.18, 0.3, 0.86);
  bandolier.scale.set(1.0, 1.15, 0.90);
  bandolier.castShadow = true;
  spinePivot.add(bandolier);

  const belt = new THREE.Mesh(new THREE.TorusGeometry(0.212, 0.032, 10, 24), beltMat);
  belt.position.set(0, 0.10, -0.02);
  belt.rotation.x = Math.PI / 2;
  belt.scale.set(1.08, 0.87, 1.0);
  belt.castShadow = true;
  spinePivot.add(belt);

  const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.068, 0.032), brassMat);
  buckle.position.set(0, 0.10, -0.215);
  spinePivot.add(buckle);

  // Pechera peluda gris-crema esponjosa (situada limpiamente bajo el cuello de terciopelo)
  const chestRuffGeo = new THREE.SphereGeometry(0.205, 22, 18);
  chestRuffGeo.scale(0.96, 0.88, 0.68);
  const chestRuff = buildFurredPart(
    chestRuffGeo,
    furBodyMat,
    coreMat,
    (x, y, z) => (z < 0.02 ? mixRGB(rcCream, rcSilver, sStep(0.06, 0.19, Math.abs(x)) * 0.7) : rcGray),
    (x, y, z) => (z < -0.02 ? 1.18 : 0.26),
    14
  );
  chestRuff.position.set(0, 0.35, -0.165);
  spinePivot.add(chestRuff);

  for (let i = -2; i <= 2; i++) {
    const tuft = createFurTuft(0.16 - Math.abs(i) * 0.02, 0.052, Math.abs(i) === 2 ? silverTuftMat : whiteTuftMat);
    tuft.position.set(i * 0.056, 0.31 - Math.abs(i) * 0.02, -0.25 + Math.abs(i) * 0.02);
    tuft.rotation.x = Math.PI * 0.78;
    tuft.rotation.z = i * -0.16;
    spinePivot.add(tuft);
  }

  // --- CABEZA ANCHA DE MAPACHE CON ANTIFAZ CARBÓN, CEJAS PLATEADAS Y 18 SHELLS ---
  const neckPivot = new THREE.Group();
  neckPivot.position.set(0, 0.56, -0.04);
  neckPivot.rotation.x = 0.40;
  spinePivot.add(neckPivot);

  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.14, -0.04);
  neckPivot.add(headGroup);

  const craniumGeo = new THREE.SphereGeometry(0.26, 40, 32);
  const crPos = craniumGeo.attributes.position;
  for (let i = 0; i < crPos.count; i++) {
    let x = crPos.getX(i);
    let y = crPos.getY(i);
    let z = crPos.getZ(i);
    // Mejillas bien anchas y esponjosas típicas de mapache
    const cheekBulge = Math.exp(-Math.pow((y + 0.055) / 0.125, 2)) * (0.38 * Math.min(1, Math.abs(x) / 0.15));
    x *= 1.16 + cheekBulge;
    y *= 0.90;
    z *= 1.02;
    if (z < -0.10 && y < 0.06) {
      // Leve aplastamiento de cuencas oculares para ojos empotrados naturales
      const eyeD = Math.hypot(Math.abs(x) - 0.115, y - 0.055);
      if (eyeD < 0.085) z += (1 - eyeD / 0.085) * 0.028;
    }
    crPos.setXYZ(i, x, y, z);
  }
  craniumGeo.computeVertexNormals();

  const craniumColorFn = (x, y, z) => {
    const absX = Math.abs(x);
    let col = mixRGB(rcGray, rcWarmTaupe, sStep(0.02, 0.20, y) * 0.28);

    // Mejillas y barbilla blanco-crema amplias bajo el antifaz
    const cheekWhite = sStep(0.03, -0.055, y) * sStep(0.05, 0.18, absX) * sStep(0.14, -0.06, z);
    const chinWhite = sStep(-0.04, -0.13, y) * sStep(0.10, -0.10, z);
    col = mixRGB(col, rcCream, Math.min(1, Math.max(cheekWhite, chinWhite)));

    // Cejas blanco-crema arqueadas visibles de frente y 3/4
    const browCenterY = 0.128 - Math.pow(absX - 0.135, 2) * 1.45;
    const browBand = sStep(0.052, 0.016, Math.abs(y - browCenterY))
      * sStep(0.035, 0.072, absX)
      * sStep(0.32, 0.23, absX)
      * sStep(0.02, -0.10, z);
    col = mixRGB(col, rcCream, browBand);

    // Antifaz carbón icónico que envuelve el ojo y se barre hacia atrás sobre sienes y mejillas altas
    const maskCenterY = 0.056 - Math.max(0, absX - 0.10) * 0.24 - Math.max(0, z + 0.22) * 0.14;
    const maskVert = sStep(0.086, 0.044, Math.abs(y - maskCenterY));
    const maskHoriz = sStep(0.035, 0.078, absX) * sStep(0.06, -0.05, z);
    const maskOuterFade = sStep(0.37, 0.29, absX) * sStep(0.08, -0.04, z);
    const maskWing = maskVert * maskHoriz * maskOuterFade;

    // Franja carbón vertical desde la frente por el puente de la nariz
    const bridgeStripe = sStep(0.058, 0.024, absX) * sStep(-0.09, -0.01, y) * sStep(0.22, 0.13, y) * sStep(0.0, -0.10, z);

    col = mixRGB(col, rcCharcoal, Math.min(1, Math.max(maskWing, bridgeStripe)));
    return col;
  };

  const craniumScaleFn = (x, y, z) => {
    // Recorte limpio de cuencas oculares y ligera compresión del pelaje bajo las copas y correa de los lentes de aviador
    const dEye = Math.hypot(Math.abs(x) - 0.118, y - 0.055, z + 0.220);
    const eyeClear = sStep(0.068, 0.128, dEye);
    const strapBand = sStep(0.042, 0.012, Math.abs(y - 0.062)) * sStep(-0.18, 0.02, z);
    const strapPress = 1.0 - strapBand * 0.58;
    const cheekFluff = sStep(0.14, 0.30, Math.abs(x)) * sStep(0.08, -0.11, y);
    return (0.68 + cheekFluff * 0.92) * (0.06 + 0.94 * eyeClear) * strapPress;
  };

  const craniumPart = buildFurredPart(craniumGeo, furHeadMat, coreMat, craniumColorFn, craniumScaleFn, 22);
  headGroup.add(craniumPart);

  // Mechones físicos de las mejillas (gris-plata y punta carbón)
  for (const side of [-1, 1]) {
    for (let k = 0; k < 3; k++) {
      const ruff = createFurTuft(0.19 - k * 0.025, 0.066 - k * 0.009, k === 1 ? whiteTuftMat : silverTuftMat);
      ruff.position.set(side * (0.26 - k * 0.015), -0.05 + k * 0.045, 0.01 + k * 0.03);
      ruff.rotation.z = side * -(Math.PI * 0.54 - k * 0.14);
      ruff.rotation.x = 0.28 + k * 0.10;
      headGroup.add(ruff);
    }
  }

  // Hocico afilado pero más compacto/travieso que un zorro, con puente carbón y lados blancos
  const snoutGeo = new THREE.SphereGeometry(0.155, 24, 18);
  const snPos = snoutGeo.attributes.position;
  for (let i = 0; i < snPos.count; i++) {
    let x = snPos.getX(i);
    let y = snPos.getY(i);
    let z = snPos.getZ(i);
    const t = Math.max(0, Math.min(1, (0.155 - z) / 0.31));
    const taper = Math.pow(1.0 - t * 0.62, 0.85);
    x *= taper * 0.96;
    y *= taper * 0.72;
    y -= Math.pow(t, 1.5) * 0.032;
    z *= 1.32;
    snPos.setXYZ(i, x, y, z);
  }
  snoutGeo.computeVertexNormals();

  const snoutPart = buildFurredPart(
    snoutGeo,
    furHeadMat,
    coreMat,
    (x, y, z) => {
      const topStripe = sStep(0.068, 0.025, Math.abs(x)) * sStep(-0.020, 0.020, y);
      const whiteSides = sStep(0.025, -0.040, y) * 0.96 + sStep(0.028, 0.082, Math.abs(x)) * 0.92;
      let col = mixRGB(rcGray, rcCream, Math.min(1, whiteSides));
      col = mixRGB(col, rcCharcoal, topStripe);
      return mixRGB(col, rcCharcoal, sStep(-0.09, -0.19, z) * 0.22);
    },
    (x, y, z) => 0.28 * (1.0 - sStep(-0.05, -0.18, z) * 0.65),
    12
  );
  snoutPart.position.set(0, -0.048, -0.205);
  headGroup.add(snoutPart);

  // Nariz negra brillante
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.042, 16, 12), noseMat);
  nose.scale.set(1.20, 0.86, 0.96);
  nose.position.set(0, -0.062, -0.415);
  headGroup.add(nose);

  // Bigotes finos blancos
  const whiskerMat = new THREE.MeshStandardNodeMaterial({ color: 0xf2ece2, roughness: 0.55 });
  for (const side of [-1, 1]) {
    for (let w = 0; w < 3; w++) {
      const wc = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.060, -0.066 + w * 0.013, -0.32),
        new THREE.Vector3(side * 0.165, -0.078 + w * 0.022, -0.30 + w * 0.02),
        new THREE.Vector3(side * 0.27, -0.102 + w * 0.030, -0.24 + w * 0.03)
      ]);
      headGroup.add(new THREE.Mesh(new THREE.TubeGeometry(wc, 8, 0.0038, 4, false), whiskerMat));
    }
  }

  // Ojos estilizados expresivos tipo película de animación: aro limbal, iris ámbar-miel radial, reflejo inferior y doble brillo especular
  const eyeIrisMat = new THREE.MeshPhysicalNodeMaterial({
    roughness: 0.03,
    metalness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02
  });
  eyeIrisMat.colorNode = Fn(() => {
    const p = normalize(positionLocal);
    const front = clamp(p.z.negate(), 0.0, 1.0);
    const r = pow(max(float(0.0), float(1.0).sub(front)), 0.5);

    // Pupila ligeramente ovalada, profunda y muy expresiva
    const pupilDist = length(vec2(p.x.mul(1.10), p.y.mul(0.95)));
    const pupilMask = smoothstep(0.29, 0.34, pupilDist);

    // Iris rico: castaño-espreso oscuro arriba/limbo -> ámbar tostado -> creciente miel dorada abajo
    const irisNorm = clamp(r.sub(0.30).div(0.34), 0.0, 1.0);
    const angle = atan(p.y, p.x);
    const fibers = sin(angle.mul(24.0)).mul(0.5).add(0.5).mul(0.14);
    const lowerBounce = smoothstep(0.05, -0.44, p.y).mul(smoothstep(0.64, 0.28, r));

    const honeyBright = vec3(0.94, 0.56, 0.14);
    const amberMid = vec3(0.46, 0.19, 0.05);
    const espressoEdge = vec3(0.06, 0.025, 0.015);

    const irisCol = mix(amberMid, honeyBright, lowerBounce.mul(0.85).add(fibers)).toVar();
    irisCol.assign(mix(irisCol, espressoEdge, smoothstep(0.58, 0.96, irisNorm)));
    // Sombra sutil bajo el párpado superior para profundidad cinematográfica
    irisCol.mulAssign(mix(float(0.36), float(1.0), smoothstep(0.32, -0.10, p.y)));

    // Esclerótica cálida discreta en el borde
    const scleraMask = smoothstep(0.62, 0.70, r);
    const scleraCol = mix(vec3(0.74, 0.71, 0.68), vec3(0.28, 0.24, 0.23), smoothstep(0.62, 0.90, r));

    const col = mix(vec3(0.008, 0.006, 0.014), irisCol, pupilMask);
    return mix(col, scleraCol, scleraMask);
  })();
  eyeIrisMat.emissiveNode = Fn(() => {
    const p = normalize(positionLocal);
    // Creciente cálido sutil en el fondo del iris para efecto joya viva sin lavar el contraste
    const lowerGlow = smoothstep(-0.08, -0.42, p.y)
      .mul(smoothstep(0.60, 0.30, length(p.xy)))
      .mul(smoothstep(0.28, 0.35, length(p.xy)));
    const bounceCol = vec3(0.95, 0.48, 0.10).mul(lowerGlow.mul(0.38));

    // Doble brillo estilizado nítido (catchlight principal + chispa secundaria del cielo)
    const mainGlintDir = normalize(vec3(0.26, 0.40, -0.88));
    const subGlintDir = normalize(vec3(-0.28, -0.18, -0.94));
    const mainGlint = smoothstep(0.962, 0.986, dot(p, mainGlintDir));
    const subGlint = smoothstep(0.982, 0.994, dot(p, subGlintDir));

    const skyGlint = vec3(0.76, 0.92, 1.0).mul(subGlint.mul(1.05));
    const sunGlint = vec3(1.0, 0.97, 0.90).mul(mainGlint.mul(1.45));
    return bounceCol.add(sunGlint).add(skyGlint);
  })();

  const eyelids = [];
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.062, 24, 20), eyeIrisMat);
    eye.position.set(side * 0.116, 0.053, -0.206); // Empotrado con presencia estilizada detrás de los lentes
    eye.rotation.y = side * -0.35;
    headGroup.add(eye);

    const lash = new THREE.Mesh(new THREE.TorusGeometry(0.064, 0.0115, 8, 20, Math.PI * 0.88), charcoalTuftMat);
    lash.position.set(side * 0.116, 0.056, -0.213);
    lash.rotation.y = side * -0.35;
    lash.rotation.z = Math.PI * 0.06 + side * -0.05;
    lash.rotation.x = -0.30;
    headGroup.add(lash);

    // Párpado carbón del antifaz (0.80 = mirada viva y serena, -0.14 = cerrado)
    const lidGeo = new THREE.SphereGeometry(0.066, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.52);
    const lid = new THREE.Mesh(lidGeo, charcoalTuftMat);
    lid.position.copy(eye.position);
    lid.rotation.y = side * -0.35;
    lid.rotation.x = 0.80;
    headGroup.add(lid);
    eyelids.push(lid);
  }

  // --- LENTES DE AVIADOR DE LATÓN, CUERO Y CRISTAL TRANSLÚCIDO CON REFLEJO SOLAR ---
  const gogglesGroup = new THREE.Group();
  gogglesGroup.name = 'aviatorGoggles';
  headGroup.add(gogglesGroup);

  const goggleBrassMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0xc9933b,
    metalness: 0.94,
    roughness: 0.20,
    clearcoat: 0.55,
    clearcoatRoughness: 0.16
  });
  const goggleDarkBrassMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0x6f4d1e,
    metalness: 0.88,
    roughness: 0.34
  });
  const goggleLeatherMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0x2e170c,
    roughness: 0.56,
    metalness: 0.04,
    clearcoat: 0.16,
    clearcoatRoughness: 0.48
  });

  // Cristal curvo de aviador: centro muy transparente para ver los ojos expresivos + reflejo Fresnel cielo/sol
  const goggleGlassMat = new THREE.MeshPhysicalNodeMaterial({
    transparent: true,
    depthWrite: false,
    roughness: 0.04,
    metalness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    iridescence: 0.65,
    iridescenceIOR: 1.46,
    iridescenceThicknessMinimum: 180,
    iridescenceThicknessMaximum: 440,
    side: THREE.FrontSide
  });
  goggleGlassMat.colorNode = Fn(() => {
    const N = normalize(normalWorld);
    const V = normalize(positionViewDirection);
    const ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
    const fresnel = pow(float(1.0).sub(ndv), 2.3);
    const tint = mix(vec3(0.42, 0.76, 0.84), vec3(1.0, 0.78, 0.42), fresnel);
    return tint;
  })();
  goggleGlassMat.emissiveNode = Fn(() => {
    const p = normalize(positionLocal);
    const N = normalize(normalWorld);
    const V = normalize(positionViewDirection);
    const fresnel = pow(float(1.0).sub(clamp(abs(dot(N, V)), 0.0, 1.0)), 2.8);
    // Reflejo diagonal clásico de cristal de aviador + brillo del sol
    const diagBand = smoothstep(0.06, 0.24, abs(p.x.mul(0.85).sub(p.y.mul(0.75)).add(0.18)));
    const streak = float(1.0).sub(diagBand);
    const sunSpec = pow(clamp(dot(N, normalize(sunDirUniform.add(V))), 0.0, 1.0), 28.0);
    return vec3(1.0, 0.90, 0.68).mul(streak.mul(0.28).add(fresnel.mul(0.36)).add(sunSpec.mul(0.95)));
  })();
  goggleGlassMat.opacityNode = Fn(() => {
    const N = normalize(normalWorld);
    const V = normalize(positionViewDirection);
    const fresnel = pow(float(1.0).sub(clamp(abs(dot(N, V)), 0.0, 1.0)), 2.0);
    return clamp(mix(float(0.16), float(0.68), fresnel), 0.14, 0.78);
  })();

  const lensDomeGeo = new THREE.SphereGeometry(0.125, 22, 14, 0, Math.PI * 2, 0, 0.594);
  lensDomeGeo.rotateX(-Math.PI / 2);

  for (const side of [-1, 1]) {
    const pod = new THREE.Group();
    pod.position.set(side * 0.136, 0.056, -0.248);
    pod.rotation.y = side * -0.35;
    pod.rotation.x = 0.05;
    gogglesGroup.add(pod);

    // Copa acolchada de cuero marrón que abraza el antifaz alrededor de la cuenca ocular
    const leatherCup = new THREE.Mesh(new THREE.TorusGeometry(0.074, 0.018, 10, 24), goggleLeatherMat);
    leatherCup.position.set(0, 0, 0.022);
    leatherCup.castShadow = true;
    pod.add(leatherCup);

    // Barril de latón mecanizado + bisel frontal redondeado
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.077, 0.080, 0.038, 24, 1, true), goggleBrassMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0, 0.002);
    barrel.castShadow = true;
    pod.add(barrel);

    const frontRim = new THREE.Mesh(new THREE.TorusGeometry(0.076, 0.0095, 10, 24), goggleBrassMat);
    frontRim.position.set(0, 0, -0.016);
    frontRim.castShadow = true;
    pod.add(frontRim);

    const innerRim = new THREE.Mesh(new THREE.TorusGeometry(0.068, 0.0045, 8, 22), goggleDarkBrassMat);
    innerRim.position.set(0, 0, -0.015);
    pod.add(innerRim);

    // 4 micro-remaches de latón en el bisel frontal
    for (let r = 0; r < 4; r++) {
      const ang = (r / 4) * Math.PI * 2 + Math.PI * 0.25;
      const rivet = new THREE.Mesh(new THREE.SphereGeometry(0.0055, 6, 6), goggleDarkBrassMat);
      rivet.position.set(Math.cos(ang) * 0.077, Math.sin(ang) * 0.077, -0.021);
      pod.add(rivet);
    }

    // Rejilla lateral de ventilación y bisagra para la correa
    const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.024, 10), goggleDarkBrassMat);
    vent.rotation.z = Math.PI / 2;
    vent.position.set(side * 0.082, 0.002, 0.006);
    pod.add(vent);

    // Cristal abombado translúcido encajado herméticamente en el bisel de latón
    const lens = new THREE.Mesh(lensDomeGeo, goggleGlassMat);
    lens.position.set(0, 0, 0.090);
    pod.add(lens);
  }

  // Puente nasal arqueado de cuero y bisagra central de latón entre ambos lentes
  const bridgeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.064, 0.064, -0.268),
    new THREE.Vector3(0, 0.075, -0.282),
    new THREE.Vector3(0.064, 0.064, -0.268)
  ]);
  const bridgeMesh = new THREE.Mesh(new THREE.TubeGeometry(bridgeCurve, 10, 0.011, 8, false), goggleLeatherMat);
  bridgeMesh.castShadow = true;
  gogglesGroup.add(bridgeMesh);

  const bridgeClasp = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.020, 0.018), goggleBrassMat);
  bridgeClasp.position.set(0, 0.074, -0.282);
  gogglesGroup.add(bridgeClasp);

  // Correa envolvente de cuero ceñida alrededor de la cabeza bajo las orejas + hebillas laterales y cierre trasero
  const strapCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.205, 0.058, -0.198),
    new THREE.Vector3(-0.322, 0.060, -0.095),
    new THREE.Vector3(-0.342, 0.063, 0.030),
    new THREE.Vector3(-0.268, 0.066, 0.175),
    new THREE.Vector3(-0.135, 0.065, 0.258),
    new THREE.Vector3(0.0, 0.064, 0.278),
    new THREE.Vector3(0.135, 0.065, 0.258),
    new THREE.Vector3(0.268, 0.066, 0.175),
    new THREE.Vector3(0.342, 0.063, 0.030),
    new THREE.Vector3(0.322, 0.060, -0.095),
    new THREE.Vector3(0.205, 0.058, -0.198)
  ]);
  const strapGeo = new THREE.TubeGeometry(strapCurve, 44, 0.018, 8, false);
  // Aplanar ligeramente en vertical para perfil de correa de cuero genuina
  const stPos = strapGeo.attributes.position;
  for (let i = 0; i < stPos.count; i++) {
    const sy = stPos.getY(i);
    stPos.setY(i, 0.062 + (sy - 0.062) * 1.45);
  }
  strapGeo.computeVertexNormals();
  const strapMesh = new THREE.Mesh(strapGeo, goggleLeatherMat);
  strapMesh.castShadow = true;
  gogglesGroup.add(strapMesh);

  // Hebillas laterales de latón en las sienes y tensor trasero visible desde la cámara de seguimiento
  for (const side of [-1, 1]) {
    const sideBuckle = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.056, 0.044), goggleBrassMat);
    sideBuckle.position.set(side * 0.340, 0.062, -0.015);
    sideBuckle.rotation.y = side * 0.18;
    sideBuckle.castShadow = true;
    gogglesGroup.add(sideBuckle);

    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.052, 6), goggleDarkBrassMat);
    pin.position.set(side * 0.348, 0.062, -0.015);
    gogglesGroup.add(pin);
  }

  const rearClasp = new THREE.Mesh(new THREE.BoxGeometry(0.066, 0.052, 0.022), goggleBrassMat);
  rearClasp.position.set(0, 0.064, 0.284);
  rearClasp.castShadow = true;
  gogglesGroup.add(rearClasp);
  const rearBar = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.056, 0.028), goggleDarkBrassMat);
  rearBar.position.set(0, 0.064, 0.286);
  gogglesGroup.add(rearBar);

  // --- OREJAS REDONDEADAS DE MAPACHE CON FÍSICA RESORTE-AMORTIGUADOR (2.º ORDEN) ---
  const earStates = [];
  for (const side of [-1, 1]) {
    const earPivot = new THREE.Group();
    earPivot.position.set(side * 0.175, 0.175, 0.005);
    const baseRotZ = side * -0.42;
    const baseRotX = -0.06;
    const baseRotY = side * -0.18;
    earPivot.rotation.set(baseRotX, baseRotY, baseRotZ);
    headGroup.add(earPivot);

    // Oreja redondeada icónica de mapache (más ancha y punta suave)
    const earGeo = new THREE.SphereGeometry(0.115, 18, 16);
    const ePos = earGeo.attributes.position;
    for (let i = 0; i < ePos.count; i++) {
      let x = ePos.getX(i);
      let y = ePos.getY(i);
      let z = ePos.getZ(i);
      const up = Math.max(0, (y + 0.115) / 0.23);
      x *= 1.02 * (1.0 - up * 0.24);
      y *= 1.38;
      z *= 0.42;
      ePos.setXYZ(i, x, y, z);
    }
    earGeo.translate(0, 0.125, 0);
    earGeo.computeVertexNormals();

    const earPart = buildFurredPart(
      earGeo,
      furHeadMat,
      coreMat,
      (x, y, z) => {
        // Borde blanco-crema nítido contrastando con el dorso carbón aterciopelado
        const rad = Math.hypot(x / 0.102, (y - 0.125) / 0.142);
        const rimWhite = sStep(0.62, 0.88, rad) * sStep(-0.03, 0.12, y);
        const innerPink = sStep(0.0, -0.04, z) * sStep(0.74, 0.18, rad) * (1.0 - rimWhite);
        let col = mixRGB(rcCharcoal, rcGray, sStep(0.02, 0.16, y) * 0.12);
        col = mixRGB(col, rcEarInner, innerPink * 0.68);
        col = mixRGB(col, rcCream, rimWhite * 0.98);
        return col;
      },
      (x, y) => 0.56 * (1.0 - sStep(0.22, 0.30, y) * 0.30),
      14
    );
    earPivot.add(earPart);

    const earTuft = createFurTuft(0.095, 0.046, whiteTuftMat);
    earTuft.position.set(side * -0.01, 0.055, -0.036);
    earTuft.rotation.x = -0.10;
    earTuft.rotation.z = side * 0.16;
    earPivot.add(earTuft);

    earStates.push({
      pivot: earPivot,
      side,
      baseRotX,
      baseRotY,
      baseRotZ,
      pitch: 0,
      pitchVel: 0,
      roll: 0,
      rollVel: 0,
      twitchTimer: 2.2 + Math.random() * 4.0 + (side > 0 ? 1.1 : 0),
      twitchImpulse: 0
    });
  }

  // --- BRAZOS Y PATAS CON ZARPAS OSCURAS DE MAPACHE ---
  const pawWorldAnchors = [new THREE.Object3D(), new THREE.Object3D()];
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? 1 : -1;
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.235, 0.44, -0.03);
    shoulder.rotation.set(0.68, side * 0.14, side * -0.18);
    spinePivot.add(shoulder);

    const upperArmGeo = new THREE.CapsuleGeometry(0.064, 0.18, 6, 12);
    upperArmGeo.translate(0, -0.13, 0);
    shoulder.add(buildFurredPart(upperArmGeo, furBodyMat, coreMat, () => rcGray, () => 0.72, 12));

    const elbow = new THREE.Group();
    elbow.position.set(0, -0.25, 0);
    elbow.rotation.set(0.64, side * -0.18, 0);
    shoulder.add(elbow);

    const forearmGeo = new THREE.CapsuleGeometry(0.052, 0.18, 6, 12);
    forearmGeo.translate(0, -0.12, 0);
    elbow.add(
      buildFurredPart(
        forearmGeo,
        furBodyMat,
        coreMat,
        (x, y) => mixRGB(rcGray, rcCharcoal, sStep(-0.06, -0.21, y)),
        () => 0.56,
        12
      )
    );

    const paw = new THREE.Mesh(new THREE.SphereGeometry(0.054, 12, 10), darkPawMat);
    paw.scale.set(0.96, 0.78, 1.32);
    paw.position.set(0, -0.26, -0.02);
    paw.castShadow = true;
    elbow.add(paw);

    pawWorldAnchors[i].position.set(0, -0.26, -0.04);
    elbow.add(pawWorldAnchors[i]);
  }

  for (const side of [-1, 1]) {
    const hip = new THREE.Group();
    hip.position.set(side * 0.21, -0.01, -0.02);
    hip.rotation.set(0.66, side * 0.32, side * 0.44);
    pelvisGroup.add(hip);

    const thighGeo = new THREE.CapsuleGeometry(0.082, 0.18, 6, 14);
    thighGeo.translate(0, -0.14, 0);
    hip.add(buildFurredPart(thighGeo, furBodyMat, coreMat, () => rcGray, () => 0.80, 12));

    const knee = new THREE.Group();
    knee.position.set(0, -0.27, 0);
    knee.rotation.set(-1.18, 0, side * -0.24);
    hip.add(knee);

    const shinGeo = new THREE.CapsuleGeometry(0.056, 0.19, 6, 12);
    shinGeo.translate(0, -0.14, 0);
    knee.add(
      buildFurredPart(
        shinGeo,
        furBodyMat,
        coreMat,
        (x, y) => mixRGB(rcGray, rcCharcoal, sStep(-0.09, -0.24, y)),
        () => 0.56,
        12
      )
    );

    const foot = new THREE.Mesh(new THREE.SphereGeometry(0.058, 12, 10), darkPawMat);
    foot.scale.set(0.88, 0.72, 1.50);
    foot.position.set(0, -0.28, -0.04);
    foot.castShadow = true;
    knee.add(foot);
  }

  // --- COLA ESPONJOSA ANILLADA DE MAPACHE (7 segmentos con 5 anillos oscuros nítidos) ---
  const tailSegments = [];
  let tailParent = pelvisGroup;
  const tailSpecs = [
    { rx: 0.142, ry: 0.136, rz: 0.21, offset: [0.06, 0.01, 0.20], dark: false },
    { rx: 0.180, ry: 0.174, rz: 0.24, offset: [0.04, 0.01, 0.20], dark: true },
    { rx: 0.212, ry: 0.202, rz: 0.25, offset: [0.03, 0.00, 0.22], dark: false },
    { rx: 0.210, ry: 0.200, rz: 0.25, offset: [0.02, 0.00, 0.22], dark: true },
    { rx: 0.188, ry: 0.178, rz: 0.24, offset: [0.01, 0.00, 0.21], dark: false },
    { rx: 0.150, ry: 0.144, rz: 0.22, offset: [0.00, 0.00, 0.19], dark: true },
    { rx: 0.112, ry: 0.106, rz: 0.19, offset: [0.00, 0.00, 0.16], dark: true }
  ];

  for (let i = 0; i < tailSpecs.length; i++) {
    const ts = tailSpecs[i];
    const pivot = new THREE.Group();
    pivot.position.set(ts.offset[0], ts.offset[1], ts.offset[2]);
    if (i === 0) {
      pivot.rotation.y = 0.62;
      pivot.rotation.x = -0.10;
    }
    tailParent.add(pivot);

    const segGeo = new THREE.SphereGeometry(1.0, 22, 16);
    segGeo.scale(ts.rx, ts.ry, ts.rz);
    segGeo.translate(0, 0, ts.rz * 0.42);
    const segPart = buildFurredPart(
      segGeo,
      furTailMat,
      coreMat,
      (x, y, z) => {
        // Anillos nítidos de carbón y plata cálida
        if (i === 6) return rcCharcoal;
        const ringBand = Math.sin(((z / (ts.rz * 1.1)) + i) * Math.PI * 1.0);
        if (ts.dark) {
          return mixRGB(rcCharcoal, rcWarmTaupe, sStep(0.3, 1.0, Math.abs(ringBand)) * 0.12);
        }
        return mixRGB(rcSilver, rcWarmTaupe, 0.24);
      },
      () => (i >= 2 && i <= 4 ? 1.24 : 0.98),
      22
    );
    pivot.add(segPart);

    if (i === 6) {
      const tipTuft = createFurTuft(0.18, 0.072, charcoalTuftMat);
      tipTuft.rotation.x = Math.PI / 2;
      tipTuft.position.set(0, 0, ts.rz * 0.66);
      pivot.add(tipTuft);
    }

    tailSegments.push(pivot);
    tailParent = pivot;
  }

  // --- RIENDAS DINÁMICAS DE CUERO (actualización in-place, cero asignaciones por frame) ---
  const reinSegs = 10;
  const reinRadial = 5;
  const reinRadius = 0.013;
  const reinMeshes = [];
  const reinCurves = [];
  const reinPts = [];
  const reinVertData = [];

  for (let i = 0; i < 2; i++) {
    const pts = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const curve = new THREE.CatmullRomCurve3(pts);
    const vCount = (reinSegs + 1) * (reinRadial + 1);
    const posArr = new Float32Array(vCount * 3);
    const posAttr = new THREE.BufferAttribute(posArr, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const indices = [];
    for (let s = 0; s < reinSegs; s++) {
      for (let r = 0; r < reinRadial; r++) {
        const a = s * (reinRadial + 1) + r;
        const b = a + (reinRadial + 1);
        indices.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', posAttr);
    geo.setIndex(indices);

    const mesh = new THREE.Mesh(geo, reinMat);
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    reinMeshes.push(mesh);
    reinCurves.push(curve);
    reinPts.push(pts);
    reinVertData.push({ posAttr, posArr, geo });
  }

  const tmpStart = new THREE.Vector3();
  const tmpEnd = new THREE.Vector3();
  const tmpParentInv = new THREE.Matrix4();
  const tmpP = new THREE.Vector3();
  const tmpT = new THREE.Vector3();
  const tmpN = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const tmpUpRef = new THREE.Vector3(0, 1, 0);

  let blinkTimer = 2.6;
  let blinkAmount = 0;

  function updateReins(dragonflyRoot) {
    if (!reinAnchors || reinAnchors.length < 2) return;
    dragonflyRoot.updateMatrixWorld(true);
    tmpParentInv.copy(dragonflyRoot.matrixWorld).invert();

    for (let i = 0; i < 2; i++) {
      if (reinMeshes[i].parent !== dragonflyRoot) dragonflyRoot.add(reinMeshes[i]);
      reinAnchors[i].getWorldPosition(tmpStart).applyMatrix4(tmpParentInv);
      pawWorldAnchors[i].getWorldPosition(tmpEnd).applyMatrix4(tmpParentInv);

      const pts = reinPts[i];
      pts[0].copy(tmpStart);
      pts[3].copy(tmpEnd);
      pts[1].lerpVectors(tmpStart, tmpEnd, 0.33);
      pts[2].lerpVectors(tmpStart, tmpEnd, 0.66);
      pts[1].y -= 0.055;
      pts[2].y -= 0.035;

      const curve = reinCurves[i];
      const { posAttr, posArr, geo } = reinVertData[i];
      let ptr = 0;
      for (let s = 0; s <= reinSegs; s++) {
        const u = s / reinSegs;
        curve.getPoint(u, tmpP);
        curve.getTangent(u, tmpT).normalize();
        tmpB.crossVectors(tmpT, tmpUpRef);
        if (tmpB.lengthSq() < 1e-4) tmpB.set(1, 0, 0);
        else tmpB.normalize();
        tmpN.crossVectors(tmpB, tmpT).normalize();

        for (let r = 0; r <= reinRadial; r++) {
          const theta = (r / reinRadial) * Math.PI * 2;
          const ct = Math.cos(theta) * reinRadius;
          const st = Math.sin(theta) * reinRadius;
          posArr[ptr++] = tmpP.x + tmpN.x * ct + tmpB.x * st;
          posArr[ptr++] = tmpP.y + tmpN.y * ct + tmpB.y * st;
          posArr[ptr++] = tmpP.z + tmpN.z * ct + tmpB.z * st;
        }
      }
      posAttr.needsUpdate = true;
      geo.computeVertexNormals();
    }
  }

  let prevSpeed = 16.5;

  function update(dt, elapsed, flightState, dragonflyRoot, wingState) {
    const safeDt = Math.min(dt, 0.04);
    const speedRatio = THREE.MathUtils.clamp((flightState.speed - 8) / 30, 0, 1.5);
    const turnRate = flightState.turnRate || 0;
    const pitchRate = flightState.pitchRate || 0;
    const rollRate = flightState.rollRate || 0;
    const sprintEnergy = flightState.sprintEnergy || 0;
    const speedAccel = (flightState.speed - prevSpeed) / Math.max(0.008, safeDt);
    prevSpeed = flightState.speed;

    // Viento y longitud del pelaje reactivos al sprint y giros
    uFurLength.value = PARAMS.furLength;
    uFurTimeScale.value = 0.8 + speedRatio * 1.45 + sprintEnergy * 0.7;
    uWindVec.value.set(
      THREE.MathUtils.clamp(-turnRate * 0.07 - rollRate * 0.012, -0.14, 0.14),
      -0.016 + THREE.MathUtils.clamp(-pitchRate * 0.035, -0.05, 0.05),
      0.056 + speedRatio * 0.095 + sprintEnergy * 0.055
    );

    // Postura aerodinámica del mapache (se agacha con energía en Sprint)
    const crouch = -0.34 - speedRatio * 0.22 - sprintEnergy * 0.18;
    const leanRoll = THREE.MathUtils.clamp(-turnRate * 0.24 - rollRate * 0.04, -0.30, 0.30);
    spinePivot.rotation.x = THREE.MathUtils.lerp(spinePivot.rotation.x, crouch, Math.min(1, safeDt * 7.5));
    spinePivot.rotation.z = THREE.MathUtils.lerp(spinePivot.rotation.z, leanRoll, Math.min(1, safeDt * 8.5));

    neckPivot.rotation.x = THREE.MathUtils.lerp(neckPivot.rotation.x, -crouch - 0.03 + pitchRate * 0.10, Math.min(1, safeDt * 8.5));
    headGroup.rotation.y = THREE.MathUtils.lerp(headGroup.rotation.y, THREE.MathUtils.clamp(turnRate * 0.36, -0.38, 0.38), Math.min(1, safeDt * 8.5));
    headGroup.rotation.z = THREE.MathUtils.lerp(headGroup.rotation.z, -leanRoll * 0.50, Math.min(1, safeDt * 8.5));

    // --- FÍSICA DE RESORTE-AMORTIGUADOR (2.º ORDEN) EN CADA OREJA ---
    const k = 96.0;
    const c = 10.6;
    const wingBuzz = wingState ? wingState.downwashPulse : 0;
    const accelImpulse = THREE.MathUtils.clamp(-speedAccel * 0.016, -0.22, 0.22);

    for (const es of earStates) {
      // Twitches independientes ocasionales
      es.twitchTimer -= safeDt;
      if (es.twitchTimer <= 0) {
        es.twitchTimer = 2.8 + Math.random() * 4.5;
        es.twitchImpulse = 1.0;
      }
      es.twitchImpulse = Math.max(0, es.twitchImpulse - safeDt * 7.5);
      const twitchWave = Math.sin(es.twitchImpulse * Math.PI * 2.0) * es.twitchImpulse * 0.22;

      // Posición de equilibrio: se pliegan aerodinámicamente en sprint y con aceleración
      const targetPitch =
        -0.06
        - speedRatio * 0.42
        - sprintEnergy * 0.34
        + accelImpulse
        + pitchRate * 0.18
        + Math.sin(elapsed * (16 + sprintEnergy * 18) + es.side) * (0.025 + sprintEnergy * 0.045)
        + wingBuzz * 0.032;

      const targetRoll =
        es.side * (-0.06 - speedRatio * 0.16 - sprintEnergy * 0.14)
        - turnRate * 0.24
        - rollRate * 0.06
        + twitchWave * es.side;

      const accPitch = (targetPitch - es.pitch) * k - es.pitchVel * c;
      const accRoll = (targetRoll - es.roll) * k - es.rollVel * c;

      es.pitchVel += accPitch * safeDt;
      es.pitch += es.pitchVel * safeDt;
      es.rollVel += accRoll * safeDt;
      es.roll += es.rollVel * safeDt;

      es.pivot.rotation.x = es.baseRotX + THREE.MathUtils.clamp(es.pitch, -0.95, 0.42);
      es.pivot.rotation.z = es.baseRotZ + THREE.MathUtils.clamp(es.roll, -0.68, 0.68);
      es.pivot.rotation.y = es.baseRotY + twitchWave * 0.5;
    }

    // Parpadeo natural periódico
    blinkTimer -= safeDt;
    if (blinkTimer <= 0) {
      blinkTimer = 2.4 + Math.random() * 3.0;
      blinkAmount = 1.0;
    }
    blinkAmount = Math.max(0, blinkAmount - safeDt * 6.8);
    const lidCurve = Math.sin(Math.min(1, blinkAmount) * Math.PI);
    for (const lid of eyelids) {
      lid.rotation.x = THREE.MathUtils.lerp(0.80, -0.14, lidCurve);
    }

    // Cola anillada con ondulación reactiva a sprint, giros y toneles 360°
    for (let i = 0; i < tailSegments.length; i++) {
      const seg = tailSegments[i];
      const frac = i / (tailSegments.length - 1);
      const baseYaw = i === 0 ? 0.62 - sprintEnergy * 0.20 : 0.03;
      const sway = Math.sin(elapsed * (4.8 + speedRatio * 5.2) - i * 0.65) * (0.045 + frac * 0.072) * (0.65 + speedRatio * 0.8);
      const turnLag = THREE.MathUtils.clamp(-turnRate * 0.18 - rollRate * 0.06, -0.28, 0.28) * (0.35 + frac * 0.88);
      const pitchWave = Math.cos(elapsed * (4.0 + speedRatio * 4.5) - i * 0.52) * (0.024 + frac * 0.050);

      seg.rotation.y = THREE.MathUtils.lerp(seg.rotation.y, baseYaw + sway + turnLag, Math.min(1, safeDt * 9.5));
      seg.rotation.x = THREE.MathUtils.lerp(seg.rotation.x, (i === 0 ? -0.08 : 0.0) + pitchWave - pitchRate * 0.06, Math.min(1, safeDt * 9.5));
    }

    updateReins(dragonflyRoot);
  }

  // Congelar mallas estáticas decorativas del mapache (lentes, pelaje, chaleco, extremidades)
  const animPivots = new Set([
    root,
    spinePivot,
    neckPivot,
    headGroup,
    ...earStates.map((e) => e.pivot),
    ...eyelids,
    ...tailSegments
  ]);
  root.traverse((obj) => {
    if (!animPivots.has(obj)) {
      obj.updateMatrix();
      obj.matrixAutoUpdate = false;
    }
  });

  return {
    root,
    spinePivot,
    headGroup,
    setMagicGlow(v) {
      uMagicGlow.value = v;
    },
    update
  };
}
