/**
 * Síntesis procedural de audio ambiental en Web Audio API:
 * - Brisa aerodinámica filtrada + rugido de sprint
 * - Whoosh barrido en toneles 360° (barrel rolls)
 * - Zumbido orgánico sutil de alas de libélula (silenciado al planear)
 * - Campanas pentatónicas etéreas en corrientes térmicas o cerca de islas flotantes
 */
export class SkyAudio {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.master = null;
    this.windFilter = null;
    this.windGain = null;
    this.sprintFilter = null;
    this.sprintGain = null;
    this.wingOsc = null;
    this.wingLfo = null;
    this.wingGain = null;
    this.lastThermalChime = -10;
    this.lastRollWhoosh = -10;
    this.noiseBuffer = null;
  }

  _initContext() {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.0;
    this.master.connect(this.ctx.destination);

    const bufferSize = this.ctx.sampleRate * 2.5;
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + white * 0.5362) * 0.045;
    }
    this.noiseBuffer = buffer;

    const noiseSrc = this.ctx.createBufferSource();
    noiseSrc.buffer = buffer;
    noiseSrc.loop = true;

    this.windFilter = this.ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 340;
    this.windFilter.Q.value = 0.7;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.25;

    noiseSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.master);
    noiseSrc.start();

    // Rugido aerodinámico sutil adicional al esprintar
    const sprintSrc = this.ctx.createBufferSource();
    sprintSrc.buffer = buffer;
    sprintSrc.loop = true;

    this.sprintFilter = this.ctx.createBiquadFilter();
    this.sprintFilter.type = 'lowpass';
    this.sprintFilter.frequency.value = 480;

    this.sprintGain = this.ctx.createGain();
    this.sprintGain.gain.value = 0.0;

    sprintSrc.connect(this.sprintFilter);
    this.sprintFilter.connect(this.sprintGain);
    this.sprintGain.connect(this.master);
    sprintSrc.start();

    this.wingOsc = this.ctx.createOscillator();
    this.wingOsc.type = 'triangle';
    this.wingOsc.frequency.value = 68;

    const wingFilter = this.ctx.createBiquadFilter();
    wingFilter.type = 'lowpass';
    wingFilter.frequency.value = 180;

    this.wingLfo = this.ctx.createOscillator();
    this.wingLfo.frequency.value = 26;
    const lfoGain = this.ctx.createGain();
    lfoGain.gain.value = 0.03;

    this.wingGain = this.ctx.createGain();
    this.wingGain.gain.value = 0.04;

    this.wingLfo.connect(lfoGain);
    lfoGain.connect(this.wingGain.gain);
    this.wingOsc.connect(wingFilter);
    wingFilter.connect(this.wingGain);
    this.wingGain.connect(this.master);

    this.wingOsc.start();
    this.wingLfo.start();
  }

  setEnabled(flag) {
    this.enabled = !!flag;
    if (this.enabled) {
      this._initContext();
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    }
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.enabled ? 0.55 : 0.0, this.ctx.currentTime, 0.22);
    }
  }

  getRecordableStream() {
    if (!this.enabled || !this.ctx || !this.master) return null;
    if (!this.recordDest && typeof this.ctx.createMediaStreamDestination === 'function') {
      this.recordDest = this.ctx.createMediaStreamDestination();
      this.master.connect(this.recordDest);
    }
    return this.recordDest ? this.recordDest.stream : null;
  }

  triggerRollWhoosh(elapsed) {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || elapsed - this.lastRollWhoosh < 0.5) return;
    this.lastRollWhoosh = elapsed;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.6;
    filter.frequency.setValueAtTime(220, now);
    filter.frequency.exponentialRampToValueAtTime(980, now + 0.26);
    filter.frequency.exponentialRampToValueAtTime(260, now + 0.6);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0, now);
    gain.gain.linearRampToValueAtTime(0.45, now + 0.14);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.62);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start(now);
    src.stop(now + 0.65);
  }

  triggerThermalChime(elapsed) {
    if (!this.enabled || !this.ctx || elapsed - this.lastThermalChime < 3.0) return;
    this.lastThermalChime = elapsed;
    const notes = [523.25, 587.33, 659.25, 783.99, 880.0];
    const now = this.ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = notes[Math.floor(Math.random() * notes.length)];
      gain.gain.setValueAtTime(0.0, now + i * 0.14);
      gain.gain.linearRampToValueAtTime(0.045, now + i * 0.14 + 0.06);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.14 + 1.8);
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(now + i * 0.14);
      osc.stop(now + i * 0.14 + 1.9);
    }
  }

  triggerDragonResonance(elapsed) {
    if (!this.enabled || !this.ctx || elapsed - (this.lastDragonChord || -10) < 5.5) return;
    this.lastDragonChord = elapsed;
    const now = this.ctx.currentTime;
    const chord = [130.81, 196.0, 293.66]; // C3 + G3 + D4 quinta abierta majestuosa
    for (let i = 0; i < chord.length; i++) {
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.value = chord[i];
      filter.type = 'lowpass';
      filter.frequency.value = 460;
      gain.gain.setValueAtTime(0.0, now);
      gain.gain.linearRampToValueAtTime(i === 0 ? 0.055 : 0.032, now + 0.45);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 3.4);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.master);
      osc.start(now);
      osc.stop(now + 3.5);
    }
  }

  triggerSpellCast(elapsed) {
    if (!this.enabled || !this.ctx || elapsed - (this.lastSpellTime || -10) < 0.25) return;
    this.lastSpellTime = elapsed;
    const now = this.ctx.currentTime;

    // 1. Pulso grave arcano (peso mágico al abrir el círculo rúnico)
    const subOsc = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(165, now);
    subOsc.frequency.exponentialRampToValueAtTime(64, now + 0.34);
    subGain.gain.setValueAtTime(0.0, now);
    subGain.gain.linearRampToValueAtTime(0.12, now + 0.015);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);
    subOsc.connect(subGain);
    subGain.connect(this.master);
    subOsc.start(now);
    subOsc.stop(now + 0.42);

    // 2. Arpegio cristalino morado (resonancia rúnica ascendente)
    const freqs = [587.33, 739.99, 880.0, 1174.66]; // D5 + F#5 + A5 + D6
    for (let i = 0; i < freqs.length; i++) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = i >= 2 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freqs[i] * 0.94, now + i * 0.028);
      osc.frequency.exponentialRampToValueAtTime(freqs[i] * 1.12, now + 0.16 + i * 0.028);
      gain.gain.setValueAtTime(0.0, now + i * 0.028);
      gain.gain.linearRampToValueAtTime(0.052, now + i * 0.028 + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.78 + i * 0.09);
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(now + i * 0.028);
      osc.stop(now + 1.05);
    }

    // 3. Chisporroteo eléctrico filtrado en dos capas
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 3.6;
      filter.frequency.setValueAtTime(2100, now);
      filter.frequency.exponentialRampToValueAtTime(480, now + 0.40);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.26, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.master);
      src.start(now);
      src.stop(now + 0.46);
    }
  }

  update(flightState, flapEnergy, elapsed, inThermal, nearIsland = false, nearDragon = false) {
    if (!this.enabled || !this.ctx) return;
    const t = this.ctx.currentTime;
    const speedFrac = Math.max(0, Math.min(1.6, (flightState.speed - 8) / 28));
    const sprint = flightState.sprintEnergy || 0;

    this.windFilter.frequency.setTargetAtTime(240 + speedFrac * 740, t, 0.10);
    this.windGain.gain.setTargetAtTime(0.18 + speedFrac * 0.44, t, 0.10);

    this.sprintFilter.frequency.setTargetAtTime(320 + sprint * 820, t, 0.08);
    this.sprintGain.gain.setTargetAtTime(sprint * 0.36, t, 0.08);

    this.wingOsc.frequency.setTargetAtTime(62 + speedFrac * 26 + sprint * 14, t, 0.09);
    this.wingLfo.frequency.setTargetAtTime(22 + speedFrac * 14 + sprint * 8, t, 0.09);
    this.wingGain.gain.setTargetAtTime(flapEnergy * (0.045 + speedFrac * 0.025 + sprint * 0.02), t, 0.08);

    if (flightState.isRolling) this.triggerRollWhoosh(elapsed);
    if (inThermal || nearIsland) this.triggerThermalChime(elapsed);
    if (nearDragon) this.triggerDragonResonance(elapsed);
  }
}
