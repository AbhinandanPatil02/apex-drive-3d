import { ENGINE_WORKLET } from './engineWorklet.ts';

/**
 * Procedural car audio (Web Audio API, no sample files): everything is synthesised, so it is original
 * and costs no downloads.
 *  - engine: cross-plane V8 model in an AudioWorklet (engineWorklet.ts): per-cylinder pulses into left/right
 *    exhaust banks (stereo), with a sub-bass layer; then a bass shelf and a throttle-opened low-pass. Rev limiter stutter.
 *  - lift-off crackle: pops/bangs when the throttle snaps shut at high RPM
 *  - nitro: rushing hiss while boosting; roof motor whirr
 *  - tyres: band-passed noise squeal tied to slip
 *  - brakes: tyre SCREECH on hard stops from speed (tonal rubber squeal, pitch falling with speed, random
 *    wobble), tyre scrub body, pad hiss, exhaust bark on braking downshifts, low-speed pad squeal, settle thump
 *  - reverse: "ti-ni-ni-ni" reversing chime and reverse-gear whine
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
  private loops: Record<'nitro' | 'tyre' | 'wind' | 'scrub' | 'pad', { gain: GainNode; filter: BiquadFilterNode }> | null = null;
  private squeal?: { osc: OscillatorNode; gain: GainNode };
  private brakeFrom = 0; // speed when the current stop began
  private screech?: { oscs: OscillatorNode[]; band: BiquadFilterNode; gain: GainNode; wob: number };
  private reverse?: { gain: GainNode; osc: OscillatorNode };
  private chimeT = 0;
  private chimeNote = 0;
  /** reversing chime notes played so far (tests) */
  beeps = 0;
  /** current brake-scrub level, for tests */
  brakeLevel = 0;
  private motor?: { gain: GainNode; osc: OscillatorNode };
  private analyser?: AnalyserNode;
  private prev = { throttle: 0, crash: 0, gear: 1, boosting: false, roofMoving: false };
  private limiterT = 0;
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
      tyre: this.noiseLoop('bandpass', 1050, 7),
      wind: this.noiseLoop('lowpass', 420, 0.5),
      scrub: this.noiseLoop('bandpass', 650, 1.8),
      pad: this.noiseLoop('highpass', 2600, 0.7),
    };
    // pad squeal just before stopping: thin high tone with vibrato
    const sq = ctx.createOscillator();
    sq.type = 'triangle';
    sq.frequency.value = 2900;
    const vib = ctx.createOscillator();
    vib.frequency.value = 7;
    const vibAmt = ctx.createGain();
    vibAmt.gain.value = 35;
    vib.connect(vibAmt).connect(sq.frequency);
    const sqGain = ctx.createGain();
    sqGain.gain.value = 0;
    sq.connect(sqGain).connect(this.master);
    sq.start();
    vib.start();
    this.squeal = { osc: sq, gain: sqGain };

    // tyre screech: two detuned saws + band-limited noise, band-passed around the squeal pitch
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = 2.2;
    band.frequency.value = 1900;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 650;
    const scrGain = ctx.createGain();
    scrGain.gain.value = 0;
    band.connect(hp).connect(scrGain).connect(this.master);
    const scrOscs: OscillatorNode[] = [];
    for (const [type, det, lvl] of [['sawtooth', -9, 0.5], ['sawtooth', 11, 0.4], ['square', 1200, 0.12]] as const) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = 1050;
      o.detune.value = det;
      const g = ctx.createGain();
      g.gain.value = lvl;
      o.connect(g).connect(band);
      o.start();
      scrOscs.push(o);
    }
    const rub = this.noiseLoop('bandpass', 1100, 9); // rubber texture, routed into the screech band
    rub.gain.disconnect();
    rub.gain.connect(band);
    rub.gain.gain.value = 0.9;
    this.screech = { oscs: scrOscs, band, gain: scrGain, wob: 0 };

    // reverse gear whine (straight-cut reverse gears)
    const ro = ctx.createOscillator();
    ro.type = 'triangle';
    const rg = ctx.createGain();
    rg.gain.value = 0;
    ro.connect(rg).connect(this.master);
    ro.start();
    this.reverse = { gain: rg, osc: ro };
    // electric roof motor: low buzzy whirr
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 92;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 520;
    const mg = ctx.createGain();
    mg.gain.value = 0;
    osc.connect(lp).connect(mg).connect(this.master);
    osc.start();
    this.motor = { gain: mg, osc };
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
    node.connect(shelf).connect(body).connect(filter).connect(gain).connect(this.master);
    this.engine = { node, filter, gain };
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

  /** Reversing chime note: soft sine with a quick attack and a short ring. */
  private beep(freq: number) {
    const ctx = this.ctx!;
    this.beeps++;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = freq;
    const o2 = ctx.createOscillator();
    o2.type = 'triangle';
    o2.frequency.value = freq * 2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.2, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
    const g2 = ctx.createGain();
    g2.gain.value = 0.15;
    o.connect(g).connect(this.master);
    o2.connect(g2).connect(g);
    o.start(t);
    o2.start(t);
    o.stop(t + 0.15);
    o2.stop(t + 0.15);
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

    // reverse: "ti-ni-ni-ni" chime (one high note then three lower, then a pause) + gear whine
    const reversing = f.gear < 0;
    if (reversing) {
      const notes = [[0, 1760], [0.16, 1320], [0.32, 1320], [0.48, 1320]];
      const cycle = 1.15;
      this.chimeT += dt;
      if (this.chimeT >= cycle) {
        this.chimeT -= cycle;
        this.chimeNote = 0;
      }
      while (this.chimeNote < notes.length && this.chimeT >= notes[this.chimeNote][0]) {
        this.beep(notes[this.chimeNote][1]);
        this.chimeNote++;
      }
    } else {
      this.chimeT = 1.15; // next reverse starts with the high note straight away
      this.chimeNote = 0;
    }
    this.reverse!.gain.gain.setTargetAtTime(reversing ? Math.min(0.05, speedAbs * 0.012) : 0, t, 0.1);
    this.reverse!.osc.frequency.setTargetAtTime(180 + speedAbs * 95, t, 0.05);

    // nitro
    this.loops.nitro.gain.gain.setTargetAtTime(f.boosting ? 0.32 : 0, t, f.boosting ? 0.05 : 0.18);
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

    // brakes
    const braking = f.braking && f.brakeInput > 0.05;
    const dec = Math.min(1.3, f.decel / 10);
    let scrub = braking ? Math.min(0.5, dec ** 1.4 * 0.5) * Math.min(1, speedAbs / 4) : 0;
    // screech: hard braking from speed -> "eeeeee", pitch sliding down as the car slows, wobbling like rubber
    const hard = Math.min(1, Math.max(0, (f.decel - 4.5) / 5));
    const fast = Math.min(1, Math.max(0, (speedAbs - 3) / 14));
    const scr = braking ? hard * fast : 0;
    const sc = this.screech!;
    sc.wob += (Math.random() - 0.5) * dt * 900 - sc.wob * dt * 6; // random-walk pitch wobble
    const pitch = 820 + Math.min(speedAbs, 45) * 11 + sc.wob;
    for (const o of sc.oscs) o.frequency.setTargetAtTime(pitch, t, 0.03);
    sc.band.frequency.setTargetAtTime(pitch * 1.8, t, 0.05);
    sc.gain.gain.setTargetAtTime(scr * (0.26 + 0.06 * Math.sin(this.chimeT * 23)), t, scr > (this.brakeLevel || 0) ? 0.04 : 0.12);
    scrub *= 0.7 + 0.3 * (1 - scr); // the scrub body sits under the screech
    this.brakeLevel = Math.max(scrub, scr * 0.5);
    this.loops.scrub.gain.gain.setTargetAtTime(scrub, t, 0.012);
    this.loops.scrub.filter.frequency.setTargetAtTime(520 + Math.min(speedAbs, 40) * 9, t, 0.05);
    this.loops.pad.gain.gain.setTargetAtTime(braking ? f.brakeInput * Math.min(1, speedAbs / 12) * 0.07 : 0, t, 0.05);
    const padSqueal = braking && speedAbs > 0.3 && speedAbs < 3.5 ? 0.03 * (1 - speedAbs / 3.5) + 0.008 : 0;
    this.squeal!.gain.gain.setTargetAtTime(padSqueal, t, 0.08);
    this.squeal!.osc.frequency.setTargetAtTime(2750 + speedAbs * 60, t, 0.1);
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
