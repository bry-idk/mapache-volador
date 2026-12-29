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
  sin,
  max,
  dot,
  normalize,
  uv,
  positionLocal,
  positionWorld,
  time
} from 'three/tsl';
import { PARAMS, PRESETS, applySunDirection } from './config.js';

/**
 * Iluminación HDR cinematográfica, entorno IBL procedural y corrientes térmicas ascendentes.
 */
export class EnvironmentSystem {
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.scene = scene;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envCache = new Map();
    this.envRenderTarget = null;

    this.sunDir = applySunDirection(new THREE.Vector3());
    this.tempVec = new THREE.Vector3();

    const preset = PRESETS[PARAMS.preset];

    // Luz clave solar con sombras de alta resolución acopladas al jugador
    this.sunLight = new THREE.DirectionalLight(preset.sunLightColor, preset.sunLightIntensity);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = 60;
    const f = 5.4;
    this.sunLight.shadow.camera.left = -f;
    this.sunLight.shadow.camera.right = f;
    this.sunLight.shadow.camera.top = f;
    this.sunLight.shadow.camera.bottom = -f;
    this.sunLight.shadow.bias = -0.00045;
    this.sunLight.shadow.normalBias = 0.024;
    this.sunLight.shadow.radius = 2.6;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Rebote celestial / cálido del mar de nubes
    this.hemiLight = new THREE.HemisphereLight(preset.hemiSky, preset.hemiGround, preset.hemiIntensity);
    this.scene.add(this.hemiLight);

    // Luz de contorno cinematográfica (rim light) que realza pelaje y capa morada
    this.rimLight = new THREE.DirectionalLight(preset.rimColor, preset.rimIntensity);
    this.scene.add(this.rimLight);

    // Rebote sutil esmeralda-aguamarina desde abajo para realzar la quitina iridiscente
    this.bounceLight = new THREE.DirectionalLight(preset.bounceColor || 0x3ea89e, preset.bounceIntensity || 0.38);
    this.scene.add(this.bounceLight);

    // Corrientes térmicas sutiles para dar impulso y sensación de cielo vivo
    this.thermalsGroup = new THREE.Group();
    this.scene.add(this.thermalsGroup);
    this.thermals = [];
    this.uThermalTint = uniform(new THREE.Color(preset.sunColor));

    this._createThermals();
    this.applyPreset(PARAMS.preset);
  }

  _buildIBLScene(preset) {
    const envScene = new THREE.Scene();
    const domeGeo = new THREE.SphereGeometry(50, 32, 24);
    const domeMat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide });

    const uZenith = uniform(new THREE.Color(preset.skyZenith));
    const uMid = uniform(new THREE.Color(preset.skyMid));
    const uHorizon = uniform(new THREE.Color(preset.skyHorizon));
    const uSunC = uniform(new THREE.Color(preset.sunColor));
    const uBounce = uniform(new THREE.Color(preset.hemiGround));
    const uSunD = uniform(this.sunDir.clone());

    domeMat.colorNode = Fn(() => {
      const rd = normalize(positionLocal);
      const y = rd.y;
      const topCol = mix(uMid, uZenith, smoothstep(0.0, 0.72, max(y, 0.0)));
      const horBlend = pow(float(1.0).sub(smoothstep(0.0, 0.55, max(y, 0.0))), 2.2);
      const sky = mix(topCol, uHorizon, horBlend).toVar();
      sky.assign(mix(sky, uBounce.mul(0.9), smoothstep(0.04, -0.35, y)));
      const sunGlow = pow(max(dot(rd, uSunD), 0.0), 16.0).mul(2.8);
      const sunSpot = smoothstep(0.992, 0.999, dot(rd, uSunD)).mul(8.5);
      sky.addAssign(uSunC.mul(sunGlow.add(sunSpot)));
      return vec4(sky, 1.0);
    })();

    envScene.add(new THREE.Mesh(domeGeo, domeMat));
    return { envScene, domeGeo, domeMat };
  }

  rebuildEnvironment(presetKey = PARAMS.preset) {
    const cached = this.envCache.get(presetKey);
    if (cached) {
      this.envRenderTarget = cached;
      this.scene.environment = cached.texture;
      this.scene.environmentIntensity = 0.92;
      return;
    }
    const preset = PRESETS[presetKey] || PRESETS.golden;
    const { envScene, domeGeo, domeMat } = this._buildIBLScene(preset);

    try {
      const rt = this.pmrem.fromScene(envScene, 0.035);
      this.envCache.set(presetKey, rt);
      this.envRenderTarget = rt;
      this.scene.environment = rt.texture;
      this.scene.environmentIntensity = 0.92;
    } catch (err) {
      console.warn('PMREM environment fallback skipped:', err);
    } finally {
      domeGeo.dispose();
      domeMat.dispose();
    }
  }

  _createThermals() {
    const thermalCount = 4;
    const sharedRibbonMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending
    });

    sharedRibbonMat.colorNode = Fn(() => {
      const v = uv().x;
      const phaseOffset = positionWorld.x.add(positionWorld.z).mul(0.05);
      const flow = sin(v.mul(10.0).sub(time.mul(1.8)).add(phaseOffset)).mul(0.5).add(0.5);
      const env = smoothstep(0.0, 0.24, v).mul(smoothstep(1.0, 0.76, v));
      const col = mix(vec3(0.95, 0.96, 1.0), this.uThermalTint, 0.55);
      const alpha = env.mul(pow(flow, 2.4)).mul(0.045);
      return vec4(col.mul(1.02), alpha);
    })();

    // Reutilizar 2 geometrías helicoidales compartidas para las 4 térmicas (8 -> 2 BufferGeometries)
    const ribbonGeos = [];
    for (let r = 0; r < 2; r++) {
      const pts = [];
      const baseAngle = (r / 2) * Math.PI * 2;
      const height = 84;
      const turns = 1.8;
      for (let s = 0; s <= 40; s++) {
        const t = s / 40;
        const rad = 14 + Math.sin(t * Math.PI) * 6 + r * 2.0;
        const a = baseAngle + t * turns * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * rad, (t - 0.5) * height, Math.sin(a) * rad));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      ribbonGeos.push(new THREE.TubeGeometry(curve, 52, 0.42, 6, false));
    }

    for (let i = 0; i < thermalCount; i++) {
      const group = new THREE.Group();
      const angle = [0.95, 2.35, -0.75, -2.25][i % 4];
      const dist = 165 + i * 38;
      group.position.set(Math.cos(angle) * dist, -4 + (i % 2) * 18, Math.sin(angle) * dist - 145);

      for (let r = 0; r < 2; r++) {
        const ribbon = new THREE.Mesh(ribbonGeos[r], sharedRibbonMat);
        ribbon.updateMatrix();
        ribbon.matrixAutoUpdate = false;
        group.add(ribbon);
      }

      this.thermalsGroup.add(group);
      this.thermals.push({ group, radius: 22, height: 84, boostCooldown: 0 });
    }
  }

  applyPreset(presetKey) {
    const p = PRESETS[presetKey] || PRESETS.golden;
    this.sunDir = applySunDirection(this.sunDir, PARAMS.sunElevation, PARAMS.sunAzimuth);

    this.sunLight.color.setHex(p.sunLightColor);
    this.baseSunIntensity = p.sunLightIntensity;
    this.sunLight.intensity = p.sunLightIntensity;

    this.hemiLight.color.setHex(p.hemiSky);
    this.hemiLight.groundColor.setHex(p.hemiGround);
    this.hemiLight.intensity = p.hemiIntensity;

    this.rimLight.color.setHex(p.rimColor);
    this.rimLight.intensity = p.rimIntensity;

    if (this.bounceLight) {
      this.bounceLight.color.setHex(p.bounceColor || 0x3ea89e);
      this.bounceLight.intensity = p.bounceIntensity || 0.38;
    }

    this.uThermalTint.value.setHex(p.sunColor);
    this.rebuildEnvironment(presetKey);
  }

  updateSun() {
    this.sunDir = applySunDirection(this.sunDir, PARAMS.sunElevation, PARAMS.sunAzimuth);
  }

  /**
   * Actualiza la cámara de sombras acoplada al mapache (snapped a texeles para evitar shimmer),
   * regula sombra de nubes sobre la luz clave y comprueba corrientes térmicas.
   */
  update(dt, elapsed, playerPos, playerForward, cloudShadow = 0) {
    // Atenuación suave por sombra de cúmulo superior
    const targetSunInt = this.baseSunIntensity * (1.0 - cloudShadow * 0.48);
    this.sunLight.intensity = THREE.MathUtils.lerp(this.sunLight.intensity, targetSunInt, Math.min(1, dt * 4));

    // Snapping suave del shadow frustum acorde al tamaño real del shadow map
    const frustumSize = 10.8;
    const mapRes = Math.max(512, this.sunLight.shadow.mapSize.x || 2048);
    const texelSize = frustumSize / mapRes;
    const snapX = Math.round(playerPos.x / texelSize) * texelSize;
    const snapY = Math.round(playerPos.y / texelSize) * texelSize;
    const snapZ = Math.round(playerPos.z / texelSize) * texelSize;

    this.sunLight.target.position.set(snapX, snapY, snapZ);
    this.sunLight.position.set(
      snapX + this.sunDir.x * 26,
      snapY + this.sunDir.y * 26,
      snapZ + this.sunDir.z * 26
    );
    this.sunLight.target.updateMatrixWorld();

    // Rim light opuesta al sol con ligera elevación para perfilar pelaje y capa
    this.rimLight.position.set(
      playerPos.x - this.sunDir.x * 16 + playerForward.x * 6,
      playerPos.y + 7,
      playerPos.z - this.sunDir.z * 16 + playerForward.z * 6
    );

    if (this.bounceLight) {
      this.bounceLight.position.set(playerPos.x + 2, playerPos.y - 12, playerPos.z + 4);
    }

    // Reciclado y rotación de térmicas
    let inThermal = false;
    for (let i = 0; i < this.thermals.length; i++) {
      const th = this.thermals[i];
      th.group.rotation.y = elapsed * (0.28 + i * 0.04);

      const dx = playerPos.x - th.group.position.x;
      const dz = playerPos.z - th.group.position.z;
      const dy = Math.abs(playerPos.y - th.group.position.y);
      const distXZ = Math.sqrt(dx * dx + dz * dz);

      if (distXZ < th.radius && dy < th.height * 0.55) {
        inThermal = true;
      }

      if (distXZ > 290) {
        const perpX = -playerForward.z;
        const perpZ = playerForward.x;
        const spread = Math.sin(i * 7.4 + elapsed * 0.1) * 140;
        th.group.position.set(
          playerPos.x + playerForward.x * (185 + i * 24) + perpX * spread,
          playerPos.y + Math.sin(i * 2.1) * 18,
          playerPos.z + playerForward.z * (185 + i * 24) + perpZ * spread
        );
      }
    }

    return inThermal;
  }
}
