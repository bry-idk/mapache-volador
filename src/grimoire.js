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
  sin,
  cos,
  atan,
  abs,
  pow,
  length,
  max,
  uv,
  fract,
  instancedBufferAttribute,
  time
} from 'three/tsl';

/**
 * Construye un rayo eléctrico 3D con grosor real (cinta doble perpendicular / cruzada)
 * y extremos afinados para que capture el Bloom sin bordes cuadrados.
 */
function createLightningBoltMesh(segments, material) {
  const quadVerts = segments * 2 * 4;
  const positions = new Float32Array(quadVerts * 3);
  const uvs = new Float32Array(quadVerts * 2);
  const indices = [];

  let vIdx = 0;
  for (let s = 0; s < segments; s++) {
    const u0 = s / segments;
    const u1 = (s + 1) / segments;
    for (let plane = 0; plane < 2; plane++) {
      const base = vIdx;
      uvs[base * 2 + 0] = u0; uvs[base * 2 + 1] = 0;
      uvs[(base + 1) * 2 + 0] = u0; uvs[(base + 1) * 2 + 1] = 1;
      uvs[(base + 2) * 2 + 0] = u1; uvs[(base + 2) * 2 + 1] = 0;
      uvs[(base + 3) * 2 + 0] = u1; uvs[(base + 3) * 2 + 1] = 1;
      indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
      vIdx += 4;
    }
  }

  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);

  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  mesh.visible = false;

  const pts = [];
  for (let i = 0; i <= segments; i++) pts.push(new THREE.Vector3());

  return { mesh, geo, posAttr, positions, segments, pts };
}

const _lDir = new THREE.Vector3();
const _lSideA = new THREE.Vector3();
const _lSideB = new THREE.Vector3();
const _lUp = new THREE.Vector3(0, 1, 0);

function updateLightningBolt(bolt, start, end, jitterAmp, width, seedPhase, forkOutStart = null, forkOutEnd = null) {
  const { pts, segments, positions, posAttr } = bolt;
  _lDir.subVectors(end, start);
  const totalLen = _lDir.length();
  if (totalLen < 0.01) {
    bolt.mesh.visible = false;
    return false;
  }
  bolt.mesh.visible = true;
  _lDir.divideScalar(totalLen);

  if (Math.abs(_lDir.y) > 0.92) _lSideA.set(1, 0, 0).cross(_lDir).normalize();
  else _lSideA.crossVectors(_lDir, _lUp).normalize();
  _lSideB.crossVectors(_lDir, _lSideA).normalize();

  for (let i = 0; i <= segments; i++) {
    const f = i / segments;
    const p = pts[i];
    p.lerpVectors(start, end, f);
    if (i > 0 && i < segments) {
      const env = Math.sin(f * Math.PI);
      const n1 = Math.sin(i * 11.3 + seedPhase * 27.0) * 0.62 + Math.cos(i * 5.7 - seedPhase * 19.0) * 0.38;
      const n2 = Math.cos(i * 8.9 + seedPhase * 21.0) * 0.62 + Math.sin(i * 6.3 + seedPhase * 15.0) * 0.38;
      p.addScaledVector(_lSideA, n1 * jitterAmp * env);
      p.addScaledVector(_lSideB, n2 * jitterAmp * env);
    }
  }

  let ptr = 0;
  for (let s = 0; s < segments; s++) {
    const p0 = pts[s];
    const p1 = pts[s + 1];
    const fMid = (s + 0.5) / segments;
    const w = width * (0.48 + Math.sin(fMid * Math.PI) * 0.88);

    // Plano A
    positions[ptr++] = p0.x - _lSideA.x * w; positions[ptr++] = p0.y - _lSideA.y * w; positions[ptr++] = p0.z - _lSideA.z * w;
    positions[ptr++] = p0.x + _lSideA.x * w; positions[ptr++] = p0.y + _lSideA.y * w; positions[ptr++] = p0.z + _lSideA.z * w;
    positions[ptr++] = p1.x - _lSideA.x * w; positions[ptr++] = p1.y - _lSideA.y * w; positions[ptr++] = p1.z - _lSideA.z * w;
    positions[ptr++] = p1.x + _lSideA.x * w; positions[ptr++] = p1.y + _lSideA.y * w; positions[ptr++] = p1.z + _lSideA.z * w;

    // Plano B (perpendicular)
    positions[ptr++] = p0.x - _lSideB.x * w; positions[ptr++] = p0.y - _lSideB.y * w; positions[ptr++] = p0.z - _lSideB.z * w;
    positions[ptr++] = p0.x + _lSideB.x * w; positions[ptr++] = p0.y + _lSideB.y * w; positions[ptr++] = p0.z + _lSideB.z * w;
    positions[ptr++] = p1.x - _lSideB.x * w; positions[ptr++] = p1.y - _lSideB.y * w; positions[ptr++] = p1.z - _lSideB.z * w;
    positions[ptr++] = p1.x + _lSideB.x * w; positions[ptr++] = p1.y + _lSideB.y * w; positions[ptr++] = p1.z + _lSideB.z * w;
  }
  posAttr.needsUpdate = true;

  if (forkOutStart && forkOutEnd) {
    const forkIdx = Math.max(2, Math.min(segments - 2, Math.floor(segments * (0.35 + (Math.sin(seedPhase * 9.0) * 0.5 + 0.5) * 0.30))));
    forkOutStart.copy(pts[forkIdx]);
    const fSign = Math.sin(seedPhase * 13.7) >= 0 ? 1 : -1;
    forkOutEnd.copy(pts[forkIdx])
      .addScaledVector(_lDir, totalLen * 0.34)
      .addScaledVector(_lSideA, fSign * totalLen * 0.24)
      .addScaledVector(_lSideB, Math.cos(seedPhase * 11.1) * totalLen * 0.16);
  }
  return true;
}

/**
 * Construye un material TSL de círculo rúnico arcano con alto contraste:
 * - Anillos concéntricos nítidos + banda de glifos + hexagrama/estrella + onda expansiva de energía
 * - Paleta morado real intenso -> amatista eléctrico (controlada para evitar lavado blanco sobre cielo brillante)
 */
function createRuneCircleMaterial(uOpacity, variant = 'outer') {
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending
  });
  mat.colorNode = Fn(() => {
    const p = uv().sub(0.5).mul(2.0);
    const r = length(p);
    const ang = atan(p.y, p.x);

    // Anillos concéntricos finos y afilados
    const outerRing = smoothstep(0.028, 0.006, abs(r.sub(0.90)));
    const midRing = smoothstep(0.020, 0.005, abs(r.sub(0.72)));
    const innerRing = smoothstep(0.020, 0.005, abs(r.sub(0.46)));
    const coreRing = smoothstep(0.018, 0.004, abs(r.sub(0.24)));

    // Banda de glifos y marcas radiales de precisión
    const inGlyphBand = smoothstep(0.74, 0.77, r).mul(smoothstep(0.88, 0.85, r));
    const tickMask = smoothstep(0.56, 0.90, cos(ang.mul(variant === 'inner' ? 18.0 : 28.0)));
    const glyphStroke = smoothstep(0.20, 0.78, sin(ang.mul(14.0).add(r.mul(32.0)))).mul(
      smoothstep(0.18, 0.76, cos(ang.mul(7.0).sub(r.mul(22.0))))
    );
    const glyphs = inGlyphBand.mul(tickMask.mul(0.65).add(glyphStroke.mul(0.88)));

    // Estrellas geométricas arcanas (hexagrama en exterior, rombo estelar en núcleo)
    let starMask;
    if (variant === 'core') {
      const s1 = abs(cos(ang.mul(2.0))).mul(0.72);
      const s2 = abs(sin(ang.mul(2.0))).mul(0.72);
      const st1 = smoothstep(0.026, 0.005, abs(r.sub(float(0.48).div(max(s1, 0.40))))).mul(smoothstep(0.88, 0.74, r));
      const st2 = smoothstep(0.026, 0.005, abs(r.sub(float(0.48).div(max(s2, 0.40))))).mul(smoothstep(0.88, 0.74, r));
      starMask = st1.add(st2).mul(0.95);
    } else {
      const sector1 = abs(cos(ang.mul(1.5))).mul(0.68);
      const sector2 = abs(sin(ang.mul(1.5))).mul(0.68);
      const st1 = smoothstep(0.022, 0.005, abs(r.sub(float(0.46).div(max(sector1, 0.36))))).mul(smoothstep(0.73, 0.67, r));
      const st2 = smoothstep(0.022, 0.005, abs(r.sub(float(0.46).div(max(sector2, 0.36))))).mul(smoothstep(0.73, 0.67, r));
      starMask = st1.add(st2).mul(0.92);
    }

    // Nodos / joyas cardinales de energía
    const dots = smoothstep(0.068, 0.016, abs(r.sub(0.59))).mul(smoothstep(0.92, 0.99, cos(ang.mul(6.0))));
    const outerNodes = smoothstep(0.055, 0.012, abs(r.sub(0.90))).mul(smoothstep(0.95, 0.995, cos(ang.mul(12.0))));

    // Onda rúnica expansiva sutil que barre desde el centro hacia afuera
    const waveR = fract(time.mul(0.65));
    const wave = smoothstep(0.09, 0.0, abs(r.sub(waveR))).mul(float(1.0).sub(waveR)).mul(0.55);

    const pattern = clamp(
      outerRing.add(midRing.mul(0.85)).add(innerRing.mul(0.85)).add(coreRing.mul(0.75))
        .add(glyphs).add(starMask).add(dots.mul(1.05)).add(outerNodes.mul(0.95)).add(wave),
      0.0,
      1.35
    );

    // Sutil halo oscuro índigo detrás del sello para que las runas brillen limpiamente incluso contra el cielo dorado
    const backHalo = smoothstep(0.96, 0.35, r).mul(0.24);
    const pulse = sin(time.mul(5.8)).mul(0.06).add(0.96);

    const deepIndigo = vec3(0.11, 0.02, 0.24);
    const royalViolet = vec3(0.46, 0.08, 0.96);
    const electricMagenta = vec3(0.86, 0.42, 1.0);
    const glowCol = mix(royalViolet, electricMagenta, clamp(pattern.sub(0.48), 0.0, 1.0)).mul(pulse.mul(1.18));

    const lineMask = clamp(pattern, 0.0, 1.0);
    const col = mix(deepIndigo, glowCol, lineMask);
    const alpha = clamp(max(lineMask.mul(0.94), backHalo).mul(uOpacity).mul(smoothstep(1.0, 0.93, r)), 0.0, 0.96);
    return vec4(col, alpha);
  })();
  return mat;
}

/**
 * Sistema completo de Grimorio Arcano flotante y hechizos rúnicos morados:
 * - Grimorio flotante junto al pecho/pata izquierda del mapache (libre de cara, lentes y orejas)
 *   con páginas que se voltean sin atravesar jamás las cubiertas, aura esférica y anillo levitador.
 * - Triple círculo rúnico contrarrotativo de alto contraste (con base índigo sutil anti-lavado).
 * - Cometas mágicos morados con cono/estela luminosa, halo giratorio y rayos ramificados reales.
 * - Iluminación violeta reactiva (PointLights compactas + glifos flotantes + explosiones rúnicas).
 */
export class GrimoireSpellSystem {
  constructor(scene, dragonflyRoot) {
    this.scene = scene;
    this.dragonflyRoot = dragonflyRoot;

    this.castEnergy = 0;       // 0 reposo -> 1 conjuro máximo
    this.cooldown = 0;
    this.lastBoltSeed = 0;
    this.showcaseHold = 0;     // Para ?cast=1 en verificación visual

    this.uBookGlow = uniform(0.32);
    this.uOuterRuneOpacity = uniform(0.0);
    this.uInnerRuneOpacity = uniform(0.0);

    this._buildBook();
    this._buildCastingCircles();
    this._buildLightningPool();
    this._buildProjectiles();
    this._buildParticles();
    this._buildFloatingGlyphs();

    this._tmpOrigin = new THREE.Vector3();
    this._tmpForward = new THREE.Vector3();
    this._tmpRight = new THREE.Vector3();
    this._tmpUp = new THREE.Vector3();
    this._tmpA = new THREE.Vector3();
    this._tmpB = new THREE.Vector3();
    this._tmpC = new THREE.Vector3();
    this._tmpD = new THREE.Vector3();
    this._tmpQuat = new THREE.Quaternion();
    this._tmpSpinQ = new THREE.Quaternion();
    this._tmpAxisZ = new THREE.Vector3(0, 0, 1);
    this._tmpNegZ = new THREE.Vector3(0, 0, -1);
  }

  _buildBook() {
    this.bookAnchor = new THREE.Group();
    this.bookAnchor.name = 'arcaneGrimoire';
    // Flota junto al hombro/pecho izquierdo, claramente visible en persecución, lateral y orbital
    this.bookAnchor.position.set(-0.66, 0.80, -0.44);
    this.dragonflyRoot.add(this.bookAnchor);

    this.bookBody = new THREE.Group();
    this.bookAnchor.add(this.bookBody);

    const coverMat = new THREE.MeshPhysicalNodeMaterial({
      color: 0x220a3d,
      roughness: 0.46,
      metalness: 0.16,
      sheen: 0.78,
      sheenColor: 0xa452ff,
      clearcoat: 0.34
    });
    const brassMat = new THREE.MeshPhysicalNodeMaterial({
      color: 0xe0ac4c,
      metalness: 0.94,
      roughness: 0.20,
      clearcoat: 0.45
    });
    const runeGemMat = new THREE.MeshBasicNodeMaterial({
      color: new THREE.Color(0xc26eff).multiplyScalar(1.75)
    });

    // Página mágica con diagramas rúnicos violetas luminosos
    this.pageMat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.82,
      metalness: 0.0,
      side: THREE.DoubleSide
    });
    this.pageMat.colorNode = Fn(() => {
      const u = uv().x;
      const v = uv().y;
      const parchment = mix(vec3(0.86, 0.79, 0.65), vec3(0.95, 0.90, 0.79), smoothstep(0.0, 0.18, u).mul(smoothstep(1.0, 0.82, u)));
      const d = length(vec2(u.sub(0.5), v.sub(0.5)).mul(vec2(1.0, 1.25)));
      const sigil = smoothstep(0.04, 0.01, abs(d.sub(0.24))).mul(0.88);
      const lines = smoothstep(0.35, 0.85, sin(v.mul(48.0))).mul(smoothstep(0.18, 0.26, u)).mul(smoothstep(0.82, 0.74, u)).mul(0.58);
      const ink = clamp(sigil.add(lines), 0.0, 1.0);
      return mix(parchment, vec3(0.42, 0.08, 0.86), ink.mul(0.82));
    })();
    this.pageMat.emissiveNode = Fn(() => {
      const u = uv().x;
      const v = uv().y;
      const d = length(vec2(u.sub(0.5), v.sub(0.5)).mul(vec2(1.0, 1.25)));
      const sigil = smoothstep(0.042, 0.008, abs(d.sub(0.24)));
      const innerDot = smoothstep(0.09, 0.02, d);
      const lines = smoothstep(0.45, 0.90, sin(v.mul(48.0))).mul(smoothstep(0.18, 0.26, u)).mul(smoothstep(0.82, 0.74, u)).mul(0.55);
      const glow = clamp(sigil.add(innerDot.mul(0.85)).add(lines), 0.0, 1.10);
      return vec3(0.58, 0.14, 1.0).mul(glow.mul(this.uBookGlow.mul(1.18)));
    })();

    // Lomo ornamentado de cuero/latón con gema amatista
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.048, 0.36), coverMat);
    spine.castShadow = true;
    this.bookBody.add(spine);
    const spineGem = new THREE.Mesh(new THREE.OctahedronGeometry(0.028, 0), runeGemMat);
    spineGem.position.set(0, -0.028, 0);
    spineGem.scale.set(0.85, 0.65, 1.65);
    this.bookBody.add(spineGem);

    // Cubiertas articuladas izquierda y derecha con esquineros de latón y gemas exteriores
    this.leftCoverPivot = new THREE.Group();
    this.leftCoverPivot.position.set(-0.026, 0, 0);
    this.bookBody.add(this.leftCoverPivot);

    this.rightCoverPivot = new THREE.Group();
    this.rightCoverPivot.position.set(0.026, 0, 0);
    this.bookBody.add(this.rightCoverPivot);

    const buildWingSide = (pivot, dir) => {
      const cover = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.022, 0.36), coverMat);
      cover.position.set(dir * 0.125, 0, 0);
      cover.castShadow = true;
      pivot.add(cover);

      for (const cz of [-0.165, 0.165]) {
        const corner = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.030, 0.048), brassMat);
        corner.position.set(dir * 0.23, 0, cz);
        pivot.add(corner);
      }

      const outerGem = new THREE.Mesh(new THREE.OctahedronGeometry(0.034, 0), runeGemMat);
      outerGem.scale.set(1.0, 0.45, 1.35);
      outerGem.position.set(dir * 0.125, -0.019, 0);
      pivot.add(outerGem);

      const pages = new THREE.Mesh(new THREE.BoxGeometry(0.225, 0.040, 0.33), this.pageMat);
      pages.position.set(dir * 0.115, 0.027, 0);
      pivot.add(pages);
    };

    buildWingSide(this.leftCoverPivot, -1);
    buildWingSide(this.rightCoverPivot, 1);

    // 2 hojas mágicas que giran limpiamente POR ENCIMA del lomo sin atravesar jamás las cubiertas
    const flapGeo = new THREE.PlaneGeometry(0.20, 0.30, 6, 1);
    flapGeo.translate(0.10, 0, 0);
    this.flutterPages = [];
    for (let i = 0; i < 2; i++) {
      const piv = new THREE.Group();
      piv.position.set(0, 0.056 + i * 0.004, 0);
      const mesh = new THREE.Mesh(flapGeo, this.pageMat);
      mesh.rotation.x = -Math.PI / 2;
      piv.add(mesh);
      this.bookBody.add(piv);
      this.flutterPages.push(piv);
    }

    // Aura esférica suave orientada siempre a la cámara alrededor del grimorio
    const auraGeo = new THREE.PlaneGeometry(0.95, 0.95);
    const auraMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending
    });
    auraMat.colorNode = Fn(() => {
      const d = length(uv().sub(0.5).mul(2.0));
      const g = pow(smoothstep(1.0, 0.0, d), 2.5);
      return vec4(vec3(0.52, 0.12, 1.0).mul(1.15), g.mul(this.uBookGlow.mul(0.26)));
    })();
    this.bookAura = new THREE.Mesh(auraGeo, auraMat);
    this.bookAura.position.set(0, 0.08, 0);
    this.bookAnchor.add(this.bookAura);

    // Pequeño anillo rúnico levitador debajo del grimorio
    this.uBookRingOpacity = uniform(0.45);
    this.bookHoverRing = new THREE.Mesh(
      new THREE.PlaneGeometry(0.76, 0.76),
      createRuneCircleMaterial(this.uBookRingOpacity, 'core')
    );
    this.bookHoverRing.rotation.x = -Math.PI / 2;
    this.bookHoverRing.position.set(0, -0.18, 0);
    this.bookAnchor.add(this.bookHoverRing);

    // Congelar mallas estáticas decorativas del libro (solo los pivotes de tapas/hojas y aura se animan)
    const animSet = new Set([this.bookAnchor, this.bookBody, this.leftCoverPivot, this.rightCoverPivot, ...this.flutterPages]);
    this.bookBody.traverse((obj) => {
      if (obj.isMesh && !animSet.has(obj)) {
        obj.updateMatrix();
        obj.matrixAutoUpdate = false;
      }
    });
  }

  _buildCastingCircles() {
    this.circleGroup = new THREE.Group();
    // Alineado frente al pecho del mapache y delante del hocico para no tapar los ojos
    this.circleGroup.position.set(-0.14, 0.92, -2.28);
    this.dragonflyRoot.add(this.circleGroup);

    this.outerRuneCircle = new THREE.Mesh(
      new THREE.PlaneGeometry(2.85, 2.85),
      createRuneCircleMaterial(this.uOuterRuneOpacity, 'outer')
    );
    this.circleGroup.add(this.outerRuneCircle);

    this.innerRuneCircle = new THREE.Mesh(
      new THREE.PlaneGeometry(1.72, 1.72),
      createRuneCircleMaterial(this.uInnerRuneOpacity, 'inner')
    );
    this.innerRuneCircle.position.z = -0.24;
    this.circleGroup.add(this.innerRuneCircle);

    this.coreRuneCircle = new THREE.Mesh(
      new THREE.PlaneGeometry(0.98, 0.98),
      createRuneCircleMaterial(this.uInnerRuneOpacity, 'core')
    );
    this.coreRuneCircle.position.z = -0.44;
    this.circleGroup.add(this.coreRuneCircle);

    // Cono sutil de luz mágica proyectado hacia adelante desde el círculo rúnico
    const beamGeo = new THREE.CylinderGeometry(0.38, 1.22, 3.2, 16, 1, true);
    beamGeo.rotateX(Math.PI / 2);
    beamGeo.translate(0, 0, -1.65);
    const beamMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending
    });
    beamMat.colorNode = Fn(() => {
      const v = uv().y;
      const fade = smoothstep(0.0, 0.35, v).mul(smoothstep(1.0, 0.12, v));
      const streaks = sin(uv().x.mul(37.699).add(time.mul(3.2))).mul(0.28).add(0.72);
      const col = mix(vec3(0.42, 0.06, 0.96), vec3(0.78, 0.34, 1.0), v);
      return vec4(col.mul(0.65), fade.mul(streaks).mul(this.uOuterRuneOpacity).mul(0.22));
    })();
    this.castBeam = new THREE.Mesh(beamGeo, beamMat);
    this.circleGroup.add(this.castBeam);

    // Halo volumétrico violeta de coste prácticamente nulo (reemplaza PointLights pesadas que congelaban GPUs)
    const haloMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending
    });
    haloMat.colorNode = Fn(() => {
      const d = length(uv().sub(0.5).mul(2.0));
      const g = pow(smoothstep(1.0, 0.0, d), 2.4);
      const pulse = sin(time.mul(14.0)).mul(0.08).add(0.92);
      return vec4(vec3(0.58, 0.18, 1.0).mul(1.05).mul(pulse), g.mul(this.uOuterRuneOpacity).mul(0.28));
    })();
    this.circleGlowHalo = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 3.8), haloMat);
    this.circleGlowHalo.position.set(0, 0, 0.12);
    this.circleGroup.add(this.circleGlowHalo);
  }

  _buildLightningPool() {
    this.lightningMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending
    });
    this.lightningMat.colorNode = Fn(() => {
      const u = uv().x;
      const across = abs(uv().y.sub(0.5)).mul(2.0);
      const core = pow(smoothstep(1.0, 0.0, across), 2.5);
      const hotCore = smoothstep(0.68, 1.0, core);
      const pulse = sin(u.mul(18.0).sub(time.mul(24.0))).mul(0.14).add(0.92);
      const col = mix(vec3(0.48, 0.06, 1.0), vec3(0.96, 0.72, 1.0), hotCore).mul(1.55 * 1.0).mul(pulse);
      return vec4(col, core.mul(0.92));
    })();

    // 4 rayos principales + 2 ramificaciones en el conjuro (páginas -> círculo rúnico)
    this.castBolts = [];
    for (let i = 0; i < 4; i++) {
      const bolt = createLightningBoltMesh(8, this.lightningMat);
      this.dragonflyRoot.add(bolt.mesh);
      this.castBolts.push(bolt);
    }
    this.castForks = [];
    for (let i = 0; i < 2; i++) {
      const fork = createLightningBoltMesh(5, this.lightningMat);
      this.dragonflyRoot.add(fork.mesh);
      this.castForks.push(fork);
    }

    // 8 rayos mundiales (cometas + ramificaciones)
    this.worldBolts = [];
    for (let i = 0; i < 8; i++) {
      const bolt = createLightningBoltMesh(9, this.lightningMat);
      this.scene.add(bolt.mesh);
      this.worldBolts.push(bolt);
    }
  }

  _buildProjectiles() {
    this.projectiles = [];
    this.ringMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending
    });
    this.ringMat.colorNode = Fn(() => {
      const d = length(uv().sub(0.5).mul(2.0));
      const band = smoothstep(0.14, 0.02, abs(d.sub(0.74)));
      const inner = smoothstep(0.06, 0.01, abs(d.sub(0.48))).mul(0.78);
      const m = clamp(band.add(inner), 0.0, 1.0);
      const col = mix(vec3(0.46, 0.08, 0.98), vec3(0.96, 0.72, 1.0), band);
      return vec4(col.mul(1.22), m.mul(0.92));
    })();

    const coreMat = new THREE.MeshBasicNodeMaterial({
      color: new THREE.Color(0xdfb0ff).multiplyScalar(1.65)
    });
    const auraMat = new THREE.MeshBasicNodeMaterial({
      color: new THREE.Color(0x7418f0).multiplyScalar(1.25),
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });

    // Cono luminoso de estela para el cometa arcano
    const tailGeo = new THREE.ConeGeometry(0.44, 5.2, 10, 1, true);
    tailGeo.rotateX(Math.PI / 2);
    tailGeo.translate(0, 0, -2.6);
    const tailMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending
    });
    tailMat.colorNode = Fn(() => {
      const v = uv().y;
      const fade = pow(smoothstep(0.0, 1.0, v), 1.6);
      const col = mix(vec3(0.42, 0.05, 0.92), vec3(0.92, 0.56, 1.0), fade);
      return vec4(col.mul(1.18), fade.mul(0.58));
    })();

    const coreGeo = new THREE.SphereGeometry(0.28, 12, 10);
    const auraGeo = new THREE.SphereGeometry(0.62, 14, 12);
    const haloGeo = new THREE.PlaneGeometry(2.2, 2.2);

    for (let i = 0; i < 5; i++) {
      const g = new THREE.Group();
      g.visible = false;
      const core = new THREE.Mesh(coreGeo, coreMat);
      const aura = new THREE.Mesh(auraGeo, auraMat);
      const halo = new THREE.Mesh(haloGeo, this.ringMat);
      const tail = new THREE.Mesh(tailGeo, tailMat);
      g.add(core, aura, halo, tail);
      this.scene.add(g);

      this.projectiles.push({
        active: false,
        group: g,
        halo,
        tail,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 2.2
      });
    }

    // Estela / explosión de anillos rúnicos expansivos: 1 solo InstancedMesh + 1 shader compartido (antes 10 materiales)
    this.maxRings = 10;
    this.shockRings = [];
    this.ringDummy = new THREE.Object3D();
    this.ringFadeArray = new Float32Array(this.maxRings);
    this.ringFadeAttr = new THREE.InstancedBufferAttribute(this.ringFadeArray, 1);
    this.ringFadeAttr.setUsage(THREE.DynamicDrawUsage);
    const aRingFade = instancedBufferAttribute(this.ringFadeAttr);

    const srGeo = new THREE.PlaneGeometry(1.0, 1.0);
    const srMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending
    });
    srMat.colorNode = Fn(() => {
      const p = uv().sub(0.5).mul(2.0);
      const r = length(p);
      const ang = atan(p.y, p.x);
      const ring = smoothstep(0.10, 0.015, abs(r.sub(0.76)));
      const ticks = smoothstep(0.35, 0.85, sin(ang.mul(16.0))).mul(smoothstep(0.16, 0.02, abs(r.sub(0.63))));
      const m = clamp(ring.add(ticks.mul(0.85)), 0.0, 1.0);
      const col = mix(vec3(0.45, 0.07, 0.96), vec3(0.94, 0.68, 1.0), ring);
      return vec4(col.mul(1.22), m.mul(aRingFade));
    })();
    this.ringMesh = new THREE.InstancedMesh(srGeo, srMat, this.maxRings);
    this.ringMesh.frustumCulled = false;
    this.ringMesh.visible = false;
    this.ringDummy.scale.setScalar(0);
    this.ringDummy.updateMatrix();
    for (let i = 0; i < this.maxRings; i++) {
      this.ringMesh.setMatrixAt(i, this.ringDummy.matrix);
      this.shockRings.push({
        active: false,
        pos: new THREE.Vector3(),
        quat: new THREE.Quaternion(),
        age: 0,
        maxAge: 0.9,
        startScale: 1.0,
        endScale: 5.5
      });
    }
    this.ringMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.ringMesh);
    this.ringCursor = 0;
    this._hadRings = false;
  }

  _buildParticles() {
    this.maxParticles = 112;
    this.pCursor = 0;
    this.pPool = [];
    this.pDummy = new THREE.Object3D();

    const geo = new THREE.PlaneGeometry(0.16, 0.16);
    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending
    });
    mat.colorNode = Fn(() => {
      const p = uv().sub(0.5).mul(2.0);
      // Chispa estelar fina de 4 puntas estilizada
      const crossStar = pow(smoothstep(0.34, 0.0, abs(p.x)).mul(smoothstep(1.0, 0.0, abs(p.y)))
        .add(smoothstep(0.34, 0.0, abs(p.y)).mul(smoothstep(1.0, 0.0, abs(p.x)))), 1.4);
      const pinCore = pow(smoothstep(0.55, 0.0, length(p)), 2.6);
      const m = clamp(crossStar.mul(0.76).add(pinCore), 0.0, 1.0);
      const col = mix(vec3(0.50, 0.08, 1.0), vec3(1.0, 0.80, 1.0), pinCore);
      return vec4(col.mul(1.38), m.mul(0.90));
    })();

    this.particleMesh = new THREE.InstancedMesh(geo, mat, this.maxParticles);
    this.particleMesh.frustumCulled = false;
    this.pDummy.scale.setScalar(0);
    this.pDummy.updateMatrix();
    for (let i = 0; i < this.maxParticles; i++) {
      this.particleMesh.setMatrixAt(i, this.pDummy.matrix);
      this.pPool.push({ active: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(), age: 0, maxAge: 1, scale: 1 });
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.particleMesh);
  }

  _buildFloatingGlyphs() {
    // 6 pequeños sellos rúnicos que orbitan y flotan sobre las páginas abiertas del grimorio
    this.glyphs = [];
    const gGeo = new THREE.PlaneGeometry(0.11, 0.11);
    const gMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending
    });
    gMat.colorNode = Fn(() => {
      const p = uv().sub(0.5).mul(2.0);
      const d = abs(p.x).add(abs(p.y));
      const diamond = smoothstep(0.14, 0.02, abs(d.sub(0.68)));
      const bar = smoothstep(0.14, 0.02, abs(p.x)).mul(smoothstep(0.72, 0.0, abs(p.y)));
      const m = clamp(diamond.add(bar.mul(0.85)), 0.0, 1.0);
      return vec4(vec3(0.72, 0.28, 1.0).mul(1.32), m.mul(this.uBookGlow.mul(0.95)));
    })();
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(gGeo, gMat);
      this.bookAnchor.add(m);
      this.glyphs.push({ mesh: m, phase: (i / 6) * Math.PI * 2 });
    }
  }

  _spawnParticle(pos, vel, scale, maxAge) {
    const p = this.pPool[this.pCursor];
    this.pCursor = (this.pCursor + 1) % this.maxParticles;
    p.active = true;
    p.pos.copy(pos);
    p.vel.copy(vel);
    p.age = 0;
    p.maxAge = maxAge;
    p.scale = scale;
  }

  _spawnShockRing(pos, quat, startScale, endScale, maxAge) {
    const idx = this.ringCursor;
    this.ringCursor = (idx + 1) % this.maxRings;
    const sr = this.shockRings[idx];
    sr.active = true;
    sr.pos.copy(pos);
    sr.quat.copy(quat);
    sr.startScale = startScale;
    sr.endScale = endScale;
    sr.age = 0;
    sr.maxAge = maxAge;
    this.ringFadeArray[idx] = 0.92;
  }

  /**
   * Lanza un hechizo de runas arcanas moradas desde el grimorio hacia la dirección de vuelo.
   */
  cast(flightState, audio = null, elapsed = 0) {
    if (this.cooldown > 0) return false;
    this.cooldown = 0.34;
    this.castEnergy = 1.0;

    this.circleGroup.updateWorldMatrix(true, false);
    this._tmpQuat.copy(flightState.quaternion);
    this._tmpForward.set(0, 0, -1).applyQuaternion(this._tmpQuat).normalize();
    this._tmpRight.set(1, 0, 0).applyQuaternion(this._tmpQuat).normalize();
    this._tmpUp.set(0, 1, 0).applyQuaternion(this._tmpQuat).normalize();

    this.circleGroup.getWorldPosition(this._tmpOrigin);

    // Anillo rúnico de lanzamiento que queda flotando y expandiéndose en el cielo
    this._spawnShockRing(this._tmpOrigin, this._tmpQuat, 1.35, 5.4, 0.85);

    // Activar un proyectil mágico morado veloz
    const proj = this.projectiles.find((p) => !p.active) || this.projectiles[0];
    proj.active = true;
    proj.group.visible = true;
    proj.pos.copy(this._tmpOrigin);
    proj.vel.copy(this._tmpForward).multiplyScalar(Math.max(48, flightState.speed + 42));
    proj.tail.quaternion.setFromUnitVectors(this._tmpAxisZ, this._tmpForward);
    proj.age = 0;
    proj.maxAge = 2.1;

    // Ráfaga radial de chispas rúnicas moradas/lavanda desde el sello mágico
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2 + Math.random() * 0.25;
      const spd = 2.8 + Math.random() * 5.2;
      this._tmpA.copy(this._tmpRight).multiplyScalar(Math.cos(a) * spd)
        .addScaledVector(this._tmpUp, Math.sin(a) * spd)
        .addScaledVector(this._tmpForward, 4.0 + Math.random() * 12.0);
      this._spawnParticle(this._tmpOrigin, this._tmpA, 0.85 + Math.random() * 1.15, 0.65 + Math.random() * 0.55);
    }

    if (audio && audio.triggerSpellCast) audio.triggerSpellCast(elapsed);
    return true;
  }

  /**
   * Mantiene un conjuro en escena para inspección visual reproducible (?cast=1).
   */
  setShowcaseMode(enabled) {
    this.showcaseHold = enabled ? 1.0 : 0.0;
  }

  update(dt, elapsed, flightState, camera, audio = null) {
    const safeDt = Math.min(dt, 0.04);
    this.cooldown = Math.max(0, this.cooldown - safeDt);

    if (this.showcaseHold > 0.5) {
      this.castEnergy = 0.96;
      if (this.cooldown <= 0) {
        this.cast(flightState, audio, elapsed);
        this.cooldown = 0.72;
      }
    } else {
      this.castEnergy = Math.max(0, this.castEnergy - safeDt * 1.45);
    }

    // --- 1. ANIMACIÓN DEL GRIMORIO FLOTANTE ---
    const bob = Math.sin(elapsed * 2.4) * 0.065;
    const driftX = -0.66 - this.castEnergy * 0.06 + Math.sin(elapsed * 1.7) * 0.03;
    const driftY = 0.80 + bob * 0.75 + this.castEnergy * 0.10;
    const driftZ = -0.44 - this.castEnergy * 0.18;
    this.bookAnchor.position.set(driftX, driftY, driftZ);

    // Orientado cómodamente hacia el mapache y ligeramente abierto al frente
    this.bookBody.rotation.x = THREE.MathUtils.lerp(0.46, 0.64, this.castEnergy);
    this.bookBody.rotation.y = THREE.MathUtils.lerp(0.44, 0.22, this.castEnergy);
    this.bookBody.rotation.z = Math.sin(elapsed * 1.9) * 0.04;

    const openAngle = THREE.MathUtils.lerp(0.46, 0.18, this.castEnergy) + Math.sin(elapsed * 2.8) * 0.035;
    this.leftCoverPivot.rotation.z = -openAngle;
    this.rightCoverPivot.rotation.z = openAngle;

    // Las hojas mágicas giran SIEMPRE por encima del lomo entre [openAngle + 0.12, PI - openAngle - 0.12] (cero clipping)
    const minPageAng = openAngle + 0.14;
    const maxPageAng = Math.PI - openAngle - 0.14;
    for (let i = 0; i < this.flutterPages.length; i++) {
      const wave = Math.sin(elapsed * (2.6 + this.castEnergy * 5.2) + i * Math.PI * 0.85) * 0.5 + 0.5;
      this.flutterPages[i].rotation.z = THREE.MathUtils.lerp(minPageAng, maxPageAng, wave);
    }

    this.uBookGlow.value = 0.34 + this.castEnergy * 1.05 + Math.sin(elapsed * 5.0) * 0.05;
    this.uBookRingOpacity.value = 0.38 + this.castEnergy * 0.58;
    this.bookHoverRing.rotation.z = -elapsed * (1.2 + this.castEnergy * 2.6);
    this.bookAura.quaternion.copy(camera.quaternion);
    if (this.bookAnchor.parent) {
      // Convertir el quaternion mundial de cámara al espacio local del libro
      this.bookAnchor.getWorldQuaternion(this._tmpQuat);
      this.bookAura.quaternion.premultiply(this._tmpQuat.invert());
    }

    // Glifos orbitando suavemente sobre las páginas abiertas
    for (let i = 0; i < this.glyphs.length; i++) {
      const gl = this.glyphs[i];
      const ang = gl.phase + elapsed * (1.4 + this.castEnergy * 2.2);
      const rad = 0.24 + this.castEnergy * 0.10;
      const lift = ((elapsed * (0.45 + this.castEnergy * 0.4) + i * 0.22) % 0.62) + 0.06;
      gl.mesh.position.set(Math.cos(ang) * rad, lift, Math.sin(ang) * rad);
      gl.mesh.quaternion.copy(this.bookAura.quaternion);
      const s = Math.sin(Math.min(1, lift / 0.68) * Math.PI) * (0.75 + this.castEnergy * 0.45);
      gl.mesh.scale.setScalar(Math.max(0.01, s));
    }

    // --- 2. CÍRCULOS RÚNICOS CONTRARROTATIVOS + LUCES REALES ---
    const cScale = 0.45 + this.castEnergy * 0.62;
    this.circleGroup.scale.setScalar(cScale);
    this.outerRuneCircle.rotation.z = elapsed * 1.05;
    this.innerRuneCircle.rotation.z = -elapsed * 1.85;
    this.coreRuneCircle.rotation.z = elapsed * 2.9;
    this.castBeam.visible = this.castEnergy > 0.06;
    const flick = 0.88 + Math.sin(elapsed * 37.0) * 0.08 + Math.sin(elapsed * 16.0) * 0.06;
    this.circleGlowHalo.scale.setScalar(0.92 + 0.16 * flick);
    this.uOuterRuneOpacity.value = Math.min(1, this.castEnergy * 1.25);
    this.uInnerRuneOpacity.value = Math.min(1, this.castEnergy * 1.45);
    this.circleGroup.visible = this.castEnergy > 0.02;

    // --- 3. RAYOS ELÉCTRICOS RAMIFICADOS (PÁGINAS ABIERTAS -> CÍRCULO RÚNICO) ---
    const showCastBolts = this.castEnergy > 0.12;
    this.lastBoltSeed = Math.floor(elapsed * 18.0) * 0.17;
    if (showCastBolts) {
      const bOrigin = this.bookAnchor.position;
      for (let i = 0; i < this.castBolts.length; i++) {
        const ang = elapsed * 2.2 + (i / this.castBolts.length) * Math.PI * 2;
        const rad = (i % 2 === 0 ? 1.22 : 0.78) * cScale;
        const sideOffset = (i % 2 === 0 ? -0.11 : 0.11);
        this._tmpA.set(bOrigin.x + sideOffset, bOrigin.y + 0.09, bOrigin.z - 0.10);
        this._tmpB.set(
          this.circleGroup.position.x + Math.cos(ang) * rad,
          this.circleGroup.position.y + Math.sin(ang) * rad,
          this.circleGroup.position.z - (i % 2 === 0 ? 0.02 : 0.22)
        );
        const wantFork = i < this.castForks.length;
        const ok = updateLightningBolt(
          this.castBolts[i],
          this._tmpA,
          this._tmpB,
          0.22,
          0.036 * this.castEnergy,
          this.lastBoltSeed + i * 2.3,
          wantFork ? this._tmpC : null,
          wantFork ? this._tmpD : null
        );
        if (wantFork) {
          if (ok) updateLightningBolt(this.castForks[i], this._tmpC, this._tmpD, 0.14, 0.020 * this.castEnergy, this.lastBoltSeed + 7.1 + i * 3.1);
          else this.castForks[i].mesh.visible = false;
        }
      }
    } else {
      for (const b of this.castBolts) b.mesh.visible = false;
      for (const f of this.castForks) f.mesh.visible = false;
    }

    // --- 4. MOTAS AMBIENTALES DEL GRIMORIO ---
    if (Math.random() < (0.30 + this.castEnergy * 0.65)) {
      this.bookAnchor.getWorldPosition(this._tmpOrigin);
      this._tmpA.set((Math.random() - 0.5) * 0.32, 0.4 + Math.random() * 0.75, (Math.random() - 0.5) * 0.32);
      this._tmpOrigin.x += (Math.random() - 0.5) * 0.42;
      this._tmpOrigin.y += 0.08;
      this._tmpOrigin.z += (Math.random() - 0.5) * 0.42;
      this._spawnParticle(this._tmpOrigin, this._tmpA, 0.45 + Math.random() * 0.55, 0.75 + Math.random() * 0.5);
    }

    // --- 5. PROYECTILES ARCANOS EN VUELO + ESTELA Y RAYOS RAMIFICADOS ---
    for (const b of this.worldBolts) b.mesh.visible = false;
    let wBoltIdx = 0;
    const camQuat = camera.quaternion;

    for (let i = 0; i < this.projectiles.length; i++) {
      const pr = this.projectiles[i];
      if (!pr.active) continue;
      pr.age += safeDt;
      if (pr.age >= pr.maxAge) {
        this._spawnShockRing(pr.pos, camQuat, 1.0, 9.8, 0.95);
        this._spawnShockRing(pr.pos, camQuat, 0.5, 6.2, 0.70);
        for (let k = 0; k < 26; k++) {
          const theta = Math.random() * Math.PI * 2;
          const phi = Math.acos(2 * Math.random() - 1);
          const sp = 5.0 + Math.random() * 9.0;
          this._tmpA.set(Math.sin(phi) * Math.cos(theta) * sp, Math.sin(phi) * Math.sin(theta) * sp, Math.cos(phi) * sp);
          this._spawnParticle(pr.pos, this._tmpA, 1.1 + Math.random() * 1.4, 0.7 + Math.random() * 0.6);
        }
        pr.active = false;
        pr.group.visible = false;
        continue;
      }

      const prevPosX = pr.pos.x;
      const prevPosY = pr.pos.y;
      const prevPosZ = pr.pos.z;
      pr.pos.addScaledVector(pr.vel, safeDt);
      pr.group.position.copy(pr.pos);
      const pulse = 1.0 + Math.sin(elapsed * 26.0 + i) * 0.14;
      pr.group.scale.setScalar(pulse);
      // Billboard correcto con giro Z usando quaternion (sin pisar la orientación de cámara)
      this._tmpSpinQ.setFromAxisAngle(this._tmpAxisZ, elapsed * 4.5 + i);
      pr.halo.quaternion.copy(camQuat).multiply(this._tmpSpinQ);

      if (Math.random() < 0.88) {
        this._tmpA.set((Math.random() - 0.5) * 2.2, (Math.random() - 0.5) * 2.2, (Math.random() - 0.5) * 2.2);
        this._spawnParticle(pr.pos, this._tmpA, 0.85 + Math.random() * 0.95, 0.5 + Math.random() * 0.35);
      }

      if (wBoltIdx < this.worldBolts.length && pr.age > 0.04) {
        const backSec = Math.min(Math.max(0, pr.age - safeDt), 0.10);
        this._tmpA.set(prevPosX - pr.vel.x * backSec, prevPosY - pr.vel.y * backSec, prevPosZ - pr.vel.z * backSec);
        const ok = updateLightningBolt(
          this.worldBolts[wBoltIdx++],
          this._tmpA,
          pr.pos,
          0.46,
          0.072,
          this.lastBoltSeed + i * 3.1,
          this._tmpC,
          this._tmpD
        );
        if (ok && wBoltIdx < this.worldBolts.length) {
          updateLightningBolt(this.worldBolts[wBoltIdx++], this._tmpC, this._tmpD, 0.28, 0.036, this.lastBoltSeed + i * 5.7);
        }
      }
      if (wBoltIdx < this.worldBolts.length && pr.age > 0.08) {
        this._tmpA.set(
          pr.pos.x + Math.sin(elapsed * 9 + i) * 1.65,
          pr.pos.y + Math.cos(elapsed * 11 + i) * 1.55,
          pr.pos.z + Math.sin(elapsed * 7 - i) * 1.65
        );
        updateLightningBolt(this.worldBolts[wBoltIdx++], pr.pos, this._tmpA, 0.36, 0.044, this.lastBoltSeed + i * 8.3);
      }
    }

    // --- 6. ANILLOS RÚNICOS EXPANSIVOS (1 InstancedMesh compartido + fade por instancia) ---
    let anyRings = false;
    for (let i = 0; i < this.maxRings; i++) {
      const sr = this.shockRings[i];
      if (!sr.active) {
        if (this._hadRings) {
          this.ringDummy.scale.setScalar(0);
          this.ringDummy.updateMatrix();
          this.ringMesh.setMatrixAt(i, this.ringDummy.matrix);
          this.ringFadeArray[i] = 0.0;
        }
        continue;
      }
      sr.age += safeDt;
      if (sr.age >= sr.maxAge) {
        sr.active = false;
        this.ringDummy.scale.setScalar(0);
        this.ringDummy.updateMatrix();
        this.ringMesh.setMatrixAt(i, this.ringDummy.matrix);
        this.ringFadeArray[i] = 0.0;
        continue;
      }
      anyRings = true;
      const f = sr.age / sr.maxAge;
      const eased = 1.0 - Math.pow(1.0 - f, 3.0);
      this.ringDummy.position.copy(sr.pos);
      this.ringDummy.quaternion.copy(sr.quat);
      this.ringDummy.scale.setScalar(THREE.MathUtils.lerp(sr.startScale, sr.endScale, eased));
      this.ringDummy.updateMatrix();
      this.ringMesh.setMatrixAt(i, this.ringDummy.matrix);
      this.ringFadeArray[i] = (1.0 - f) * 0.90;
    }
    if (anyRings || this._hadRings) {
      this.ringMesh.instanceMatrix.needsUpdate = true;
      this.ringFadeAttr.needsUpdate = true;
      this._hadRings = anyRings;
    }
    this.ringMesh.visible = anyRings;

    // --- 7. ACTUALIZAR PARTÍCULAS MÁGICAS INSTANCIADAS (evita subir GPU si está vacío) ---
    let anyParticles = false;
    for (let i = 0; i < this.maxParticles; i++) {
      const p = this.pPool[i];
      if (!p.active) {
        this.pDummy.scale.setScalar(0);
      } else {
        p.age += safeDt;
        if (p.age >= p.maxAge) {
          p.active = false;
          this.pDummy.scale.setScalar(0);
        } else {
          anyParticles = true;
          const f = p.age / p.maxAge;
          p.pos.addScaledVector(p.vel, safeDt);
          p.vel.multiplyScalar(0.95);
          const env = Math.sin(Math.min(1, f) * Math.PI);
          this.pDummy.position.copy(p.pos);
          this.pDummy.quaternion.copy(camQuat);
          this.pDummy.scale.setScalar(p.scale * env);
        }
      }
      if (anyParticles || this._hadParticles) {
        this.pDummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, this.pDummy.matrix);
      }
    }
    if (anyParticles || this._hadParticles) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
      this._hadParticles = anyParticles;
    }
    this.particleMesh.visible = anyParticles;
  }
}
