import { PARAMS, PRESETS, QUALITY_TIERS } from './config.js';

/**
 * Interfaz minimalista: un único botón translúcido en la parte inferior que
 * despliega un panel compacto con preajustes atmosféricos y parámetros en vivo.
 */
export function initMinimalUI(callbacks) {
  const dock = document.getElementById('controls-dock');
  const toggleBtn = document.getElementById('params-toggle-btn');
  const closeBtn = document.getElementById('drawer-close-btn');
  const drawer = document.getElementById('params-drawer');
  const sliderMount = document.getElementById('slider-mount');
  const presetButtons = Array.from(document.querySelectorAll('#preset-buttons .seg-btn'));
  const cameraButtons = Array.from(document.querySelectorAll('#camera-buttons .seg-btn'));
  const audioToggle = document.getElementById('audio-toggle');
  const islandsToggle = document.getElementById('islands-toggle');
  const dragonToggle = document.getElementById('dragon-toggle');

  let isOpen = false;
  const setOpen = (open) => {
    isOpen = !!open;
    dock.classList.toggle('open', isOpen);
    toggleBtn.setAttribute('aria-expanded', String(isOpen));
    drawer.setAttribute('aria-hidden', String(!isOpen));
  };

  toggleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setOpen(!isOpen);
  });

  closeBtn.addEventListener('click', () => setOpen(false));

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen) setOpen(false);
  });
  document.getElementById('canvas-container').addEventListener('pointerdown', () => {
    if (isOpen) setOpen(false);
  });

  const sliders = [
    { key: 'sunElevation', label: 'Elevación Solar', min: 1, max: 78, step: 0.5, format: (v) => `${v.toFixed(1)}°` },
    { key: 'exposure', label: 'Exposición', min: 0.65, max: 1.75, step: 0.02, format: (v) => v.toFixed(2) },
    { key: 'bloomStrength', label: 'Resplandor (Bloom)', min: 0, max: 0.95, step: 0.02, format: (v) => v.toFixed(2) },
    { key: 'volumetricRays', label: 'Rayos Volumétricos', min: 0, max: 1.6, step: 0.05, format: (v) => `${Math.round(v * 100)}%` },
    { key: 'cloudDensity', label: 'Densidad de Nubes', min: 0.35, max: 1.75, step: 0.05, format: (v) => v.toFixed(2) },
    { key: 'cloudCoverage', label: 'Cobertura de Nubes', min: 0.15, max: 0.92, step: 0.02, format: (v) => `${Math.round(v * 100)}%` },
    { key: 'furLength', label: 'Longitud del Pelaje', min: 0.03, max: 0.145, step: 0.005, format: (v) => `${(v * 100).toFixed(1)} cm` },
    { key: 'capeWind', label: 'Viento en la Capa', min: 0.35, max: 1.85, step: 0.05, format: (v) => `${v.toFixed(2)}×` },
    { key: 'flightSpeed', label: 'Velocidad de Vuelo', min: 0.5, max: 1.8, step: 0.05, format: (v) => `${v.toFixed(2)}×` },
    { key: 'cameraEffects', label: 'Efectos de Cámara', min: 0.0, max: 1.6, step: 0.05, format: (v) => `${Math.round(v * 100)}%` }
  ];

  const sliderRefs = {};
  for (const cfg of sliders) {
    const item = document.createElement('div');
    item.className = 'slider-item';

    const meta = document.createElement('div');
    meta.className = 'slider-meta';
    const labelEl = document.createElement('label');
    labelEl.className = 'slider-label';
    labelEl.htmlFor = `slider-${cfg.key}`;
    labelEl.textContent = cfg.label;

    const valEl = document.createElement('span');
    valEl.className = 'slider-value';
    valEl.textContent = cfg.format(PARAMS[cfg.key]);

    meta.append(labelEl, valEl);

    const input = document.createElement('input');
    input.id = `slider-${cfg.key}`;
    input.type = 'range';
    input.className = 'studio-slider';
    input.min = String(cfg.min);
    input.max = String(cfg.max);
    input.step = String(cfg.step);
    input.value = String(PARAMS[cfg.key]);

    input.addEventListener('input', () => {
      const num = parseFloat(input.value);
      PARAMS[cfg.key] = num;
      valEl.textContent = cfg.format(num);
      callbacks.onParamChange?.(cfg.key, num);
    });

    item.append(meta, input);
    sliderMount.appendChild(item);
    sliderRefs[cfg.key] = { input, valEl, format: cfg.format };
  }

  const qGroup = document.createElement('div');
  qGroup.className = 'control-group';
  const qLabel = document.createElement('span');
  qLabel.className = 'group-label';
  qLabel.textContent = 'Calidad Volumétrica';
  const qRow = document.createElement('div');
  qRow.className = 'quality-row';
  const qButtons = [];
  for (const [key, tier] of Object.entries(QUALITY_TIERS)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `seg-btn${PARAMS.cloudQuality === key ? ' active' : ''}`;
    btn.dataset.quality = key;
    btn.textContent = tier.label;
    btn.addEventListener('click', () => {
      PARAMS.cloudQuality = key;
      for (const b of qButtons) b.classList.toggle('active', b === btn);
      callbacks.onParamChange?.('cloudQuality', key);
    });
    qRow.appendChild(btn);
    qButtons.push(btn);
  }
  qGroup.append(qLabel, qRow);
  sliderMount.appendChild(qGroup);

  const syncSliders = () => {
    for (const key of Object.keys(sliderRefs)) {
      const r = sliderRefs[key];
      r.input.value = String(PARAMS[key]);
      r.valEl.textContent = r.format(PARAMS[key]);
    }
  };

  for (const btn of presetButtons) {
    btn.addEventListener('click', () => {
      const key = btn.dataset.preset;
      const preset = PRESETS[key];
      if (!preset) return;
      PARAMS.preset = key;
      PARAMS.sunElevation = preset.sunElevation;
      PARAMS.sunAzimuth = preset.sunAzimuth;
      PARAMS.exposure = preset.exposure;
      PARAMS.bloomStrength = preset.bloomStrength;
      for (const b of presetButtons) b.classList.toggle('active', b === btn);
      syncSliders();
      callbacks.onPresetChange?.(key);
    });
  }

  for (const btn of cameraButtons) {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.camera;
      PARAMS.cameraMode = mode;
      for (const b of cameraButtons) b.classList.toggle('active', b === btn);
      callbacks.onCameraChange?.(mode);
    });
  }

  if (islandsToggle) {
    islandsToggle.checked = PARAMS.floatingIslands;
    islandsToggle.addEventListener('change', () => {
      PARAMS.floatingIslands = islandsToggle.checked;
      callbacks.onIslandsToggle?.(PARAMS.floatingIslands);
    });
  }

  if (dragonToggle) {
    dragonToggle.checked = PARAMS.skyDragon;
    dragonToggle.addEventListener('change', () => {
      PARAMS.skyDragon = dragonToggle.checked;
      callbacks.onDragonToggle?.(PARAMS.skyDragon);
    });
  }

  audioToggle.checked = PARAMS.audioEnabled;
  audioToggle.addEventListener('change', () => {
    PARAMS.audioEnabled = audioToggle.checked;
    callbacks.onAudioToggle?.(PARAMS.audioEnabled);
  });

  // Controles de grabación Full HD (16:9 / 9:16, 30 / 60 FPS)
  const recFormatBtns = Array.from(document.querySelectorAll('#record-format-buttons .seg-btn'));
  const recFpsBtns = Array.from(document.querySelectorAll('#record-fps-buttons .seg-btn'));
  const recToggleBtn = document.getElementById('record-toggle-btn');
  const recBtnLabel = document.getElementById('record-btn-label');
  const recStatusEl = document.getElementById('record-status');

  const fmtTime = (ms) => {
    const total = Math.max(0, Math.floor(ms / 1000));
    const m = String(Math.floor(total / 60)).padStart(2, '0');
    const s = String(total % 60).padStart(2, '0');
    return `${m}:${s}`;
  };

  for (const btn of recFormatBtns) {
    btn.addEventListener('click', () => {
      callbacks.onRecordFormat?.(btn.dataset.format);
    });
  }
  for (const btn of recFpsBtns) {
    btn.addEventListener('click', () => {
      callbacks.onRecordFps?.(parseInt(btn.dataset.fps, 10));
    });
  }
  if (recToggleBtn) {
    recToggleBtn.addEventListener('click', () => {
      callbacks.onRecordToggle?.();
    });
  }

  return {
    setOpen,
    syncPreset(key) {
      for (const b of presetButtons) b.classList.toggle('active', b.dataset.preset === key);
      syncSliders();
    },
    syncCamera(mode) {
      for (const b of cameraButtons) b.classList.toggle('active', b.dataset.camera === mode);
    },
    syncQuality(key) {
      for (const b of qButtons) b.classList.toggle('active', b.dataset.quality === key);
    },
    syncRecorder(state) {
      if (!recToggleBtn || !recBtnLabel || !recStatusEl) return;
      for (const b of recFormatBtns) {
        b.classList.toggle('active', b.dataset.format === state.format);
        b.disabled = state.isRecording;
      }
      for (const b of recFpsBtns) {
        b.classList.toggle('active', parseInt(b.dataset.fps, 10) === state.fps);
        b.disabled = state.isRecording;
      }
      dock.classList.toggle('is-recording', !!state.isRecording);
      recToggleBtn.classList.toggle('is-recording', !!state.isRecording);
      recToggleBtn.disabled = !state.supported;

      if (!state.supported) {
        recBtnLabel.textContent = 'Grabación no soportada';
        recStatusEl.textContent = state.error || 'Prueba Chrome, Edge o Firefox actualizados.';
        return;
      }

      if (state.isRecording) {
        recBtnLabel.textContent = `Detener y guardar (${fmtTime(state.elapsedMs)})`;
        recStatusEl.textContent = `Grabando ${state.spec.desc} · ${state.fps} FPS · ${state.codec} · R para detener`;
      } else {
        recBtnLabel.textContent = `Grabar Full HD (${state.spec.desc})`;
        if (state.error) {
          recStatusEl.textContent = state.error;
        } else if (state.lastResult) {
          recStatusEl.textContent = `Guardado: ${state.lastResult.width}×${state.lastResult.height} · ${state.lastResult.sizeMB} MB (${fmtTime(state.lastResult.durationMs)})`;
        } else {
          recStatusEl.textContent = `${state.spec.desc} · ${state.fps} FPS · ${state.codec} · tecla R`;
        }
      }
    }
  };
}
