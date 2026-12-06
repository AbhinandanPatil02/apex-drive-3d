/**
 * World ambience (Web Audio, all procedural like CarAudio: no sample files, nothing downloaded).
 *  - crowd: a murmur bed (noise in vocal-formant bands, syllable-rate wobble) scaled by spectator density;
 *    a cheer swell + applause + "whoo" voices when the car comes by fast
 *  - city: pedestrian chatter murmur near walkers + a low distant-traffic hum on the city map
 *  - beach: surf (slow swelling low-passed noise)
 *  - birds: gull cries, crow caws, hawk screeches and pigeon coos from the nearby flocks (Wildlife.flocks)
 *  - traffic: car-on-car impact (thud + metal crunch + glass tinkle, scaled by impact speed) and horns
 *    (short double beep when blocked, long blast after a crash, faint distant honks around the city)
 *  - planes: jets (low roar + faint turbine whine), props (buzzy saw + blade beat) and helicopters (rotor chop),
 *    distance-attenuated,
 *    panned by bearing, Doppler-shifted
 * Birdsong (valley/day) and crickets (night) stay in CarAudio's ambience.
 * Game calls update() every frame with a WorldFrame; everything fades smoothly, so missing data (0 / []) is safe.
 */

export type WorldTrack = 'valley' | 'city' | 'beach';

export interface PlaneInfo { x: number; y: number; z: number; kind: 'jet' | 'prop' | 'heli' }

/** A bird group's centre (Wildlife.flocks); n = birds in it. */
export interface BirdInfo { x: number; y: number; z: number; kind: 'gull' | 'pigeon' | 'crow' | 'hawk'; n: number; flying: boolean }

export interface WorldFrame {
  /** listener (camera) position and heading (yaw, radians, three.js: atan2(dir.x, dir.z)) */
  x: number; y: number; z: number; yaw: number;
  /** car speed m/s (absolute) */
  speed: number;
  track: WorldTrack;
  night: boolean;
  /** spectator density near the car, 0..1 (People.nearCrowd) */
  crowd: number;
  /** pedestrian density near the car, 0..1 (People.nearWalkers) */
  walkers: number;
  planes: PlaneInfo[];
  /** bird groups (poll a few times a second); calls come from the nearest ones */
  birds?: BirdInfo[];
}

/** Shared graph pieces from CarAudio (one AudioContext per page). */
export interface AudioOut { ctx: AudioContext; bus: AudioNode; noise: AudioBuffer }

const SOUND_SPEED = 343;
const MAX_PLANES = 3;

interface PlaneVoice { out: GainNode; pan: StereoPannerNode; rate: (r: number, t: number) => void; stop: () => void; dist: number; seen: boolean }

export class WorldAudio {
  private o?: AudioOut;
  private gain!: GainNode;
  private crowdBed!: GainNode;
  private cheer!: GainNode;
  private cheerFilter!: BiquadFilterNode;
  private murmur!: GainNode;
  private hum!: GainNode;
  private surf!: GainNode;
  private planes = new Map<number, PlaneVoice>();
  private excite = 0;
  private prevCrowd = 0;
  private clapAcc = 0;
  private whooT = 0;
  private birdT: Record<BirdInfo['kind'], number> = { gull: 1, pigeon: 2, crow: 3, hawk: 6 };
  private frame?: WorldFrame;
  private cityHonkT = 4;

  /** Build the graph once the car audio context exists (call again any time; it builds only once). */
  attach(out: AudioOut | null) {
    if (this.o || !out) return;
    this.o = out;
    const { ctx } = out;
    this.gain = ctx.createGain();
    this.gain.gain.value = 1;
    this.gain.connect(out.bus);

    // crowd murmur: three vocal formant bands, wobbling at syllable rate
    this.crowdBed = this.voiceBed([[380, 2.2, 1], [1050, 2.6, 0.8], [2500, 3, 0.35]], 5.5, 0);
    // cheer: brighter, wider, louder; its filter opens with the excitement
    this.cheer = this.voiceBed([[600, 1.4, 1], [1500, 1.8, 0.9], [3000, 2.2, 0.5]], 3, 0);
    this.cheerFilter = ctx.createBiquadFilter();
    this.cheerFilter.type = 'lowpass';
    this.cheerFilter.frequency.value = 1800;
    this.cheer.disconnect();
    this.cheer.connect(this.cheerFilter).connect(this.gain);
    // city chatter: closer, more articulate murmur
    this.murmur = this.voiceBed([[520, 3, 1], [1300, 4, 0.7], [2300, 4, 0.3]], 7, 0);
    // distant traffic hum
    this.hum = this.noiseBed('lowpass', 140, 0.7, 0.5, 0);
    // surf: low-passed noise with a slow swell (~9 s waves)
    this.surf = this.noiseBed('lowpass', 520, 0.6, 0.35, 0);
    const swell = ctx.createOscillator();
    swell.frequency.value = 0.11;
    const swellDepth = ctx.createGain();
    swellDepth.gain.value = 0.5;
    const surfMod = ctx.createGain();
    surfMod.gain.value = 0.6;
    this.surf.disconnect();
    this.surf.connect(surfMod).connect(this.gain);
    swell.connect(swellDepth).connect(surfMod.gain);
    swell.start();
  }

  get attached() {
    return !!this.o;
  }

  /** Noise through a set of band-passes, amplitude-wobbled by low-passed noise (many voices talking). */
  private voiceBed(bands: [number, number, number][], wobbleHz: number, level: number) {
    const { ctx, noise } = this.o!;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    src.playbackRate.value = 0.9 + Math.random() * 0.2;
    src.start(0, Math.random() * 1.5);
    const sum = ctx.createGain();
    sum.gain.value = 0.7;
    for (const [f, q, l] of bands) {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = f;
      bp.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = l * q * 0.9; // narrow bands pass less energy: make-up
      src.connect(bp).connect(g).connect(sum);
    }
    const wob = ctx.createBufferSource();
    wob.buffer = noise;
    wob.loop = true;
    wob.playbackRate.value = 0.3;
    wob.start(0, Math.random() * 1.5);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = wobbleHz;
    const depth = ctx.createGain();
    depth.gain.value = 8;
    wob.connect(lp).connect(depth).connect(sum.gain);
    const out = ctx.createGain();
    out.gain.value = level;
    sum.connect(out).connect(this.gain);
    return out;
  }

  private noiseBed(type: BiquadFilterType, freq: number, q: number, rate: number, level: number) {
    const { ctx, noise } = this.o!;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    src.playbackRate.value = rate;
    src.start(0, Math.random() * 1.5);
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = level;
    src.connect(f).connect(g).connect(this.gain);
    return g;
  }

  /** Stereo position of a world point relative to the listener's heading: -1 left .. 1 right. */
  private panOf(x: number, z: number) {
    const f = this.frame!;
    const dx = x - f.x;
    const dz = z - f.z;
    const ang = Math.atan2(dx, dz) - f.yaw;
    return Math.max(-1, Math.min(1, -Math.sin(ang)));
  }

  /** One clap: a very short bright noise burst. */
  private clap(t: number, level: number) {
    const { ctx, noise } = this.o!;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.5;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 1100 + Math.random() * 1400;
    f.Q.value = 1.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.03 + Math.random() * 0.02);
    const p = ctx.createStereoPanner();
    p.pan.value = Math.random() * 1.6 - 0.8;
    src.connect(f).connect(g).connect(p).connect(this.gain);
    src.start(t, Math.random() * 1.5);
    src.stop(t + 0.07);
  }

  /** A fan's "whooo!": a voiced glide through a vowel formant. */
  private whoo(t: number, level: number) {
    const { ctx } = this.o!;
    const f0 = 260 + Math.random() * 320;
    const dur = 0.5 + Math.random() * 0.6;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(f0 * 0.8, t);
    o.frequency.linearRampToValueAtTime(f0 * 1.25, t + dur * 0.35);
    o.frequency.linearRampToValueAtTime(f0 * 0.9, t + dur);
    const vib = ctx.createOscillator();
    vib.frequency.value = 5 + Math.random() * 2;
    const vd = ctx.createGain();
    vd.gain.value = f0 * 0.02;
    vib.connect(vd).connect(o.frequency);
    const form = ctx.createBiquadFilter();
    form.type = 'bandpass';
    form.frequency.value = 700 + Math.random() * 300;
    form.Q.value = 3;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(level, t + 0.08);
    g.gain.setValueAtTime(level, t + dur * 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = ctx.createStereoPanner();
    p.pan.value = Math.random() * 1.4 - 0.7;
    o.connect(form).connect(g).connect(p).connect(this.gain);
    o.start(t);
    vib.start(t);
    o.stop(t + dur + 0.05);
    vib.stop(t + dur + 0.05);
  }

  /** Gull: 2-4 "kee-ow" calls; harsh nasal tone (saw through a formant) with a fast rise and long fall. */
  private gull(t0: number, level: number, panTo: number) {
    const { ctx } = this.o!;
    const pan = ctx.createStereoPanner();
    pan.pan.value = panTo;
    pan.connect(this.gain);
    const n = 2 + Math.floor(Math.random() * 3);
    const base = 1050 + Math.random() * 350;
    for (let i = 0; i < n; i++) {
      const t = t0 + i * (0.32 + Math.random() * 0.12);
      const dur = 0.24 + Math.random() * 0.1;
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(base * 0.75, t);
      o.frequency.exponentialRampToValueAtTime(base * 1.35, t + dur * 0.2);
      o.frequency.exponentialRampToValueAtTime(base * 0.85, t + dur);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1700;
      bp.Q.value = 2.5;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(level, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(bp).connect(g).connect(pan);
      o.start(t);
      o.stop(t + dur + 0.02);
    }
  }

  /** Crow: 1-3 harsh "caw"s (noisy saw, falling, nasal formant). */
  private caw(t0: number, level: number, pan: number) {
    const { ctx } = this.o!;
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    p.connect(this.gain);
    const n = 1 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      const t = t0 + i * (0.38 + Math.random() * 0.1);
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(560, t);
      o.frequency.exponentialRampToValueAtTime(420, t + 0.28);
      const rough = ctx.createOscillator();
      rough.frequency.value = 70;
      const rd = ctx.createGain();
      rd.gain.value = 120;
      rough.connect(rd).connect(o.frequency);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1300;
      bp.Q.value = 1.6;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(level, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      o.connect(bp).connect(g).connect(p);
      o.start(t);
      rough.start(t);
      o.stop(t + 0.32);
      rough.stop(t + 0.32);
    }
  }

  /** Hawk: one long descending scream "kee-eeee-r". */
  private screech(t: number, level: number, pan: number) {
    const { ctx } = this.o!;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(2600, t);
    o.frequency.exponentialRampToValueAtTime(3300, t + 0.12);
    o.frequency.exponentialRampToValueAtTime(1900, t + 1.6);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2800;
    bp.Q.value = 2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(level, t + 0.1);
    g.gain.setValueAtTime(level, t + 0.9);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    o.connect(bp).connect(g).connect(p).connect(this.gain);
    o.start(t);
    o.stop(t + 1.65);
  }

  /** Pigeons: soft low "coo-oo" (sine, gentle pitch bump) and sometimes a wing-clap flutter. */
  private coo(t: number, level: number, pan: number, flutter: boolean) {
    const { ctx, noise } = this.o!;
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    p.connect(this.gain);
    if (flutter) {
      for (let i = 0; i < 6; i++) {
        const src = ctx.createBufferSource();
        src.buffer = noise;
        const f = ctx.createBiquadFilter();
        f.type = 'bandpass';
        f.frequency.value = 900;
        const g = ctx.createGain();
        const tt = t + i * 0.07;
        g.gain.setValueAtTime(level * 1.5, tt);
        g.gain.exponentialRampToValueAtTime(0.0001, tt + 0.05);
        src.connect(f).connect(g).connect(p);
        src.start(tt, Math.random() * 1.5);
        src.stop(tt + 0.06);
      }
      return;
    }
    for (let i = 0; i < 2; i++) {
      const tt = t + i * 0.45;
      const o = ctx.createOscillator();
      o.frequency.setValueAtTime(330, tt);
      o.frequency.linearRampToValueAtTime(390, tt + 0.12);
      o.frequency.linearRampToValueAtTime(300, tt + 0.35);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, tt);
      g.gain.exponentialRampToValueAtTime(level, tt + 0.06);
      g.gain.exponentialRampToValueAtTime(0.0001, tt + 0.38);
      o.connect(g).connect(p);
      o.start(tt);
      o.stop(tt + 0.4);
    }
  }

  private makePlane(kind: PlaneInfo['kind']): PlaneVoice {
    const { ctx, noise } = this.o!;
    const out = ctx.createGain();
    out.gain.value = 0;
    const pan = ctx.createStereoPanner();
    out.connect(pan).connect(this.gain);
    if (kind === 'jet') {
      // broadband roar (low) + a faint turbine whine
      const src = ctx.createBufferSource();
      src.buffer = noise;
      src.loop = true;
      src.start(0, Math.random() * 1.5);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 420;
      lp.Q.value = 0.5;
      src.connect(lp).connect(out);
      const whine = ctx.createOscillator();
      whine.frequency.value = 2900;
      const wg = ctx.createGain();
      wg.gain.value = 0.012;
      whine.connect(wg).connect(out);
      whine.start();
      return {
        out, pan, dist: Infinity, seen: true,
        stop: () => { src.stop(); whine.stop(); },
        rate: (r, t) => { src.playbackRate.setTargetAtTime(0.55 * r, t, 0.2); whine.frequency.setTargetAtTime(2900 * r, t, 0.2); },
      };
    }
    if (kind === 'heli') {
      // turbine hiss + rotor "chop": low-passed noise gated by the blade-pass rate (~19 Hz)
      const src = ctx.createBufferSource();
      src.buffer = noise;
      src.loop = true;
      src.start(0, Math.random() * 1.5);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 700;
      const chop = ctx.createGain();
      chop.gain.value = 0.5;
      const rotor = ctx.createOscillator();
      rotor.type = 'square';
      rotor.frequency.value = 19;
      const rd = ctx.createGain();
      rd.gain.value = 0.5;
      rotor.connect(rd).connect(chop.gain);
      const turb = ctx.createOscillator();
      turb.frequency.value = 1900;
      const tg = ctx.createGain();
      tg.gain.value = 0.01;
      src.connect(lp).connect(chop).connect(out);
      turb.connect(tg).connect(out);
      rotor.start();
      turb.start();
      return {
        out, pan, dist: Infinity, seen: true,
        stop: () => { src.stop(); rotor.stop(); turb.stop(); },
        rate: (r, t) => { rotor.frequency.setTargetAtTime(19 * r, t, 0.2); turb.frequency.setTargetAtTime(1900 * r, t, 0.2); },
      };
    }
    // prop: buzzy engine saw + the blade beat as an amplitude wobble
    const eng = ctx.createOscillator();
    eng.type = 'sawtooth';
    eng.frequency.value = 88;
    const eng2 = ctx.createOscillator();
    eng2.type = 'square';
    eng2.frequency.value = 132;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 650;
    const beat = ctx.createGain();
    beat.gain.value = 0.6;
    const blade = ctx.createOscillator();
    blade.frequency.value = 24;
    const bd = ctx.createGain();
    bd.gain.value = 0.35;
    blade.connect(bd).connect(beat.gain);
    const e2g = ctx.createGain();
    e2g.gain.value = 0.35;
    eng.connect(lp);
    eng2.connect(e2g).connect(lp);
    lp.connect(beat).connect(out);
    eng.start();
    eng2.start();
    blade.start();
    return {
      out, pan, dist: Infinity, seen: true,
      stop: () => { eng.stop(); eng2.stop(); blade.stop(); },
      rate: (r, t) => {
        eng.frequency.setTargetAtTime(88 * r, t, 0.2);
        eng2.frequency.setTargetAtTime(132 * r, t, 0.2);
        blade.frequency.setTargetAtTime(24 * r, t, 0.2);
      },
    };
  }

  /** Distance gain (1 at <= 8 m, falling with distance) and pan for a world point. */
  private place(x: number, z: number, ref: number) {
    const f = this.frame;
    if (!f) return { g: 1, pan: 0 };
    const d = Math.hypot(x - f.x, z - f.z);
    return { g: 1 / (1 + (Math.max(0, d - 8) / ref) ** 2), pan: this.panOf(x, z) * 0.8 };
  }

  /** Player hit a traffic car at (x, z) with this closing speed. */
  hit(x: number, z: number, impactKmh: number) {
    const o = this.o;
    if (!o || o.ctx.state === 'closed' || impactKmh < 3) return;
    const { ctx, noise } = o;
    const s = Math.min(1, impactKmh / 70);
    const { g: dg, pan: pv } = this.place(x, z, 25);
    const t = ctx.currentTime + 0.005;
    const p = ctx.createStereoPanner();
    p.pan.value = pv;
    p.connect(this.gain);
    const lvl = (0.25 + 0.75 * s) * dg;
    // body thud: falling low sine
    const o1 = ctx.createOscillator();
    o1.frequency.setValueAtTime(95 + 40 * s, t);
    o1.frequency.exponentialRampToValueAtTime(40, t + 0.25 + 0.2 * s);
    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(lvl * 0.9, t);
    g1.gain.exponentialRampToValueAtTime(0.0001, t + 0.3 + 0.3 * s);
    o1.connect(g1).connect(p);
    o1.start(t);
    o1.stop(t + 0.7);
    // sheet-metal crunch: noise through a few ringing bands, a cluster of short hits
    const hits = 2 + Math.round(4 * s);
    for (let i = 0; i < hits; i++) {
      const tt = t + i * (0.012 + Math.random() * 0.03);
      const src = ctx.createBufferSource();
      src.buffer = noise;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 600 + Math.random() * 2400;
      f.Q.value = 3 + Math.random() * 5;
      const g = ctx.createGain();
      g.gain.setValueAtTime(lvl * (1.2 + Math.random()), tt);
      g.gain.exponentialRampToValueAtTime(0.0001, tt + 0.08 + Math.random() * 0.15 * (0.5 + s));
      src.connect(f).connect(g).connect(p);
      src.start(tt, Math.random() * 1.5);
      src.stop(tt + 0.3);
    }
    // glass / plastic tinkle on harder hits
    if (s > 0.35) {
      const n = Math.round(4 + 10 * s);
      for (let i = 0; i < n; i++) {
        const tt = t + 0.05 + Math.random() * (0.25 + 0.35 * s);
        const ob = ctx.createOscillator();
        ob.type = 'triangle';
        ob.frequency.value = 3000 + Math.random() * 4500;
        const g = ctx.createGain();
        g.gain.setValueAtTime(lvl * 0.05, tt);
        g.gain.exponentialRampToValueAtTime(0.0001, tt + 0.04 + Math.random() * 0.06);
        ob.connect(g).connect(p);
        ob.start(tt);
        ob.stop(tt + 0.12);
      }
    }
  }

  /** A traffic car honks at (x, z): 'blocked' = two short beeps, 'angry' = long blast, 'distant' = far-off city honk. */
  honk(x: number, z: number, kind: 'blocked' | 'angry' | 'distant') {
    const o = this.o;
    if (!o || o.ctx.state === 'closed') return;
    const { ctx } = o;
    const { g: dg, pan: pv } = kind === 'distant' ? { g: 1, pan: Math.random() * 1.6 - 0.8 } : this.place(x, z, 40);
    const lvl = (kind === 'distant' ? 0.012 + Math.random() * 0.012 : 0.11) * dg;
    if (lvl < 0.002) return;
    const t = ctx.currentTime + 0.01;
    // car horn: two slightly buzzy tones a major third apart (each car its own pitch), through a horn resonance
    const f0 = 360 + Math.random() * 120;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = f0 * 2.4;
    bp.Q.value = 0.9;
    const shape = ctx.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) { const v = i / 127.5 - 1; curve[i] = Math.tanh(3 * v); }
    shape.curve = curve;
    const env = ctx.createGain();
    env.gain.value = 0;
    const p = ctx.createStereoPanner();
    p.pan.value = pv;
    const out: AudioNode[] = [bp];
    if (kind === 'distant') {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 900;
      bp.connect(lp);
      out[0] = lp;
    }
    shape.connect(bp);
    out[0].connect(env).connect(p).connect(this.gain);
    const blasts: [number, number][] =
      kind === 'blocked' ? [[0, 0.14], [0.22, 0.18]] : kind === 'angry' ? [[0, 0.9 + Math.random() * 0.6]] : Math.random() < 0.5 ? [[0, 0.35]] : [[0, 0.12], [0.2, 0.12]];
    for (const [a, d] of blasts) {
      env.gain.setValueAtTime(0, t + a);
      env.gain.linearRampToValueAtTime(lvl, t + a + 0.015);
      env.gain.setValueAtTime(lvl, t + a + d);
      env.gain.linearRampToValueAtTime(0, t + a + d + 0.03);
    }
    const end = t + blasts[blasts.length - 1][0] + blasts[blasts.length - 1][1] + 0.1;
    for (const r of [1, 1.26]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = f0 * r;
      osc.connect(shape);
      osc.start(t);
      osc.stop(end);
    }
  }

  update(dt: number, f: WorldFrame) {
    const o = this.o;
    if (!o || o.ctx.state === 'closed' || dt <= 0) return;
    this.frame = f;
    const t = o.ctx.currentTime;
    const ease = (g: AudioParam, v: number, tc = 0.4) => g.setTargetAtTime(v, t, tc);

    // ---- crowd: bed by density; excitement rises when a fast car arrives at a crowd and decays after
    const crowd = Math.max(0, Math.min(1, f.crowd));
    const arriving = Math.max(0, crowd - this.prevCrowd) / dt; // density rising = approaching the stands
    this.prevCrowd = crowd;
    const fast = Math.min(1, Math.max(0, (f.speed - 8) / 30));
    const target = crowd * (0.25 + 0.75 * fast) + Math.min(0.4, arriving * 0.5) * fast;
    this.excite += (target - this.excite) * (1 - Math.exp(-dt * (target > this.excite ? 2.5 : 0.6)));
    const ex = this.excite;
    ease(this.crowdBed.gain, crowd * 0.07, 0.6);
    ease(this.cheer.gain, ex ** 1.5 * 0.26, 0.25);
    ease(this.cheerFilter.frequency, 1600 + ex * 3200, 0.25);
    // applause: clap rate grows with the excitement (dozens of hands -> dense rain)
    this.clapAcc += dt * ex * ex * 90;
    let claps = 0;
    while (this.clapAcc >= 1 && claps < 12) {
      this.clapAcc -= 1;
      claps++;
      this.clap(t + Math.random() * 0.03, 0.05 + Math.random() * 0.05);
    }
    if (this.clapAcc > 1) this.clapAcc = 0;
    this.whooT -= dt;
    if (ex > 0.45 && this.whooT <= 0) {
      this.whoo(t + 0.02, 0.04 * ex);
      this.whooT = 0.15 + Math.random() * 0.5 / ex;
    }

    // ---- city
    const city = f.track === 'city';
    ease(this.murmur.gain, city ? Math.min(1, f.walkers) * (f.night ? 0.03 : 0.045) : 0, 0.8);
    ease(this.hum.gain, city ? (f.night ? 0.05 : 0.07) : 0, 1);
    if (city) {
      this.cityHonkT -= dt;
      if (this.cityHonkT <= 0) {
        this.honk(0, 0, 'distant');
        this.cityHonkT = (f.night ? 10 : 5) + Math.random() * (f.night ? 25 : 14);
      }
    }

    // ---- beach
    const beach = f.track === 'beach';
    ease(this.surf.gain, beach ? 0.09 : 0, 1.2);

    // ---- birds: each kind calls from its nearest group; more birds and closer = more often and louder
    if (f.birds?.length) {
      for (const kind of ['gull', 'crow', 'hawk', 'pigeon'] as const) {
        this.birdT[kind] -= dt;
        if (this.birdT[kind] > 0) continue;
        let best: BirdInfo | undefined;
        let bd = Infinity;
        for (const b of f.birds) {
          if (b.kind !== kind || b.n <= 0) continue;
          const d = Math.hypot(b.x - f.x, b.y - f.y, b.z - f.z);
          if (d < bd) { bd = d; best = b; }
        }
        const reach = kind === 'hawk' ? 320 : 220;
        if (!best || bd > reach) { this.birdT[kind] = 1.5; continue; }
        const near = 1 / (1 + (bd / 60) ** 2);
        const many = Math.min(1, best.n / 8);
        const pan = this.panOf(best.x, best.z) * 0.85;
        const at = t + 0.02;
        if (kind === 'gull') this.gull(at, 0.012 + 0.04 * near, pan);
        else if (kind === 'crow') this.caw(at, 0.01 + 0.035 * near, pan);
        else if (kind === 'hawk') this.screech(at, 0.008 + 0.03 * near, pan);
        else this.coo(at, 0.01 + 0.03 * near, pan, best.flying && Math.random() < 0.4);
        const base = { gull: 3, crow: 5, hawk: 14, pigeon: 4 }[kind];
        this.birdT[kind] = base * (0.5 + Math.random()) / (0.4 + many) / (0.5 + near);
      }
    }

    // ---- planes: the nearest few get a voice
    const near = f.planes
      .map((p, i) => ({ p, i, d: Math.hypot(p.x - f.x, p.y - f.y, p.z - f.z) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, MAX_PLANES);
    for (const v of this.planes.values()) v.seen = false;
    for (const { p, i, d } of near) {
      const key = i * 4 + ['prop', 'jet', 'heli'].indexOf(p.kind);
      let v = this.planes.get(key);
      if (!v) {
        v = this.makePlane(p.kind);
        this.planes.set(key, v);
      }
      v.seen = true;
      // Doppler from the range rate (approaching -> higher)
      const rangeRate = Number.isFinite(v.dist) ? (d - v.dist) / dt : 0;
      v.dist = d;
      const r = Math.max(0.7, Math.min(1.4, SOUND_SPEED / (SOUND_SPEED + Math.max(-120, Math.min(120, rangeRate)))));
      v.rate(r, t);
      const ref = p.kind === 'jet' ? 420 : p.kind === 'heli' ? 200 : 160;
      const lvl = (p.kind === 'jet' ? 0.22 : p.kind === 'heli' ? 0.16 : 0.12) / (1 + (d / ref) ** 2);
      ease(v.out.gain, lvl, 0.3);
      ease(v.pan.pan, this.panOf(p.x, p.z) * 0.8, 0.3);
    }
    for (const [k, v] of this.planes) {
      if (v.seen) continue;
      ease(v.out.gain, 0, 0.5);
      v.dist = Infinity;
      if (this.planes.size > MAX_PLANES * 2) {
        // keep the graph small: drop voices that have faded out
        v.stop();
        v.out.disconnect();
        this.planes.delete(k);
      }
    }
  }
}
