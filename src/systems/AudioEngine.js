function clamp(v, min, max) {
  return Math.max(min, Math.min(max, Number.isFinite(v) ? v : min));
}

/**
 * Procedural Web Audio synthesizer unlocked safely on first user gesture.
 * Synthesizes RPM-reactive ICE/EV engines, lateral-slip tire screech, and dual-tone horn.
 */
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.initialized = false;
    this.muted = false;

    this.masterGain = null;
    this.engineGain = null;
    this.engineFilter = null;
    this.oscMain = null;
    this.oscHarm = null;
    this.oscSub = null;

    this.evGain = null;
    this.evOsc1 = null;
    this.evOsc2 = null;

    this.screechGain = null;
    this.screechFilter = null;
    this.hornGain = null;

    this._unlockHandler = () => {
      this.unlock();
    };
    window.addEventListener('pointerdown', this._unlockHandler, { passive: true });
    window.addEventListener('keydown', this._unlockHandler, { passive: true });
  }

  unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      try {
        this.ctx = new AudioCtx();
        this._buildGraph();
      } catch {
        return;
      }
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  _buildGraph() {
    if (this.initialized || !this.ctx) return;
    const ctx = this.ctx;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.48;
    this.masterGain.connect(ctx.destination);

    // 1. Combustion engine synth (layered sawtooth + triangle + sub -> low-pass filter)
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 340;
    this.engineFilter.Q.value = 2.4;

    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;

    this.oscMain = ctx.createOscillator();
    this.oscMain.type = 'sawtooth';
    this.oscMain.frequency.value = 65;

    this.oscHarm = ctx.createOscillator();
    this.oscHarm.type = 'triangle';
    this.oscHarm.frequency.value = 130;

    this.oscSub = ctx.createOscillator();
    this.oscSub.type = 'sine';
    this.oscSub.frequency.value = 32.5;

    const mainMix = ctx.createGain();
    mainMix.gain.value = 0.24;
    const harmMix = ctx.createGain();
    harmMix.gain.value = 0.16;
    const subMix = ctx.createGain();
    subMix.gain.value = 0.28;

    this.oscMain.connect(mainMix).connect(this.engineFilter);
    this.oscHarm.connect(harmMix).connect(this.engineFilter);
    this.oscSub.connect(subMix).connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain).connect(this.masterGain);

    this.oscMain.start();
    this.oscHarm.start();
    this.oscSub.start();

    // 2. Electric motor whine synth (Aether S-Plaid & Volt-X Trail)
    this.evGain = ctx.createGain();
    this.evGain.gain.value = 0;
    const evFilter = ctx.createBiquadFilter();
    evFilter.type = 'bandpass';
    evFilter.frequency.value = 720;
    evFilter.Q.value = 1.4;

    this.evOsc1 = ctx.createOscillator();
    this.evOsc1.type = 'sine';
    this.evOsc1.frequency.value = 180;

    this.evOsc2 = ctx.createOscillator();
    this.evOsc2.type = 'triangle';
    this.evOsc2.frequency.value = 360;

    const evMix1 = ctx.createGain();
    evMix1.gain.value = 0.24;
    const evMix2 = ctx.createGain();
    evMix2.gain.value = 0.09;

    this.evOsc1.connect(evMix1).connect(this.evGain);
    this.evOsc2.connect(evMix2).connect(evFilter).connect(this.evGain);
    this.evGain.connect(this.masterGain);

    this.evOsc1.start();
    this.evOsc2.start();

    // 3. Lateral-slip tire screech (looping white noise -> resonant bandpass)
    const sampleRate = ctx.sampleRate;
    const noiseLen = sampleRate * 2;
    const noiseBuf = ctx.createBuffer(1, noiseLen, sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < noiseLen; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = noiseBuf;
    noiseSrc.loop = true;

    this.screechFilter = ctx.createBiquadFilter();
    this.screechFilter.type = 'bandpass';
    this.screechFilter.frequency.value = 1150;
    this.screechFilter.Q.value = 5.4;

    this.screechGain = ctx.createGain();
    this.screechGain.gain.value = 0;

    noiseSrc.connect(this.screechFilter).connect(this.screechGain).connect(this.masterGain);
    noiseSrc.start();

    // 4. Dual-tone car horn (G key)
    this.hornGain = ctx.createGain();
    this.hornGain.gain.value = 0;
    const hornFilter = ctx.createBiquadFilter();
    hornFilter.type = 'lowpass';
    hornFilter.frequency.value = 1650;

    const hornA = ctx.createOscillator();
    hornA.type = 'sawtooth';
    hornA.frequency.value = 415;

    const hornB = ctx.createOscillator();
    hornB.type = 'sawtooth';
    hornB.frequency.value = 523;

    const hMix = ctx.createGain();
    hMix.gain.value = 0.14;
    hornA.connect(hMix);
    hornB.connect(hMix);
    hMix.connect(hornFilter).connect(this.hornGain).connect(this.masterGain);

    hornA.start();
    hornB.start();

    this.initialized = true;
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.initialized && this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.48, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  /**
   * Updates engine pitch/timbre, tire screech, and horn state smoothly each frame.
   */
  update({ mode, vehicle, throttle = 0 }) {
    if (!this.initialized || !this.ctx || this.ctx.state !== 'running') {
      return;
    }

    const now = this.ctx.currentTime;

    if (mode !== 'driving' || !vehicle) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.06);
      this.evGain.gain.setTargetAtTime(0, now, 0.06);
      this.screechGain.gain.setTargetAtTime(0, now, 0.05);
      this.hornGain.gain.setTargetAtTime(0, now, 0.03);
      return;
    }

    const { spec, rpmNorm, speedKmh, lateralSlip, groundedWheels, isBoosting, hornActive } = vehicle;
    const load = clamp(throttle + (isBoosting ? 0.35 : 0), 0, 1.3);

    if (spec.isEV) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.05);
      const speedNorm = clamp(speedKmh / spec.topSpeedKmh, 0, 1.2);
      const evFreq = spec.audio.baseFreq + speedNorm * 620 + (isBoosting ? 110 : 0);
      this.evOsc1.frequency.setTargetAtTime(evFreq, now, 0.04);
      this.evOsc2.frequency.setTargetAtTime(evFreq * 2.02, now, 0.04);
      const targetEvGain = clamp(speedNorm * 0.28 + load * 0.06, 0, 0.34);
      this.evGain.gain.setTargetAtTime(speedKmh > 1 ? targetEvGain : 0, now, 0.05);
    } else {
      this.evGain.gain.setTargetAtTime(0, now, 0.05);
      const baseFreq = spec.audio.baseFreq || 58;
      const freq = baseFreq * (0.68 + clamp(rpmNorm, 0, 1.05) * 2.65);
      const harmonicMult = spec.audio.type === 'v10' ? 2.5 : spec.audio.type === 'v8' ? 1.5 : 2.0;

      this.oscMain.frequency.setTargetAtTime(freq, now, 0.035);
      this.oscHarm.frequency.setTargetAtTime(freq * harmonicMult, now, 0.035);
      this.oscSub.frequency.setTargetAtTime(freq * 0.5, now, 0.035);

      const cutoff = 240 + clamp(rpmNorm, 0, 1) * 1650 + load * 520;
      this.engineFilter.frequency.setTargetAtTime(cutoff, now, 0.045);

      const targetEngGain = 0.14 + clamp(rpmNorm, 0, 1) * 0.18 + load * 0.08;
      this.engineGain.gain.setTargetAtTime(targetEngGain, now, 0.045);
    }

    // Tire lateral-slip screech
    const slipActive = groundedWheels >= 2 && lateralSlip > 2.4;
    const slipNorm = slipActive ? clamp((lateralSlip - 2.4) / 6.5, 0, 1) : 0;
    this.screechFilter.frequency.setTargetAtTime(980 + slipNorm * 440, now, 0.04);
    this.screechGain.gain.setTargetAtTime(slipNorm * 0.22, now, 0.04);

    // Dual-tone horn
    this.hornGain.gain.setTargetAtTime(hornActive ? 0.55 : 0, now, 0.02);
  }
}
