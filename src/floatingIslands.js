import * as THREE from 'three/webgpu';
import {
  Fn,
  uniform,
  float,
  vec3,
  vec4,
  mix,
  smoothstep,
  clamp,
  sin,
  cos,
  pow,
  exp,
  length,
  dot,
  normalize,
  uv,
  positionLocal,
  positionWorld,
  normalWorld,
  cameraPosition,
  positionViewDirection,
  time,
  mx_noise_float
} from 'three/tsl';
import { PARAMS, PRESETS } from './config.js';

function pseudoRand(seed) {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function cliffTopContour(angle, seed) {
  return (
    1.0 +
    Math.sin(angle * 5.0 + seed) * 0.17 +
    Math.cos(angle * 3.0 - seed * 1.7) * 0.15 +
    Math.sin(angle * 9.0 + seed * 2.3) * 0.05
  );
}

/**
 * Construye una masa rocosa flotante de mayor resolución con cornisas escalonadas,
 * reborde superior sobresaliente y aguja inferior esculpida.
 */
function buildCliffGeometry(radius, depth, seed) {
  const geo = new THREE.CylinderGeometry(radius, radius * 0.11, depth, 28, 14, false);
  geo.translate(0, -depth * 0.5, 0);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const t = Math.max(0, Math.min(1, -y / depth)); // 0 cima -> 1 punta inferior
    const angle = Math.atan2(z, x);

    const ridge = Math.sin(angle * 5.0 + seed) * 0.17 + Math.cos(angle * 3.0 - seed * 1.7) * 0.15;
    const strataStep = Math.sin(t * 20.0 + seed * 0.8) * 0.06 + Math.sin(t * 9.0 - seed * 0.4) * 0.09;
    const crag = Math.sin(angle * 9.0 + t * 13.0 + seed * 2.3) * (0.05 + 0.04 * Math.min(1, t * 4.0));
    // Cornisa superior levemente abombada bajo el borde de césped
    const lipFlare = Math.exp(-Math.pow((t - 0.12) / 0.08, 2)) * 0.14;

    const taper = 1.0 - Math.pow(t, 1.28) * 0.36;
    const radialScale = Math.max(0.18, (1.0 + ridge + strataStep * (1.0 - t * 0.45) + crag + lipFlare) * taper);
    x *= radialScale;
    z *= radialScale;

    if (y > -0.25) {
      y += Math.sin(x * 0.18 + seed) * Math.cos(z * 0.18 - seed) * 0.55;
    } else if (t > 0.90) {
      y -= (0.6 + pseudoRand(seed + i) * 2.1) * 1.9;
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Construye una cúpula orgánica de césped sellada exactamente al contorno del acantilado
 * con borde festoneado colgante (sin rendijas en primeros planos).
 */
function buildGrassCapGeometry(radius, seed) {
  const geo = new THREE.SphereGeometry(radius * 1.045, 28, 12, 0, Math.PI * 2, 0, Math.PI * 0.56);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const angle = Math.atan2(z, x);
    const distFrac = Math.min(1, Math.hypot(x, z) / (radius * 1.045));
    const contour = cliffTopContour(angle, seed);

    // Ajustar el perímetro exactamente al contorno radial del acantilado
    const radialMatch = THREE.MathUtils.lerp(1.0, contour, Math.pow(distFrac, 0.85));
    x *= radialMatch;
    z *= radialMatch;
    y *= 0.26;

    const rimWave = Math.sin(angle * 7.0 + seed) * 0.55 + Math.cos(angle * 4.0 - seed * 1.3) * 0.35;
    if (distFrac > 0.70) {
      const overhang = (distFrac - 0.70) / 0.30;
      y -= overhang * (1.65 + Math.max(0, rimWave) * 1.15);
    } else {
      y += Math.sin(x * 0.16 + seed) * Math.cos(z * 0.16 - seed) * 0.55;
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Islas flotantes ocasionales estilizadas-realistas con perspectiva aérea TSL:
 * - Acantilado esculpido con cornisas escalonadas y rocas fusionadas inferiores
 * - Cúpula orgánica de césped con borde colgante y peñascos musgosos
 * - Árboles retorcidos con ramas bifurcadas y copas de 5 grupos asimétricos
 * - Arcos en ruinas con pilares antiguos o cristales Fresnel luminosos
 * - Poza de manantial, cascada animada y neblina en la base/labio
 */
export class FloatingIslandsSystem {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'floatingIslands';
    this.scene.add(this.group);

    this.islands = [];
    this.uWindStrength = uniform(1.0);
    const preset = PRESETS[PARAMS.preset];
    this.uFogTint = uniform(new THREE.Color(preset.fogColor));
    this.uWaterTint = uniform(new THREE.Color(preset.cloudLit));

    this._buildSharedMaterials();
    this._spawnIslands();
  }

  _buildSharedMaterials() {
    const getAerialFactor = () =>
      float(1.0)
        .sub(exp(length(positionWorld.sub(cameraPosition)).mul(-0.00145)))
        .clamp(0.0, 0.78);

    const applyAerialColor = (albedo) => {
      const af = getAerialFactor();
      return mix(albedo, this.uFogTint.mul(0.58), af.mul(0.45));
    };

    const applyAerialEmissive = () => this.uFogTint.mul(getAerialFactor().mul(0.36));

    // 1. Roca estratificada + musgo esmeralda arriba + AO oscuro en la base + neblina aérea
    this.rockMat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.92,
      metalness: 0.02
    });
    this.rockMat.colorNode = Fn(() => {
      const p = positionLocal;
      const wp = positionWorld;
      const nUp = clamp(normalizeSafe(normalWorld).y, 0.0, 1.0);
      const strata = sin(wp.y.mul(0.62).add(mx_noise_float(wp.mul(0.14)).mul(2.8))).mul(0.5).add(0.5);
      const micro = mx_noise_float(wp.mul(0.45)).mul(0.08);
      const stoneDark = vec3(0.20, 0.19, 0.23);
      const stoneWarm = vec3(0.48, 0.40, 0.34);
      const stoneCol = mix(stoneDark, stoneWarm, strata.mul(0.76).add(0.14).add(micro));

      const mossCol = mix(vec3(0.13, 0.34, 0.15), vec3(0.29, 0.56, 0.22), mx_noise_float(wp.mul(0.35)).mul(0.5).add(0.5));
      const mossMask = smoothstep(0.50, 0.78, nUp);
      const underAO = smoothstep(-32.0, 4.0, p.y);
      const col = mix(stoneCol, mossCol, mossMask).mul(mix(0.46, 1.05, underAO));
      return applyAerialColor(col);
    })();
    this.rockMat.emissiveNode = Fn(() => applyAerialEmissive())();

    // 2. Cúpula de césped exuberante con neblina aérea
    this.grassMat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.88,
      metalness: 0.0
    });
    this.grassMat.colorNode = Fn(() => {
      const wp = positionWorld;
      const patch = mx_noise_float(wp.mul(0.16)).mul(0.5).add(0.5);
      const detail = mx_noise_float(wp.mul(0.55)).mul(0.10);
      const col = mix(vec3(0.14, 0.40, 0.15), vec3(0.38, 0.65, 0.23), clamp(patch.add(detail), 0.0, 1.0));
      return applyAerialColor(col);
    })();
    this.grassMat.emissiveNode = Fn(() => applyAerialEmissive())();

    // 3. Corteza estilizada con neblina aérea
    this.barkMat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.94
    });
    this.barkMat.colorNode = Fn(() => {
      const ridge = mx_noise_float(positionWorld.mul(0.65)).mul(0.08);
      return applyAerialColor(vec3(0.24, 0.15, 0.10).add(ridge));
    })();
    this.barkMat.emissiveNode = Fn(() => applyAerialEmissive())();

    // 4. Follaje mecido por viento con gradiente cenital iluminado y neblina aérea
    const makeFoliageMat = (colShadow, colLit) => {
      const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.82 });
      m.positionNode = Fn(() => {
        const p = positionLocal;
        const sway = sin(time.mul(1.8).add(positionWorld.x.mul(0.18)).add(positionWorld.z.mul(0.16))).mul(0.22).mul(this.uWindStrength);
        const hMask = smoothstep(-0.8, 1.8, p.y);
        return vec3(p.x.add(sway.mul(hMask)), p.y, p.z.add(sway.mul(0.45).mul(hMask)));
      })();
      m.colorNode = Fn(() => {
        const d = mx_noise_float(positionWorld.mul(0.52)).mul(0.5).add(0.5);
        const sunTop = clamp(normalizeSafe(normalWorld).y.mul(0.55).add(0.45), 0.0, 1.0);
        const col = mix(colShadow, colLit, clamp(d.mul(0.52).add(sunTop.mul(0.56)), 0.0, 1.0));
        return applyAerialColor(col);
      })();
      m.emissiveNode = Fn(() => applyAerialEmissive())();
      return m;
    };
    this.foliageEmeraldMat = makeFoliageMat(vec3(0.08, 0.28, 0.13), vec3(0.32, 0.64, 0.22));
    this.foliageGoldMat = makeFoliageMat(vec3(0.48, 0.20, 0.06), vec3(0.96, 0.62, 0.18));

    // 5. Cristal celestial luminoso con brillo Fresnel y núcleo cian
    this.crystalMat = new THREE.MeshPhysicalNodeMaterial({
      color: 0x5ae0ee,
      roughness: 0.10,
      metalness: 0.16,
      clearcoat: 1.0
    });
    this.crystalMat.emissiveNode = Fn(() => {
      const N = normalize(normalWorld);
      const V = normalize(positionViewDirection);
      const rim = pow(float(1.0).sub(clamp(dot(N, V).abs(), 0.0, 1.0)), 2.2);
      const core = vec3(0.18, 0.72, 0.88).mul(0.95);
      return core.add(vec3(0.55, 0.96, 1.0).mul(rim.mul(1.8)));
    })();

    // 6. Cascada translúcida animada + poza de manantial y neblina en la caída
    this.waterfallMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    this.waterfallMat.colorNode = Fn(() => {
      const u = uv().x;
      const v = uv().y;
      const stream = sin(v.mul(24.0).add(time.mul(5.8))).mul(0.5).add(0.5);
      const foam = smoothstep(0.32, 0.85, mx_noise_float(vec3(u.mul(7.0), v.mul(14.0).add(time.mul(4.0)), 0.5)).mul(0.5).add(0.5));
      const edgeFade = smoothstep(0.0, 0.22, u).mul(smoothstep(1.0, 0.78, u));
      const botFade = smoothstep(0.0, 0.28, v).mul(smoothstep(1.0, 0.90, v));
      const col = mix(vec3(0.42, 0.78, 0.94), this.uWaterTint.mul(1.16), foam.mul(0.65).add(stream.mul(0.35)));
      const alpha = edgeFade.mul(botFade).mul(foam.mul(0.48).add(0.34));
      return vec4(col, alpha);
    })();

    this.mistSprayMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    this.mistSprayMat.colorNode = Fn(() => {
      const c = uv().sub(0.5).mul(2.0);
      const d = length(c);
      const pulse = sin(time.mul(2.2).add(positionWorld.x.mul(0.3))).mul(0.12).add(0.88);
      const soft = pow(smoothstep(1.0, 0.08, d), 2.0).mul(pulse);
      return vec4(this.uWaterTint.mul(1.08), soft.mul(0.34));
    })();
  }

  _buildSingleIsland(idx) {
    const seed = idx * 7.3 + 2.1;
    const radius = 15 + pseudoRand(seed) * 11;
    const depth = radius * (1.25 + pseudoRand(seed + 1.4) * 0.45);
    const hasWaterfall = idx % 2 === 0;
    const hasGoldTree = idx % 3 === 1;
    const hasArch = idx % 2 === 1;

    const root = new THREE.Group();

    // Roca acantilada principal + sub-rocas fusionadas debajo para silueta antigua
    const cliff = new THREE.Mesh(buildCliffGeometry(radius, depth, seed), this.rockMat);
    cliff.receiveShadow = true;
    cliff.castShadow = false;
    root.add(cliff);

    const cragCount = 2 + (idx % 2);
    for (let c = 0; c < cragCount; c++) {
      const ca = (c / cragCount) * Math.PI * 2 + seed * 0.8;
      const cr = radius * (0.28 + pseudoRand(seed + c * 3.7) * 0.18);
      const crag = new THREE.Mesh(new THREE.IcosahedronGeometry(cr, 1), this.rockMat);
      crag.scale.set(0.85, 1.55 + pseudoRand(seed + c) * 0.55, 0.78);
      crag.position.set(
        Math.cos(ca) * radius * 0.48,
        -depth * (0.34 + c * 0.12),
        Math.sin(ca) * radius * 0.48
      );
      root.add(crag);
    }

    // Cúpula orgánica de césped con borde colgante
    const cap = new THREE.Mesh(buildGrassCapGeometry(radius, seed), this.grassMat);
    cap.position.y = 0.0;
    cap.receiveShadow = true;
    root.add(cap);

    // Peñascos musgosos sobre la meseta
    for (let b = 0; b < 3; b++) {
      const ba = seed + b * 2.15;
      const bd = radius * (0.34 + pseudoRand(seed + b * 5.2) * 0.36);
      const br = 1.4 + pseudoRand(seed + b * 2.9) * 1.6;
      const boulder = new THREE.Mesh(new THREE.IcosahedronGeometry(br, 1), this.rockMat);
      boulder.scale.set(1.25, 0.62, 0.95);
      boulder.position.set(Math.cos(ba) * bd, 1.1, Math.sin(ba) * bd);
      boulder.rotation.y = ba;
      root.add(boulder);
    }

    // Árboles estilizados retorcidos con ramas bifurcadas y 5 grupos asimétricos
    const treeCount = 2 + (idx % 3);
    for (let t = 0; t < treeCount; t++) {
      const ang = (t / treeCount) * Math.PI * 2 + seed;
      const dist = radius * (0.28 + pseudoRand(seed + t * 2.1) * 0.40);
      const tx = Math.cos(ang) * dist;
      const tz = Math.sin(ang) * dist;
      const h = 7.8 + pseudoRand(seed + t * 3.3) * 5.2;

      const treeGroup = new THREE.Group();
      treeGroup.position.set(tx, 1.2, tz);

      const trunkTop = new THREE.Vector3(Math.cos(ang) * 1.5, h, Math.sin(ang) * 1.15);
      const trunkCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(Math.cos(ang) * 0.9, h * 0.48, Math.sin(ang) * 0.85),
        trunkTop
      ]);
      treeGroup.add(new THREE.Mesh(new THREE.TubeGeometry(trunkCurve, 9, 0.60, 6, false), this.barkMat));

      // Ramas bifurcadas
      const branchCount = 1 + (t % 2);
      for (let br = 0; br < branchCount; br++) {
        const bAng = ang + (br === 0 ? 1.1 : -1.2);
        const startPt = new THREE.Vector3(Math.cos(ang) * 0.9, h * (0.52 + br * 0.14), Math.sin(ang) * 0.8);
        const endPt = new THREE.Vector3(
          startPt.x + Math.cos(bAng) * (2.6 + br * 0.8),
          h * (0.82 + br * 0.08),
          startPt.z + Math.sin(bAng) * (2.4 + br * 0.7)
        );
        const bCurve = new THREE.CatmullRomCurve3([startPt, startPt.clone().lerp(endPt, 0.5).add(new THREE.Vector3(0, 0.5, 0)), endPt]);
        treeGroup.add(new THREE.Mesh(new THREE.TubeGeometry(bCurve, 6, 0.28, 5, false), this.barkMat));
      }

      const crownMat = hasGoldTree && t === 0 ? this.foliageGoldMat : this.foliageEmeraldMat;
      const clusterOffsets = [
        [0.0, 1.4, 0.0, 3.8, 0.68],
        [2.2, 0.1, 1.5, 2.7, 0.72],
        [-2.0, -0.2, 1.7, 2.6, 0.74],
        [1.4, -0.4, -2.1, 2.4, 0.70],
        [-1.3, 0.7, -1.6, 2.9, 0.66]
      ];
      for (let p = 0; p < clusterOffsets.length; p++) {
        const [ox, oy, oz, rad, sy] = clusterOffsets[p];
        const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(rad, 1), crownMat);
        puff.scale.set(1.22, sy, 1.10);
        puff.position.set(trunkTop.x + ox * 0.85, trunkTop.y + oy, trunkTop.z + oz * 0.85);
        puff.rotation.y = seed + p * 1.1;
        treeGroup.add(puff);
      }
      root.add(treeGroup);
    }

    // Lianas colgantes desde el borde
    for (let v = 0; v < 6; v++) {
      const a = (v / 6) * Math.PI * 2 + seed * 0.5;
      const vLen = 5.5 + pseudoRand(seed + v * 4.2) * 8.5;
      const vine = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.05, vLen, 5), this.foliageEmeraldMat);
      vine.position.set(Math.cos(a) * radius * 0.96, -vLen * 0.48, Math.sin(a) * radius * 0.96);
      root.add(vine);
    }

    // Arco de ruinas antiguas con pilares rotos o cristal celestial facetado
    if (hasArch) {
      const arch = new THREE.Mesh(new THREE.TorusGeometry(4.8, 0.88, 8, 20, Math.PI), this.rockMat);
      arch.position.set(0, 1.4, 0);
      arch.rotation.y = seed;
      root.add(arch);

      for (let st = 0; st < 3; st++) {
        const sa = seed + st * 2.1 + 0.6;
        const sh = 2.4 + pseudoRand(seed + st * 4.1) * 3.0;
        const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.72, sh, 6), this.rockMat);
        pillar.position.set(Math.cos(sa) * 6.8, 1.0 + sh * 0.42, Math.sin(sa) * 6.8);
        pillar.rotation.z = (pseudoRand(seed + st) - 0.5) * 0.16;
        root.add(pillar);
      }
    } else {
      const shard = new THREE.Mesh(new THREE.OctahedronGeometry(2.4, 0), this.crystalMat);
      shard.scale.set(0.68, 2.3, 0.68);
      shard.position.set(0, 5.8, 0);
      root.add(shard);

      // Cristales satélite secundarios alrededor del obelisco
      for (let sc = 0; sc < 2; sc++) {
        const mini = new THREE.Mesh(new THREE.OctahedronGeometry(1.1, 0), this.crystalMat);
        mini.scale.set(0.58, 1.9, 0.58);
        mini.position.set((sc === 0 ? 1 : -1) * 2.5, 3.2, sc * 1.1 - 0.5);
        mini.rotation.z = (sc === 0 ? -0.28 : 0.25);
        root.add(mini);
      }
    }

    // Poza de manantial + cascada celestial animada + neblina en labio y base
    if (hasWaterfall) {
      const pool = new THREE.Mesh(new THREE.CircleGeometry(3.8, 16), this.waterfallMat);
      pool.rotation.x = -Math.PI / 2;
      pool.position.set(0, 1.45, radius * 0.78);
      root.add(pool);

      const fallGeo = new THREE.PlaneGeometry(4.4, depth * 1.15, 1, 10);
      const fp = fallGeo.attributes.position;
      for (let i = 0; i < fp.count; i++) {
        const y = fp.getY(i);
        const topFrac = (y + depth * 0.575) / (depth * 1.15);
        fp.setZ(i, Math.pow(topFrac, 2.0) * 1.9);
      }
      fallGeo.computeVertexNormals();
      const fall = new THREE.Mesh(fallGeo, this.waterfallMat);
      fall.position.set(0, -depth * 0.50, radius * 0.96);
      root.add(fall);

      const lipMist = new THREE.Mesh(new THREE.PlaneGeometry(8.5, 6.2), this.mistSprayMat);
      lipMist.position.set(0, 0.4, radius * 1.02);
      root.add(lipMist);

      const baseMist = new THREE.Mesh(new THREE.PlaneGeometry(14.0, 9.5), this.mistSprayMat);
      baseMist.position.set(0, -depth * 0.94, radius * 0.96);
      root.add(baseMist);
    }

    // Rocas satélite orbitando suavemente
    const satellites = [];
    const satCount = 2 + (idx % 3);
    for (let s = 0; s < satCount; s++) {
      const satR = 1.6 + pseudoRand(seed + s * 6.1) * 2.1;
      const satMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(satR, 1), this.rockMat);
      satMesh.scale.set(1.1, 0.82, 0.95);
      const orbitR = radius * (1.20 + s * 0.24);
      const orbitY = -4 - s * 4.5;
      const orbitPhase = (s / satCount) * Math.PI * 2 + seed;
      satMesh.position.set(Math.cos(orbitPhase) * orbitR, orbitY, Math.sin(orbitPhase) * orbitR);
      root.add(satMesh);
      satellites.push({ mesh: satMesh, orbitR, orbitY, orbitPhase, speed: 0.14 + s * 0.04 });
    }

    return {
      root,
      radius,
      depth,
      baseY: 0,
      bobPhase: seed,
      satellites
    };
  }

  _spawnIslands() {
    const initialCoords = [
      [-94, 22, -196],  // Hero visible y despejada en la vista inicial (izquierda media)
      [118, 28, -268],  // Segunda isla en el horizonte derecho
      [-155, -8, -420],
      [62, 42, -520],
      [210, 12, -160],
      [-210, 32, -85]
    ];

    for (let i = 0; i < initialCoords.length; i++) {
      const isl = this._buildSingleIsland(i);
      const [ix, iy, iz] = initialCoords[i];
      isl.root.position.set(ix, iy, iz);
      isl.baseY = iy;
      this.group.add(isl.root);
      this.islands.push(isl);
    }
  }

  applyPreset(presetKey) {
    const p = PRESETS[presetKey] || PRESETS.golden;
    this.uFogTint.value.setHex(p.fogColor);
    this.uWaterTint.value.setHex(p.cloudLit);
  }

  /**
   * Suavemente desvía la trayectoria si el jugador se acerca demasiado al núcleo sólido de una isla.
   */
  applyAvoidance(playerPos, velocity) {
    if (!PARAMS.floatingIslands) return;
    for (let i = 0; i < this.islands.length; i++) {
      const isl = this.islands[i];
      const ip = isl.root.position;
      const dx = playerPos.x - ip.x;
      const dy = playerPos.y - (ip.y - isl.depth * 0.2);
      const dz = playerPos.z - ip.z;
      const avoidR = isl.radius + 9.0;
      const distXZ = Math.sqrt(dx * dx + dz * dz);
      if (distXZ < avoidR && Math.abs(dy) < isl.depth * 0.72 + 8.0) {
        const push = (avoidR - distXZ) / avoidR;
        const inv = 1.0 / Math.max(0.1, distXZ);
        velocity.x += dx * inv * push * 22.0;
        velocity.z += dz * inv * push * 22.0;
        if (playerPos.y > ip.y - 2.0) velocity.y += push * 10.0;
      }
    }
  }

  getNearestIslandDist(playerPos) {
    if (!PARAMS.floatingIslands) return 9999;
    let best = 9999;
    for (let i = 0; i < this.islands.length; i++) {
      const d = playerPos.distanceTo(this.islands[i].root.position) - this.islands[i].radius;
      if (d < best) best = d;
    }
    return best;
  }

  update(elapsed, playerPos, playerForward) {
    this.group.visible = PARAMS.floatingIslands;
    if (!PARAMS.floatingIslands) return;

    const recycleDist = 560;
    for (let i = 0; i < this.islands.length; i++) {
      const isl = this.islands[i];
      isl.root.position.y = isl.baseY + Math.sin(elapsed * 0.42 + isl.bobPhase) * 1.8;

      for (let s = 0; s < isl.satellites.length; s++) {
        const sat = isl.satellites[s];
        const a = sat.orbitPhase + elapsed * sat.speed;
        sat.mesh.position.x = Math.cos(a) * sat.orbitR;
        sat.mesh.position.z = Math.sin(a) * sat.orbitR;
        sat.mesh.position.y = sat.orbitY + Math.sin(elapsed * 1.2 + s) * 0.9;
        sat.mesh.rotation.y = elapsed * 0.15 + s;
      }

      const dx = isl.root.position.x - playerPos.x;
      const dz = isl.root.position.z - playerPos.z;
      if (dx * dx + dz * dz > recycleDist * recycleDist) {
        const perpX = -playerForward.z;
        const perpZ = playerForward.x;
        const side = (i % 2 === 0 ? -1 : 1) * (80 + pseudoRand(elapsed + i) * 160);
        const ahead = 290 + (i % 3) * 85;
        isl.root.position.x = playerPos.x + playerForward.x * ahead + perpX * side;
        isl.root.position.z = playerPos.z + playerForward.z * ahead + perpZ * side;
        isl.baseY = THREE.MathUtils.clamp(playerPos.y + Math.sin(i * 3.1 + elapsed * 0.1) * 32, -12, 95);
        isl.root.position.y = isl.baseY;
      }
    }
  }
}

function normalizeSafe(v) {
  return v.normalize();
}
