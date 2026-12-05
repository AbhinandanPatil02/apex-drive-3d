/**
 * Procedural car audio (Web Audio API, no sample files): everything is synthesised, so it is original
 * and costs no downloads.
 *  - engine: V8-style firing tone (4 pulses per rev) from detuned saws + sub + rasp, through soft clipping
 *    and a throttle-opened low-pass; follows RPM and load
 *  - lift-off crackle: pops/bangs when the throttle snaps shut at high RPM
 *  - nitro: rushing hiss + whine while boosting
 *  - tyres: band-passed noise squeal tied to slip
 *  - wind: low rumble rising with speed²
 *  - crash thud tied to impact strength, gear-shift blip, hood open/close clunk, indicator tick
 * Browsers only allow audio after a user gesture, so the context starts on the first key/pointer press.
 */
export interface AudioFrame {
  rpm: number;
  idleRpm: number;
  redlineRpm: number;
  throttle: number; // 0..1 (applied, after shift cut)
  speed: number; // m/s, signed
  slip: number; // 0..1
  boosting: boolean;
  crash: number; // 0..1, jumps on impact then decays
  gear: number;
  braking: boolean;
}

export class CarAudio {
  private ctx?: AudioContext;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private engine: { oscs: OscillatorNode[]; filter: BiquadFilterNode; gain: GainNode } | null = null;
  private loops: Record<'nitro' | 'tyre' | 'wind', { gain: GainNode; filter: BiquadFilterNode }> | null = null;
  private nitroWhine?: OscillatorNode;
  private nitroWhineGain?: GainNode;
  private prev = { throttle: 0, crash: 0, gear: 1, boosting: false };
  private popTimer = 0;
  muted = false;
  volume = 0.8;

  constructor() {
    const start = () => {
      this.start();
      window.removeEventListener('keydown', start);
      window.removeEventListener('pointerdown', start);
    };
    window.addEventListener('keydown', start);
    window.addEventListener('pointerdown', start);
  }

  get running() {
    return this.ctx?.state === 'running';
  }

  start() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.volume;
    this.master.connect(comp).connect(ctx.destination);

    // 2 s of white noise, shared by every noise source
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    this.buildEngine();
    this.loops = {
      nitro: this.noiseLoop('bandpass', 2400, 0.7),
      tyre: this.noiseLoop('bandpass', 1050, 7),
      wind: this.noiseLoop('lowpass', 420, 0.5),
    };
    // nitro turbine whine
    this.nitroWhine = ctx.createOscillator();
    this.nitroWhine.type = 'sine';
    this.nitroWhineGain = ctx.createGain();
    this.nitroWhineGain.gain.value = 0;
    this.nitroWhine.connect(this.nitroWhineGain).connect(this.master);
    this.nitroWhine.start();
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : this.volume, this.ctx.currentTime, 0.05);
  }

  private buildEngine() {
    const ctx = this.ctx!;
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * 2.6); // soft clip = gritty exhaust harmonics
    }
    shaper.curve = curve;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 1.4;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const mix = ctx.createGain();
    mix.gain.value = 0.35;
    mix.connect(shaper).connect(filter).connect(gain).connect(this.master);

    // [type, frequency multiple of firing freq, level, detune cents]
    const voices: [OscillatorType, number, number, number][] = [
      ['sawtooth', 1, 0.9, -6], ['sawtooth', 1, 0.7, 7], ['square', 0.5, 0.55, 0], ['sawtooth', 2, 0.25, 3], ['triangle', 0.25, 0.6, 0],
    ];
    const oscs: OscillatorNode[] = [];
    for (const [type, mult, level, detune] of voices) {
      const o = ctx.createOscillator();
      o.type = type;
      o.detune.value = detune;
      (o as OscillatorNode & { mult: number }).mult = mult;
      const g = ctx.createGain();
      g.gain.value = level;
      o.connect(g).connect(mix);
      o.start();
      oscs.push(o);
    }
    this.engine = { oscs, filter, gain };
  }

  private noiseLoop(type: BiquadFilterType, freq: number, q: number) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(this.master);
    src.start();
    return { gain, filter };
  }

  /** Short one-shot noise burst (pops, thuds, clunks, ticks). */
  private burst(opts: { freq: number; q?: number; type?: BiquadFilterType; level: number; decay: number; delay?: number; tone?: number }) {
    const ctx = this.ctx!;
    const t = ctx.currentTime + (opts.delay ?? 0);
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.7 + Math.random() * 0.6;
    const f = ctx.createBiquadFilter();
    f.type = opts.type ?? 'bandpass';
    f.frequency.value = opts.freq;
    f.Q.value = opts.q ?? 1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(opts.level, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + opts.decay);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 1.5);
    src.stop(t + opts.decay + 0.05);
    if (opts.tone) {
      // body resonance: decaying low sine (crash thump, hood clunk)
      const o = ctx.createOscillator();
      o.frequency.setValueAtTime(opts.tone, t);
      o.frequency.exponentialRampToValueAtTime(opts.tone * 0.5, t + opts.decay);
      const og = ctx.createGain();
      og.gain.setValueAtTime(opts.level * 0.9, t);
      og.gain.exponentialRampToValueAtTime(0.0001, t + opts.decay);
      o.connect(og).connect(this.master);
      o.start(t);
      o.stop(t + opts.decay + 0.05);
    }
  }

  hoodSound(opening: boolean) {
    if (!this.running) return;
    if (opening) {
      this.burst({ freq: 900, q: 3, level: 0.25, decay: 0.08 }); // latch release
      this.burst({ freq: 300, q: 1, level: 0.12, decay: 0.5, delay: 0.1 }); // gas-strut sigh
    } else {
      this.burst({ freq: 180, q: 0.8, type: 'lowpass', level: 0.9, decay: 0.25, tone: 90, delay: 0.62 }); // slam
    }
  }

  tick(on: boolean) {
    if (!this.running) return;
    this.burst({ freq: on ? 3200 : 2400, q: 8, level: 0.25, decay: 0.025 });
  }

  update(dt: number, f: AudioFrame) {
    if (!this.ctx || !this.engine || !this.loops || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    const tc = 0.04; // parameter smoothing
    const rpmN = Math.min(1.05, Math.max(0, (f.rpm - f.idleRpm) / (f.redlineRpm - f.idleRpm)));
    const fire = (f.rpm / 60) * 4; // 4 firing pulses per revolution (V8)

    // engine
    for (const o of this.engine.oscs) {
      const mult = (o as OscillatorNode & { mult: number }).mult;
      o.frequency.setTargetAtTime(fire * mult, t, 0.02);
    }
    const load = f.throttle;
    this.engine.filter.frequency.setTargetAtTime(380 + rpmN * 1800 + load * 2600, t, tc);
    this.engine.gain.gain.setTargetAtTime(0.16 + rpmN * 0.16 + load * 0.22, t, tc);

    // lift-off crackle: throttle snapped shut at high revs -> a burst of pops over ~0.8 s
    if (this.prev.throttle > 0.6 && f.throttle < 0.15 && rpmN > 0.45) this.popTimer = 0.5 + rpmN * 0.5;
    if (this.popTimer > 0) {
      this.popTimer -= dt;
      if (Math.random() < dt * 14) {
        this.burst({ freq: 220 + Math.random() * 380, q: 1.2, level: 0.5 + Math.random() * 0.5, decay: 0.05 + Math.random() * 0.06 });
      }
    }

    // gear shift: short pop as the cut happens
    if (f.gear !== this.prev.gear && f.gear > 0 && this.prev.gear > 0 && f.gear > this.prev.gear) {
      this.burst({ freq: 260, q: 1.5, level: 0.6, decay: 0.09 });
    }

    // nitro
    const speedAbs = Math.abs(f.speed);
    this.loops.nitro.gain.gain.setTargetAtTime(f.boosting ? 0.32 : 0, t, f.boosting ? 0.05 : 0.18);
    this.nitroWhine!.frequency.setTargetAtTime(1400 + speedAbs * 25, t, 0.1);
    this.nitroWhineGain!.gain.setTargetAtTime(f.boosting ? 0.035 : 0, t, 0.1);
    if (f.boosting && !this.prev.boosting) this.burst({ freq: 1500, q: 0.6, level: 0.5, decay: 0.35 }); // whoosh

    // tyres: squeal needs slip and some speed
    const squeal = Math.max(0, f.slip - 0.12) * Math.min(1, speedAbs / 8);
    this.loops.tyre.gain.gain.setTargetAtTime(Math.min(0.4, squeal * 0.55), t, 0.06);
    this.loops.tyre.filter.frequency.setTargetAtTime(900 + squeal * 500, t, 0.1);

    // wind
    const w = Math.min(1, (speedAbs / 70) ** 2);
    this.loops.wind.gain.gain.setTargetAtTime(w * 0.5, t, 0.2);
    this.loops.wind.filter.frequency.setTargetAtTime(300 + w * 900, t, 0.2);

    // crash thud: crash level jumps on impact
    const jump = f.crash - this.prev.crash;
    if (jump > 0.06) {
      const s = Math.min(1, f.crash);
      this.burst({ freq: 140, q: 0.7, type: 'lowpass', level: 0.6 + s * 0.9, decay: 0.3 + s * 0.4, tone: 70 });
      this.burst({ freq: 2200, q: 0.8, level: 0.15 + s * 0.35, decay: 0.2 + s * 0.3 }); // metal scrape/crunch
    }

    this.prev = { throttle: f.throttle, crash: f.crash, gear: f.gear, boosting: f.boosting };
  }
}
