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
  dot,
  normalize,
  length,
  exp,
  pow,
  sin,
  abs,
  uv,
  positionLocal,
  positionWorld,
  normalWorld,
  cameraPosition,
  positionViewDirection,
  time,
  mx_noise_float,
  mx_worley_noise_float
} from 'three/tsl';
import { PARAMS, PRESETS } from './config.js';

/**
 * Construye un panel de membrana alar estanco cosido exactamente entre dos curvas óseas (curveA y curveB)
 * con borde posterior cóncavo orgánico y curvatura aerodinámica (camber).
 */
function buildWebBetweenCurves(curveA, curveB, scallopPull = 0.16, archY = 0.72, side = 1) {
  const segU = 12; // de la muñeca/hombro hacia las puntas (0 -> 1)
  const segV = 10; // de la curva A hacia la curva B (0 -> 1)
  const positions = [];
  const uvs = [];
  const indices = [];
  const pA = new THREE.Vector3();
  const pB = new THREE.Vector3();
  const pRoot = curveA.getPoint(0);

  for (let i = 0; i <= segU; i++) {
    const u = i / segU;
    curveA.getPoint(u, pA);
    curveB.getPoint(u, pB);

    for (let j = 0; j <= segV; j++) {
      const v = j / segV;
      // Borde libre (u -> 1) se arquea suavemente hacia la raíz creando un festoneado elegante sin desgarrar el ala
      const archFactor = Math.sin(v * Math.PI);
      const inward = u * u * archFactor * scallopPull;
      const x = THREE.MathUtils.lerp(pA.x, pB.x, v) * (1.0 - inward) + pRoot.x * inward;
      const z = THREE.MathUtils.lerp(pA.z, pB.z, v) * (1.0 - inward) + pRoot.z * inward;
      const camber = archFactor * Math.sin(u * Math.PI) * archY;
      const y = THREE.MathUtils.lerp(pA.y, pB.y, v) * (1.0 - inward) + pRoot.y * inward + camber;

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

/**
 * Construye una membrana alar ancha esculpida (ala interior y aleta caudal) con festoneado contenido y limpio.
 */
function buildWingPanelGeometry({ spanX, rootZ0, rootZ1, tipZ0, tipZ1, scallops = 2, scallopDepth = 1.4, side = 1, archY = 0.65 }) {
  const segU = 18;
  const segV = 10;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= segU; i++) {
    const u = i / segU;
    const x = side * u * spanX;
    const leadZ = THREE.MathUtils.lerp(rootZ0, tipZ0, Math.pow(u, 0.92)) - Math.sin(u * Math.PI) * 0.45;
    const scallopWave = Math.pow(Math.abs(Math.sin(u * Math.PI * scallops)), 0.78);
    const baseTrailZ = THREE.MathUtils.lerp(rootZ1, tipZ1, u);
    const maxSafePull = Math.max(0.2, (baseTrailZ - leadZ) * 0.24);
    const trailZ = baseTrailZ - scallopWave * Math.min(scallopDepth, maxSafePull);

    for (let j = 0; j <= segV; j++) {
      const v = j / segV;
      const z = THREE.MathUtils.lerp(leadZ, trailZ, v);
      const camber = Math.sin(v * Math.PI) * archY * (0.45 + 0.55 * Math.sin(u * Math.PI));
      const y = camber - v * 0.28;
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

/**
 * Dragón celestial gigante (~60 m de largo, ~70 m de envergadura) que surca majestuosamente
 * los cielos entre las nubes volumétricas y las islas flotantes:
 * - Escamas iridiscentes zafiro-obsidiana y bronce-esmeralda con perspectiva aérea TSL
 * - Alas monumentales articuladas con membranas venadas cosidas entre cada falange ósea y fuerte SSS solar
 * - Cuello y cola continuos sin costuras de escamas imbricadas, crestas dorsales y aleta caudal
 * - Extremidades recogidas aerodinámicamente en postura de vuelo noble
 * - Ciclo de vuelo majestuoso alternando aleteos lentos potentes y planeos en amplios ochos celestes
 */
export class SkyDragonSystem {
  constructor(scene, sunDirUniform) {
    this.scene = scene;
    this.uSunDir = sunDirUniform;

    const preset = PRESETS[PARAMS.preset] || PRESETS.golden;
    this.uFogTint = uniform(new THREE.Color(preset.fogColor));
    this.uSunColor = uniform(new THREE.Color(preset.sunColor));
    this.uWingBillow = uniform(0.0);

    this.root = new THREE.Group();
    this.root.name = 'skyDragonRoot';
    this.scene.add(this.root);

    this._buildMaterials();
    this._buildDragonAnatomy();
    this._buildWakeParticles();

    // Ancla macro del cielo y estado de trayectoria (figura-8 majestuosa visible desde el primer instante)
    this.anchor = new THREE.Vector3(-26, 14, -285);
    this.orbitTime = 0.23; // Coloca al dragón en el claro despejado del cielo derecho (~[14, 16, -187]) sin nubes enfrente
    this.prevPos = new THREE.Vector3();
    this.curPos = new THREE.Vector3();
    this.velDir = new THREE.Vector3(0, 0, -1);
    this.prevYaw = 0;
    this.smoothedBank = 0;
    this.wingPhase = 0.55;
    this.initialized = false;

    this._tmpLook = new THREE.Vector3();
    this._tmpTip = new THREE.Vector3();
    this._tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
    this._tmpQuat = new THREE.Quaternion();
    this._tmpBankQ = new THREE.Quaternion();
    this._zAxis = new THREE.Vector3(0, 0, 1);

    // Evaluar posición inicial en frame 0
    this._evalFlightPath(this.orbitTime, this.curPos);
    this.prevPos.copy(this.curPos);
    this.root.position.copy(this.curPos);
  }

  _buildMaterials() {
    const getAerial = () =>
      float(1.0)
        .sub(exp(length(positionWorld.sub(cameraPosition)).mul(-0.0011)))
        .clamp(0.0, 0.58);

    const applyAerial = (col) => mix(col, this.uFogTint.mul(0.55), getAerial().mul(0.32));
    const aerialEmissive = () => this.uFogTint.mul(getAerial().mul(0.20));

    // 1. Escamas de dragón zafiro-obsidiana y bronce esmeralda iridiscente
    this.scaleMat = new THREE.MeshPhysicalNodeMaterial({
      roughness: 0.32,
      metalness: 0.44,
      clearcoat: 0.78,
      clearcoatRoughness: 0.20,
      iridescence: 0.88,
      iridescenceIOR: 1.48,
      iridescenceThicknessMinimum: 220,
      iridescenceThicknessMaximum: 560
    });
    this.scaleMat.colorNode = Fn(() => {
      const p = positionLocal;
      const sc = mx_worley_noise_float(p.mul(2.2));
      const scaleEdge = smoothstep(0.08, 0.48, sc);
      const N = normalize(normalWorld);
      const V = normalize(positionViewDirection);
      const fresnel = pow(float(1.0).sub(clamp(abs(dot(N, V)), 0.0, 1.0)), 2.2);

      const obsidianBlue = vec3(0.028, 0.082, 0.195);
      const emeraldBronze = vec3(0.065, 0.30, 0.285);
      const royalGold = vec3(0.76, 0.54, 0.19);
      const dorsal = smoothstep(-0.3, 0.65, N.y);

      const col = mix(obsidianBlue, emeraldBronze, dorsal.mul(0.65).add(scaleEdge.mul(0.24))).toVar();
      col.assign(mix(col, royalGold, fresnel.mul(0.42)));
      col.mulAssign(mix(float(0.72), float(1.12), scaleEdge));
      return applyAerial(col);
    })();
    this.scaleMat.emissiveNode = Fn(() => aerialEmissive())();

    // 2. Placas ventrales doradas/bronce segmentadas
    this.bellyMat = new THREE.MeshPhysicalNodeMaterial({
      roughness: 0.42,
      metalness: 0.38,
      clearcoat: 0.36
    });
    this.bellyMat.colorNode = Fn(() => {
      const plate = sin(positionLocal.z.mul(4.5)).mul(0.5).add(0.5);
      const col = mix(vec3(0.40, 0.23, 0.10), vec3(0.84, 0.62, 0.26), smoothstep(0.18, 0.82, plate));
      return applyAerial(col);
    })();
    this.bellyMat.emissiveNode = Fn(() => aerialEmissive())();

    // 3. Membrana alar carmesí-caoba y ámbar venada con fuerte translucidez solar (SSS) y ondeo TSL
    this.wingMembraneMat = new THREE.MeshPhysicalNodeMaterial({
      roughness: 0.54,
      metalness: 0.06,
      sheen: 0.55,
      sheenColor: 0xd46a28,
      side: THREE.DoubleSide
    });
    this.wingMembraneMat.positionNode = Fn(() => {
      const p = positionLocal;
      const uC = uv().x;
      const vC = uv().y;
      const ripple = sin(time.mul(5.4).sub(uC.mul(5.5)).sub(vC.mul(4.2)))
        .mul(0.28)
        .mul(uC)
        .mul(sin(vC.mul(3.14159)))
        .mul(this.uWingBillow.add(0.32));
      return vec3(p.x, p.y.add(ripple), p.z);
    })();
    this.wingMembraneMat.colorNode = Fn(() => {
      const uC = uv().x;
      const vC = uv().y;
      const vein = smoothstep(0.20, 0.04, mx_worley_noise_float(vec3(uC.mul(9.0), vC.mul(8.0), 1.2)));
      const leathery = mx_noise_float(vec3(uC.mul(16.0), vC.mul(14.0), 0.7)).mul(0.10);
      const innerCrimson = vec3(0.34, 0.08, 0.07);
      const outerAmber = vec3(0.68, 0.28, 0.10);
      const edgeDark = vec3(0.06, 0.04, 0.09);
      const col = mix(innerCrimson, outerAmber, smoothstep(0.12, 0.88, uC).mul(0.65).add(sin(vC.mul(3.14159)).mul(0.35))).toVar();
      col.assign(mix(col, edgeDark, smoothstep(0.84, 1.0, uC).mul(0.55).add(vein.mul(0.38))));
      col.addAssign(leathery);
      return applyAerial(col);
    })();
    this.wingMembraneMat.emissiveNode = Fn(() => {
      const V = normalize(positionViewDirection);
      const backSun = pow(clamp(dot(V.negate(), this.uSunDir), 0.0, 1.0), 2.2);
      const sunFace = clamp(abs(dot(normalize(normalWorld), this.uSunDir)), 0.0, 1.0);
      const thinMask = smoothstep(0.10, 0.86, uv().x).mul(sin(uv().y.mul(3.14159)).mul(0.65).add(0.35));
      const sssGlow = vec3(0.96, 0.40, 0.10).mul(backSun.mul(0.90).add(sunFace.mul(0.20))).mul(thinMask);
      return sssGlow.add(aerialEmissive());
    })();

    // 4. Cuernos, huesos de ala, crestas dorsales y garras de obsidiana-marfil
    this.hornMat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.42,
      metalness: 0.18
    });
    this.hornMat.colorNode = Fn(() => {
      const tip = smoothstep(0.0, 1.0, uv().y);
      return applyAerial(mix(vec3(0.14, 0.12, 0.14), vec3(0.76, 0.68, 0.54), tip));
    })();
    this.hornMat.emissiveNode = Fn(() => aerialEmissive())();

    // 5. Ojos y runas doradas luminosas (captan el Bloom suavemente)
    this.emberMat = new THREE.MeshBasicNodeMaterial({
      color: new THREE.Color(0xffbe4a).multiplyScalar(1.85)
    });
  }

  _buildDragonAnatomy() {
    this.bodyGroup = new THREE.Group();
    this.root.add(this.bodyGroup);

    // --- TORSO MUSCULOSO Y PECHO QUILLADO ---
    const chestGeo = new THREE.SphereGeometry(2.85, 22, 16);
    chestGeo.scale(0.94, 1.02, 2.35);
    const chest = new THREE.Mesh(chestGeo, this.scaleMat);
    chest.position.set(0, 0.2, -1.2);
    this.bodyGroup.add(chest);

    const bellyGeo = new THREE.SphereGeometry(2.42, 18, 14);
    bellyGeo.scale(0.82, 0.66, 2.25);
    const belly = new THREE.Mesh(bellyGeo, this.bellyMat);
    belly.position.set(0, -1.05, -0.8);
    this.bodyGroup.add(belly);

    const pelvisGeo = new THREE.SphereGeometry(2.15, 18, 14);
    pelvisGeo.scale(0.92, 0.88, 1.85);
    const pelvis = new THREE.Mesh(pelvisGeo, this.scaleMat);
    pelvis.position.set(0, -0.1, 4.4);
    this.bodyGroup.add(pelvis);

    // Crestas dorsales a lo largo del lomo
    for (let s = 0; s < 6; s++) {
      const spineH = 1.65 - Math.abs(s - 2) * 0.18;
      const spine = new THREE.Mesh(new THREE.ConeGeometry(0.32, spineH, 6), this.hornMat);
      spine.scale.set(0.45, 1.0, 1.35);
      spine.position.set(0, 2.6 - s * 0.12, -3.4 + s * 1.45);
      spine.rotation.x = -0.52;
      this.bodyGroup.add(spine);
    }

    // --- EXTREMIDADES PLEGADAS AERODINÁMICAMENTE CONTRA LOS FLANCOS ---
    for (const side of [-1, 1]) {
      // Patas delanteras recogidas aerodinámicamente bajo el pecho (hacia +Z)
      const foreLeg = new THREE.Group();
      foreLeg.position.set(side * 1.92, -0.95, -2.55);
      const fArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.54, 1.85, 6, 10), this.scaleMat);
      fArm.position.set(side * 0.12, -0.52, 0.85);
      fArm.rotation.set(1.08, 0, side * -0.18);
      foreLeg.add(fArm);
      const fFore = new THREE.Mesh(new THREE.CapsuleGeometry(0.40, 1.65, 6, 10), this.scaleMat);
      fFore.position.set(side * 0.08, -0.92, 2.15);
      fFore.rotation.set(1.52, 0, side * -0.08);
      foreLeg.add(fFore);
      for (let c = -1; c <= 1; c++) {
        const claw = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.68, 5), this.hornMat);
        claw.position.set(side * 0.08 + c * 0.18, -0.98, 3.15);
        claw.rotation.x = Math.PI * 0.56;
        foreLeg.add(claw);
      }
      this.bodyGroup.add(foreLeg);

      // Patas traseras musculosas barridas hacia atrás a lo largo de la pelvis y base de la cola
      const hindLeg = new THREE.Group();
      hindLeg.position.set(side * 1.68, -0.70, 4.15);
      const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.76, 2.25, 6, 10), this.scaleMat);
      thigh.position.set(side * 0.12, -0.58, 1.05);
      thigh.rotation.set(1.12, 0, side * -0.14);
      hindLeg.add(thigh);
      const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.45, 2.25, 6, 10), this.scaleMat);
      shin.position.set(side * 0.06, -0.98, 2.75);
      shin.rotation.set(1.54, 0, side * -0.06);
      hindLeg.add(shin);
      for (let c = -1; c <= 1; c++) {
        const claw = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.82, 5), this.hornMat);
        claw.position.set(side * 0.06 + c * 0.20, -1.04, 4.05);
        claw.rotation.x = Math.PI * 0.55;
        hindLeg.add(claw);
      }
      this.bodyGroup.add(hindLeg);
    }

    // --- CUELLO SINUOSO CONTINUO DE 6 SEGMENTOS SOLAPADOS + CABEZA ESCULPIDA NOBLE ---
    this.neckSegments = [];
    let neckParent = this.bodyGroup;
    const neckSpecs = [
      { r0: 1.92, r1: 1.66, step: 2.0, z: -4.6, y: 0.72 },
      { r0: 1.68, r1: 1.48, step: 1.95, z: -1.85, y: 0.34 },
      { r0: 1.50, r1: 1.32, step: 1.88, z: -1.80, y: 0.22 },
      { r0: 1.34, r1: 1.20, step: 1.80, z: -1.72, y: 0.10 },
      { r0: 1.22, r1: 1.10, step: 1.70, z: -1.62, y: 0.02 },
      { r0: 1.12, r1: 1.02, step: 1.58, z: -1.52, y: -0.04 }
    ];

    for (let i = 0; i < neckSpecs.length; i++) {
      const ns = neckSpecs[i];
      const piv = new THREE.Group();
      piv.position.set(0, ns.y, ns.z);
      neckParent.add(piv);

      // Cilindro cónico solapado al 148% + esfera articular para un cuello 100% continuo sin huecos
      const cylGeo = new THREE.CylinderGeometry(ns.r0, ns.r1, ns.step * 1.48, 14);
      cylGeo.rotateX(Math.PI / 2);
      cylGeo.scale(0.92, 0.96, 1.0);
      const segMesh = new THREE.Mesh(cylGeo, this.scaleMat);
      segMesh.position.z = -ns.step * 0.44;
      piv.add(segMesh);

      const jointSphere = new THREE.Mesh(new THREE.SphereGeometry(ns.r0 * 0.98, 12, 9), this.scaleMat);
      jointSphere.scale.set(0.92, 0.96, 1.05);
      piv.add(jointSphere);

      const throat = new THREE.Mesh(new THREE.CylinderGeometry(ns.r0 * 0.74, ns.r1 * 0.72, ns.step * 1.40, 10), this.bellyMat);
      throat.rotation.x = Math.PI / 2;
      throat.scale.set(0.84, 0.56, 1.0);
      throat.position.set(0, -ns.r0 * 0.54, -ns.step * 0.44);
      piv.add(throat);

      const ridge = new THREE.Mesh(new THREE.ConeGeometry(0.24, 1.30 - i * 0.08, 5), this.hornMat);
      ridge.scale.set(0.42, 1.0, 1.42);
      ridge.position.set(0, ns.r0 * 0.98, -ns.step * 0.42);
      ridge.rotation.x = -0.58;
      piv.add(ridge);

      if (i % 2 === 1) {
        const rune = new THREE.Mesh(new THREE.SphereGeometry(0.18, 6, 6), this.emberMat);
        rune.scale.set(0.45, 0.45, 2.2);
        rune.position.set(0, ns.r0 * 0.90, -ns.step * 0.35);
        piv.add(rune);
      }

      this.neckSegments.push(piv);
      neckParent = piv;
    }

    // Cabeza de dragón esculpida
    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 0.1, -1.50);
    neckParent.add(this.headGroup);

    const skull = new THREE.Mesh(new THREE.SphereGeometry(1.26, 16, 12), this.scaleMat);
    skull.scale.set(0.94, 0.78, 1.38);
    skull.position.set(0, 0.12, -0.8);
    this.headGroup.add(skull);

    const snout = new THREE.Mesh(new THREE.ConeGeometry(0.98, 3.35, 8), this.scaleMat);
    snout.rotation.x = -Math.PI / 2;
    snout.scale.set(0.95, 1.0, 0.68);
    snout.position.set(0, -0.05, -2.62);
    this.headGroup.add(snout);

    // Mandíbula inferior articulada
    this.jawPivot = new THREE.Group();
    this.jawPivot.position.set(0, -0.45, -1.0);
    this.headGroup.add(this.jawPivot);
    const lowerJaw = new THREE.Mesh(new THREE.ConeGeometry(0.74, 2.65, 7), this.bellyMat);
    lowerJaw.rotation.x = -Math.PI / 2;
    lowerJaw.scale.set(0.92, 1.0, 0.48);
    lowerJaw.position.set(0, -0.1, -1.38);
    this.jawPivot.add(lowerJaw);

    for (const side of [-1, 1]) {
      // Arcos superciliares y ojos ámbar brillantes
      const brow = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, 1.08), this.hornMat);
      brow.position.set(side * 0.88, 0.50, -1.35);
      brow.rotation.set(0.18, side * 0.24, side * -0.18);
      this.headGroup.add(brow);

      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.26, 10, 8), this.emberMat);
      eye.scale.set(0.75, 0.68, 1.28);
      eye.position.set(side * 0.88, 0.28, -1.48);
      this.headGroup.add(eye);

      // Grandes cuernos principales curvados hacia atrás (4.8 m)
      const hornCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.65, 0.68, -0.65),
        new THREE.Vector3(side * 1.38, 1.58, 0.95),
        new THREE.Vector3(side * 1.98, 2.22, 2.95),
        new THREE.Vector3(side * 2.42, 3.05, 4.65)
      ]);
      this.headGroup.add(new THREE.Mesh(new THREE.TubeGeometry(hornCurve, 14, 0.27, 7, false), this.hornMat));

      // Cuerno secundario de mejilla
      const cheekHornCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.95, -0.15, -0.55),
        new THREE.Vector3(side * 1.55, -0.25, 0.75),
        new THREE.Vector3(side * 1.88, -0.10, 2.02)
      ]);
      this.headGroup.add(new THREE.Mesh(new THREE.TubeGeometry(cheekHornCurve, 8, 0.16, 6, false), this.hornMat));

      // Barbas celestiales largas que fluyen en el viento
      const whiskerCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.62, -0.20, -3.20),
        new THREE.Vector3(side * 1.75, -0.65, -1.45),
        new THREE.Vector3(side * 2.55, -0.85, 1.45),
        new THREE.Vector3(side * 2.10, -0.55, 4.20)
      ]);
      this.headGroup.add(new THREE.Mesh(new THREE.TubeGeometry(whiskerCurve, 12, 0.085, 5, false), this.emberMat));
    }

    // --- ALAS COLOSALES ARTICULADAS (~70 m DE ENVERGADURA TOTAL, MEMBRANAS ANCHAS ESTANCAS) ---
    this.wings = [];
    this.wingTips = [];

    for (const side of [-1, 1]) {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 2.25, 1.38, -2.15);
      this.bodyGroup.add(shoulder);

      // Brazo interior musculoso (hombro -> codo/muñeca, 12 m)
      const innerSpan = 12.0;
      const humerusCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(side * innerSpan * 0.5, 0.85, -1.65),
        new THREE.Vector3(side * innerSpan, 0.42, -1.35)
      ]);
      shoulder.add(new THREE.Mesh(new THREE.TubeGeometry(humerusCurve, 12, 0.60, 8, false), this.scaleMat));

      // Membrana interna ancha y sólida conectada desde el costado del cuerpo hasta la muñeca
      const innerMemGeo = buildWingPanelGeometry({
        spanX: innerSpan,
        rootZ0: -0.4,
        rootZ1: 11.4,
        tipZ0: -1.35,
        tipZ1: 12.6,
        scallops: 2,
        scallopDepth: 1.45,
        side,
        archY: 0.78
      });
      shoulder.add(new THREE.Mesh(innerMemGeo, this.wingMembraneMat));

      // Articulación de muñeca externa (muñeca -> punta del ala, 22.5 m adicionales)
      const outerPivot = new THREE.Group();
      outerPivot.position.set(side * innerSpan, 0.42, -1.35);
      shoulder.add(outerPivot);

      // Garra de pulgar en la muñeca del ala
      const thumbClaw = new THREE.Mesh(new THREE.ConeGeometry(0.34, 2.35, 6), this.hornMat);
      thumbClaw.rotation.x = -Math.PI * 0.42;
      thumbClaw.rotation.z = side * -0.35;
      thumbClaw.position.set(side * 0.4, 0.55, -1.35);
      outerPivot.add(thumbClaw);

      const outerSpan = 22.5;
      // 4 falanges óseas + costilla interior de unión con el ala interna:
      // cada membrana se cose matemáticamente entre dos curvas adyacentes -> CERO huecos o huesos sueltos
      const sparSpecs = [
        { x: outerSpan, y: 0.35, z: 1.4, r: 0.40, midArchY: 0.95, midZ: -0.6 },
        { x: outerSpan * 0.78, y: -0.30, z: 9.8, r: 0.25, midArchY: 0.70, midZ: 4.2 },
        { x: outerSpan * 0.50, y: -0.52, z: 14.0, r: 0.21, midArchY: 0.55, midZ: 6.4 },
        { x: outerSpan * 0.22, y: -0.46, z: 14.8, r: 0.19, midArchY: 0.42, midZ: 7.0 },
        { x: 0.0, y: -0.32, z: 13.8, r: 0.0, midArchY: 0.28, midZ: 6.8 } // borde cosido al ala interior
      ];

      const sparCurves = sparSpecs.map((sp) =>
        new THREE.CatmullRomCurve3([
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(side * sp.x * 0.52, sp.midArchY, sp.midZ),
          new THREE.Vector3(side * sp.x, sp.y, sp.z)
        ])
      );

      for (let k = 0; k < 4; k++) {
        outerPivot.add(new THREE.Mesh(new THREE.TubeGeometry(sparCurves[k], 12, sparSpecs[k].r, 6, false), this.hornMat));
      }

      // 4 paneles de membrana anchos y estancos entre falanges consecutivas
      for (let k = 0; k < 4; k++) {
        const webGeo = buildWebBetweenCurves(sparCurves[k], sparCurves[k + 1], 0.14 + k * 0.015, 0.72 - k * 0.08, side);
        outerPivot.add(new THREE.Mesh(webGeo, this.wingMembraneMat));
      }

      const tipObj = new THREE.Object3D();
      tipObj.position.set(side * outerSpan, 0.35, 1.4);
      outerPivot.add(tipObj);
      this.wingTips.push(tipObj);

      this.wings.push({ side, shoulder, outerPivot });
    }

    // --- COLA SERPENTINA CONTINUA DE 12 SEGMENTOS SOLAPADOS + ALETA CAUDAL ---
    this.tailSegments = [];
    let tailParent = this.bodyGroup;
    for (let i = 0; i < 12; i++) {
      const t = i / 11;
      const tNext = Math.min(1, (i + 1) / 11);
      const rStart = THREE.MathUtils.lerp(1.74, 0.30, Math.pow(t, 0.78));
      const rEnd = THREE.MathUtils.lerp(1.74, 0.18, Math.pow(tNext, 0.78));
      const segStep = THREE.MathUtils.lerp(2.45, 1.85, t);

      const piv = new THREE.Group();
      piv.position.set(0, i === 0 ? -0.14 : 0, i === 0 ? 6.8 : segStep);
      tailParent.add(piv);

      // Cilindro cónico solapado (146%) + esfera articular -> cola 100% continua sin cuentas separadas
      const tailCylGeo = new THREE.CylinderGeometry(rEnd, rStart, segStep * 1.46, 12);
      tailCylGeo.rotateX(Math.PI / 2);
      tailCylGeo.scale(0.92, 0.88, 1.0);
      const segMesh = new THREE.Mesh(tailCylGeo, this.scaleMat);
      segMesh.position.z = segStep * 0.48;
      piv.add(segMesh);

      const jointCap = new THREE.Mesh(new THREE.SphereGeometry(rStart * 0.96, 10, 8), this.scaleMat);
      jointCap.scale.set(0.92, 0.88, 1.04);
      piv.add(jointCap);

      // Placa ventral dorada en la primera mitad de la cola
      if (i < 7) {
        const subBelly = new THREE.Mesh(new THREE.CylinderGeometry(rEnd * 0.68, rStart * 0.68, segStep * 1.32, 8), this.bellyMat);
        subBelly.rotation.x = Math.PI / 2;
        subBelly.scale.set(0.82, 0.48, 1.0);
        subBelly.position.set(0, -rStart * 0.56, segStep * 0.48);
        piv.add(subBelly);
      }

      if (i < 10) {
        const finH = THREE.MathUtils.lerp(1.38, 0.42, t);
        const fin = new THREE.Mesh(new THREE.ConeGeometry(0.24 * (1 - t * 0.55), finH, 5), this.hornMat);
        fin.scale.set(0.36, 1.0, 1.55);
        fin.position.set(0, rStart * 0.98, segStep * 0.45);
        fin.rotation.x = -0.62;
        piv.add(fin);
      }

      if (i === 11) {
        // Gran aleta caudal ancha en forma de lanza/abanico membranoso
        for (const side of [-1, 1]) {
          const flukeGeo = buildWingPanelGeometry({
            spanX: 4.4,
            rootZ0: 0.0,
            rootZ1: 6.2,
            tipZ0: 3.2,
            tipZ1: 5.8,
            scallops: 1,
            scallopDepth: 0.75,
            side,
            archY: 0.16
          });
          const fluke = new THREE.Mesh(flukeGeo, this.wingMembraneMat);
          fluke.position.z = 0.4;
          piv.add(fluke);
        }
        this.tailTip = new THREE.Object3D();
        this.tailTip.position.set(0, 0, 6.2);
        piv.add(this.tailTip);
      }

      this.tailSegments.push(piv);
      tailParent = piv;
    }
  }

  _buildWakeParticles() {
    this.wakeCount = 42;
    this.wakeCursor = 0;
    this.wakePool = [];
    this.wakeDummy = new THREE.Object3D();

    const geo = new THREE.PlaneGeometry(1.85, 1.85);
    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending
    });
    mat.colorNode = Fn(() => {
      const d = length(uv().sub(0.5).mul(2.0));
      const glow = pow(smoothstep(1.0, 0.0, d), 2.4);
      const col = mix(vec3(1.0, 0.72, 0.30), vec3(0.45, 0.92, 0.98), smoothstep(0.0, 0.85, d));
      return vec4(col.mul(1.6), glow.mul(0.55));
    })();

    this.wakeMesh = new THREE.InstancedMesh(geo, mat, this.wakeCount);
    this.wakeMesh.frustumCulled = false;
    this.wakeDummy.scale.setScalar(0);
    this.wakeDummy.updateMatrix();
    for (let i = 0; i < this.wakeCount; i++) {
      this.wakeMesh.setMatrixAt(i, this.wakeDummy.matrix);
      this.wakePool.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), age: 10, maxAge: 2.2, scale: 1.0 });
    }
    this.wakeMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.wakeMesh);

    const animNodes = new Set([
      this.root,
      this.jawPivot,
      ...this.neckSegments,
      ...this.tailSegments,
      ...this.wings.flatMap((w) => [w.shoulder, w.outerPivot])
    ]);
    this.root.traverse((obj) => {
      if (obj.isMesh && !animNodes.has(obj)) {
        obj.updateMatrix();
        obj.matrixAutoUpdate = false;
      }
    });
  }

  _spawnWake(worldPos) {
    const p = this.wakePool[this.wakeCursor];
    this.wakeCursor = (this.wakeCursor + 1) % this.wakeCount;
    p.pos.copy(worldPos);
    p.vel.set((Math.random() - 0.5) * 2.2, (Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 2.2);
    p.age = 0;
    p.maxAge = 1.6 + Math.random() * 1.1;
    p.scale = 0.7 + Math.random() * 1.15;
  }

  /**
   * Evalúa una gran trayectoria celeste en figura-8 con variaciones suaves de altitud sobre el mar de nubes.
   */
  _evalFlightPath(t, out) {
    const rx = 175;
    const rz = 135;
    const x = this.anchor.x + Math.sin(t) * rx;
    const z = this.anchor.z + Math.sin(t * 2.0) * rz * 0.55 + Math.cos(t) * rz * 0.45;
    const y = this.anchor.y + Math.sin(t * 1.5 - 0.5) * 14.0 + Math.cos(t * 0.7) * 4.0;
    return out.set(x, y, z);
  }

  applyPreset(presetKey) {
    const p = PRESETS[presetKey] || PRESETS.golden;
    this.uFogTint.value.setHex(p.fogColor);
    this.uSunColor.value.setHex(p.sunColor);
  }

  getDistanceTo(pos) {
    if (!PARAMS.skyDragon) return 9999;
    return this.curPos.distanceTo(pos);
  }

  /**
   * Suave corriente ascendente / amortiguación si el jugador vuela pegado al dragón gigante.
   */
  applyAvoidance(playerPos, velocity) {
    if (!PARAMS.skyDragon) return;
    const dx = playerPos.x - this.curPos.x;
    const dy = playerPos.y - this.curPos.y;
    const dz = playerPos.z - this.curPos.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const safeR = 26.0;
    if (dist < safeR && dist > 0.1) {
      const push = (safeR - dist) / safeR;
      const inv = 1.0 / dist;
      velocity.x += dx * inv * push * 18.0;
      velocity.y += (dy * inv + 0.35) * push * 14.0;
      velocity.z += dz * inv * push * 18.0;
    }
  }

  update(dt, elapsed, playerPos, playerForward, camera) {
    const visible = PARAMS.skyDragon !== false;
    this.root.visible = visible;
    this.wakeMesh.visible = visible;
    if (!visible) return;

    const safeDt = Math.min(dt, 0.045);

    // Si el jugador viaja muy lejos en el cielo infinito, el territorio del dragón deriva suavemente hacia delante
    const dxA = playerPos.x - this.anchor.x;
    const dzA = playerPos.z - this.anchor.z;
    if (dxA * dxA + dzA * dzA > 460 * 460) {
      const targetAx = playerPos.x + playerForward.x * 260;
      const targetAz = playerPos.z + playerForward.z * 260;
      this.anchor.x = THREE.MathUtils.lerp(this.anchor.x, targetAx, Math.min(1, safeDt * 0.25));
      this.anchor.z = THREE.MathUtils.lerp(this.anchor.z, targetAz, Math.min(1, safeDt * 0.25));
      this.anchor.y = THREE.MathUtils.lerp(this.anchor.y, THREE.MathUtils.clamp(playerPos.y + 38, 32, 115), Math.min(1, safeDt * 0.25));
    }

    this.prevPos.copy(this.curPos);
    this.orbitTime += safeDt * 0.095; // Vuelo majestuoso a ~24-30 m/s
    this._evalFlightPath(this.orbitTime, this.curPos);
    this._evalFlightPath(this.orbitTime + 0.05, this._tmpLook);

    this.velDir.subVectors(this._tmpLook, this.curPos).normalize();

    const yaw = Math.atan2(-this.velDir.x, -this.velDir.z);
    const pitch = Math.asin(THREE.MathUtils.clamp(this.velDir.y, -0.75, 0.75));
    let yawDelta = yaw - this.prevYaw;
    if (yawDelta > Math.PI) yawDelta -= Math.PI * 2;
    if (yawDelta < -Math.PI) yawDelta += Math.PI * 2;
    const turnRate = this.initialized ? yawDelta / Math.max(0.008, safeDt) : 0;
    this.prevYaw = yaw;
    this.initialized = true;

    const targetBank = THREE.MathUtils.clamp(turnRate * 1.45, -0.58, 0.58);
    this.smoothedBank = THREE.MathUtils.lerp(this.smoothedBank, targetBank, Math.min(1, safeDt * 2.8));

    this.root.position.copy(this.curPos);
    this._tmpEuler.set(pitch, yaw, this.smoothedBank, 'YXZ');
    this.root.quaternion.setFromEuler(this._tmpEuler);

    // Ciclo de aleteo majestuoso: alterna 4-5 aletazos profundos con planeos amplios
    const cycle = (elapsed * 0.072) % 1.0;
    const glideBlend = smoothstepJS(0.56, 0.70, cycle) * (1.0 - smoothstepJS(0.90, 1.0, cycle));
    const flapSpeed = 2.35 * (1.0 - glideBlend * 0.78);
    this.wingPhase += safeDt * flapSpeed;

    const flapSin = Math.sin(this.wingPhase);
    const flapCos = Math.cos(this.wingPhase);
    this.uWingBillow.value = (1.0 - glideBlend) * (0.5 + 0.5 * Math.abs(flapCos));

    // Oscilación vertical del cuerpo por empuje de las grandes alas
    this.bodyGroup.position.y = -flapSin * 0.85 * (1.0 - glideBlend);

    for (const w of this.wings) {
      const shoulderFlap = THREE.MathUtils.lerp(flapSin * 0.56 + 0.08, 0.14 + Math.sin(elapsed * 0.9) * 0.04, glideBlend);
      // Codo se pliega en la subida y se extiende con látigo en la bajada
      const elbowLag = THREE.MathUtils.lerp(-Math.max(0, flapCos) * 0.58 - flapSin * 0.24, -0.10, glideBlend);
      w.shoulder.rotation.z = w.side * shoulderFlap;
      w.shoulder.rotation.x = THREE.MathUtils.lerp(flapCos * 0.18, 0.04, glideBlend);
      w.outerPivot.rotation.z = w.side * elbowLag;
      w.outerPivot.rotation.y = w.side * THREE.MathUtils.lerp(-0.14 - flapSin * 0.12, -0.22, glideBlend);
    }

    // Ondulación sinuosa de cuello y cabeza mirando hacia la curva
    for (let i = 0; i < this.neckSegments.length; i++) {
      const seg = this.neckSegments[i];
      seg.rotation.y = THREE.MathUtils.clamp(turnRate * 0.36, -0.24, 0.24) + Math.sin(elapsed * 1.4 - i * 0.45) * 0.032;
      seg.rotation.x = Math.cos(this.wingPhase - i * 0.35) * 0.028 * (1.0 - glideBlend) - pitch * 0.06;
    }
    this.jawPivot.rotation.x = 0.04 + Math.max(0, Math.sin(elapsed * 0.48)) * 0.18;

    // Cola larga ondulante en onda S viajera
    for (let i = 0; i < this.tailSegments.length; i++) {
      const seg = this.tailSegments[i];
      const frac = i / (this.tailSegments.length - 1);
      seg.rotation.y = Math.sin(elapsed * 1.9 - i * 0.42) * (0.045 + frac * 0.085) - THREE.MathUtils.clamp(turnRate * 0.30, -0.22, 0.22);
      seg.rotation.x = Math.cos(this.wingPhase - i * 0.32) * (0.032 + frac * 0.045) * (1.0 - glideBlend * 0.6);
    }

    // Estela sutil de chispas doradas/etéreas desde puntas de ala y cola
    this.root.updateMatrixWorld(true);
    if (Math.random() < 0.48) {
      const tip = this.wingTips[Math.random() < 0.5 ? 0 : 1];
      tip.getWorldPosition(this._tmpTip);
      this._spawnWake(this._tmpTip);
    }
    if (this.tailTip && Math.random() < 0.25) {
      this.tailTip.getWorldPosition(this._tmpTip);
      this._spawnWake(this._tmpTip);
    }

    const camQuat = camera.quaternion;
    let anyWake = false;
    for (let i = 0; i < this.wakeCount; i++) {
      const p = this.wakePool[i];
      if (p.age >= p.maxAge) {
        this.wakeDummy.scale.setScalar(0);
      } else {
        anyWake = true;
        p.age += safeDt;
        const f = p.age / p.maxAge;
        p.pos.addScaledVector(p.vel, safeDt);
        const env = Math.sin(Math.min(1, f) * Math.PI);
        this.wakeDummy.position.copy(p.pos);
        this.wakeDummy.quaternion.copy(camQuat);
        this.wakeDummy.scale.setScalar(p.scale * env);
      }
      if (anyWake || this._hadWake) {
        this.wakeDummy.updateMatrix();
        this.wakeMesh.setMatrixAt(i, this.wakeDummy.matrix);
      }
    }
    if (anyWake || this._hadWake) {
      this.wakeMesh.instanceMatrix.needsUpdate = true;
      this._hadWake = anyWake;
    }
    this.wakeMesh.visible = anyWake;
  }
}

function smoothstepJS(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}
