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
    Math.sin(angle * 5.0 + seed) * 0.16 +
    Math.cos(angle * 3.0 - seed * 1.7) * 0.14 +
    Math.sin(angle * 9.0 + seed * 2.3) * 0.06
  );
}

/**
 * Construye una masa rocosa flotante esculpida con terrazas estratificadas,
 * contrafuertes inferiores afilados y aguja invertida estilizada.
 */
function buildCliffGeometry(radius, depth, seed) {
  const geo = new THREE.CylinderGeometry(radius, radius * 0.08, depth, 32, 18, false);
  geo.translate(0, -depth * 0.5, 0);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const t = Math.max(0, Math.min(1, -y / depth)); // 0 cima -> 1 punta inferior
    const angle = Math.atan2(z, x);

    const contour = cliffTopContour(angle, seed);
    // Terrazas rocosas escalonadas (se funden suavemente a 0 en el borde superior t=0 para evitar aristas atravesando el césped)
    const rimBlend = Math.min(1, t * 4.5);
    const strataWave = (Math.sin(t * 22.0 + seed * 0.7) * 0.06 + Math.sin(t * 10.0 - seed * 0.5) * 0.085) * rimBlend;
    const terraced = Math.floor(t * 5.0 + Math.sin(angle * 3.0 + seed) * 0.35) * 0.022 * rimBlend;
    const buttress = Math.pow(Math.max(0, Math.cos(angle * 4.0 + seed * 1.3)), 2.2) * (0.18 * (1.0 - t * 0.6)) * rimBlend;
    const crag = Math.sin(angle * 11.0 + t * 15.0 + seed * 2.1) * (0.04 + 0.05 * Math.min(1, t * 3.0)) * rimBlend;
    const lipFlare = Math.exp(-Math.pow((t - 0.14) / 0.075, 2)) * 0.05 * rimBlend;

    // Silueta con hombros anchos y base dramática afilada
    const taper = t < 0.06 ? 0.92 : (1.0 - Math.pow(t, 1.32) * 0.34);
    const radialScale = Math.max(
      0.16,
      (contour + strataWave * (1.0 - t * 0.4) + terraced + buttress + crag + lipFlare) * taper
    );
    x *= radialScale;
    z *= radialScale;

    if (y > -0.25) {
      y += Math.sin(x * 0.18 + seed) * Math.cos(z * 0.18 - seed) * 0.28;
    } else if (t > 0.88) {
      y -= (0.8 + pseudoRand(seed + i * 0.7) * 2.6) * 2.2;
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Calcula la altura exacta de la pradera en coordenadas locales (x, z) para asentar
 * árboles, rocas, flores, ruinas, cristales y poza sobre la superficie real sin enterrarlos.
 */
function grassSurfaceY(radius, x, z, seed) {
  const capR = radius * 1.12;
  const distFrac = Math.min(1, Math.hypot(x, z) / capR);
  const sphereY = Math.sqrt(Math.max(0, 1.0 - distFrac * distFrac)) * capR * 0.16;
  const mound = Math.exp(-Math.pow(distFrac / 0.56, 2)) * 0.85;
  const micro = Math.sin(x * 0.16 + seed) * Math.cos(z * 0.16 - seed) * 0.32;
  return sphereY + mound + micro;
}

/**
 * Construye una cúpula de césped multicapa sellada exactamente al contorno del acantilado
 * con borde grueso redondeado que abraza la piedra sin dejar salir puntas angulosas.
 */
function buildGrassCapGeometry(radius, seed) {
  const capR = radius * 1.12;
  const geo = new THREE.SphereGeometry(capR, 36, 16, 0, Math.PI * 2, 0, Math.PI * 0.56);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const angle = Math.atan2(z, x);
    const distFrac = Math.min(1, Math.hypot(x, z) / capR);
    const contour = cliffTopContour(angle, seed);

    const radialMatch = THREE.MathUtils.lerp(1.0, contour, Math.pow(distFrac, 0.78));
    x *= radialMatch;
    z *= radialMatch;
    y *= 0.16;

    const rimWave = Math.sin(angle * 7.0 + seed) * 0.42 + Math.cos(angle * 4.0 - seed * 1.4) * 0.32;
    if (distFrac > 0.68) {
      const overhang = (distFrac - 0.68) / 0.32;
      y -= Math.pow(overhang, 1.25) * (3.2 + Math.max(0, rimWave) * 1.15);
    } else {
      const mound = Math.exp(-Math.pow(distFrac / 0.56, 2)) * 0.85;
      y += mound + Math.sin(x * 0.16 + seed) * Math.cos(z * 0.16 - seed) * 0.32;
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Islas flotantes estilizadas-realistas tipo santuario celeste:
 * - Acantilados estratificados con terrazas, contrafuertes y agujas inferiores esculpidas
 * - Cúpula de césped con colina central, borde musgoso colgante, arbustos, flores y piedras guía
 * - Variedad botánica: árboles retorcidos de copa en capas + cipreses estilizados + raíces/lianas colgantes
 * - Ruinas talladas (arco monumental con clave, columnas y faroles cálidos) o santuario de cristal levitante
 * - Poza de manantial esculpida, cascada animada con espuma y neblina en el labio y caída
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
    this._buildSharedGeometries();
    this._spawnIslands();
  }

  _buildSharedGeometries() {
    this._geoIco1 = new THREE.IcosahedronGeometry(1, 1);
    this._geoIco0 = new THREE.IcosahedronGeometry(1, 0);
    this._geoDodeca1 = new THREE.DodecahedronGeometry(1, 1);
    this._geoOcta0 = new THREE.OctahedronGeometry(1, 0);
    this._geoCyl6 = new THREE.CylinderGeometry(1, 1, 1, 6);
    this._geoCyl7 = new THREE.CylinderGeometry(1, 1, 1, 7);
    this._geoCone7 = new THREE.ConeGeometry(1, 1, 7);
    this._geoPlane1 = new THREE.PlaneGeometry(1, 1);
    this._geoBox1 = new THREE.BoxGeometry(1, 1, 1);
    this._geoPoolRim = new THREE.TorusGeometry(4.2, 0.55, 7, 18);
    this._geoPoolDisc = new THREE.CircleGeometry(4.1, 18);
    this._geoArch = new THREE.TorusGeometry(4.8, 0.84, 8, 22, Math.PI);
    this._geoHaloRing = new THREE.TorusGeometry(4.2, 0.28, 7, 24);
    this._geoDais = new THREE.CylinderGeometry(4.8, 5.8, 1.35, 10);
    this._geoTrunkFlare = new THREE.CylinderGeometry(0.65, 1.25, 2.0, 7);
    this._geoShardHex = new THREE.CylinderGeometry(0.05, 1.85, 5.4, 6);
  }

  _buildSharedMaterials() {
    const getAerialFactor = () =>
      float(1.0)
        .sub(exp(length(positionWorld.sub(cameraPosition)).mul(-0.0014)))
        .clamp(0.0, 0.72);

    const applyAerialColor = (albedo) => {
      const af = getAerialFactor();
      return mix(albedo, this.uFogTint.mul(0.58), af.mul(0.42));
    };

    const applyAerialEmissive = () => this.uFogTint.mul(getAerialFactor().mul(0.32));

    // 1. Roca caliza estratificada con vetas minerales, musgo esmeralda superior y AO profundo
    this.rockMat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.90,
      metalness: 0.03
    });
    this.rockMat.colorNode = Fn(() => {
      const p = positionLocal;
      const wp = positionWorld;
      const nUp = clamp(normalizeSafe(normalWorld).y, 0.0, 1.0);
      const strata = sin(wp.y.mul(0.68).add(mx_noise_float(wp.mul(0.14)).mul(3.1))).mul(0.5).add(0.5);
      const band = smoothstep(0.28, 0.74, sin(wp.y.mul(1.65).add(mx_noise_float(wp.mul(0.22)).mul(1.8))).mul(0.5).add(0.5));
      const micro = mx_noise_float(wp.mul(0.50)).mul(0.09);

      const slateDark = vec3(0.17, 0.17, 0.23);
      const limestoneWarm = vec3(0.54, 0.44, 0.36);
      const ochreBand = vec3(0.62, 0.48, 0.35);

      const stoneCol = mix(slateDark, limestoneWarm, strata.mul(0.75).add(0.15).add(micro)).toVar();
      stoneCol.assign(mix(stoneCol, ochreBand, band.mul(0.28)));

      const mossCol = mix(vec3(0.11, 0.33, 0.14), vec3(0.30, 0.60, 0.22), mx_noise_float(wp.mul(0.36)).mul(0.5).add(0.5));
      const mossMask = smoothstep(0.46, 0.76, nUp);
      const underAO = smoothstep(-34.0, 4.0, p.y);
      return applyAerialColor(mix(stoneCol, mossCol, mossMask).mul(mix(0.42, 1.06, underAO)));
    })();
    this.rockMat.emissiveNode = Fn(() => applyAerialEmissive())();

    // 2. Piedra tallada antigua para ruinas, escalones y altares
    this.carvedStoneMat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.76,
      metalness: 0.05
    });
    this.carvedStoneMat.colorNode = Fn(() => {
      const wp = positionWorld;
      const speck = mx_noise_float(wp.mul(0.85)).mul(0.10);
      const mossTop = smoothstep(0.55, 0.85, clamp(normalizeSafe(normalWorld).y, 0.0, 1.0));
      const stone = vec3(0.58, 0.56, 0.52).add(speck);
      return applyAerialColor(mix(stone, vec3(0.24, 0.46, 0.21), mossTop.mul(0.62)));
    })();
    this.carvedStoneMat.emissiveNode = Fn(() => applyAerialEmissive())();

    // 3. Cúpula de césped vibrante con claros soleados y sombras suaves
    this.grassMat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.86,
      metalness: 0.0
    });
    this.grassMat.colorNode = Fn(() => {
      const wp = positionWorld;
      const patch = mx_noise_float(wp.mul(0.15)).mul(0.5).add(0.5);
      const detail = mx_noise_float(wp.mul(0.62)).mul(0.12);
      const meadowShadow = vec3(0.11, 0.36, 0.14);
      const meadowLit = vec3(0.42, 0.70, 0.24);
      return applyAerialColor(mix(meadowShadow, meadowLit, clamp(patch.add(detail), 0.0, 1.0)));
    })();
    this.grassMat.emissiveNode = Fn(() => applyAerialEmissive())();

    // 4. Corteza estilizada y raíces colgantes
    this.barkMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.94 });
    this.barkMat.colorNode = Fn(() => {
      const ridge = mx_noise_float(positionWorld.mul(0.68)).mul(0.08);
      return applyAerialColor(vec3(0.26, 0.15, 0.10).add(ridge));
    })();
    this.barkMat.emissiveNode = Fn(() => applyAerialEmissive())();

    // 5. Follaje multicapa mecido por el viento con borde cenital luminoso
    const makeFoliageMat = (colShadow, colLit, sheenCol = 0x5ea63e) => {
      const m = new THREE.MeshPhysicalNodeMaterial({
        roughness: 0.78,
        sheen: 0.35,
        sheenColor: sheenCol
      });
      m.positionNode = Fn(() => {
        const p = positionLocal;
        const sway = sin(time.mul(1.9).add(positionWorld.x.mul(0.20)).add(positionWorld.z.mul(0.17))).mul(0.24).mul(this.uWindStrength);
        const hMask = smoothstep(-0.8, 2.0, p.y);
        return vec3(p.x.add(sway.mul(hMask)), p.y, p.z.add(sway.mul(0.45).mul(hMask)));
      })();
      m.colorNode = Fn(() => {
        const d = mx_noise_float(positionWorld.mul(0.55)).mul(0.5).add(0.5);
        const sunTop = clamp(normalizeSafe(normalWorld).y.mul(0.58).add(0.44), 0.0, 1.0);
        const col = mix(colShadow, colLit, clamp(d.mul(0.48).add(sunTop.mul(0.60)), 0.0, 1.0));
        return applyAerialColor(col);
      })();
      m.emissiveNode = Fn(() => applyAerialEmissive())();
      return m;
    };
    this.foliageEmeraldMat = makeFoliageMat(vec3(0.07, 0.27, 0.14), vec3(0.34, 0.68, 0.22), 0x74c24a);
    this.foliagePineMat = makeFoliageMat(vec3(0.05, 0.20, 0.16), vec3(0.19, 0.46, 0.30), 0x4ca87a);
    this.foliageGoldMat = makeFoliageMat(vec3(0.50, 0.20, 0.07), vec3(0.98, 0.66, 0.19), 0xffb84d);
    this.foliageBlossomMat = makeFoliageMat(vec3(0.52, 0.20, 0.34), vec3(0.96, 0.64, 0.74), 0xffb5cf);

    // 6. Cristal celestial luminoso amatista/cian con brillo Fresnel
    this.crystalMat = new THREE.MeshPhysicalNodeMaterial({
      color: 0x6ce8f5,
      roughness: 0.08,
      metalness: 0.16,
      clearcoat: 1.0
    });
    this.crystalMat.emissiveNode = Fn(() => {
      const N = normalize(normalWorld);
      const V = normalize(positionViewDirection);
      const rim = pow(float(1.0).sub(clamp(dot(N, V).abs(), 0.0, 1.0)), 2.2);
      const pulse = sin(time.mul(2.1).add(positionWorld.x.mul(0.15))).mul(0.16).add(0.92);
      const core = vec3(0.20, 0.76, 0.94).mul(pulse);
      return core.add(vec3(0.62, 0.97, 1.0).mul(rim.mul(1.9)));
    })();

    // Faroles cálidos de santuario
    this.lanternMat = new THREE.MeshBasicNodeMaterial({
      color: new THREE.Color(0xffcf70).multiplyScalar(1.95)
    });

    // Flores estilizadas doradas y lavanda
    this.flowerGoldMat = new THREE.MeshBasicNodeMaterial({ color: 0xffe07d });
    this.flowerVioletMat = new THREE.MeshBasicNodeMaterial({ color: 0xc89eff });

    // 7. Cascada translúcida animada con estelas de espuma y borde difuminado
    this.waterfallMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    this.waterfallMat.colorNode = Fn(() => {
      const u = uv().x;
      const v = uv().y;
      const stream = sin(v.mul(28.0).add(time.mul(6.2))).mul(0.5).add(0.5);
      const foam = smoothstep(0.28, 0.84, mx_noise_float(vec3(u.mul(8.0), v.mul(16.0).add(time.mul(4.5)), 0.5)).mul(0.5).add(0.5));
      const lipFoam = smoothstep(0.84, 0.99, v).mul(0.85);
      const edgeFade = smoothstep(0.0, 0.20, u).mul(smoothstep(1.0, 0.80, u));
      const botFade = smoothstep(0.0, 0.30, v).mul(smoothstep(1.0, 0.92, v));
      const col = mix(vec3(0.36, 0.78, 0.95), this.uWaterTint.mul(1.18), clamp(foam.mul(0.62).add(stream.mul(0.30)).add(lipFoam), 0.0, 1.0));
      const alpha = edgeFade.mul(botFade).mul(clamp(foam.mul(0.52).add(0.34).add(lipFoam.mul(0.35)), 0.0, 0.95));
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
      const pulse = sin(time.mul(2.1).add(positionWorld.x.mul(0.3))).mul(0.14).add(0.86);
      const soft = pow(smoothstep(1.0, 0.08, d), 2.0).mul(pulse);
      return vec4(this.uWaterTint.mul(1.08), soft.mul(0.38));
    })();
  }

  _buildStylizedTree(seed, h, crownMat) {
    const g = new THREE.Group();
    const leanX = (pseudoRand(seed + 0.4) - 0.5) * 1.4;
    const leanZ = (pseudoRand(seed + 0.8) - 0.5) * 1.4;
    const trunkTop = new THREE.Vector3(leanX * 1.4, h, leanZ * 1.4);

    // Tronco esculpido con base ensanchada (raíces de apoyo) y curvatura natural
    const baseFlare = new THREE.Mesh(this._geoTrunkFlare, this.barkMat);
    baseFlare.position.y = 0.7;
    g.add(baseFlare);

    const trunkCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.2, 0),
      new THREE.Vector3(leanX * 0.7, h * 0.48, leanZ * 0.65),
      trunkTop
    ]);
    g.add(new THREE.Mesh(new THREE.TubeGeometry(trunkCurve, 10, 0.58, 7, false), this.barkMat));

    // Ramas bifurcadas con pequeños mechones de follaje propios
    const branches = 2 + (Math.floor(pseudoRand(seed + 1.5) * 2));
    for (let br = 0; br < branches; br++) {
      const bAng = seed + br * ((Math.PI * 2) / branches) + 0.5;
      const startPt = new THREE.Vector3(leanX * 0.7, h * (0.48 + br * 0.12), leanZ * 0.65);
      const endPt = new THREE.Vector3(
        startPt.x + Math.cos(bAng) * (2.9 + br * 0.7),
        h * (0.80 + br * 0.08),
        startPt.z + Math.sin(bAng) * (2.7 + br * 0.7)
      );
      const bCurve = new THREE.CatmullRomCurve3([
        startPt,
        startPt.clone().lerp(endPt, 0.5).add(new THREE.Vector3(0, 0.65, 0)),
        endPt
      ]);
      g.add(new THREE.Mesh(new THREE.TubeGeometry(bCurve, 6, 0.28, 6, false), this.barkMat));

      const subR = 2.35 + (br % 2) * 0.55;
      const subPuff = new THREE.Mesh(this._geoIco1, crownMat);
      subPuff.scale.set(subR * 1.28, subR * 0.62, subR * 1.15);
      subPuff.position.copy(endPt).add(new THREE.Vector3(0, 0.85, 0));
      subPuff.rotation.y = bAng;
      g.add(subPuff);
    }

    // Copa principal estratificada (3 pisos suaves estilo Ghibli)
    const canopyTiers = [
      [0.0, 0.4, 0.0, 3.85, 0.56],
      [1.8, 1.35, 1.1, 2.95, 0.58],
      [-1.7, 1.2, -1.0, 2.85, 0.56],
      [0.2, 2.35, -0.2, 2.55, 0.60]
    ];
    for (let p = 0; p < canopyTiers.length; p++) {
      const [ox, oy, oz, rad, sy] = canopyTiers[p];
      const puff = new THREE.Mesh(this._geoIco1, crownMat);
      puff.scale.set(rad * 1.28, rad * sy, rad * 1.18);
      puff.position.set(trunkTop.x + ox, trunkTop.y + oy, trunkTop.z + oz);
      puff.rotation.y = seed + p * 1.4;
      g.add(puff);
    }
    return g;
  }

  _buildPineTree(h) {
    const g = new THREE.Group();
    const trunk = new THREE.Mesh(this._geoCyl6, this.barkMat);
    trunk.scale.set(0.42, h * 0.48, 0.42);
    trunk.position.y = h * 0.24;
    g.add(trunk);

    const tiers = 5;
    for (let i = 0; i < tiers; i++) {
      const f = i / (tiers - 1);
      const rad = THREE.MathUtils.lerp(3.2, 1.05, f);
      const ch = THREE.MathUtils.lerp(3.6, 2.3, f);
      const cone = new THREE.Mesh(this._geoCone7, this.foliagePineMat);
      cone.scale.set(rad, ch, rad);
      cone.position.y = h * 0.28 + i * (h * 0.145);
      cone.rotation.y = i * 0.45;
      g.add(cone);
    }
    return g;
  }

  _buildSingleIsland(idx) {
    const seed = idx * 7.3 + 2.1;
    const radius = 16 + pseudoRand(seed) * 11;
    const depth = radius * (1.32 + pseudoRand(seed + 1.4) * 0.42);
    const hasWaterfall = idx % 2 === 0;
    const treePalette = idx % 3 === 1 ? this.foliageGoldMat : idx % 3 === 2 ? this.foliageBlossomMat : this.foliageEmeraldMat;
    const hasArch = idx % 2 === 1;

    const root = new THREE.Group();

    // Acantilado esculpido estratificado + contrafuertes rocosos integrados en la silueta cónica
    const cliff = new THREE.Mesh(buildCliffGeometry(radius, depth, seed), this.rockMat);
    cliff.receiveShadow = true;
    cliff.castShadow = false;
    root.add(cliff);

    const cragCount = 4;
    for (let c = 0; c < cragCount; c++) {
      const ca = (c / cragCount) * Math.PI * 2 + seed * 0.8;
      const cr = radius * (0.20 + pseudoRand(seed + c * 3.7) * 0.12);
      const ch = depth * (0.42 + pseudoRand(seed + c) * 0.18);
      const crag = new THREE.Mesh(this._geoCone7, this.rockMat);
      crag.scale.set(cr, ch, cr);
      crag.rotation.x = Math.PI;
      crag.position.set(
        Math.cos(ca) * radius * (0.28 + pseudoRand(seed + c * 1.9) * 0.14),
        -depth * (0.36 + (c % 2) * 0.08),
        Math.sin(ca) * radius * (0.28 + pseudoRand(seed + c * 1.9) * 0.14)
      );
      crag.rotation.z = (pseudoRand(seed + c * 2.1) - 0.5) * 0.16;
      root.add(crag);
    }

    // Cúpula orgánica de césped con colina central y borde colgante sellado
    const cap = new THREE.Mesh(buildGrassCapGeometry(radius, seed), this.grassMat);
    cap.position.y = 0.0;
    cap.receiveShadow = true;
    root.add(cap);

    // Basamento/escalones de piedra antigua sobre la cima real de la pradera
    const centerY = grassSurfaceY(radius, 0, 0, seed);
    const dais = new THREE.Mesh(this._geoDais, this.carvedStoneMat);
    dais.position.set(0, centerY + 0.35, 0);
    root.add(dais);

    // Peñascos musgosos y arbustos florales sobre la pradera
    for (let b = 0; b < 5; b++) {
      const ba = seed + b * 1.28;
      const bd = radius * (0.32 + pseudoRand(seed + b * 5.2) * 0.42);
      const bx = Math.cos(ba) * bd;
      const bz = Math.sin(ba) * bd;
      const by = grassSurfaceY(radius, bx, bz, seed);
      const br = 1.2 + pseudoRand(seed + b * 2.9) * 1.5;

      if (b % 2 === 0) {
        const boulder = new THREE.Mesh(this._geoDodeca1, this.rockMat);
        boulder.scale.set(br * 1.3, br * 0.58, br * 0.95);
        boulder.position.set(bx, by + br * 0.16, bz);
        boulder.rotation.y = ba;
        root.add(boulder);
      } else {
        const shrub = new THREE.Mesh(this._geoIco1, this.foliageEmeraldMat);
        shrub.scale.set(br * 0.95 * 1.25, br * 0.95 * 0.72, br * 0.95 * 1.15);
        shrub.position.set(bx, by + br * 0.32, bz);
        root.add(shrub);
      }
    }

    // Ramilletes sutiles de flores doradas y lavanda instanciadas (12 mallas -> 2 InstancedMesh por isla)
    const flowerDummy = new THREE.Object3D();
    const goldFlowers = new THREE.InstancedMesh(this._geoOcta0, this.flowerGoldMat, 6);
    const violetFlowers = new THREE.InstancedMesh(this._geoOcta0, this.flowerVioletMat, 6);
    let gi = 0, vi = 0;
    for (let f = 0; f < 12; f++) {
      const fa = seed * 1.3 + f * 0.54;
      const fd = radius * (0.28 + pseudoRand(seed + f * 3.1) * 0.46);
      const fx = Math.cos(fa) * fd;
      const fz = Math.sin(fa) * fd;
      const fy = grassSurfaceY(radius, fx, fz, seed);
      flowerDummy.position.set(fx, fy + 0.25, fz);
      flowerDummy.scale.setScalar(0.38);
      flowerDummy.updateMatrix();
      if (f % 2 === 0) goldFlowers.setMatrixAt(gi++, flowerDummy.matrix);
      else violetFlowers.setMatrixAt(vi++, flowerDummy.matrix);
    }
    goldFlowers.instanceMatrix.needsUpdate = true;
    violetFlowers.instanceMatrix.needsUpdate = true;
    root.add(goldFlowers, violetFlowers);

    // Árboles estilizados variados: copas estratificadas + cipreses/pinos
    const treeCount = 3 + (idx % 2);
    for (let t = 0; t < treeCount; t++) {
      const ang = (t / treeCount) * Math.PI * 2 + seed;
      const dist = radius * (0.34 + pseudoRand(seed + t * 2.1) * 0.34);
      const tx = Math.cos(ang) * dist;
      const tz = Math.sin(ang) * dist;
      const ty = grassSurfaceY(radius, tx, tz, seed);
      const h = 8.4 + pseudoRand(seed + t * 3.3) * 4.8;

      const tree = t === treeCount - 1
        ? this._buildPineTree(h * 1.08)
        : this._buildStylizedTree(seed + t * 4.7, h, t === 0 ? treePalette : this.foliageEmeraldMat);
      tree.position.set(tx, ty - 0.35, tz);
      root.add(tree);
    }

    // Raíces retorcidas y lianas frondosas ancladas firmemente bajo el borde rocoso
    for (let v = 0; v < 8; v++) {
      const a = (v / 8) * Math.PI * 2 + seed * 0.5;
      const contour = cliffTopContour(a, seed);
      const vx = Math.cos(a) * radius * contour * 0.78;
      const vz = Math.sin(a) * radius * contour * 0.78;
      const vLen = 5.5 + pseudoRand(seed + v * 4.2) * 8.5;

      const midX = vx * 0.90 + Math.sin(v * 2.1) * 0.55;
      const midZ = vz * 0.90 + Math.cos(v * 1.7) * 0.55;
      const vineCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(vx, 0.35, vz),
        new THREE.Vector3(midX, -vLen * 0.48, midZ),
        new THREE.Vector3(vx * 0.80, -vLen, vz * 0.80)
      ]);
      root.add(new THREE.Mesh(
        new THREE.TubeGeometry(vineCurve, 7, v % 3 === 0 ? 0.24 : 0.14, 5, false),
        v % 3 === 0 ? this.barkMat : this.foliageEmeraldMat
      ));
      // Racimos de hojas que cuelgan naturalmente en la liana
      if (v % 2 === 0) {
        const tuft = new THREE.Mesh(this._geoIco0, this.foliageEmeraldMat);
        tuft.scale.set(0.95 * 1.1, 0.95 * 0.75, 0.95 * 1.1);
        tuft.position.set(midX, -vLen * 0.48, midZ);
        root.add(tuft);
      }
    }

    // Monumento central: Arco antiguo tallado con faroles o cristal levitante dentro de un anillo rúnico
    const floatingProps = [];
    const dynamicSet = new Set([root]);
    if (hasArch) {
      const archGroup = new THREE.Group();
      archGroup.position.set(0, centerY + 0.85, 0);
      archGroup.rotation.y = seed;
      archGroup.add(new THREE.Mesh(this._geoArch, this.carvedStoneMat));
      const keystone = new THREE.Mesh(this._geoBox1, this.carvedStoneMat);
      keystone.scale.set(1.6, 2.0, 1.9);
      keystone.position.set(0, 4.9, 0);
      archGroup.add(keystone);
      for (const side of [-1, 1]) {
        const plinth = new THREE.Mesh(this._geoBox1, this.carvedStoneMat);
        plinth.scale.set(2.1, 1.2, 2.1);
        plinth.position.set(side * 4.8, 0.2, 0);
        archGroup.add(plinth);
      }
      root.add(archGroup);

      // Columnas rotas + faroles cálidos encendidos
      for (let st = 0; st < 3; st++) {
        const sa = seed + st * 2.1 + 0.6;
        const sh = 2.8 + pseudoRand(seed + st * 4.1) * 3.2;
        const pillar = new THREE.Mesh(this._geoCyl6, this.carvedStoneMat);
        pillar.scale.set(0.64, sh, 0.64);
        const px = Math.cos(sa) * 7.2;
        const pz = Math.sin(sa) * 7.2;
        const py = grassSurfaceY(radius, px, pz, seed);
        pillar.position.set(px, py + sh * 0.42, pz);
        root.add(pillar);

        if (st < 2) {
          const lantern = new THREE.Mesh(this._geoOcta0, this.lanternMat);
          lantern.scale.setScalar(0.62);
          lantern.position.set(px, py + sh + 1.05, pz);
          root.add(lantern);
          dynamicSet.add(lantern);
          floatingProps.push({ mesh: lantern, baseY: lantern.position.y, speed: 2.2, amp: 0.22, spin: 0.7 });
        }
      }
    } else {
      const shardTop = new THREE.Mesh(this._geoShardHex, this.crystalMat);
      const shardBot = new THREE.Mesh(this._geoShardHex, this.crystalMat);
      shardBot.rotation.x = Math.PI;
      shardBot.scale.set(0.95, 0.52, 0.95);
      shardBot.position.y = -3.35;
      const shardGroup = new THREE.Group();
      shardGroup.add(shardTop, shardBot);
      const shardBaseY = centerY + 6.4;
      shardGroup.position.set(0, shardBaseY, 0);
      root.add(shardGroup);
      dynamicSet.add(shardGroup);
      floatingProps.push({ mesh: shardGroup, baseY: shardBaseY, speed: 1.4, amp: 0.55, spin: 0.55 });

      const haloRing = new THREE.Mesh(this._geoHaloRing, this.carvedStoneMat);
      const haloBaseY = centerY + 5.2;
      haloRing.position.set(0, haloBaseY, 0);
      haloRing.rotation.x = Math.PI * 0.40;
      root.add(haloRing);
      dynamicSet.add(haloRing);
      floatingProps.push({ mesh: haloRing, baseY: haloBaseY, speed: 1.1, amp: 0.30, spin: -0.35 });

      for (let sc = 0; sc < 3; sc++) {
        const ang = (sc / 3) * Math.PI * 2 + seed;
        const sx = Math.cos(ang) * 3.4;
        const sz = Math.sin(ang) * 3.4;
        const mini = new THREE.Mesh(this._geoOcta0, this.crystalMat);
        mini.scale.set(1.10 * 0.56, 1.10 * 1.85, 1.10 * 0.56);
        mini.position.set(sx, grassSurfaceY(radius, sx, sz, seed) + 1.9, sz);
        mini.rotation.z = Math.cos(ang) * -0.25;
        root.add(mini);
      }
    }

    // Poza de manantial esculpida + cascada curva con espuma y bruma cruzada 3D en ambos extremos
    if (hasWaterfall) {
      const poolZ = radius * 0.66;
      const poolY = grassSurfaceY(radius, 0, poolZ, seed);
      const poolRim = new THREE.Mesh(this._geoPoolRim, this.carvedStoneMat);
      poolRim.rotation.x = Math.PI / 2;
      poolRim.position.set(0, poolY + 0.15, poolZ);
      root.add(poolRim);

      const pool = new THREE.Mesh(this._geoPoolDisc, this.waterfallMat);
      pool.rotation.x = -Math.PI / 2;
      pool.position.set(0, poolY + 0.24, poolZ);
      root.add(pool);

      const fallGeo = new THREE.PlaneGeometry(5.2, depth * 1.18, 4, 12);
      const fp = fallGeo.attributes.position;
      for (let i = 0; i < fp.count; i++) {
        const y = fp.getY(i);
        const topFrac = Math.max(0, Math.min(1, (y + depth * 0.59) / (depth * 1.18)));
        fp.setZ(i, Math.pow(topFrac, 1.9) * 2.0);
      }
      fallGeo.computeVertexNormals();
      const fall = new THREE.Mesh(fallGeo, this.waterfallMat);
      fall.position.set(0, -depth * 0.50, radius * 0.94);
      root.add(fall);

      const addCrossedMist = (w, h, yPos, zPos) => {
        const m1 = new THREE.Mesh(this._geoPlane1, this.mistSprayMat);
        m1.scale.set(w, h, 1);
        m1.position.set(0, yPos, zPos);
        const m2 = new THREE.Mesh(this._geoPlane1, this.mistSprayMat);
        m2.scale.set(w, h, 1);
        m2.position.set(0, yPos, zPos);
        m2.rotation.y = Math.PI * 0.5;
        root.add(m1, m2);
      };
      addCrossedMist(10.5, 7.0, 0.4, radius * 1.04);
      addCrossedMist(17.0, 10.5, -depth * 0.96, radius * 0.96);
    }

    // Mini-islotes esculpidos con punta inferior orbitando suavemente (en lugar de esferas)
    const satellites = [];
    const satCount = 3 + (idx % 2);
    for (let s = 0; s < satCount; s++) {
      const satR = 1.9 + pseudoRand(seed + s * 6.1) * 1.8;
      const satH = satR * (1.8 + pseudoRand(seed + s * 2.7) * 0.8);
      const satGeo = new THREE.CylinderGeometry(satR, satR * 0.14, satH, 7, 3);
      const sp = satGeo.attributes.position;
      for (let vi = 0; vi < sp.count; vi++) {
        const vx = sp.getX(vi);
        const vy = sp.getY(vi);
        const vz = sp.getZ(vi);
        const ang = Math.atan2(vz, vx);
        const bump = 1.0 + Math.sin(ang * 3.0 + seed + s) * 0.20 + Math.cos(vy * 0.9 + s) * 0.12;
        sp.setXYZ(vi, vx * bump, vy, vz * bump);
      }
      satGeo.computeVertexNormals();
      const satMesh = new THREE.Mesh(satGeo, this.rockMat);
      const orbitR = radius * (1.28 + s * 0.22);
      const orbitY = -4.0 - s * 4.0;
      const orbitPhase = (s / satCount) * Math.PI * 2 + seed;
      satMesh.position.set(Math.cos(orbitPhase) * orbitR, orbitY, Math.sin(orbitPhase) * orbitR);
      root.add(satMesh);
      dynamicSet.add(satMesh);
      satellites.push({ mesh: satMesh, orbitR, orbitY, orbitPhase, speed: 0.13 + s * 0.035 });
    }

    // Congelar todas las mallas estáticas de la isla para evitar cientos de recomputaciones de matriz cada frame
    root.traverse((obj) => {
      if (!dynamicSet.has(obj)) {
        obj.updateMatrix();
        obj.matrixAutoUpdate = false;
      }
    });

    return {
      root,
      radius,
      depth,
      baseY: 0,
      bobPhase: seed,
      satellites,
      floatingProps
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

      if (isl.floatingProps) {
        for (let p = 0; p < isl.floatingProps.length; p++) {
          const fp = isl.floatingProps[p];
          fp.mesh.position.y = fp.baseY + Math.sin(elapsed * fp.speed + p + isl.bobPhase) * fp.amp;
          fp.mesh.rotation.y = elapsed * fp.spin;
        }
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
