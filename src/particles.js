import * as THREE from 'three/webgpu';
import {
  Fn,
  uniform,
  float,
  vec3,
  vec4,
  mix,
  smoothstep,
  pow,
  length,
  uv
} from 'three/tsl';
import { PRESETS, PARAMS } from './config.js';

/**
 * Sistema de partículas atmosféricas AAA (shaders compartidos mínimos):
 * 1) Motas doradas flotantes envueltas alrededor del jugador (1 InstancedMesh).
 * 2) 4 estelas de vórtice en puntas de ala (intensifican en giros y toneles 360°).
 * 3) Trazos radiales estilizados de velocidad en sprint y picados (1 InstancedMesh).
 * 4) Ráfagas de niebla suave al atravesar cúmulos (1 InstancedMesh).
 * 5) Chispas/destellos iridiscentes desprendidos de las alas en sprint y giros 360° (1 InstancedMesh).
 */
export class AtmosphericParticles {
  constructor(scene, wingTips) {
    this.scene = scene;
    this.wingTips = wingTips;
    const p = PRESETS[PARAMS.preset];
    this.uMoteColor = uniform(new THREE.Color(p.sunColor));
    this.uCloudColor = uniform(new THREE.Color(p.cloudLit));
    this.uStreakOpacity = uniform(0.0);
    this.uTrailAlpha = uniform(0.0);

    this.moteCount = 340;
    this.moteRadius = 74;
    this.moteData = [];
    this.moteDummy = new THREE.Object3D();
    this._createGoldenMotes();

    this.trailLength = 24;
    this.trails = this._createWingTrails();

    this.streakCount = 52;
    this.streakData = [];
    this.streakDummy = new THREE.Object3D();
    this._createSpeedStreaks();

    this.mistCount = 32;
    this.mistCursor = 0;
    this.mistPool = [];
    this.mistDummy = new THREE.Object3D();
    this._createCloudMistPuffs();

    this.sparkCount = 64;
    this.sparkCursor = 0;
    this.sparkPool = [];
    this.sparkDummy = new THREE.Object3D();
    this._createWingSparkles();

    this.tmpVec = new THREE.Vector3();
    this.tmpDir = new THREE.Vector3();
    this.tmpRight = new THREE.Vector3();
    this.tmpUp = new THREE.Vector3();
  }

  _createGoldenMotes() {
    const geo = new THREE.PlaneGeometry(0.42, 0.42);
    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending
    });

    mat.colorNode = Fn(() => {
      const c = uv().sub(0.5).mul(2.0);
      const d = length(c);
      const glow = pow(smoothstep(1.0, 0.0, d), 2.2);
      const col = mix(this.uMoteColor, vec3(1.0, 0.98, 0.92), smoothstep(0.5, 0.0, d));
      return vec4(col.mul(1.9), glow.mul(0.55));
    })();

    this.moteMesh = new THREE.InstancedMesh(geo, mat, this.moteCount);
    this.moteMesh.frustumCulled = false;

    for (let i = 0; i < this.moteCount; i++) {
      this.moteData.push({
        pos: new THREE.Vector3(
          (Math.random() - 0.5) * this.moteRadius * 2,
          (Math.random() - 0.5) * this.moteRadius * 1.1,
          (Math.random() - 0.5) * this.moteRadius * 2
        ),
        scale: 0.45 + Math.random() * 1.35,
        phase: Math.random() * Math.PI * 2,
        drift: 0.4 + Math.random() * 0.9
      });
    }
    this.scene.add(this.moteMesh);
  }

  _createWingTrails() {
    const sharedMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending
    });
    sharedMat.colorNode = Fn(() => {
      const uC = uv().x;
      const vC = uv().y;
      const edge = smoothstep(0.0, 0.42, vC).mul(smoothstep(1.0, 0.58, vC));
      const fade = pow(float(1.0).sub(uC), 1.65).mul(smoothstep(0.0, 0.08, uC));
      const tint = mix(vec3(0.55, 0.95, 1.0), this.uMoteColor, 0.35);
      return vec4(tint.mul(1.25), edge.mul(fade).mul(this.uTrailAlpha));
    })();

    const trails = [];
    for (let t = 0; t < 4; t++) {
      const n = this.trailLength;
      const positions = new Float32Array(n * 2 * 3);
      const uvs = new Float32Array(n * 2 * 2);
      const indices = [];
      for (let i = 0; i < n; i++) {
        const u = i / (n - 1);
        uvs[i * 4 + 0] = u;
        uvs[i * 4 + 1] = 0;
        uvs[i * 4 + 2] = u;
        uvs[i * 4 + 3] = 1;
        if (i < n - 1) {
          const a = i * 2;
          indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      }
      const geo = new THREE.BufferGeometry();
      const posAttr = new THREE.BufferAttribute(positions, 3);
      posAttr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', posAttr);
      geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geo.setIndex(indices);

      const mesh = new THREE.Mesh(geo, sharedMat);
      mesh.frustumCulled = false;
      this.scene.add(mesh);

      const history = [];
      for (let i = 0; i < n; i++) history.push(new THREE.Vector3());
      trails.push({ mesh, geo, posAttr, history, initialized: false });
    }
    return trails;
  }

  _createSpeedStreaks() {
    // Trazos finos afilados con desvanecimiento suave en los extremos
    const geo = new THREE.PlaneGeometry(0.052, 6.4);
    geo.rotateX(Math.PI / 2);
    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending
    });
    mat.colorNode = Fn(() => {
      const u = uv().x;
      const v = uv().y;
      const across = smoothstep(0.0, 0.45, u).mul(smoothstep(1.0, 0.55, u));
      const along = smoothstep(0.0, 0.25, v).mul(smoothstep(1.0, 0.72, v));
      const col = mix(vec3(0.88, 0.96, 1.0), this.uMoteColor, 0.30);
      return vec4(col.mul(1.38), across.mul(along).mul(this.uStreakOpacity));
    })();

    this.streakMesh = new THREE.InstancedMesh(geo, mat, this.streakCount);
    this.streakMesh.frustumCulled = false;

    for (let i = 0; i < this.streakCount; i++) {
      const ang = (i / this.streakCount) * Math.PI * 2 + Math.random() * 0.4;
      const rad = 8.4 + Math.random() * 13.5;
      this.streakData.push({
        localX: Math.cos(ang) * rad,
        localY: Math.sin(ang) * rad * 0.64,
        offsetZ: (Math.random() - 0.5) * 62.0,
        speed: 1.0 + Math.random() * 0.75
      });
    }
    this.scene.add(this.streakMesh);
  }

  _createCloudMistPuffs() {
    const geo = new THREE.PlaneGeometry(1, 1);
    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    mat.colorNode = Fn(() => {
      const d = length(uv().sub(0.5).mul(2.0));
      const soft = pow(smoothstep(1.0, 0.08, d), 2.1);
      return vec4(this.uCloudColor, soft.mul(0.24));
    })();

    this.mistMesh = new THREE.InstancedMesh(geo, mat, this.mistCount);
    this.mistMesh.frustumCulled = false;
    this.mistDummy.scale.setScalar(0);
    this.mistDummy.updateMatrix();
    for (let i = 0; i < this.mistCount; i++) {
      this.mistMesh.setMatrixAt(i, this.mistDummy.matrix);
      this.mistPool.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), age: 10, maxAge: 1.2, startScale: 1.2 });
    }
    this.mistMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.mistMesh);
  }

  _createWingSparkles() {
    const geo = new THREE.PlaneGeometry(0.28, 0.28);
    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending
    });
    mat.colorNode = Fn(() => {
      const d = length(uv().sub(0.5).mul(2.0));
      const core = pow(smoothstep(1.0, 0.0, d), 2.6);
      const col = mix(vec3(0.45, 0.96, 0.95), vec3(0.95, 0.72, 1.0), smoothstep(0.0, 0.7, d));
      return vec4(col.mul(2.2), core.mul(0.82));
    })();

    this.sparkMesh = new THREE.InstancedMesh(geo, mat, this.sparkCount);
    this.sparkMesh.frustumCulled = false;
    this.sparkDummy.scale.setScalar(0);
    this.sparkDummy.updateMatrix();
    for (let i = 0; i < this.sparkCount; i++) {
      this.sparkMesh.setMatrixAt(i, this.sparkDummy.matrix);
      this.sparkPool.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), age: 10, maxAge: 0.7, scale: 0.7 });
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.sparkMesh);
  }

  applyPreset(presetKey) {
    const p = PRESETS[presetKey] || PRESETS.golden;
    this.uMoteColor.value.setHex(p.sunColor);
    this.uCloudColor.value.setHex(p.cloudLit);
  }

  _spawnMist(pos, vel) {
    const p = this.mistPool[this.mistCursor];
    this.mistCursor = (this.mistCursor + 1) % this.mistCount;
    p.pos.copy(pos);
    p.pos.x += (Math.random() - 0.5) * 2.4;
    p.pos.y += (Math.random() - 0.5) * 1.4;
    p.pos.z += (Math.random() - 0.5) * 2.4;
    p.vel.copy(vel).multiplyScalar(0.18);
    p.vel.y += 0.6 + Math.random() * 0.9;
    p.age = 0;
    p.maxAge = 0.8 + Math.random() * 0.65;
    p.startScale = 1.6 + Math.random() * 2.0;
  }

  _spawnSparkle(worldPos) {
    const sp = this.sparkPool[this.sparkCursor];
    this.sparkCursor = (this.sparkCursor + 1) % this.sparkCount;
    sp.pos.copy(worldPos);
    sp.vel.set((Math.random() - 0.5) * 3.5, (Math.random() - 0.5) * 2.5, (Math.random() - 0.5) * 3.5);
    sp.age = 0;
    sp.maxAge = 0.45 + Math.random() * 0.45;
    sp.scale = 0.55 + Math.random() * 0.95;
  }

  update(dt, elapsed, playerPos, playerQuat, flightState, cloudImmersion, camera) {
    const camQuat = camera.quaternion;
    const R = this.moteRadius;
    const sprintEnergy = flightState.sprintEnergy || 0;
    const rollEnergy = Math.min(1, Math.abs(flightState.rollRate || 0) * 0.2);

    // 1. Motas doradas
    for (let i = 0; i < this.moteCount; i++) {
      const m = this.moteData[i];
      m.pos.y += Math.sin(elapsed * m.drift + m.phase) * dt * 0.55;
      const dx = m.pos.x - playerPos.x;
      const dy = m.pos.y - playerPos.y;
      const dz = m.pos.z - playerPos.z;
      if (dx > R) m.pos.x -= R * 2;
      else if (dx < -R) m.pos.x += R * 2;
      if (dy > R * 0.55) m.pos.y -= R * 1.1;
      else if (dy < -R * 0.55) m.pos.y += R * 1.1;
      if (dz > R) m.pos.z -= R * 2;
      else if (dz < -R) m.pos.z += R * 2;

      const twinkle = 0.72 + 0.28 * Math.sin(elapsed * 2.6 + m.phase);
      this.moteDummy.position.copy(m.pos);
      this.moteDummy.quaternion.copy(camQuat);
      this.moteDummy.scale.setScalar(m.scale * twinkle);
      this.moteDummy.updateMatrix();
      this.moteMesh.setMatrixAt(i, this.moteDummy.matrix);
    }
    this.moteMesh.instanceMatrix.needsUpdate = true;

    // 2. Estelas de vórtice suaves (sin picos por batido de alas)
    const turnEnergy = Math.min(1, Math.abs(flightState.turnRate || 0) * 1.1);
    const targetTrailAlpha = THREE.MathUtils.clamp(turnEnergy * 0.12 + rollEnergy * 0.22 + sprintEnergy * 0.08, 0.0, 0.24);
    this.uTrailAlpha.value = THREE.MathUtils.lerp(this.uTrailAlpha.value, targetTrailAlpha, Math.min(1, dt * 7));
    const ribbonWidth = 0.020 + turnEnergy * 0.012 + rollEnergy * 0.022;

    for (let t = 0; t < 4; t++) {
      const tr = this.trails[t];
      const showTrail = this.uTrailAlpha.value > 0.015;
      tr.mesh.visible = showTrail;
      this.wingTips[t].getWorldPosition(this.tmpVec);
      if (!tr.initialized) {
        for (let k = 0; k < this.trailLength; k++) tr.history[k].copy(this.tmpVec);
        tr.initialized = true;
      } else {
        // Suavizado temporal para seguir la trayectoria del vuelo en vez del zigzag rápido del aleteo
        const headLerp = Math.min(1, dt * 11.0);
        tr.history[0].lerp(this.tmpVec, headLerp);
        for (let k = this.trailLength - 1; k > 0; k--) {
          tr.history[k].lerp(tr.history[k - 1], Math.min(1, dt * 16.0));
        }
        // Suavizado laplaciano in-place (3 pasadas) solo cuando la estela es visible
        if (showTrail) {
          for (let pass = 0; pass < 3; pass++) {
            for (let k = 1; k < this.trailLength - 1; k++) {
              const prev = tr.history[k - 1];
              const cur = tr.history[k];
              const next = tr.history[k + 1];
              cur.x = prev.x * 0.25 + cur.x * 0.5 + next.x * 0.25;
              cur.y = prev.y * 0.25 + cur.y * 0.5 + next.y * 0.25;
              cur.z = prev.z * 0.25 + cur.z * 0.5 + next.z * 0.25;
            }
          }
        }
      }

      if (showTrail) {
        const arr = tr.posAttr.array;
        for (let k = 0; k < this.trailLength; k++) {
          const pt = tr.history[k];
          const w = ribbonWidth * (1.0 - k / this.trailLength);
          arr[k * 6 + 0] = pt.x;
          arr[k * 6 + 1] = pt.y + w;
          arr[k * 6 + 2] = pt.z;
          arr[k * 6 + 3] = pt.x;
          arr[k * 6 + 4] = pt.y - w;
          arr[k * 6 + 5] = pt.z;
        }
        tr.posAttr.needsUpdate = true;
      }

      // Chispas iridiscentes al esprintar o hacer tonel 360°
      if ((sprintEnergy > 0.25 || rollEnergy > 0.25) && Math.random() < (sprintEnergy * 0.35 + rollEnergy * 0.72)) {
        this._spawnSparkle(this.tmpVec);
      }
    }

    // 3. Trazos de velocidad estilizados (invisibles en crucero normal -> sin carga de GPU)
    const targetStreak = THREE.MathUtils.clamp(sprintEnergy * 0.38 + (flightState.speed - 25) / 28 * 0.14, 0.0, 0.40);
    this.uStreakOpacity.value = THREE.MathUtils.lerp(this.uStreakOpacity.value, targetStreak, Math.min(1, dt * 8));
    const showStreaks = this.uStreakOpacity.value > 0.01;
    this.streakMesh.visible = showStreaks;
    if (showStreaks) {
      this.tmpDir.set(0, 0, -1).applyQuaternion(playerQuat);
      this.tmpRight.set(1, 0, 0).applyQuaternion(playerQuat);
      this.tmpUp.set(0, 1, 0).applyQuaternion(playerQuat);

      for (let i = 0; i < this.streakCount; i++) {
        const s = this.streakData[i];
        s.offsetZ += (flightState.speed * 1.65 * s.speed) * dt;
        if (s.offsetZ > 24) s.offsetZ -= 64;

        this.streakDummy.position
          .copy(playerPos)
          .addScaledVector(this.tmpRight, s.localX)
          .addScaledVector(this.tmpUp, s.localY)
          .addScaledVector(this.tmpDir, -s.offsetZ + 18);
        this.streakDummy.quaternion.copy(playerQuat);
        this.streakDummy.scale.set(1, 1, 1.0 + sprintEnergy * 1.4);
        this.streakDummy.updateMatrix();
        this.streakMesh.setMatrixAt(i, this.streakDummy.matrix);
      }
      this.streakMesh.instanceMatrix.needsUpdate = true;
    }

    // 4. Niebla al atravesar nubes (evita subir instanceMatrix cuando el pool está vacío)
    if (cloudImmersion > 0.12 && Math.random() < cloudImmersion * 0.72) {
      this._spawnMist(playerPos, flightState.velocity);
    }
    let anyMist = false;
    for (let i = 0; i < this.mistCount; i++) {
      const p = this.mistPool[i];
      if (p.age >= p.maxAge) {
        this.mistDummy.scale.setScalar(0);
      } else {
        anyMist = true;
        p.age += dt;
        const f = p.age / p.maxAge;
        p.pos.addScaledVector(p.vel, dt);
        const env = Math.sin(Math.min(1, f) * Math.PI);
        this.mistDummy.position.copy(p.pos);
        this.mistDummy.quaternion.copy(camQuat);
        this.mistDummy.scale.setScalar(p.startScale * (0.4 + f * 1.6) * env);
      }
      if (anyMist || this._hadMist) {
        this.mistDummy.updateMatrix();
        this.mistMesh.setMatrixAt(i, this.mistDummy.matrix);
      }
    }
    if (anyMist || this._hadMist) {
      this.mistMesh.instanceMatrix.needsUpdate = true;
      this._hadMist = anyMist;
    }
    this.mistMesh.visible = anyMist;

    // 5. Actualizar chispas iridiscentes (evita subir instanceMatrix cuando no hay chispas activas)
    let anySpark = false;
    for (let i = 0; i < this.sparkCount; i++) {
      const sp = this.sparkPool[i];
      if (sp.age >= sp.maxAge) {
        this.sparkDummy.scale.setScalar(0);
      } else {
        anySpark = true;
        sp.age += dt;
        const f = sp.age / sp.maxAge;
        sp.pos.addScaledVector(sp.vel, dt);
        const env = (1.0 - f) * Math.sin(Math.min(1, f * 3.0) * Math.PI * 0.5);
        this.sparkDummy.position.copy(sp.pos);
        this.sparkDummy.quaternion.copy(camQuat);
        this.sparkDummy.scale.setScalar(sp.scale * env);
      }
      if (anySpark || this._hadSpark) {
        this.sparkDummy.updateMatrix();
        this.sparkMesh.setMatrixAt(i, this.sparkDummy.matrix);
      }
    }
    if (anySpark || this._hadSpark) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
      this._hadSpark = anySpark;
    }
    this.sparkMesh.visible = anySpark;
  }
}
