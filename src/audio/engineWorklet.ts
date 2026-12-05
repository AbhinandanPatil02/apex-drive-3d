/**
 * AudioWorklet source for the engine, loaded from a Blob URL so it needs no separate build step.
 *
 * A cross-plane V8 sports-car engine (deep and burbly, not a high-pitched race screamer):
 *  - the crank turns at `rpm`; a cylinder fires every 90° of crank, in the firing order 1-8-4-3-6-5-7-2
 *  - cylinders 1,3,5,7 exhaust into the LEFT bank pipe and 2,4,6,8 into the RIGHT. That firing order sends
 *    the banks an uneven L R R L R L L R pattern, which is where the classic V8 burble comes from,
 *    and the two pipes go to the two stereo channels, which makes the sound wide
 *  - each firing is a pressure pulse plus turbulent noise, decaying over ~4 ms (a thump, not a click). Cylinders
 *    differ slightly in strength and vary a little from cycle to cycle, so the engine sounds alive, not synthetic
 *  - each bank's pulses ring through damped exhaust-pipe waveguides tuned low (~100-750 Hz)
 *  - a sub-bass layer locked to the crank (1st and 2nd order) gives the chest-thumping low end
 */
export const ENGINE_WORKLET = /* js */ `
class EngineProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'rpm', defaultValue: 900, minValue: 0, maxValue: 12000, automationRate: 'k-rate' },
      { name: 'load', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }
  constructor() {
    super();
    const sr = sampleRate;
    this.crank = 0;        // crank revolutions (fractional part used for the sub-bass)
    this.quarter = 0;      // progress to the next firing, in quarter revolutions
    this.slot = 0;         // position in the firing order
    this.bankOf = [0, 1, 1, 0, 1, 0, 0, 1];                 // 1-8-4-3-6-5-7-2 -> L R R L R L L R
    this.amp = [1.0, 0.9, 0.97, 0.86, 1.0, 0.88, 0.94, 0.9];
    this.rpm = 900;
    this.load = 0;
    this.decay = Math.exp(-1 / (0.004 * sr));
    const pipes = (freqs) => freqs.map(([f, fb, damp, mix]) => {
      const len = Math.max(2, Math.round(sr / f));
      return { len, fb, damp, mix, buf: new Float32Array(len), i: 0, lp: 0 };
    });
    this.banks = [
      { env: 0, nlp: 0, dcx: 0, dcy: 0, pipes: pipes([[112, 0.72, 0.30, 0.70], [290, 0.55, 0.42, 0.40], [720, 0.32, 0.6, 0.15]]) },
      { env: 0, nlp: 0, dcx: 0, dcy: 0, pipes: pipes([[104, 0.72, 0.30, 0.70], [305, 0.55, 0.42, 0.40], [760, 0.32, 0.6, 0.15]]) },
    ];
  }
  process(inputs, outputs, params) {
    const L = outputs[0][0];
    const R = outputs[0][1] || L;
    const sr = sampleRate;
    const tRpm = params.rpm[0];
    const tLoad = params.load[0];
    const TAU = Math.PI * 2;
    for (let i = 0; i < L.length; i++) {
      this.rpm += (tRpm - this.rpm) * 0.0025;
      this.load += (tLoad - this.load) * 0.0015;
      const rev = this.rpm / 60 / sr;
      this.crank = (this.crank + rev) % 1;
      this.quarter += rev * 4;
      if (this.quarter >= 1) {
        this.quarter -= 1;
        const b = this.banks[this.bankOf[this.slot]];
        const jitter = 1 + (Math.random() - 0.5) * 0.16;
        b.env += this.amp[this.slot] * jitter * (0.22 + 0.78 * this.load);
        this.slot = (this.slot + 1) % 8;
      }
      const sub = (Math.sin(TAU * this.crank * 2) * 0.55 + Math.sin(TAU * this.crank) * 0.3)
        * (0.3 + 0.7 * this.load) * 0.55;
      const outs = [0, 0];
      for (let k = 0; k < 2; k++) {
        const b = this.banks[k];
        const n = Math.random() * 2 - 1;
        b.nlp += (n - b.nlp) * 0.3;
        const exc = b.env * (0.8 + 0.8 * b.nlp);
        b.env *= this.decay;
        let x = exc * 0.35;
        for (const p of b.pipes) {
          const y = p.buf[p.i];
          p.lp += (y - p.lp) * p.damp;
          const w = exc + p.fb * p.lp;
          p.buf[p.i] = w;
          p.i = (p.i + 1) % p.len;
          x += w * p.mix;
        }
        const y = x - b.dcx + 0.996 * b.dcy;   // DC blocker
        b.dcx = x;
        b.dcy = y;
        outs[k] = y;
      }
      // partial cross-feed so the banks are wide but not hard-panned; sub-bass in the centre
      const l = outs[0] * 0.8 + outs[1] * 0.3 + sub;
      const r = outs[1] * 0.8 + outs[0] * 0.3 + sub;
      L[i] = Math.tanh(l * 1.5) * 0.7;
      R[i] = Math.tanh(r * 1.5) * 0.7;
    }
    return true;
  }
}
registerProcessor('apex-engine', EngineProcessor);
`;
