import * as THREE from 'three/webgpu';
import {
  Fn,
  If,
  Loop,
  uniform,
  float,
  int,
  vec3,
  vec4,
  mix,
  smoothstep,
  clamp,
  dot,
  cross,
  atan,
  sin,
  normalize,
  length,
  exp,
  pow,
  abs,
  max,
  min,
  fract,
  texture3D,
  positionLocal,
  positionWorld,
  modelPosition,
  modelScale,
  cameraPosition,
  screenCoordinate,
  interleavedGradientNoise,
  floor,
  vec2,
  Discard,
  Break
} from 'three/tsl';
import { PARAMS, PRESETS, QUALITY_TIERS, applySunDirection } from './config.js';

const PI = Math.PI;

/**
 * Función de fase dual Henyey-Greenstein en TSL para silver lining realista.
 */
const hgPhase = Fn(([cosTheta, g]) => {
  const g2 = g.mul(g);
  const denom = float(1.0).add(g2).sub(float(2.0).mul(g).mul(cosTheta)).max(0.05);
  return float(1.0).sub(g2).div(pow(denom, 1.5).mul(4.0 * PI));
});

export class SkyAndCloudsSystem {
  constructor(scene, cloudNoise3D) {
    this.scene = scene;
    this.noiseTex = cloudNoise3D;

    const preset = PRESETS[PARAMS.preset];
    const q = QUALITY_TIERS[PARAMS.cloudQuality] || QUALITY_TIERS.medium;

    // Uniforms compartidos entre cielo, mar de nubes y cúmulos 3D
    this.uSunDir = uniform(applySunDirection(new THREE.Vector3()));
    this.uSkyZenith = uniform(new THREE.Color(preset.skyZenith));
    this.uSkyMid = uniform(new THREE.Color(preset.skyMid));
    this.uSkyHorizon = uniform(new THREE.Color(preset.skyHorizon));
    this.uSunColor = uniform(new THREE.Color(preset.sunColor));
    this.uCloudLit = uniform(new THREE.Color(preset.cloudLit));
    this.uCloudMid = uniform(new THREE.Color(preset.cloudMid));
    this.uCloudShadow = uniform(new THREE.Color(preset.cloudShadow));
    this.uCloudSilver = uniform(new THREE.Color(preset.cloudSilver));
    this.uFogColor = uniform(new THREE.Color(preset.fogColor));

    this.uCloudDensity = uniform(PARAMS.cloudDensity);
    this.uCloudCoverage = uniform(PARAMS.cloudCoverage);
    this.uVolumetricRays = uniform(PARAMS.volumetricRays ?? 1.0);
    this.uSkySteps = uniform(q.skySteps);
    this.uCloudSteps = uniform(q.cloudSteps);
    this.uWindOffset = uniform(new THREE.Vector3(0, 0, 0));
    this.uPlayerOffset = uniform(new THREE.Vector3(0, 0, 0));
    this.uCloudImmersion = uniform(0.0);

    this.skyMesh = this._createSkyAndDeck();
    this.scene.add(this.skyMesh);

    this.cloudGroup = new THREE.Group();
    this.scene.add(this.cloudGroup);
    this.cloudFormations = [];
    this.lobes = [];

    this._createFlyThroughClouds();
    this.applyPreset(PARAMS.preset);
  }

  _createSkyAndDeck() {
    const geo = new THREE.SphereGeometry(2200, 32, 20);
    const mat = new THREE.MeshBasicNodeMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false
    });

    const noiseTex = this.noiseTex;
    const uSunDir = this.uSunDir;
    const uSkyZenith = this.uSkyZenith;
    const uSkyMid = this.uSkyMid;
    const uSkyHorizon = this.uSkyHorizon;
    const uSunColor = this.uSunColor;
    const uCloudLit = this.uCloudLit;
    const uCloudMid = this.uCloudMid;
    const uCloudShadow = this.uCloudShadow;
    const uCloudSilver = this.uCloudSilver;
    const uFogColor = this.uFogColor;
    const uCloudDensity = this.uCloudDensity;
    const uCloudCoverage = this.uCloudCoverage;
    const uVolumetricRays = this.uVolumetricRays;
    const uSkySteps = this.uSkySteps;
    const uWindOffset = this.uWindOffset;
    const uPlayerOffset = this.uPlayerOffset;

    // 1 sola lectura texture3D (float(0) para textureSampleLevel seguro en Loop/If WGSL)
    const sampleDeckDensity = Fn(([p, cov]) => {
      const sp = p.mul(0.00215).add(uWindOffset.mul(0.0006));
      const n = texture3D(noiseTex, sp, float(0));

      // Perfil vertical suave abombado arriba y plano abajo
      const hFrac = clamp(p.y.add(165.0).div(130.0), 0.0, 1.0);
      const hShape = smoothstep(0.0, 0.24, hFrac).mul(smoothstep(1.0, 0.45, hFrac));

      const shape = n.r.mul(0.76).add(n.a.mul(0.24));
      const detail = n.g.mul(0.30).add(n.b.mul(0.16)).mul(float(1.12).sub(hFrac.mul(0.45)));
      const carved = shape.sub(detail);
      const thresh = mix(0.62, 0.16, cov);
      return smoothstep(thresh, thresh.add(0.26), carved.mul(hShape.mul(1.26))).max(0.0);
    });

    const sampleHighWisps = Fn(([uvP]) => {
      const n = texture3D(noiseTex, vec3(uvP.x, uvP.y, 0.25), float(0));
      return smoothstep(0.42, 0.84, n.r.mul(0.56).add(n.a.mul(0.44)));
    });

    mat.colorNode = Fn(() => {
      const rd = normalize(positionLocal);
      const cosSun = dot(rd, uSunDir);
      const y = rd.y;

      // 1. Gradiente atmosférico Rayleigh rico: cielo zafiro profundo sobre un horizonte dorado más contenido
      const horizonMix = pow(float(1.0).sub(clamp(y.mul(4.5), 0.0, 1.0)), 2.2);
      const upperMix = smoothstep(0.0, 0.28, clamp(y, 0.0, 1.0));
      const skyBase = mix(uSkyMid, uSkyZenith, upperMix).toVar();
      skyBase.assign(mix(skyBase, uSkyHorizon, horizonMix.mul(0.82)));

      // Bajo el horizonte: tono azulado-dorado suave bajo el mar de nubes
      const belowFade = smoothstep(0.04, -0.32, y);
      skyBase.assign(mix(skyBase, uFogColor.mul(0.82), belowFade.mul(0.88)));

      // 2. Dispersión Mie y disco solar HDR
      const mieBroad = pow(max(cosSun, 0.0), 7.5).mul(0.32);
      const mieTight = pow(max(cosSun, 0.0), 64.0).mul(0.82);
      const sunDisc = smoothstep(0.99905, 0.99968, cosSun).mul(11.0);
      const sunHalo = smoothstep(0.9935, 0.9996, cosSun).mul(1.65);

      const aboveMask = mix(0.32, 1.0, smoothstep(-0.10, 0.14, y));
      skyBase.addAssign(uSunColor.mul(mieBroad.add(mieTight).mul(aboveMask)));
      skyBase.addAssign(uSunColor.mul(sunDisc.add(sunHalo)).mul(smoothstep(-0.06, 0.02, y)));

      // 2B. Estrellas sutiles de cenit al atardecer / crepúsculo (coste cero de geometría)
      const twilightMask = smoothstep(0.26, 0.06, uSunDir.y).mul(smoothstep(0.16, 0.48, y));
      If(twilightMask.greaterThan(0.01), () => {
        const starGrid = rd.xz.div(max(y, 0.12)).mul(52.0);
        const cellId = floor(starGrid);
        const cellUv = fract(starGrid).sub(0.5);
        const rnd = fract(sin(dot(cellId, vec2(127.1, 311.7))).mul(43758.5453));
        const starCore = smoothstep(0.16, 0.02, length(cellUv)).mul(smoothstep(0.955, 0.998, rnd));
        const starTint = mix(vec3(0.82, 0.88, 1.0), vec3(1.0, 0.92, 0.78), fract(rnd.mul(19.7)));
        skyBase.addAssign(starTint.mul(starCore.mul(twilightMask).mul(1.35)));
      });

      // 3. Dos capas de cirros y velos altos (arriba del horizonte) para mayor profundidad atmosférica
      const finalCol = skyBase.toVar();
      If(y.greaterThan(0.02), () => {
        const tHigh = float(420.0).div(max(y, 0.055));
        const hp = uPlayerOffset.xz.mul(0.00018).add(rd.xz.mul(tHigh.mul(0.00055))).add(uWindOffset.xz.mul(0.00014));
        const wisp1 = sampleHighWisps(hp).mul(smoothstep(0.02, 0.22, y)).mul(smoothstep(0.92, 0.34, y));
        const hp2 = uPlayerOffset.xz.mul(0.00011).add(rd.xz.mul(tHigh.mul(0.00105))).add(uWindOffset.xz.mul(0.00024)).add(vec2(0.37, 0.61));
        const wisp2 = sampleHighWisps(hp2).mul(smoothstep(0.04, 0.30, y)).mul(smoothstep(0.78, 0.25, y)).mul(0.45);
        const wisp = clamp(wisp1.add(wisp2), 0.0, 1.0);
        const sunTint = pow(max(cosSun, 0.0), 4.0);
        const wispCol = mix(uCloudMid, uCloudLit, float(0.62).add(sunTint.mul(0.38))).add(uCloudSilver.mul(sunTint.mul(0.22)));
        finalCol.assign(mix(finalCol, wispCol, wisp.mul(0.46).mul(clamp(uCloudCoverage.mul(1.12), 0.15, 1.0))));
      });

      // 4. Raymarching volumétrico del mar infinito de cúmulos bajo el horizonte (IGN blue-noise anti-banding)
      const camAlt = uPlayerOffset.y.clamp(-60.0, 220.0);
      const layerBottom = float(-165.0).sub(camAlt);
      const layerTop = float(-38.0).sub(camAlt);

      If(rd.y.lessThan(0.01), () => {
        const safeY = min(rd.y, -0.025);
        const tStartRaw = layerTop.div(safeY);
        const tEndRaw = layerBottom.div(safeY);
        const tStart = max(0.0, min(tStartRaw, tEndRaw)).toVar();
        const tEnd = min(float(1600.0), max(tStartRaw, tEndRaw)).toVar();

        If(tEnd.greaterThan(tStart), () => {
          const stepsF = clamp(uSkySteps, 8.0, 32.0);
          const dt = tEnd.sub(tStart).div(stepsF);
          const jitter = interleavedGradientNoise(screenCoordinate).mul(0.65);
          const tCur = tStart.add(dt.mul(jitter)).toVar();

          const trans = float(1.0).toVar();
          const accum = vec3(0.0).toVar();
          const phase = mix(hgPhase(cosSun, float(0.72)), hgPhase(cosSun, float(-0.24)), 0.34).mul(2.15);
          const silverMask = pow(max(cosSun, 0.0), 9.0);

          Loop({ start: int(0), end: int(32), type: 'int', condition: '<' }, ({ i }) => {
            If(float(i).greaterThanEqual(stepsF).or(trans.lessThan(0.04)), () => {
              Break();
            });

            const sampleP = vec3(uPlayerOffset.x, 0.0, uPlayerOffset.z)
              .add(rd.mul(tCur))
              .add(vec3(0.0, camAlt, 0.0));
            const dens = sampleDeckDensity(sampleP, uCloudCoverage).mul(uCloudDensity);

            If(dens.greaterThan(0.008), () => {
              const sunP = sampleP.add(uSunDir.mul(48.0));
              const sunOpt = sampleDeckDensity(sunP, uCloudCoverage).mul(2.05).mul(uCloudDensity);

              // Multi-dispersión de 2 octavas con contraste pictórico entre crestas doradas y valles índigo
              const beer1 = exp(sunOpt.mul(-3.1));
              const beer2 = exp(sunOpt.mul(-0.66)).mul(0.36);
              const beer = max(beer1, beer2);
              const powder = float(1.0).sub(exp(dens.mul(-4.4)));
              const lightAmt = clamp(mix(beer, beer.mul(powder).mul(2.35), 0.54), 0.0, 1.48);

              const heightGrad = clamp(sampleP.y.add(165.0).div(130.0), 0.0, 1.0);
              const skyBounce = mix(uCloudShadow.mul(0.84), uSkyMid.mul(0.45).add(uCloudMid.mul(0.62)), smoothstep(0.06, 0.78, heightGrad));
              const litCol = mix(skyBounce, uCloudLit, clamp(lightAmt.mul(1.12).add(heightGrad.mul(0.24)), 0.0, 1.0));
              const scatter = uCloudSilver.mul(phase.mul(0.36).add(silverMask.mul(0.80)).mul(exp(sunOpt.mul(-1.18))));

              const stepAlpha = float(1.0).sub(exp(dens.mul(dt).mul(-0.032)));
              accum.addAssign(trans.mul(litCol.add(scatter)).mul(stepAlpha));
              trans.mulAssign(float(1.0).sub(stepAlpha));
            });

            tCur.addAssign(dt);
          });

          const distFade = exp(tStart.mul(-0.00062));
          const cloudAlpha = float(1.0).sub(trans).mul(distFade);
          const foggedCloud = mix(uFogColor, accum.div(max(float(1.0).sub(trans), 0.001)), clamp(distFade.mul(1.24), 0.0, 1.0));
          finalCol.assign(mix(finalCol, foggedCloud, clamp(cloudAlpha, 0.0, 1.0)));
        });
      });

      // 5. Banda atmosférica más contenida en el horizonte
      const horizonBand = exp(abs(y.add(0.008)).mul(-18.0)).mul(0.22);
      finalCol.assign(mix(finalCol, mix(uFogColor, uSunColor, pow(max(cosSun, 0.0), 6.0).mul(0.38)), horizonBand));

      // 6. Rayos crepusculares 3D volumétricos reales (10 pasos + IGN jitter: más limpios y 17% más rápidos)
      If(cosSun.greaterThan(0.15).and(uVolumetricRays.greaterThan(0.01)), () => {
        const sunRight = normalize(cross(vec3(0.0, 1.0, 0.0), uSunDir));
        const sunUp = normalize(cross(uSunDir, sunRight));
        const jitterV = interleavedGradientNoise(screenCoordinate.add(vec2(17.0, 31.0)));
        const stepSize = float(50.0);
        const tRay = float(48.0).add(jitterV.mul(stepSize)).toVar();
        const shaftAccum = float(0.0).toVar();

        // Dirección angular 2D relativa al disco solar para modular los claros reales del dosel nuboso
        const angX = dot(rd, sunRight);
        const angY = dot(rd, sunUp);
        const angNorm = normalize(vec2(angX, angY).add(vec2(0.0001, 0.0001)));

        Loop({ start: int(0), end: int(10), type: 'int', condition: '<' }, () => {
          // Posición 3D proyectada perpendicularmente a uSunDir -> haces paralelos 3D convergentes con paralaje real
          const pWorld = uPlayerOffset.add(rd.mul(tRay));
          const beamU = dot(pWorld, sunRight).mul(0.00185).add(angNorm.x.mul(0.28)).add(uWindOffset.x.mul(0.00032));
          const beamV = dot(pWorld, sunUp).mul(0.00185).add(angNorm.y.mul(0.28)).add(uWindOffset.z.mul(0.00032));
          const beamZ = float(0.32).add(tRay.mul(0.00012));

          const cloudMask = texture3D(noiseTex, vec3(beamU, beamV, beamZ), float(0));
          const rawBreak = cloudMask.r.mul(0.62).add(cloudMask.g.mul(0.38));
          const cloudGap = smoothstep(0.44, 0.68, rawBreak);
          const sharpShaft = pow(cloudGap, 2.8);

          // Mayor dispersión en la bruma cálida cercana al horizonte y sobre el mar de nubes
          const dustHeight = exp(max(pWorld.y.sub(14.0), 0.0).mul(-0.0042)).mul(0.70).add(0.30);
          const distAtten = exp(tRay.mul(-0.00165));
          shaftAccum.addAssign(sharpShaft.mul(dustHeight).mul(distAtten));
          tRay.addAssign(stepSize);
        });

        const phaseV = hgPhase(cosSun, float(0.76)).mul(0.58).add(pow(max(cosSun, 0.0), 4.2).mul(0.55));
        const coneMask = smoothstep(0.15, 0.62, cosSun).mul(smoothstep(-0.46, 0.05, y));
        const shaftEnergy = shaftAccum.div(10.0).mul(phaseV).mul(coneMask).mul(uVolumetricRays).mul(3.4);
        finalCol.addAssign(mix(uSunColor, uCloudSilver, 0.30).mul(shaftEnergy));
      });

      return vec4(finalCol, 1.0);
    })();

    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = -100;
    return mesh;
  }

  _createFlyThroughClouds() {
    // Geometría compartida (14×10 sobra para volumen raymarched por píxel) y UN ÚNICO material TSL
    const lobeGeo = new THREE.SphereGeometry(1, 14, 10);
    const formationCount = 16;

    const noiseTex = this.noiseTex;
    const uSunDir = this.uSunDir;
    const uSkyMid = this.uSkyMid;
    const uCloudLit = this.uCloudLit;
    const uCloudMid = this.uCloudMid;
    const uCloudShadow = this.uCloudShadow;
    const uCloudSilver = this.uCloudSilver;
    const uFogColor = this.uFogColor;
    const uCloudDensity = this.uCloudDensity;
    const uCloudSteps = this.uCloudSteps;
    const uWindOffset = this.uWindOffset;

    const sharedCloudMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.FrontSide
    });

    const sampleLobe = Fn(([lp, seed]) => {
      const r = length(vec3(lp.x, lp.y.mul(1.08), lp.z));
      const flatBottom = smoothstep(-0.76, -0.32, lp.y);

      const np = lp.mul(0.72).add(seed).add(uWindOffset.mul(0.008));
      const n = texture3D(noiseTex, np, float(0));

      // Distorsión radial orgánica para romper la silueta elipsoidal en coliflores de cúmulo reales
      const rWarped = r.sub(n.r.mul(0.38).add(n.g.mul(0.22)).sub(0.26));
      const falloff = smoothstep(0.98, 0.24, rWarped).mul(mix(0.32, 1.0, flatBottom));

      const shape = n.r.mul(0.72).add(n.g.mul(0.28));
      const eroded = shape.sub(n.b.mul(0.34).mul(float(1.08).sub(falloff.mul(0.48))));
      return smoothstep(0.22, 0.66, eroded.mul(falloff.mul(1.58))).max(0.0);
    });

    sharedCloudMat.colorNode = Fn(() => {
      const ro = positionLocal.toVar();
      const camLocal = cameraPosition.sub(modelPosition).div(max(modelScale, vec3(0.001)));
      const seed = fract(modelScale.mul(vec3(0.371, 0.619, 0.283)));
      const camDist = length(camLocal);

      const nearFade = smoothstep(0.92, 1.38, camDist);
      const rd = normalize(ro.sub(camLocal));

      const tExit = max(float(0.0), dot(ro, rd).mul(-2.0));
      If(tExit.lessThan(0.02), () => {
        Discard();
      });

      const stepsF = clamp(uCloudSteps, 5.0, 20.0);
      const dt = tExit.div(stepsF);
      const jitter = interleavedGradientNoise(screenCoordinate.add(seed.xy.mul(53.0)));
      const tCur = dt.mul(jitter.mul(0.60)).toVar();

      const trans = float(1.0).toVar();
      const accum = vec3(0.0).toVar();
      const cosSun = dot(rd, uSunDir);
      const phase = mix(hgPhase(cosSun, float(0.68)), hgPhase(cosSun, float(-0.2)), 0.35).mul(1.95);
      const silverGlow = pow(max(cosSun, 0.0), 8.0);

      Loop({ start: int(0), end: int(20), type: 'int', condition: '<' }, ({ i }) => {
        If(float(i).greaterThanEqual(stepsF).or(trans.lessThan(0.04)), () => {
          Break();
        });

        const p = ro.add(rd.mul(tCur));
        const d = sampleLobe(p, seed).mul(uCloudDensity);

        If(d.greaterThan(0.012), () => {
          const pSun = p.add(uSunDir.mul(0.45));
          const lightDepth = sampleLobe(pSun, seed).mul(1.85).mul(uCloudDensity);

          const beer1 = exp(lightDepth.mul(-2.6));
          const beer2 = exp(lightDepth.mul(-0.62)).mul(0.36);
          const beer = max(beer1, beer2);
          const powder = float(1.0).sub(exp(d.mul(-4.4)));
          const lightAmt = clamp(mix(beer, beer.mul(powder).mul(2.2), 0.54), 0.0, 1.44);

          const yGrad = clamp(p.y.mul(0.5).add(0.5), 0.0, 1.0);
          const ambient = mix(uCloudShadow, uSkyMid.mul(0.35).add(uCloudMid.mul(0.70)), smoothstep(0.10, 0.80, yGrad));
          const lit = mix(ambient, uCloudLit, clamp(lightAmt.mul(1.08).add(yGrad.mul(0.24)), 0.0, 1.0));
          const silver = uCloudSilver.mul(phase.mul(0.34).add(silverGlow.mul(0.78)).mul(exp(lightDepth.mul(-1.32))));

          const stepA = float(1.0).sub(exp(d.mul(dt).mul(-5.8)));
          accum.addAssign(trans.mul(lit.add(silver)).mul(stepA));
          trans.mulAssign(float(1.0).sub(stepA));
        });

        tCur.addAssign(dt);
      });

      const rawAlpha = float(1.0).sub(trans).mul(nearFade);
      const worldDist = length(positionWorld.sub(cameraPosition));
      const aerialFade = exp(worldDist.mul(-0.00125));
      const cloudColor = accum.div(max(float(1.0).sub(trans), 0.001));
      const finalColor = mix(uFogColor, cloudColor, clamp(aerialFade.mul(1.16), 0.0, 1.0));
      const finalAlpha = clamp(rawAlpha.mul(smoothstep(540.0, 340.0, worldDist)), 0.0, 0.98);

      return vec4(finalColor, finalAlpha);
    })();

    for (let f = 0; f < formationCount; f++) {
      const formation = new THREE.Group();
      const lobeCount = 3 + (f % 3);
      const formationLobes = [];
      const angle = (f / formationCount) * Math.PI * 2 + Math.sin(f * 3.17) * 0.35;
      const dist = 95 + ((f * 73) % 210);
      const yBase = -12 + Math.sin(f * 1.91) * 26 + (f % 3 === 0 ? 18 : 0);

      // Enmarcar el cielo dejando corredor azul despejado detrás del zorro
      if (f === 0) {
        formation.position.set(-134, 10, -148);
      } else if (f === 1) {
        formation.position.set(82, 20, -165);
      } else if (f === 2) {
        formation.position.set(-92, -30, -142);
      } else if (f === 3) {
        formation.position.set(64, -26, -110);
      } else {
        let fx = Math.cos(angle) * dist;
        let fz = Math.sin(angle) * dist - 75;
        // Evitar que una nube inicial tape la libélula y el mapache en el cuadro de apertura
        const dPlayerXZ = Math.hypot(fx, fz);
        if (dPlayerXZ < 96 || (Math.abs(fx) < 46 && fz > -82 && fz < 44)) {
          const pushAng = Math.atan2(fz, fx || 0.1);
          fx = Math.cos(pushAng) * 128;
          fz = Math.sin(pushAng) * 128;
        }
        formation.position.set(fx, yBase, fz);
      }

      for (let l = 0; l < lobeCount; l++) {
        const isCore = l === 0;
        const spreadAngle = (l / Math.max(1, lobeCount - 1)) * Math.PI * 2 + f * 1.1;
        const sx = isCore ? 28 + (f % 4) * 5.0 : 16 + ((f + l * 3) % 4) * 5.0;
        const sy = isCore ? 15 + (f % 3) * 3.5 : 11 + ((f * 2 + l) % 4) * 3.6;
        const sz = isCore ? 23 + (f % 4) * 4.2 : 14 + ((f + l * 5) % 4) * 4.2;

        const ox = isCore ? 0 : Math.cos(spreadAngle) * (14 + (l % 3) * 5.5);
        const oy = isCore ? 3.2 : (l % 2 === 0 ? -1.5 : 6.2) + Math.sin(l * 2.1 + f) * 2.8;
        const oz = isCore ? 0 : Math.sin(spreadAngle) * (11 + (l % 3) * 4.5);

        const mesh = new THREE.Mesh(lobeGeo, sharedCloudMat);
        mesh.position.set(ox, oy, oz);
        mesh.scale.set(sx, sy, sz);
        mesh.updateMatrix();
        mesh.matrixAutoUpdate = false;
        formation.add(mesh);

        const lobeObj = {
          mesh,
          localOffset: new THREE.Vector3(ox, oy, oz),
          localRadii: new THREE.Vector3(sx, sy, sz),
          worldCenter: new THREE.Vector3()
        };
        formationLobes.push(lobeObj);
        this.lobes.push(lobeObj);
      }

      this.cloudGroup.add(formation);
      this.cloudFormations.push({ group: formation, lobes: formationLobes });
    }
  }

  applyPreset(presetKey) {
    const p = PRESETS[presetKey] || PRESETS.golden;
    this.uSkyZenith.value.setHex(p.skyZenith);
    this.uSkyMid.value.setHex(p.skyMid);
    this.uSkyHorizon.value.setHex(p.skyHorizon);
    this.uSunColor.value.setHex(p.sunColor);
    this.uCloudLit.value.setHex(p.cloudLit);
    this.uCloudMid.value.setHex(p.cloudMid);
    this.uCloudShadow.value.setHex(p.cloudShadow);
    this.uCloudSilver.value.setHex(p.cloudSilver);
    this.uFogColor.value.setHex(p.fogColor);
    this.updateSunDirection();
  }

  updateSunDirection() {
    applySunDirection(this.uSunDir.value, PARAMS.sunElevation, PARAMS.sunAzimuth);
  }

  syncParams() {
    const q = QUALITY_TIERS[PARAMS.cloudQuality] || QUALITY_TIERS.medium;
    this.uCloudDensity.value = PARAMS.cloudDensity;
    this.uCloudCoverage.value = PARAMS.cloudCoverage;
    this.uVolumetricRays.value = PARAMS.volumetricRays ?? 1.0;
    this.uSkySteps.value = q.skySteps;
    this.uCloudSteps.value = q.cloudSteps;
    this.updateSunDirection();
  }

  /**
   * Actualiza reciclando nubes alrededor del jugador, ordena el renderOrder y oculta lóbulos invisibles por distancia.
   */
  update(elapsed, playerPos, playerForward, camera) {
    this.skyMesh.position.copy(camera.position);
    this.uPlayerOffset.value.copy(playerPos);
    this.uWindOffset.value.set(elapsed * 2.4, 0, elapsed * 1.1);

    const wrapRadius = 350;
    const maxVisibleDistSq = 545 * 545;
    const camPos = camera.position;

    for (let i = 0; i < this.cloudFormations.length; i++) {
      const cf = this.cloudFormations[i];
      const pos = cf.group.position;
      const dx = pos.x - playerPos.x;
      const dz = pos.z - playerPos.z;
      const distSq = dx * dx + dz * dz;

      if (distSq > wrapRadius * wrapRadius) {
        const perpX = -playerForward.z;
        const perpZ = playerForward.x;
        const spread = Math.sin(i * 12.9898 + elapsed * 0.05) * 235;
        const ahead = 225 + (i % 5) * 24;
        pos.x = playerPos.x + playerForward.x * ahead + perpX * spread;
        pos.z = playerPos.z + playerForward.z * ahead + perpZ * spread;
        pos.y = THREE.MathUtils.clamp(playerPos.y + Math.sin(i * 4.13) * 40 + (i % 3 === 0 ? 16 : -8), -40, 140);
      }

      for (let j = 0; j < cf.lobes.length; j++) {
        const lobe = cf.lobes[j];
        // Aritmética directa (sin recorrido de matrices) ya que la formación no rota ni escala
        lobe.worldCenter.set(
          pos.x + lobe.localOffset.x,
          pos.y + lobe.localOffset.y,
          pos.z + lobe.localOffset.z
        );
        const d2 = camPos.distanceToSquared(lobe.worldCenter);
        const inRange = d2 < maxVisibleDistSq;
        lobe.mesh.visible = inRange;
        if (inRange) {
          lobe.mesh.renderOrder = Math.max(1, 5000 - Math.min(4990, Math.round(Math.sqrt(d2) * 8)));
        }
      }
    }
  }

  /**
   * Evalúa inmersión dentro de una nube 3D [0..1] y factor de sombra cenital [0..1].
   */
  sampleCloudImmersion(worldPos, out = { immersion: 0, shadow: 0 }) {
    let maxImm = 0;
    let maxShad = 0;
    const sunDir = this.uSunDir.value;

    for (let i = 0; i < this.lobes.length; i++) {
      const lobe = this.lobes[i];
      const c = lobe.worldCenter;
      const r = lobe.localRadii;
      const dx = (worldPos.x - c.x) / r.x;
      const dy = (worldPos.y - c.y) / r.y;
      const dz = (worldPos.z - c.z) / r.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);

      if (d < 1.15) {
        const imm = THREE.MathUtils.smoothstep(1.12, 0.35, d);
        if (imm > maxImm) maxImm = imm;
      }

      if (sunDir.y > 0.05 && worldPos.y < c.y + r.y) {
        const t = (c.y - worldPos.y) / sunDir.y;
        if (t > 0 && t < 180) {
          const px = (worldPos.x + sunDir.x * t - c.x) / r.x;
          const pz = (worldPos.z + sunDir.z * t - c.z) / r.z;
          const sd = Math.sqrt(px * px + pz * pz);
          if (sd < 1.05) {
            const s = THREE.MathUtils.smoothstep(1.05, 0.25, sd) * 0.45;
            if (s > maxShad) maxShad = s;
          }
        }
      }
    }

    out.immersion = maxImm * PARAMS.cloudDensity;
    out.shadow = maxShad * PARAMS.cloudDensity;
    this.uCloudImmersion.value = THREE.MathUtils.lerp(this.uCloudImmersion.value, out.immersion, 0.08);
    return out;
  }
}
