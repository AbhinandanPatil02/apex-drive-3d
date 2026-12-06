import { ENGINE_WORKLET } from './engineWorklet.ts';
import type { AudioOut } from './WorldAudio.ts';

/**
 * Procedural car audio (Web Audio API, no sample files): everything is synthesised, so it is original
 * and costs no downloads.
 *  - engine: cross-plane V8 model in an AudioWorklet (engineWorklet.ts): per-cylinder pulses into left/right
 *    exhaust banks (stereo), with a sub-bass layer; then a bass shelf and a throttle-opened low-pass. Rev limiter stutter.
 *  - lift-off crackle: pops/bangs when the throttle snaps shut at high RPM
 *  - nitro: rushing hiss while boosting; roof motor whirr
 *  - tyres: rolling road roar with speed; rubber squeal (noise in narrow inharmonic resonances with
 *    stick-slip flutter) when sliding in corners or skidding under hard braking
 *  - brakes: tyre skid + low scrub rumble, exhaust bark on braking downshifts, settle thump at the stop
 *  - wind: low rumble rising with speed²
 *  - crash thud tied to impact strength, gear-shift blip, indicator tick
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
  roofMoving: boolean;
  brakeInput: number; // 0..1 pedal
  decel: number; // m/s^2, smoothed, only while braking
}

export class CarAudio {
  private ctx?: AudioContext;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private engine: { node: AudioWorkletNode; filter: BiquadFilterNode; gain: GainNode } | null = null;
  private loops: Record<'nitro' | 'roar' | 'wind' | 'scrub' | 'groan', { gain: GainNode; filter: BiquadFilterNode }> | null = null;
  private brakeFrom = 0; // speed when the current stop began
  private skidOn = false;
  private absT = 0;
  /** tyre voice: noise through narrow rubber resonances, stick-slip flutter, slow pitch drift */
  private tyreVoice?: { bands: BiquadFilterNode[]; gain: GainNode; drift: number; level: number };
  /** current brake-scrub level, for tests */
  brakeLevel = 0;
  private motor?: { gain: GainNode; osc: OscillatorNode };
  private analyser?: AnalyserNode;
  private prev = { throttle: 0, crash: 0, gear: 1, boosting: false, roofMoving: false };
  private limiterT = 0;
  private popTimer = 0;
  muted = false;
  volume = 0.8;
  engineVolume = 0.8;
  sfxVolume = 0.8;
  /** engine on its own bus; everything else (tyres, wind, crashes, ambience, UI) on the effects bus */
  private engineBus!: GainNode;
  private sfxBus!: GainNode;
  private amb?: { gain: GainNode; bed: GainNode; bedFilter: BiquadFilterNode };
  private ambience: 'day' | 'night' = 'day';
  private ambT = 1;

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

  /** The audio context, effects bus and shared noise buffer, for WorldAudio (null until audio has started). */
  get output(): AudioOut | null {
    return this.ctx ? { ctx: this.ctx, bus: this.sfxBus, noise: this.noise } : null;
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
    this.engineBus = ctx.createGain();
    this.engineBus.gain.value = this.engineVolume;
    this.engineBus.connect(this.master);
    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = this.sfxVolume;
    this.sfxBus.connect(this.master);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    comp.connect(this.analyser);

    // 2 s of white noise, shared by every noise source
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    void this.buildEngine();
    this.loops = {
      nitro: this.noiseLoop('bandpass', 2400, 0.7),
      roar: this.noiseLoop('lowpass', 320, 0.7),
      wind: this.noiseLoop('lowpass', 420, 0.5),
      scrub: this.noiseLoop('bandpass', 560, 1.1),
      groan: this.noiseLoop('bandpass', 430, 2.6),
    };
    this.tyreVoice = this.buildTyre();

    // electric roof motor: low buzzy whirr
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 92;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 520;
    const mg = ctx.createGain();
    mg.gain.value = 0;
    osc.connect(lp).connect(mg).connect(this.sfxBus);
    osc.start();
    this.motor = { gain: mg, osc };

    // ambience: a soft outdoor air bed + scheduled birds (day) / crickets (night)
    const ag = ctx.createGain();
    ag.gain.value = 1;
    ag.connect(this.sfxBus);
    const bedSrc = ctx.createBufferSource();
    bedSrc.buffer = this.noise;
    bedSrc.loop = true;
    bedSrc.playbackRate.value = 0.6;
    const bedFilter = ctx.createBiquadFilter();
    bedFilter.type = 'lowpass';
    bedFilter.frequency.value = 520;
    const bed = ctx.createGain();
    bed.gain.value = 0.02;
    bedSrc.connect(bedFilter).connect(bed).connect(ag);
    bedSrc.start();
    this.amb = { gain: ag, bed, bedFilter };
    this.setAmbience(this.ambience);
  }

  /** Master / engine / effects volume (0..1) and mute; safe to call before audio has started. */
  setVolumes(v: { master: number; engine: number; sfx: number; muted: boolean }) {
    this.volume = v.master;
    this.engineVolume = v.engine;
    this.sfxVolume = v.sfx;
    this.muted = v.muted;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(v.muted ? 0 : v.master, t, 0.05);
    this.engineBus.gain.setTargetAtTime(v.engine, t, 0.05);
    this.sfxBus.gain.setTargetAtTime(v.sfx, t, 0.05);
  }

  /** Day: airy bed + birdsong. Night: quieter, darker bed + crickets. */
  setAmbience(a: 'day' | 'night') {
    this.ambience = a;
    if (!this.ctx || !this.amb) return;
    const t = this.ctx.currentTime;
    this.amb.bed.gain.setTargetAtTime(a === 'day' ? 0.022 : 0.014, t, 0.5);
    this.amb.bedFilter.frequency.setTargetAtTime(a === 'day' ? 620 : 380, t, 0.5);
    this.ambT = 0.5;
  }

  /** Short soft UI click (menus, buttons). */
  uiClick() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(1500, t);
    o.frequency.exponentialRampToValueAtTime(900, t + 0.04);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.09, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    o.connect(g).connect(this.sfxBus);
    o.start(t);
    o.stop(t + 0.08);
  }

  /** Schedule the next bird call / cricket chirp train (called from update). */
  private ambienceTick(dt: number) {
    if (!this.ctx || !this.amb) return;
    this.ambT -= dt;
    if (this.ambT > 0) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + 0.02;
    const chirp = (t: number, f0: number, f1: number, dur: number, level: number, type: OscillatorType = 'sine') => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(f1, t + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(level, t + dur * 0.25);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      // birds/crickets come from somewhere off to the side
      const pan = ctx.createStereoPanner();
      pan.pan.value = Math.random() * 1.6 - 0.8;
      o.connect(g).connect(pan).connect(this.amb!.gain);
      o.start(t);
      o.stop(t + dur + 0.02);
    };
    if (this.ambience === 'day') {
      // a small songbird phrase: 2-5 rising/falling whistles
      const base = 2200 + Math.random() * 1600;
      const n = 2 + Math.floor(Math.random() * 4);
      for (let i = 0; i < n; i++) {
        const up = Math.random() < 0.6;
        chirp(t0 + i * (0.09 + Math.random() * 0.05), base * (up ? 0.8 : 1.25), base * (up ? 1.3 : 0.75), 0.07 + Math.random() * 0.05, 0.012);
      }
      this.ambT = 1.8 + Math.random() * 4.5;
    } else {
      // cricket: trains of 3-4 very short high pulses
      const f = 4300 + Math.random() * 700;
      const trains = 2 + Math.floor(Math.random() * 3);
      for (let k = 0; k < trains; k++) {
        for (let i = 0; i < 3 + (k % 2); i++) chirp(t0 + k * 0.32 + i * 0.045, f, f * 1.02, 0.03, 0.006);
      }
      this.ambT = 0.6 + Math.random() * 1.2;
    }
  }

  /** Output level 0..1 (RMS of the final mix); used by tests to check the engine is audible. */
  level() {
    if (!this.analyser) return 0;
    const buf = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += v * v;
    return Math.sqrt(sum / buf.length);
  }

  /** Pause menu: silence everything without tearing the graph down. */
  setPaused(p: boolean) {
    if (!this.ctx) return;
    void (p ? this.ctx.suspend() : this.ctx.resume());
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : this.volume, this.ctx.currentTime, 0.05);
  }

  private async buildEngine() {
    const ctx = this.ctx!;
    const url = URL.createObjectURL(new Blob([ENGINE_WORKLET], { type: 'application/javascript' }));
    try {
      await ctx.audioWorklet.addModule(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    const node = new AudioWorkletNode(ctx, 'apex-engine', { numberOfInputs: 0, outputChannelCount: [2] });
    // bass: low shelf for the chest rumble, slight body bump, then a throttle-opened low-pass for brightness
    const shelf = ctx.createBiquadFilter();
    shelf.type = 'lowshelf';
    shelf.frequency.value = 130;
    shelf.gain.value = 9;
    const body = ctx.createBiquadFilter();
    body.type = 'peaking';
    body.frequency.value = 240;
    body.Q.value = 0.9;
    body.gain.value = 3;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.6;
    filter.frequency.value = 900;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    node.connect(shelf).connect(body).connect(filter).connect(gain).connect(this.engineBus);
    this.engine = { node, filter, gain };
  }

  /**
   * Real tyre squeal is not a tone: it is rubber stick-slip, i.e. noise ringing in a few narrow, inharmonic
   * resonances (~1-3 kHz) whose loudness flutters tens of times a second. Built from one noise source into
   * three high-Q band-passes + a broad rubber hiss, then an amplitude-flutter stage driven by low-passed noise.
   */
  private buildTyre() {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    src.start();
    const sum = ctx.createGain();
    const bands: BiquadFilterNode[] = [];
    // [freq ratio, Q, level]; narrow bands pass little noise energy, hence the make-up gain
    for (const [, q, lvl] of [[1, 16, 7.5], [1.57, 12, 4.2], [2.31, 9, 2.2]] as const) {
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.Q.value = q;
      f.frequency.value = 1100;
      const g = ctx.createGain();
      g.gain.value = lvl;
      src.connect(f).connect(g).connect(sum);
      bands.push(f);
    }
    const hiss = ctx.createBiquadFilter();
    hiss.type = 'bandpass';
    hiss.frequency.value = 2600;
    hiss.Q.value = 0.8;
    const hg = ctx.createGain();
    hg.gain.value = 0.35;
    src.connect(hiss).connect(hg).connect(sum);
    // stick-slip flutter: amplitude wobbles with band-limited noise (~8-30 Hz)
    const flutter = ctx.createGain();
    flutter.gain.value = 0.6;
    const am = ctx.createBufferSource();
    am.buffer = this.noise;
    am.loop = true;
    am.playbackRate.value = 0.37;
    const amLp = ctx.createBiquadFilter();
    amLp.type = 'lowpass';
    amLp.frequency.value = 26;
    const amDepth = ctx.createGain();
    amDepth.gain.value = 11; // low-passed noise is tiny (~0.03 rms): scale to roughly ±0.35 flutter
    am.connect(amLp).connect(amDepth).connect(flutter.gain);
    am.start();
    const gain = ctx.createGain();
    gain.gain.value = 0;
    sum.connect(flutter).connect(gain).connect(this.sfxBus);
    return { bands, gain, drift: 0, level: 0 };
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
    src.connect(filter).connect(gain).connect(this.sfxBus);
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
    src.connect(f).connect(g).connect(this.sfxBus);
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
      o.connect(og).connect(this.sfxBus);
      o.start(t);
      o.stop(t + opts.decay + 0.05);
    }
  }

  tick(on: boolean) {
    if (!this.running) return;
    this.burst({ freq: on ? 3200 : 2400, q: 8, level: 0.25, decay: 0.025 });
  }

  update(dt: number, f: AudioFrame) {
    if (!this.ctx || !this.engine || !this.loops || this.ctx.state !== 'running') return;
    this.ambienceTick(dt);
    const t = this.ctx.currentTime;
    const tc = 0.04; // parameter smoothing
    const rpmN = Math.min(1.05, Math.max(0, (f.rpm - f.idleRpm) / (f.redlineRpm - f.idleRpm)));
    const speedAbs = Math.abs(f.speed);

    // engine
    const load = f.throttle;
    const pr = this.engine.node.parameters;
    pr.get('rpm')!.setTargetAtTime(f.rpm, t, 0.015);
    pr.get('load')!.setTargetAtTime(load, t, 0.03);
    this.engine.filter.frequency.setTargetAtTime(650 + rpmN * 2100 + load * 2300, t, tc);
    // rev limiter: when bouncing off the limiter under load the ignition cuts in and out (~16 Hz)
    let level = 0.42 + rpmN * 0.18 + load * 0.3;
    if (rpmN >= 0.985 && load > 0.5) {
      this.limiterT += dt;
      if ((this.limiterT * 16) % 1 < 0.45) level *= 0.35;
    } else this.limiterT = 0;
    this.engine.gain.gain.setTargetAtTime(level, t, 0.012);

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
    // braking downshift: rev-matched exhaust bark + a short burst of crackle
    if (f.gear > 0 && this.prev.gear > 0 && f.gear < this.prev.gear && f.braking && speedAbs > 6) {
      this.burst({ freq: 180, q: 1.2, type: 'lowpass', level: 0.9, decay: 0.16, tone: 75 });
      this.popTimer = Math.max(this.popTimer, 0.45);
    }

    // nitro
    this.loops.nitro.gain.gain.setTargetAtTime(f.boosting ? 0.32 : 0, t, f.boosting ? 0.05 : 0.18);
    if (f.boosting && !this.prev.boosting) this.burst({ freq: 1500, q: 0.6, level: 0.5, decay: 0.35 }); // whoosh

    // tyres: rolling road roar always (grows with speed), squeal only when the rubber slides
    const roll = Math.min(1, speedAbs / 45);
    this.loops.roar.gain.gain.setTargetAtTime(speedAbs > 0.5 ? 0.05 + roll * 0.16 : 0, t, 0.2);
    this.loops.roar.filter.frequency.setTargetAtTime(160 + roll * 380, t, 0.2);
    const corner = Math.min(1, Math.max(0, (f.slip - 0.14) * 1.6)) * Math.min(1, speedAbs / 7);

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

    // brakes
    const braking = f.braking && f.brakeInput > 0.05;
    const dec = Math.min(1.3, f.decel / 10);
    let scrub = braking ? Math.min(0.45, dec ** 1.3 * 0.45) * Math.min(1, speedAbs / 5) : 0;
    // skid: hard braking from speed slides the tyres -> same rubber voice as cornering
    const hard = Math.min(1, Math.max(0, (f.decel - 3.5) / 4));
    const fast = Math.min(1, Math.max(0, (speedAbs - 2) / 9));
    const skid = braking ? hard * fast : 0;
    // bite: sharp rubber chirp the moment a hard stop starts; final chirp as the tyres grip again at the halt
    if (skid > 0.35 && !this.skidOn) {
      this.skidOn = true;
      this.burst({ freq: 1500, q: 5, level: 0.45, decay: 0.16 });
      this.burst({ freq: 380, q: 1.5, type: 'lowpass', level: 0.35, decay: 0.12, tone: 90 }); // nose-dive thunk
    } else if (this.skidOn && (!braking || speedAbs < 1.5)) {
      this.skidOn = false;
      if (braking && speedAbs < 1.5) this.burst({ freq: 1250, q: 6, level: 0.3, decay: 0.12 });
    }
    const tv = this.tyreVoice!;
    const sk = Math.max(corner, skid);
    tv.drift += (Math.random() - 0.5) * dt * 700 - tv.drift * dt * 3; // slow wandering pitch
    // pitch: high at speed, falling clearly as the car slows
    const base = 720 + Math.min(speedAbs, 40) * 12 + sk * 90 + tv.drift;
    const ratios = [1, 1.57, 2.31];
    tv.bands.forEach((b, i) => b.frequency.setTargetAtTime(base * ratios[i], t, 0.05));
    // ABS: a light ~13 Hz ripple on the skid (real hard stops pulse rather than drone)
    this.absT += dt;
    const abs = skid > corner ? 0.78 + 0.22 * Math.sin(this.absT * 2 * Math.PI * 13) : 1;
    tv.gain.gain.setTargetAtTime(Math.min(0.85, sk ** 1.1 * (skid > corner ? 0.85 : 0.55)) * abs, t, sk > tv.level ? 0.03 : 0.09);
    tv.level = sk;
    // body: rough low "rrraah" of the tread dragging on tarmac, pitch following speed
    this.loops.groan.gain.gain.setTargetAtTime(skid * 0.55 * abs, t, 0.04);
    this.loops.groan.filter.frequency.setTargetAtTime(300 + Math.min(speedAbs, 40) * 6, t, 0.05);
    scrub *= 0.75 + 0.25 * (1 - skid); // the scrub rumble sits under the skid
    this.brakeLevel = Math.max(scrub, skid * 0.5);
    this.loops.scrub.gain.gain.setTargetAtTime(scrub, t, 0.03);
    this.loops.scrub.filter.frequency.setTargetAtTime(380 + Math.min(speedAbs, 40) * 7, t, 0.05);
    // stop: suspension settles with a soft thump + creak once the car halts from a real stop
    if (braking && speedAbs > 0.5) this.brakeFrom = Math.max(this.brakeFrom, speedAbs);
    if (speedAbs < 0.25 && this.brakeFrom > 4) {
      const s = Math.min(1, this.brakeFrom / 25);
      this.burst({ freq: 120, q: 0.7, type: 'lowpass', level: 0.35 + s * 0.4, decay: 0.3, tone: 55 });
      this.burst({ freq: 420, q: 6, level: 0.12 + s * 0.1, decay: 0.28, delay: 0.06 });
      this.brakeFrom = 0;
    }
    if (!braking && speedAbs > 0.5) this.brakeFrom = 0;

    // roof motor + latch click when it stops
    if (this.motor) {
      this.motor.gain.gain.setTargetAtTime(f.roofMoving ? 0.07 : 0, t, 0.05);
      this.motor.osc.frequency.setTargetAtTime(f.roofMoving ? 92 + Math.random() * 6 : 80, t, 0.1);
      if (this.prev.roofMoving && !f.roofMoving) this.burst({ freq: 1400, q: 4, level: 0.35, decay: 0.05 });
    }

    this.prev = { throttle: f.throttle, crash: f.crash, gear: f.gear, boosting: f.boosting, roofMoving: f.roofMoving };
  }
}
