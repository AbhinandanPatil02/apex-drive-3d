// Reverse-gear warning sounds (C1). Everything is synthesised (Web Audio), nothing downloaded.
//  - van (Ranza Mini): the chirpy piezo reverse-horn tune of the classic city van,
//    "ti-ni ti-ni ti-ni-ni-ni-ni, tin ni-ni-ni-ni-ni, ti-ni ni-ni" (an original melody in that style), looped.
//  - every other car: silent in reverse (the user wants the tune on the van only).
// Plays while the car is in reverse gear; notes are scheduled slightly ahead on the audio clock (sample-exact).

// note frequencies (Hz): a bright piezo register
const E7 = 2637, D7 = 2349, C7 = 2093, A6 = 1760, G6 = 1568;

/** van tune: [frequency, length in sixteenths]; 0 = rest. Tempo ~ 150 bpm, so a sixteenth is 0.1 s */
const VAN_TUNE: [number, number][] = [
  [E7, 1], [C7, 1], [0, 1], [E7, 1], [C7, 1], [0, 1], // ti-ni  ti-ni
  [E7, 1], [C7, 1], [C7, 1], [C7, 1], [C7, 1], [0, 2], // ti-ni-ni-ni-ni
  [G6, 2], [A6, 1], [A6, 1], [A6, 1], [A6, 1], [A6, 1], [0, 2], // tin  ni-ni-ni-ni-ni
  [D7, 1], [C7, 1], [0, 1], [A6, 1], [G6, 1], [0, 4], // ti-ni  ni-ni   (breath, then again)
];
const SIXTEENTH = 0.1;

/** plain reverse beep per car: pitch (Hz), beep length and period (s) */
const BEEPS: Record<string, { f: number; on: number; period: number }> = {
  sports: { f: 1320, on: 0.16, period: 0.55 },
  muscle: { f: 880, on: 0.22, period: 0.7 },
  sedan: { f: 1046, on: 0.2, period: 0.62 },
  supercar: { f: 1480, on: 0.12, period: 0.45 },
};
const DEFAULT_BEEP = { f: 1000, on: 0.2, period: 0.6 };

export class ReverseAlarm {
  private active = false;
  private nextT = 0;
  private step = 0;
  private car = '';
  private out: GainNode | null = null;
  private meter: AnalyserNode | null = null;
  /** notes scheduled so far and their pitches (tests) */
  played = 0;
  readonly pitches = new Set<number>();

  /** carId: config id of the car being driven ('van' gets the tune). reverse: in reverse gear now. */
  update(out: { ctx: AudioContext; bus: AudioNode } | null, carId: string, reverse: boolean) {
    if (!out) return;
    const { ctx } = out;
    if (!this.out) {
      this.out = ctx.createGain();
      this.out.gain.value = 0.9; // a real piezo reverse horn cuts through the engine
      this.out.connect(out.bus);
      this.meter = ctx.createAnalyser();
      this.meter.fftSize = 1024;
      this.out.connect(this.meter);
    }
    if (carId !== this.car) {
      this.car = carId;
      this.step = 0;
    }
    if (carId !== 'van') reverse = false; // only the van has a reverse sound
    if (reverse && !this.active) {
      this.active = true;
      this.step = 0;
      this.nextT = ctx.currentTime + 0.05;
    } else if (!reverse) {
      this.active = false;
      return;
    }
    // schedule ~150 ms ahead
    while (this.nextT < ctx.currentTime + 0.15) {
      if (carId === 'van') {
        const [f, len] = VAN_TUNE[this.step % VAN_TUNE.length];
        const d = len * SIXTEENTH;
        if (f) {
          this.piezo(ctx, f, this.nextT, d * 0.82);
          this.played++;
          this.pitches.add(f);
        }
        this.nextT += d;
      } else {
        const b = BEEPS[carId] ?? DEFAULT_BEEP;
        this.beep(ctx, b.f, this.nextT, b.on);
        this.played++;
        this.pitches.add(b.f);
        this.nextT += b.period;
      }
      this.step++;
    }
  }

  /** RMS of the reverse sound alone (tests) */
  level() {
    if (!this.meter) return 0;
    const buf = new Float32Array(this.meter.fftSize);
    this.meter.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += v * v;
    return Math.sqrt(sum / buf.length);
  }

  /** piezo buzzer: square wave through a resonant band, a tiny pitch blip at the attack, crisp on/off */
  private piezo(ctx: AudioContext, f: number, t: number, d: number) {
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.setValueAtTime(f * 1.03, t);
    o.frequency.exponentialRampToValueAtTime(f, t + 0.015);
    const bp = ctx.createBiquadFilter();
    bp.type = 'peaking'; // the buzzer's resonance; harmonics kept so it stays piercing
    bp.frequency.value = f;
    bp.Q.value = 2;
    bp.gain.value = 6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.55, t + 0.004);
    g.gain.setValueAtTime(0.55, t + d - 0.01);
    g.gain.linearRampToValueAtTime(0, t + d);
    o.connect(bp).connect(g).connect(this.out!);
    o.start(t);
    o.stop(t + d + 0.02);
  }

  /** ordinary reverse warning beep: softer square, short fade in/out */
  private beep(ctx: AudioContext, f: number, t: number, d: number) {
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = f;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = f * 2.5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.7, t + 0.01);
    g.gain.setValueAtTime(0.7, t + d - 0.02);
    g.gain.linearRampToValueAtTime(0, t + d);
    o.connect(lp).connect(g).connect(this.out!);
    o.start(t);
    o.stop(t + d + 0.03);
  }
}
