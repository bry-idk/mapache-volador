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
  time
} from 'three/tsl';

/**
 * Construye un rayo eléctrico 3D con grosor real (cinta doble perpendicular / cruzada)
 * para que sea claramente visible y capture el Bloom en WebGPU y WebGL2.
 */
function createLightningBoltMesh(segments, material) {
  const quadVerts = segments * 2 * 4; // 2 planos cruzados por segmento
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

function updateLightningBolt(bolt, start, end, jitterAmp, width, seedPhase) {
  const { pts, segments, positions, posAttr } = bolt;
  _lDir.subVectors(end, start);
  const totalLen = _lDir.length();
  if (totalLen < 0.01) {
    bolt.mesh.visible = false;
    return;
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
      const n1 = Math.sin(i * 12.7 + seedPhase * 29.0) * 0.65 + Math.cos(i * 5.3 - seedPhase * 17.0) * 0.35;
      const n2 = Math.cos(i * 9.1 + seedPhase * 23.0) * 0.65 + Math.sin(i * 6.9 + seedPhase * 13.0) * 0.35;
      p.addScaledVector(_lSideA, n1 * jitterAmp * env);
      p.addScaledVector(_lSideB, n2 * jitterAmp * env);
    }
  }

  let ptr = 0;
  for (let s = 0; s < segments; s++) {
    const p0 = pts[s];
    const p1 = pts[s + 1];
    const fMid = (s + 0.5) / segments;
    const w = width * (0.65 + Math.sin(fMid * Math.PI) * 0.7);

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
}

/**
 * Construye un material TSL de círculo rúnico arcano (sigilos geométricos + glifos + hexagrama morado HDR).
 */
function createRuneCircleMaterial(uOpacity) {
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending
  });
  mat.colorNode = Fn(() => {
    const p = uv().sub(0.5).mul(2.0);
    const r = length(p);
    const ang = atan(p.y, p.x);

    // Anillos concéntricos nítidos
    const outerRing = smoothstep(0.032, 0.008, abs(r.sub(0.88)));
    const midRing = smoothstep(0.025, 0.006, abs(r.sub(0.72)));
    const innerRing = smoothstep(0.024, 0.006, abs(r.sub(0.46)));
    const coreGlow = pow(smoothstep(0.32, 0.0, r), 2.8).mul(0.45);

    // Glifos rúnicos modulados alrededor de la banda entre 0.72 y 0.88
    const inGlyphBand = smoothstep(0.73, 0.76, r).mul(smoothstep(0.87, 0.84, r));
    const runeTicks = smoothstep(0.42, 0.82, sin(ang.mul(24.0))).mul(
      smoothstep(0.15, 0.75, sin(ang.mul(12.0).add(r.mul(26.0))))
    );
    const glyphs = inGlyphBand.mul(runeTicks).mul(1.05);

    // Estrella / hexagrama geométrico giratorio de 6 puntas (dos triángulos)
    const sector1 = abs(cos(ang.mul(1.5).add(0.0))).mul(0.68);
    const star1 = smoothstep(0.028, 0.006, abs(r.sub(float(0.48).div(max(sector1, 0.36))))).mul(smoothstep(0.74, 0.68, r));
    const sector2 = abs(sin(ang.mul(1.5))).mul(0.68);
    const star2 = smoothstep(0.028, 0.006, abs(r.sub(float(0.48).div(max(sector2, 0.36))))).mul(smoothstep(0.74, 0.68, r));

    // Puntos cardinales de energía
    const dots = smoothstep(0.08, 0.02, abs(r.sub(0.59))).mul(smoothstep(0.94, 0.99, cos(ang.mul(6.0))));

    const pattern = clamp(
      outerRing.add(midRing.mul(0.85)).add(innerRing.mul(0.80)).add(glyphs).add(star1.mul(0.82)).add(star2.mul(0.82)).add(dots.mul(1.1)).add(coreGlow),
      0.0,
      1.35
    );

    const pulse = sin(time.mul(6.0)).mul(0.08).add(0.94);
    const deepPurple = vec3(0.48, 0.08, 1.0);
    const brightLavender = vec3(0.92, 0.56, 1.0);
    const col = mix(deepPurple, brightLavender, clamp(pattern.sub(0.45), 0.0, 1.0)).mul(pattern.mul(pulse).mul(1.38));
    const alpha = clamp(pattern.mul(uOpacity).mul(smoothstep(1.0, 0.92, r)), 0.0, 1.0);
    return vec4(col, alpha);
  })();
  return mat;
}

/**
 * Sistema completo de Grimorio Arcano flotante y hechizos rúnicos morados:
 * - Libro mágico flotante junto al mapache con cubiertas de cuero/amatista, esquineros de latón,
 *   lomo rúnico y páginas de pergamino que se abren y ondean con tinta violeta brillante.
 * - Doble círculo rúnico contrarrotativo en 3D frente al jinete al conjurar.
 * - Cometas mágicos morados con estela de anillos rúnicos expansivos y explosión arcana.
 * - Rayos eléctricos morados 3D reales (cintas cruzadas HDR) entre páginas, runas y proyectil.
 * - Sistema instanciado de chispas, estrellas y motas mágicas moradas/lavanda.
 */
export class GrimoireSpellSystem {
  constructor(scene, dragonflyRoot) {
    this.scene = scene;
    this.dragonflyRoot = dragonflyRoot;

    this.castEnergy = 0;       // 0 reposo -> 1 conjuro máximo
    this.cooldown = 0;
    this.lastBoltSeed = 0;
    this.showcaseHold = 0;     // Para ?cast=1 en verificación visual

    this.uBookGlow = uniform(0.28);
    this.uOuterRuneOpacity = uniform(0.0);
    this.uInnerRuneOpacity = uniform(0.0);

    this._buildBook();
    this._buildCastingCircles();
    this._buildLightningPool();
    this._buildProjectiles();
    this._buildParticles();

    this._tmpOrigin = new THREE.Vector3();
    this._tmpForward = new THREE.Vector3();
    this._tmpRight = new THREE.Vector3();
    this._tmpUp = new THREE.Vector3();
    this._tmpA = new THREE.Vector3();
    this._tmpB = new THREE.Vector3();
    this._tmpQuat = new THREE.Quaternion();
  }

  _buildBook() {
    this.bookAnchor = new THREE.Group();
    this.bookAnchor.name = 'arcaneGrimoire';
    this.bookAnchor.position.set(-0.58, 0.74, -0.46);
    this.dragonflyRoot.add(this.bookAnchor);

    this.bookBody = new THREE.Group();
    this.bookAnchor.add(this.bookBody);

    const coverMat = new THREE.MeshPhysicalNodeMaterial({
      color: 0x260c42,
      roughness: 0.48,
      metalness: 0.14,
      sheen: 0.72,
      sheenColor: 0x9945ff,
      clearcoat: 0.28
    });
    const brassMat = new THREE.MeshPhysicalNodeMaterial({
      color: 0xdca84a,
      metalness: 0.94,
      roughness: 0.20,
      clearcoat: 0.45
    });
    const runeGemMat = new THREE.MeshBasicNodeMaterial({
      color: new THREE.Color(0xc26eff).multiplyScalar(2.1)
    });

    // Página mágica con diagramas rúnicos violetas que brillan intensamente al lanzar
    this.pageMat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.85,
      metalness: 0.0,
      side: THREE.DoubleSide
    });
    this.pageMat.colorNode = Fn(() => {
      const u = uv().x;
      const v = uv().y;
      const parchment = mix(vec3(0.86, 0.79, 0.64), vec3(0.95, 0.90, 0.78), smoothstep(0.0, 0.2, u).mul(smoothstep(1.0, 0.8, u)));
      const d = length(vec2(u.sub(0.5), v.sub(0.5)).mul(vec2(1.0, 1.25)));
      const sigil = smoothstep(0.04, 0.01, abs(d.sub(0.24))).mul(0.85);
      const lines = smoothstep(0.35, 0.85, sin(v.mul(48.0))).mul(smoothstep(0.18, 0.26, u)).mul(smoothstep(0.82, 0.74, u)).mul(0.55);
      const ink = clamp(sigil.add(lines), 0.0, 1.0);
      return mix(parchment, vec3(0.52, 0.12, 0.92), ink.mul(0.75));
    })();
    this.pageMat.emissiveNode = Fn(() => {
      const u = uv().x;
      const v = uv().y;
      const d = length(vec2(u.sub(0.5), v.sub(0.5)).mul(vec2(1.0, 1.25)));
      const sigil = smoothstep(0.042, 0.008, abs(d.sub(0.24)));
      const innerDot = smoothstep(0.09, 0.02, d);
      const lines = smoothstep(0.45, 0.90, sin(v.mul(48.0))).mul(smoothstep(0.18, 0.26, u)).mul(smoothstep(0.82, 0.74, u)).mul(0.55);
      const glow = clamp(sigil.add(innerDot.mul(0.9)).add(lines), 0.0, 1.2);
      return vec3(0.76, 0.28, 1.0).mul(glow.mul(this.uBookGlow.mul(2.4)));
    })();

    // Lomo ornamentado de latón con runa morada
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.048, 0.36), coverMat);
    spine.castShadow = true;
    this.bookBody.add(spine);
    const spineGem = new THREE.Mesh(new THREE.OctahedronGeometry(0.026, 0), runeGemMat);
    spineGem.position.set(0, -0.026, 0);
    spineGem.scale.set(0.85, 0.65, 1.6);
    this.bookBody.add(spineGem);

    // Cubierta izquierda y derecha articuladas con esquineros dorados y bloques de pergamino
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

      // Esquineros de latón
      for (const cz of [-0.165, 0.165]) {
        const corner = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.030, 0.048), brassMat);
        corner.position.set(dir * 0.23, 0, cz);
        pivot.add(corner);
      }

      // Gema amatista en la tapa exterior
      const outerGem = new THREE.Mesh(new THREE.OctahedronGeometry(0.032, 0), runeGemMat);
      outerGem.scale.set(1.0, 0.45, 1.35);
      outerGem.position.set(dir * 0.125, -0.018, 0);
      pivot.add(outerGem);

      // Bloque grueso de páginas crema + hoja rúnica iluminada superior
      const pages = new THREE.Mesh(new THREE.BoxGeometry(0.225, 0.042, 0.33), this.pageMat);
      pages.position.set(dir * 0.115, 0.028, 0);
      pivot.add(pages);
    };

    buildWingSide(this.leftCoverPivot, -1);
    buildWingSide(this.rightCoverPivot, 1);

    // 2 hojas mágicas que aletean al abrir/lanzar hechizos
    const flapGeo = new THREE.PlaneGeometry(0.22, 0.32, 6, 1);
    flapGeo.translate(0.11, 0, 0);
    this.flutterPages = [];
    for (let i = 0; i < 2; i++) {
      const piv = new THREE.Group();
      piv.position.set(0, 0.052 + i * 0.004, 0);
      const mesh = new THREE.Mesh(flapGeo, this.pageMat);
      mesh.rotation.x = -Math.PI / 2;
      piv.add(mesh);
      this.bookBody.add(piv);
      this.flutterPages.push(piv);
    }

    // Mini aura morada suave alrededor del grimorio
    const auraGeo = new THREE.PlaneGeometry(0.75, 0.75);
    const auraMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending
    });
    auraMat.colorNode = Fn(() => {
      const d = length(uv().sub(0.5).mul(2.0));
      const g = pow(smoothstep(1.0, 0.0, d), 2.8);
      return vec4(vec3(0.58, 0.14, 1.0).mul(1.1), g.mul(this.uBookGlow.mul(0.32)));
    })();
    this.bookAura = new THREE.Mesh(auraGeo, auraMat);
    this.bookAura.rotation.x = -Math.PI / 2;
    this.bookAura.position.y = 0.06;
    this.bookBody.add(this.bookAura);
  }

  _buildCastingCircles() {
    this.circleGroup = new THREE.Group();
    this.circleGroup.position.set(-0.08, 1.02, -2.18);
    this.dragonflyRoot.add(this.circleGroup);

    this.outerRuneCircle = new THREE.Mesh(
      new THREE.PlaneGeometry(2.75, 2.75),
      createRuneCircleMaterial(this.uOuterRuneOpacity)
    );
    this.circleGroup.add(this.outerRuneCircle);

    this.innerRuneCircle = new THREE.Mesh(
      new THREE.PlaneGeometry(1.65, 1.65),
      createRuneCircleMaterial(this.uInnerRuneOpacity)
    );
    this.innerRuneCircle.position.z = -0.22;
    this.circleGroup.add(this.innerRuneCircle);

    this.coreRuneCircle = new THREE.Mesh(
      new THREE.PlaneGeometry(0.95, 0.95),
      createRuneCircleMaterial(this.uInnerRuneOpacity)
    );
    this.coreRuneCircle.position.z = -0.4;
    this.circleGroup.add(this.coreRuneCircle);

    // Luces reales violetas: iluminan mapache, capa y libélula al lanzar
    this.circleLight = new THREE.PointLight(0x9a4dff, 0, 9, 1.6);
    this.circleLight.position.set(0, 0, -0.6);
    this.circleGroup.add(this.circleLight);
    this.bookLight = new THREE.PointLight(0xc084ff, 0, 4, 1.8);
    this.bookLight.position.set(0, 0.35, 0);
    this.bookAnchor.add(this.bookLight);
  }

  _buildLightningPool() {
    this.lightningMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending
    });
    this.lightningMat.colorNode = Fn(() => {
      const across = abs(uv().y.sub(0.5)).mul(2.0);
      const core = pow(smoothstep(1.0, 0.0, across), 2.8);
      const hotWhite = smoothstep(0.66, 1.0, core);
      const col = mix(vec3(0.56, 0.10, 1.0), vec3(1.0, 0.80, 1.0), hotWhite).mul(2.0);
      return vec4(col, core);
    })();

    // 4 rayos locales en el conjuro (grimorio -> círculo rúnico -> arco frontal)
    this.castBolts = [];
    for (let i = 0; i < 4; i++) {
      const bolt = createLightningBoltMesh(8, this.lightningMat);
      this.dragonflyRoot.add(bolt.mesh);
      this.castBolts.push(bolt);
    }

    // 6 rayos en espacio mundial para proyectiles en vuelo y explosiones arcanas
    this.worldBolts = [];
    for (let i = 0; i < 6; i++) {
      const bolt = createLightningBoltMesh(10, this.lightningMat);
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
      blending: THREE.AdditiveBlending
    });
    this.ringMat.colorNode = Fn(() => {
      const d = length(uv().sub(0.5).mul(2.0));
      const band = smoothstep(0.14, 0.02, abs(d.sub(0.76)));
      const inner = smoothstep(0.06, 0.01, abs(d.sub(0.52))).mul(0.7);
      const col = mix(vec3(0.58, 0.12, 1.0), vec3(1.0, 0.78, 1.0), band);
      return vec4(col.mul(1.9), clamp(band.add(inner), 0.0, 1.0));
    })();

    const coreMat = new THREE.MeshBasicNodeMaterial({
      color: new THREE.Color(0xe6beff).multiplyScalar(2.1)
    });
    const auraMat = new THREE.MeshBasicNodeMaterial({
      color: new THREE.Color(0x8820ff).multiplyScalar(1.5),
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });

    const coreGeo = new THREE.SphereGeometry(0.28, 12, 10);
    const auraGeo = new THREE.SphereGeometry(0.56, 14, 12);
    const haloGeo = new THREE.PlaneGeometry(2.1, 2.1);

    for (let i = 0; i < 5; i++) {
      const g = new THREE.Group();
      g.visible = false;
      const core = new THREE.Mesh(coreGeo, coreMat);
      const aura = new THREE.Mesh(auraGeo, auraMat);
      const halo = new THREE.Mesh(haloGeo, this.ringMat);
      g.add(core, aura, halo);
      this.scene.add(g);

      this.projectiles.push({
        active: false,
        group: g,
        halo,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 2.2
      });
    }

    // Estela / explosión de anillos rúnicos expansivos en espacio mundial
    this.shockRings = [];
    const srGeo = new THREE.PlaneGeometry(1.0, 1.0);
    for (let i = 0; i < 10; i++) {
      const mat = new THREE.MeshBasicNodeMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending
      });
      const uFade = uniform(0.0);
      mat.colorNode = Fn(() => {
        const p = uv().sub(0.5).mul(2.0);
        const r = length(p);
        const ang = atan(p.y, p.x);
        const ring = smoothstep(0.10, 0.015, abs(r.sub(0.76)));
        const ticks = smoothstep(0.35, 0.85, sin(ang.mul(16.0))).mul(smoothstep(0.18, 0.02, abs(r.sub(0.64))));
        const m = clamp(ring.add(ticks.mul(0.8)), 0.0, 1.0);
        const col = mix(vec3(0.54, 0.10, 1.0), vec3(0.95, 0.72, 1.0), ring);
        return vec4(col.mul(1.65), m.mul(uFade));
      })();
      const mesh = new THREE.Mesh(srGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.shockRings.push({ active: false, mesh, uFade, age: 0, maxAge: 0.9, startScale: 1.0, endScale: 5.5 });
    }
    this.ringCursor = 0;
  }

  _buildParticles() {
    this.maxParticles = 96;
    this.pCursor = 0;
    this.pPool = [];
    this.pDummy = new THREE.Object3D();

    const geo = new THREE.PlaneGeometry(0.15, 0.15);
    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending
    });
    mat.colorNode = Fn(() => {
      const p = uv().sub(0.5).mul(2.0);
      // Chispa estelar fina de 4 puntas estilizada (nítida y mágica, nunca cuadrada)
      const crossStar = pow(smoothstep(0.36, 0.0, abs(p.x)).mul(smoothstep(1.0, 0.0, abs(p.y)))
        .add(smoothstep(0.36, 0.0, abs(p.y)).mul(smoothstep(1.0, 0.0, abs(p.x)))), 1.4);
      const pinCore = pow(smoothstep(0.55, 0.0, length(p)), 2.8);
      const m = clamp(crossStar.mul(0.75).add(pinCore), 0.0, 1.0);
      const col = mix(vec3(0.58, 0.10, 1.0), vec3(1.0, 0.84, 1.0), pinCore);
      return vec4(col.mul(1.85), m.mul(0.90));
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
    const sr = this.shockRings[this.ringCursor];
    this.ringCursor = (this.ringCursor + 1) % this.shockRings.length;
    sr.active = true;
    sr.mesh.visible = true;
    sr.mesh.position.copy(pos);
    sr.mesh.quaternion.copy(quat);
    sr.startScale = startScale;
    sr.endScale = endScale;
    sr.age = 0;
    sr.maxAge = maxAge;
    sr.uFade.value = 0.95;
  }

  /**
   * Lanza un hechizo de runas arcanas moradas desde el grimorio hacia la dirección de vuelo.
   */
  cast(flightState, audio = null, elapsed = 0) {
    if (this.cooldown > 0) return false;
    this.cooldown = 0.34;
    this.castEnergy = 1.0;

    this.dragonflyRoot.updateMatrixWorld(true);
    this._tmpQuat.copy(flightState.quaternion);
    this._tmpForward.set(0, 0, -1).applyQuaternion(this._tmpQuat).normalize();
    this._tmpRight.set(1, 0, 0).applyQuaternion(this._tmpQuat).normalize();
    this._tmpUp.set(0, 1, 0).applyQuaternion(this._tmpQuat).normalize();

    this.circleGroup.getWorldPosition(this._tmpOrigin);

    // Anillo rúnico de lanzamiento que queda flotando y expandiéndose en el cielo
    this._spawnShockRing(this._tmpOrigin, this._tmpQuat, 1.3, 5.2, 0.85);

    // Activar un proyectil mágico morado veloz
    const proj = this.projectiles.find((p) => !p.active) || this.projectiles[0];
    proj.active = true;
    proj.group.visible = true;
    proj.pos.copy(this._tmpOrigin);
    proj.vel.copy(this._tmpForward).multiplyScalar(Math.max(48, flightState.speed + 42));
    proj.age = 0;
    proj.maxAge = 2.1;

    // Ráfaga radial de chispas rúnicas moradas/lavanda desde el sello mágico
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * Math.PI * 2 + Math.random() * 0.25;
      const spd = 2.8 + Math.random() * 5.2;
      this._tmpA.copy(this._tmpRight).multiplyScalar(Math.cos(a) * spd)
        .addScaledVector(this._tmpUp, Math.sin(a) * spd)
        .addScaledVector(this._tmpForward, 4.0 + Math.random() * 12.0);
      this._spawnParticle(this._tmpOrigin, this._tmpA, 0.8 + Math.random() * 1.15, 0.65 + Math.random() * 0.55);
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
    const bob = Math.sin(elapsed * 2.4) * 0.075;
    const driftX = -0.58 - this.castEnergy * 0.06 + Math.sin(elapsed * 1.7) * 0.035;
    const driftY = 0.74 + bob * 0.8 + this.castEnergy * 0.08;
    const driftZ = -0.46 - this.castEnergy * 0.18;
    this.bookAnchor.position.set(driftX, driftY, driftZ);

    // Se inclina hacia el mapache y se abre de par en par al lanzar
    this.bookBody.rotation.x = THREE.MathUtils.lerp(0.46, 0.72, this.castEnergy);
    this.bookBody.rotation.y = THREE.MathUtils.lerp(0.55, 0.16, this.castEnergy);
    this.bookBody.rotation.z = Math.sin(elapsed * 1.9) * 0.05;

    const openAngle = THREE.MathUtils.lerp(0.48, 0.14, this.castEnergy) + Math.sin(elapsed * 3.0) * 0.04;
    this.leftCoverPivot.rotation.z = -openAngle;
    this.rightCoverPivot.rotation.z = openAngle;

    for (let i = 0; i < this.flutterPages.length; i++) {
      const f = Math.sin(elapsed * (3.5 + this.castEnergy * 9.0) + i * 2.1);
      this.flutterPages[i].rotation.z = f * (0.28 + this.castEnergy * 0.92);
    }

    this.uBookGlow.value = 0.30 + this.castEnergy * 1.15 + Math.sin(elapsed * 5.0) * 0.06;

    // --- 2. CÍRCULOS RÚNICOS CONTRARROTATIVOS ---
    const cScale = 0.45 + this.castEnergy * 0.65;
    this.circleGroup.scale.setScalar(cScale);
    this.outerRuneCircle.rotation.z = elapsed * 1.15;
    this.innerRuneCircle.rotation.z = -elapsed * 1.95;
    this.coreRuneCircle.rotation.z = elapsed * 3.1;
    const flick = 0.85 + Math.sin(elapsed * 41.0) * 0.1 + Math.sin(elapsed * 17.0) * 0.08;
    this.circleLight.intensity = this.castEnergy * 38 * flick;
    this.bookLight.intensity = 1.2 + this.castEnergy * 9 * flick;
    this.uOuterRuneOpacity.value = Math.min(1, this.castEnergy * 1.25);
    this.uInnerRuneOpacity.value = Math.min(1, this.castEnergy * 1.45);
    this.circleGroup.visible = this.castEnergy > 0.02;

    // --- 3. RAYOS ELÉCTRICOS MORADOS ENTRE GRIMORIO Y RUNAS ---
    const showCastBolts = this.castEnergy > 0.12;
    this.lastBoltSeed = Math.floor(elapsed * 18.0) * 0.17;
    if (showCastBolts) {
      const bOrigin = this.bookAnchor.position;
      for (let i = 0; i < this.castBolts.length; i++) {
        const ang = elapsed * 2.4 + (i / this.castBolts.length) * Math.PI * 2;
        const rad = (i % 2 === 0 ? 1.28 : 0.78) * cScale;
        this._tmpA.set(bOrigin.x, bOrigin.y + 0.08, bOrigin.z - 0.05);
        this._tmpB.set(
          this.circleGroup.position.x + Math.cos(ang) * rad,
          this.circleGroup.position.y + Math.sin(ang) * rad,
          this.circleGroup.position.z - (i % 2 === 0 ? 0.0 : 0.18)
        );
        updateLightningBolt(this.castBolts[i], this._tmpA, this._tmpB, 0.24, 0.032 * this.castEnergy, this.lastBoltSeed + i * 2.3);
      }
    } else {
      for (const b of this.castBolts) b.mesh.visible = false;
    }

    // --- 4. MOTAS AMBIENTALES DEL GRIMORIO ---
    if (Math.random() < (0.28 + this.castEnergy * 0.65)) {
      this.bookAnchor.getWorldPosition(this._tmpOrigin);
      this._tmpA.set((Math.random() - 0.5) * 0.35, 0.4 + Math.random() * 0.8, (Math.random() - 0.5) * 0.35);
      this._tmpOrigin.x += (Math.random() - 0.5) * 0.45;
      this._tmpOrigin.y += 0.08;
      this._tmpOrigin.z += (Math.random() - 0.5) * 0.45;
      this._spawnParticle(this._tmpOrigin, this._tmpA, 0.45 + Math.random() * 0.55, 0.75 + Math.random() * 0.5);
    }

    // --- 5. PROYECTILES ARCANOS EN VUELO + ESTELA DE RAYOS Y ANILLOS ---
    for (const b of this.worldBolts) b.mesh.visible = false;
    let wBoltIdx = 0;

    for (let i = 0; i < this.projectiles.length; i++) {
      const pr = this.projectiles[i];
      if (!pr.active) continue;
      pr.age += safeDt;
      if (pr.age >= pr.maxAge) {
        // Explosión mágica morada al final del alcance
        this._spawnShockRing(pr.pos, camera.quaternion, 1.0, 9.5, 0.95);
        for (let k = 0; k < 24; k++) {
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
      pr.halo.quaternion.copy(camera.quaternion);
      pr.halo.rotation.z = elapsed * 4.5;

      // Estela densa de chispas violeta
      if (Math.random() < 0.85) {
        this._tmpA.set((Math.random() - 0.5) * 2.2, (Math.random() - 0.5) * 2.2, (Math.random() - 0.5) * 2.2);
        this._spawnParticle(pr.pos, this._tmpA, 0.85 + Math.random() * 0.95, 0.5 + Math.random() * 0.35);
      }

      // Rayo eléctrico morado conectando la estela del hechizo hacia el cometa
      if (wBoltIdx < this.worldBolts.length) {
        this._tmpA.set(prevPosX - pr.vel.x * 0.14, prevPosY - pr.vel.y * 0.14, prevPosZ - pr.vel.z * 0.14);
        updateLightningBolt(this.worldBolts[wBoltIdx++], this._tmpA, pr.pos, 0.65, 0.085, this.lastBoltSeed + i * 3.1);
      }
      if (wBoltIdx < this.worldBolts.length) {
        this._tmpA.copy(pr.pos).add(new THREE.Vector3(Math.sin(elapsed * 9 + i) * 2.2, Math.cos(elapsed * 11 + i) * 2.0, Math.sin(elapsed * 7 - i) * 2.2));
        updateLightningBolt(this.worldBolts[wBoltIdx++], pr.pos, this._tmpA, 0.42, 0.055, this.lastBoltSeed + i * 5.7);
      }
    }

    // --- 6. ANILLOS RÚNICOS EXPANSIVOS ---
    for (let i = 0; i < this.shockRings.length; i++) {
      const sr = this.shockRings[i];
      if (!sr.active) continue;
      sr.age += safeDt;
      if (sr.age >= sr.maxAge) {
        sr.active = false;
        sr.mesh.visible = false;
        continue;
      }
      const f = sr.age / sr.maxAge;
      const eased = 1.0 - Math.pow(1.0 - f, 3.0);
      sr.mesh.scale.setScalar(THREE.MathUtils.lerp(sr.startScale, sr.endScale, eased));
      sr.uFade.value = (1.0 - f) * 0.92;
    }

    // --- 7. ACTUALIZAR PARTÍCULAS MÁGICAS INSTANCIADAS ---
    const camQuat = camera.quaternion;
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
          const f = p.age / p.maxAge;
          p.pos.addScaledVector(p.vel, safeDt);
          p.vel.multiplyScalar(0.95);
          const env = Math.sin(Math.min(1, f) * Math.PI);
          this.pDummy.position.copy(p.pos);
          this.pDummy.quaternion.copy(camQuat);
          this.pDummy.scale.setScalar(p.scale * env);
        }
      }
      this.pDummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, this.pDummy.matrix);
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
  }
}
