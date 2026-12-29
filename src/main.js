import * as THREE from 'three/webgpu';
import {
  pass,
  Fn,
  If,
  Loop,
  Break,
  uniform,
  float,
  int,
  vec2,
  vec3,
  vec4,
  mix,
  smoothstep,
  clamp,
  length,
  dot,
  exp,
  min,
  max,
  sin,
  fract,
  screenUV,
  screenCoordinate,
  interleavedGradientNoise,
  time
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { chromaticAberration } from 'three/addons/tsl/display/ChromaticAberrationNode.js';
import { PARAMS, PRESETS } from './config.js';
import { createCloudNoise3DTexture, createFurStrandTexture } from './noise3d.js';
import { SkyAndCloudsSystem } from './skyAndClouds.js';
import { EnvironmentSystem } from './environment.js';
import { FloatingIslandsSystem } from './floatingIslands.js';
import { SkyDragonSystem } from './skyDragon.js';
import { createDragonfly } from './dragonfly.js';
import { createRaccoonRider } from './raccoon.js';
import { createPurpleCape } from './cape.js';
import { GrimoireSpellSystem } from './grimoire.js';
import { AtmosphericParticles } from './particles.js';
import { FlightController } from './flightController.js';
import { SkyAudio } from './audio.js';
import { initMinimalUI } from './ui.js';
import { FullHDRecorder } from './recorder.js';

async function bootstrap() {
  const container = document.getElementById('canvas-container');
  const width = window.innerWidth;
  const height = window.innerHeight;

  const renderer = new THREE.WebGPURenderer({
    antialias: true,
    powerPreference: 'high-performance'
  });
  renderer.setSize(width, height);
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = PARAMS.exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  container.appendChild(renderer.domElement);

  await renderer.init();

  // Detectar backend real (WebGPU nativo vs WebGL2 hardware vs software/SwiftShader)
  const backend = renderer.backend;
  let isSoftwareGL = false;
  if (!backend?.isWebGPUBackend && backend?.gl) {
    try {
      const gl = backend.gl;
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const rName = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      isSoftwareGL = /SwiftShader|llvmpipe|Software|Mesa/i.test(String(rName || ''));
    } catch {
      isSoftwareGL = false;
    }
  }

  if (backend?.isWebGPUBackend) {
    PARAMS.cloudQuality = 'medium';
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  } else if (isSoftwareGL) {
    PARAMS.cloudQuality = 'low';
    renderer.setPixelRatio(1);
  } else {
    PARAMS.cloudQuality = 'medium';
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.35));
  }
  const basePixelRatio = renderer.getPixelRatio();

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(49, width / height, 0.25, 3200);
  camera.position.set(0.95, 16.6, 6.4);

  // Texturas procedurales: 64³ nubes Perlin-Worley + 512² pelaje peinado anisotrópico
  const cloudNoise3D = createCloudNoise3DTexture(64);
  const furStrandTex = createFurStrandTexture(512);

  // Cielo volumétrico con rayos 3D filtrados por nubes y multi-dispersión
  const skyAndClouds = new SkyAndCloudsSystem(scene, cloudNoise3D);

  // Iluminación HDR / IBL PMREM / Sombras direccionales / Rebote esmeralda / Térmicas
  const environment = new EnvironmentSystem(renderer, scene);
  if (isSoftwareGL) {
    environment.sunLight.shadow.mapSize.set(1024, 1024);
  }

  // Islas flotantes ocasionales con cascadas, árboles, arcos y cristales
  const floatingIslands = new FloatingIslandsSystem(scene);

  // Dragón celestial gigante surcando los cielos
  const skyDragon = new SkyDragonSystem(scene, skyAndClouds.uSunDir);

  // Protagonistas: Libélula joya + Mapache con lentes de aviador, pelaje 22-shells y orejas con física + Capa multicapa 4.45m
  const dragonfly = createDragonfly(skyAndClouds.uSunDir);
  scene.add(dragonfly.root);

  const raccoon = createRaccoonRider(furStrandTex, skyAndClouds.uSunDir, dragonfly.reinAnchors);
  dragonfly.root.add(raccoon.root);

  const cape = createPurpleCape(scene, raccoon.spinePivot, skyAndClouds.uSunDir);

  // Grimorio flotante y hechizos arcanos de runas moradas con rayos y partículas
  const grimoire = new GrimoireSpellSystem(scene, dragonfly.root);

  // Partículas atmosféricas, estelas y chispas iridiscentes
  const particles = new AtmosphericParticles(scene, dragonfly.wingTips);

  // Controlador de vuelo con toneles 360°, sprint estilizado y cámara dinámica
  const flight = new FlightController(renderer.domElement, camera);
  dragonfly.root.position.copy(flight.position);
  dragonfly.root.quaternion.copy(flight.quaternion);
  cape.resetToAnchors(dragonfly.root);

  const audio = new SkyAudio();

  // --- Pipeline TSL (Rayos Solares Volumétricos + Bloom + Aberración + Filtro Cinematográfico Estilizado) ---
  const renderPipeline = new THREE.RenderPipeline(renderer);
  const scenePass = pass(scene, camera);
  const scenePassColor = scenePass.getTextureNode('output');
  const scenePassDepth = scenePass.getTextureNode('depth');

  const uChromaStrength = uniform(0.0);
  const uChromaCenter = uniform(new THREE.Vector2(0.5, 0.5));
  const chromaticPass = chromaticAberration(scenePassColor, uChromaStrength, uChromaCenter, 1.02);
  const bloomPass = bloom(scenePassColor, PARAMS.bloomStrength, 0.38, 0.96);
  const uImmersionMist = uniform(0.0);
  const uMistTint = uniform(new THREE.Color(PRESETS[PARAMS.preset].cloudLit));
  const uSprintFx = uniform(0.0);
  const uCastPulse = uniform(0.0);

  // Uniforms para dispersión volumétrica real ocluida por islas, dragón, nubes y protagonistas
  const uSunScreenUV = uniform(new THREE.Vector2(0.5, 0.25));
  const uSunRayIntensity = uniform(0.0);
  const uSunRayColor = uniform(new THREE.Color(PRESETS[PARAMS.preset].sunColor));

  renderPipeline.outputNode = Fn(() => {
    const base = chromaticPass.add(bloomPass).toVar();

    // Rayos solares volumétricos en espacio de pantalla ocluidos por profundidad 3D real (24 pasos + transmitancia de oclusión + IGN)
    const volRays = vec3(0.0).toVar();
    If(uSunRayIntensity.greaterThan(0.004), () => {
      const uvStart = screenUV;
      const toSun = uSunScreenUV.sub(uvStart);
      const distToSun = length(toSun);
      // Vector de marcha largo hacia el sol (16 pasos + IGN jitter: 33% más rápido y suave)
      const stepScale = min(float(0.96), float(0.92).div(max(distToSun, 0.22)));
      const deltaUV = toSun.mul(stepScale).div(16.0);
      const jitter = interleavedGradientNoise(screenCoordinate);
      const sUV = uvStart.add(deltaUV.mul(jitter)).toVar();
      const illumDecay = float(1.0).toVar();
      const beamTrans = float(1.0).toVar();
      const rayAccum = vec3(0.0).toVar();

      Loop({ start: int(0), end: int(16), type: 'int', condition: '<' }, () => {
        sUV.addAssign(deltaUV);
        const clampedUV = clamp(sUV, vec2(0.002), vec2(0.998));
        const inBounds = smoothstep(0.0, 0.03, sUV.x)
          .mul(smoothstep(1.0, 0.97, sUV.x))
          .mul(smoothstep(0.0, 0.03, sUV.y))
          .mul(smoothstep(1.0, 0.97, sUV.y));

        // Profundidad real 3D: cielo sin depthWrite = 1.0; islas/dragón/mapache/libélula < 0.99985 bloquean el haz
        const dSample = scenePassDepth.sample(clampedUV).r;
        const skyUnoccluded = smoothstep(0.99985, 0.99999, dSample);
        // Cada oclusor sólido atenúa con fuerza la transmitancia del rayo, tallando haces y sombras crepusculares nítidas
        beamTrans.mulAssign(mix(float(0.58), float(1.0), skyUnoccluded));
        If(beamTrans.lessThan(0.03), () => {
          Break();
        });

        // Emisor de alto contraste: disco solar + claros brillantes entre nubes (núcleos densos proyectan sombra)
        const cSample = scenePassColor.sample(clampedUV).rgb;
        const cLum = dot(cSample, vec3(0.2126, 0.7152, 0.0722));
        const sunProx = exp(length(clampedUV.sub(uSunScreenUV)).mul(-3.5));
        const brightGap = smoothstep(0.72, 1.48, cLum);
        const emitter = brightGap.mul(0.36).add(sunProx.mul(1.38).mul(brightGap.mul(0.74).add(0.26)));

        const weight = skyUnoccluded.mul(beamTrans).mul(emitter).mul(inBounds).mul(illumDecay);
        rayAccum.addAssign(mix(uSunRayColor, cSample, 0.20).mul(weight));
        illumDecay.mulAssign(0.905);
      });

      const radialEnv = exp(distToSun.mul(-1.05)).mul(0.84).add(0.16);
      const rawShaft = rayAccum.div(16.0).mul(uSunRayIntensity).mul(radialEnv).mul(1.48);
      // Compresión suave de altas luces para haces cinematográficos intensos sin quemar la imagen
      volRays.assign(rawShaft.div(rawShaft.mul(0.62).add(1.0)));
    });
    base.rgb.addAssign(volRays);

    // Suave velo de inmersión al atravesar una nube volumétrica
    const mistAmount = clamp(uImmersionMist.mul(0.36), 0.0, 0.36);
    base.rgb.assign(mix(base.rgb, uMistTint.mul(1.08), mistAmount));

    // --- Filtro cinematográfico estilizado (anime/película de fantasía celeste) ---
    const lum = dot(base.rgb, vec3(0.2126, 0.7152, 0.0722));
    // 1. Split-tone pictórico: sombras azul-índigo frescas + altas luces dorado-albaricoque cálidas
    const shadowTint = vec3(0.90, 0.94, 1.12);
    const midTint = vec3(1.01, 0.99, 1.02);
    const highTint = vec3(1.10, 1.02, 0.91);
    const shadowMix = smoothstep(0.02, 0.42, lum);
    const highMix = smoothstep(0.42, 0.95, lum);
    const gradeTint = mix(mix(shadowTint, midTint, shadowMix), highTint, highMix);
    base.rgb.assign(base.rgb.mul(gradeTint));

    // 2. Realce sutil de vibrance (aviva tonos medios y cielos sin saturar en exceso blancos/dorados)
    const maxC = max(base.rgb.r, max(base.rgb.g, base.rgb.b));
    const minC = min(base.rgb.r, min(base.rgb.g, base.rgb.b));
    const satEst = maxC.sub(minC);
    const vibranceAmt = float(1.0).add(float(0.22).mul(float(1.0).sub(clamp(satEst, 0.0, 1.0))));
    const gLum = dot(base.rgb, vec3(0.2126, 0.7152, 0.0722));
    base.rgb.assign(mix(vec3(gLum), base.rgb, vibranceAmt));

    // 3. Curva S fílmica estilizada suave para negros profundos y luces cremosas
    const cSafe = clamp(base.rgb, 0.0, 1.0);
    const sCurve = cSafe.mul(cSafe).mul(float(3.0).sub(cSafe.mul(2.0)));
    base.rgb.assign(mix(base.rgb, mix(sCurve, base.rgb, smoothstep(0.85, 1.6, base.rgb)), 0.30));

    // 4. Toque mágico violeta sutil en los bordes al conjurar con el grimorio
    const centered = screenUV.sub(0.5);
    const dist = length(centered.mul(vec2(1.14, 1.0)));
    const spellEdge = smoothstep(0.36, 0.96, dist).mul(uCastPulse).mul(0.11);
    base.rgb.addAssign(vec3(0.50, 0.12, 0.96).mul(spellEdge));

    // 5. Viñeta óptica cinematográfica + enfoque dinámico en sprint
    const vig = smoothstep(0.95, 0.30, dist);
    const vigDark = mix(float(0.78), float(0.58), clamp(uSprintFx, 0.0, 1.0));
    base.rgb.assign(mix(base.rgb.mul(vec3(0.52, 0.50, 0.66)), base.rgb, mix(vigDark, float(1.0), vig)));

    // 6. Grano fílmico azul-ruido (IGN) anti-banding sin patrones direccionales
    const grain = interleavedGradientNoise(screenCoordinate.add(fract(time).mul(67.0))).sub(0.5);
    base.rgb.addAssign(grain.mul(0.011));

    return vec4(base.rgb, 1.0);
  })();

  const applyPreset = (key) => {
    const p = PRESETS[key] || PRESETS.golden;
    PARAMS.preset = key;
    PARAMS.sunElevation = p.sunElevation;
    PARAMS.sunAzimuth = p.sunAzimuth;
    PARAMS.exposure = p.exposure;
    PARAMS.bloomStrength = p.bloomStrength;

    renderer.toneMappingExposure = PARAMS.exposure;
    bloomPass.strength.value = PARAMS.bloomStrength;
    uMistTint.value.setHex(p.cloudLit);
    uSunRayColor.value.setHex(p.sunColor);

    skyAndClouds.applyPreset(key);
    environment.applyPreset(key);
    floatingIslands.applyPreset(key);
    skyDragon.applyPreset(key);
    particles.applyPreset(key);
  };

  let recorder = null;
  const ui = initMinimalUI({
    onPresetChange(key) {
      applyPreset(key);
    },
    onParamChange(key, value) {
      if (key === 'exposure') {
        renderer.toneMappingExposure = value;
      } else if (key === 'bloomStrength') {
        bloomPass.strength.value = value;
      } else if (key === 'sunElevation' || key === 'sunAzimuth') {
        skyAndClouds.updateSunDirection();
        environment.updateSun();
      } else {
        if (key === 'cloudQuality') autoGovernorActive = false;
        skyAndClouds.syncParams();
      }
    },
    onCameraChange() {},
    onIslandsToggle() {},
    onDragonToggle() {},
    onAudioToggle(enabled) {
      audio.setEnabled(enabled);
    },
    onRecordFormat(fmt) {
      recorder?.setFormat(fmt);
    },
    onRecordFps(fps) {
      recorder?.setFps(fps);
    },
    onRecordToggle() {
      recorder?.toggle();
    }
  });
  ui.syncQuality(PARAMS.cloudQuality);

  recorder = new FullHDRecorder({
    renderer,
    camera,
    container,
    audio,
    onStateChange(state) {
      ui.syncRecorder(state);
    }
  });
  recorder._emit();

  // Parámetros opcionales de URL para inspección reproducible multiángulo
  const qs = new URLSearchParams(window.location.search);
  const qPreset = qs.get('preset');
  if (qPreset && PRESETS[qPreset]) {
    applyPreset(qPreset);
    ui.syncPreset(qPreset);
  }
  const qCam = qs.get('cam');
  let islandFocusActive = false;
  let dragonFocusActive = false;
  if (qCam === 'orbit' || qCam === 'side' || qCam === 'chase') {
    PARAMS.cameraMode = qCam;
    ui.syncCamera(qCam);
    if (qCam === 'orbit') {
      const yaw = parseFloat(qs.get('yaw') ?? '2.45');
      const pitch = parseFloat(qs.get('pitch') ?? '0.16');
      const dist = parseFloat(qs.get('dist') ?? '2.95');
      flight.setOrbitPose(yaw, pitch, dist);
      const cosP = Math.cos(pitch);
      camera.position.set(
        flight.position.x + Math.sin(yaw) * cosP * dist,
        flight.position.y + 0.90 + Math.sin(pitch) * dist,
        flight.position.z + Math.cos(yaw) * cosP * dist
      );
      flight.camPos.copy(camera.position);
      flight.camLook.copy(flight.position).add(new THREE.Vector3(0, 0.90, 0));
      camera.lookAt(flight.camLook);
    } else if (qCam === 'side') {
      const sideYaw = Math.PI * 0.44;
      flight.camPos.set(flight.position.x + Math.sin(sideYaw) * 6.2, flight.position.y + 1.15, flight.position.z + Math.cos(sideYaw) * 6.2);
      flight.camLook.copy(flight.position).add(new THREE.Vector3(0, 0.52, 0.95));
      camera.position.copy(flight.camPos);
      camera.lookAt(flight.camLook);
    }
  } else if (qCam === 'island') {
    islandFocusActive = true;
    flight.position.set(-28, 22, -112);
    flight.yaw = 0.65;
    flight.smoothedYaw = 0.65;
  } else if (qCam === 'dragon') {
    dragonFocusActive = true;
  }
  if (qs.get('boost') === '1') {
    flight.keys.add('ShiftLeft');
    flight.sprintEnergy = 0.85;
  }
  const qTurn = qs.get('turn');
  if (qTurn === 'left') flight.keys.add('KeyA');
  if (qTurn === 'right') flight.keys.add('KeyD');
  const qRoll = qs.get('roll');
  if (qRoll === 'left') flight.triggerRoll(1);
  if (qRoll === 'right') flight.triggerRoll(-1);
  if (qs.get('cast') === '1') grimoire.setShowcaseMode(true);
  if (qs.get('drawer') === '1') ui.setOpen(true);

  // Controles de hechizo con el grimorio: tecla F (toque o mantener) o clic izquierdo rápido
  let spellQueued = false;
  let holdSpellKey = false;
  let leftDownTime = 0;
  window.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'BUTTON')) return;
    if (e.code === 'KeyF') {
      if (!e.repeat) spellQueued = true;
      holdSpellKey = true;
    } else if (e.code === 'KeyR' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
      recorder.toggle();
    }
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'KeyF') holdSpellKey = false;
  });
  renderer.domElement.addEventListener('pointerdown', (e) => {
    if (e.button === 0 && PARAMS.cameraMode !== 'orbit') leftDownTime = performance.now();
  });
  window.addEventListener('pointerup', (e) => {
    if (e.button === 0 && leftDownTime > 0 && performance.now() - leftDownTime < 240) {
      spellQueued = true;
    }
    leftDownTime = 0;
  });

  window.addEventListener('resize', () => {
    if (recorder.isRecording) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  });

  // Track manual quality override so adaptive governor respects user choice
  let autoGovernorActive = !isSoftwareGL;
  const origSyncQuality = ui.syncQuality;

  // Protección frente a pérdida de contexto WebGL / dispositivo WebGPU y pausas de pestaña
  let contextLost = false;
  let tabHidden = false;
  renderer.domElement.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    contextLost = true;
    if (recorder.isRecording) recorder.stop();
    console.warn('Contexto WebGL perdido; pausando bucle hasta recuperación.');
  });
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    timer.reset?.();
    console.info('Contexto WebGL restaurado.');
  });
  if (backend?.isWebGPUBackend && backend?.device?.lost) {
    backend.device.lost.then((info) => {
      contextLost = true;
      if (recorder.isRecording) recorder.stop();
      console.warn('Dispositivo WebGPU perdido:', info?.message || info?.reason || info);
    }).catch(() => {});
  }

  const timer = new THREE.Timer();
  document.addEventListener('visibilitychange', () => {
    tabHidden = document.hidden;
    if (!tabHidden) timer.reset?.();
  });

  // Precalentar shaders de VFX inicialmente ocultos para evitar tirones/congelamientos al primer hechizo/sprint/nube
  try {
    const restored = [];
    scene.traverse((obj) => {
      if (obj.visible === false && (obj.isMesh || obj.isGroup)) {
        restored.push(obj);
        obj.visible = true;
      }
    });
    if (typeof renderer.compileAsync === 'function') {
      await renderer.compileAsync(scene, camera);
    }
    for (let i = 0; i < restored.length; i++) restored[i].visible = false;
  } catch (preErr) {
    console.warn('Precalentado de shaders omitido:', preErr);
  }

  // Gobernador adaptativo de resolución y pasos volumétricos (evita freezes en GPUs integradas/portátiles)
  let emaFrameMs = 16.7;
  let slowAccumSec = 0;
  let adaptStage = 0;
  let lastPerfTs = performance.now();
  const qualityOrder = ['high', 'medium', 'low'];

  const cloudSampleOut = { immersion: 0, shadow: 0 };
  const tmpSunWorld = new THREE.Vector3();
  const tmpCamFwd = new THREE.Vector3();
  let elapsed = 0;
  let lastInThermal = false;

  renderer.setAnimationLoop(() => {
    if (contextLost || tabHidden) return;
    const nowPerf = performance.now();
    const wallMs = nowPerf - lastPerfTs;
    lastPerfTs = nowPerf;
    if (autoGovernorActive && !recorder.isRecording && wallMs > 1 && wallMs < 250) {
      emaFrameMs = emaFrameMs * 0.92 + wallMs * 0.08;
      if (emaFrameMs > 46 && adaptStage < 3) {
        slowAccumSec += Math.min(wallMs * 0.001, 0.05);
        if (slowAccumSec > 2.2) {
          slowAccumSec = 0;
          adaptStage++;
          if (adaptStage === 1) {
            renderer.setPixelRatio(Math.min(basePixelRatio, 1.0));
          } else if (adaptStage === 2 && PARAMS.cloudQuality !== 'low') {
            const idx = qualityOrder.indexOf(PARAMS.cloudQuality);
            const nextQ = qualityOrder[Math.min(qualityOrder.length - 1, idx + 1)] || 'low';
            PARAMS.cloudQuality = nextQ;
            skyAndClouds.syncParams();
            origSyncQuality(nextQ);
          } else if (adaptStage === 3) {
            renderer.setPixelRatio(Math.min(basePixelRatio, 0.85));
            PARAMS.cloudQuality = 'low';
            skyAndClouds.syncParams();
            origSyncQuality('low');
            autoGovernorActive = false;
          }
          emaFrameMs = 24;
        }
      } else {
        slowAccumSec = Math.max(0, slowAccumSec - 0.02);
      }
    }

    timer.update();
    const rawDt = timer.getDelta();
    const dt = Math.min(Math.max(rawDt, 0.001), 0.045);
    elapsed += dt;

    const flightState = flight.update(dt, elapsed, lastInThermal, floatingIslands);
    skyDragon.applyAvoidance(flightState.position, flightState.velocity);
    dragonfly.root.position.copy(flightState.position);
    dragonfly.root.quaternion.copy(flightState.quaternion);

    skyDragon.update(dt, elapsed, flightState.position, flightState.forward, camera);

    if (islandFocusActive && floatingIslands.islands[0]) {
      const target = floatingIslands.islands[0].root.position;
      camera.position.set(target.x + 56, target.y + 18, target.z + 64);
      camera.lookAt(target.x, target.y - 10, target.z);
    } else if (dragonFocusActive) {
      const dp = skyDragon.curPos;
      const fwd = skyDragon.velDir;
      const rightX = -fwd.z;
      const rightZ = fwd.x;
      const rLen = Math.hypot(rightX, rightZ) || 1;
      camera.position.set(
        dp.x + fwd.x * 38 + (rightX / rLen) * 34,
        dp.y + 11,
        dp.z + fwd.z * 38 + (rightZ / rLen) * 34
      );
      camera.lookAt(dp.x + fwd.x * 3, dp.y + 1.5, dp.z + fwd.z * 3);
    }

    // Proyectar dirección del sol a screenUV para los rayos solares volumétricos ocluidos por profundidad
    camera.updateMatrixWorld();
    camera.getWorldDirection(tmpCamFwd);
    const sunDot = tmpCamFwd.dot(skyAndClouds.uSunDir.value);
    const sunFacing = THREE.MathUtils.smoothstep(sunDot, -0.05, 0.42);
    if (sunFacing > 0.001) {
      tmpSunWorld.copy(camera.position).addScaledVector(skyAndClouds.uSunDir.value, 1000).project(camera);
      const su = tmpSunWorld.x * 0.5 + 0.5;
      const sv = 0.5 - tmpSunWorld.y * 0.5;
      uSunScreenUV.value.set(su, sv);
      const edgeDist = Math.max(0, Math.abs(su - 0.5) - 0.55, Math.abs(sv - 0.5) - 0.55);
      const edgeFade = Math.max(0, 1.0 - edgeDist * 1.15);
      const rayPower = (PARAMS.volumetricRays ?? 1.0) * sunFacing * edgeFade;
      uSunRayIntensity.value = THREE.MathUtils.lerp(uSunRayIntensity.value, rayPower, Math.min(1, dt * 8));
    } else {
      uSunRayIntensity.value = THREE.MathUtils.lerp(uSunRayIntensity.value, 0.0, Math.min(1, dt * 8));
    }

    skyAndClouds.update(elapsed, flightState.position, flightState.forward, camera);
    skyAndClouds.sampleCloudImmersion(flightState.position, cloudSampleOut);
    floatingIslands.update(elapsed, flightState.position, flightState.forward);
    uImmersionMist.value = THREE.MathUtils.lerp(uImmersionMist.value, cloudSampleOut.immersion, Math.min(1, dt * 4));

    // Efectos de pantalla reactivos a sprint y tonel 360° (aberración sutil de lente)
    const fxAmt = PARAMS.cameraEffects ?? 1.0;
    const targetSprintFx = THREE.MathUtils.clamp((flightState.sprintEnergy || 0) * fxAmt, 0.0, 1.35);
    uSprintFx.value = THREE.MathUtils.lerp(uSprintFx.value, targetSprintFx, Math.min(1, dt * 8));
    const chromaRaw = ((flightState.sprintEnergy || 0) * 0.14 + (flightState.sprintPunch || 0) * 0.18 + (flightState.isRolling ? 0.10 : 0.0)) * fxAmt;
    const chromaTarget = Math.min(0.32, chromaRaw);
    uChromaStrength.value = THREE.MathUtils.lerp(uChromaStrength.value, chromaTarget, Math.min(1, dt * 9));

    lastInThermal = environment.update(dt, elapsed, flightState.position, flightState.forward, cloudSampleOut.shadow);
    const wingState = dragonfly.update(dt, elapsed, flightState);
    raccoon.update(dt, elapsed, flightState, dragonfly.root, wingState);
    cape.update(dt, elapsed, dragonfly.root, raccoon.root, flightState, wingState);

    if (spellQueued || holdSpellKey) {
      if (grimoire.cast(flightState, audio, elapsed)) {
        spellQueued = false;
      }
    }
    grimoire.update(dt, elapsed, flightState, camera, audio);
    raccoon.setMagicGlow(grimoire.castEnergy);
    cape.setMagicGlow(grimoire.castEnergy);
    dragonfly.setMagicGlow(grimoire.castEnergy);
    uCastPulse.value = THREE.MathUtils.lerp(uCastPulse.value, grimoire.castEnergy, Math.min(1, dt * 10));

    particles.update(dt, elapsed, flightState.position, flightState.quaternion, flightState, cloudSampleOut.immersion, camera);

    const nearIsland = floatingIslands.getNearestIslandDist(flightState.position) < 28;
    const nearDragon = skyDragon.getDistanceTo(flightState.position) < 115;
    audio.update(flightState, wingState.flapEnergy, elapsed, lastInThermal, nearIsland, nearDragon);

    renderPipeline.render();
  });

  window.__skyGame = {
    PARAMS,
    renderer,
    scene,
    camera,
    flight,
    dragonfly,
    raccoon,
    cape,
    grimoire,
    floatingIslands,
    skyDragon,
    recorder,
    castSpell() {
      spellQueued = true;
    },
    setPreset(key) {
      applyPreset(key);
      ui.syncPreset(key);
    },
    setCameraMode(mode, yaw = 2.45, pitch = 0.16, distance = 2.95) {
      PARAMS.cameraMode = mode;
      ui.syncCamera(mode);
      if (mode === 'orbit') flight.setOrbitPose(yaw, pitch, distance);
    },
    setDrawerOpen(open) {
      ui.setOpen(open);
    },
    getBackendInfo() {
      const b = renderer.backend;
      return {
        isWebGPU: !!b?.isWebGPUBackend,
        isWebGL: !!b?.isWebGLBackend,
        backendName: b?.constructor?.name || 'unknown',
        pos: flight.position.toArray(),
        speed: flight.speed
      };
    },
    boost(active) {
      if (active) flight.keys.add('ShiftLeft');
      else flight.keys.delete('ShiftLeft');
    },
    roll(dir = 'right') {
      flight.triggerRoll(dir === 'left' ? 1 : -1);
    },
    turn(dir) {
      flight.keys.delete('KeyA');
      flight.keys.delete('KeyD');
      if (dir === 'left') flight.keys.add('KeyA');
      if (dir === 'right') flight.keys.add('KeyD');
    }
  };
}

bootstrap().catch((err) => {
  console.error('Error al inicializar Mapache Volador:', err);
});
