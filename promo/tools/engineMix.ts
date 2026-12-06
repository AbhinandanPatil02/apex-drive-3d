// Offline engine/pass-by mix for the Reel (runs in the page via vite: import('/promo/tools/engineMix.ts')).
// Each car = the game's own V8 worklet (same tone as in-game) driven by its per-frame rpm/load, heard from the
// shot's camera: a DelayNode set to distance/343 gives true Doppler (pitch up approaching, down receding),
// inverse-distance gain, air-absorption low-pass, stereo pan from the camera's heading, plus tyre roar and a
// wind "whoosh" that peaks as the car passes close.
import { ENGINE_WORKLET } from '../../src/audio/engineWorklet.ts';

export interface MixCar { p: [number, number, number]; rpm: number; load: number; speed: number }
export interface MixFrame { cam: [number, number, number, number]; cars: Record<string, MixCar> }
export interface MixInput { fps: number; frames: MixFrame[]; gain?: number }

const C = 343;

export async function renderMix(input: MixInput, sr = 48000): Promise<{ L: Float32Array; R: Float32Array }> {
  const { fps, frames } = input;
  const dur = frames.length / fps + 0.5;
  const ctx = new OfflineAudioContext(2, Math.ceil(dur * sr), sr);
  const url = URL.createObjectURL(new Blob([ENGINE_WORKLET], { type: 'application/javascript' }));
  await ctx.audioWorklet.addModule(url);
  URL.revokeObjectURL(url);
  const noise = ctx.createBuffer(1, sr * 2, sr);
  const nd = noise.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  const master = ctx.createGain();
  master.gain.value = input.gain ?? 1;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -10;
  comp.ratio.value = 3;
  master.connect(comp).connect(ctx.destination);

  const ids = [...new Set(frames.flatMap((f) => Object.keys(f.cars)))];
  for (const id of ids) {
    const eng = new AudioWorkletNode(ctx, 'apex-engine', { numberOfInputs: 0, outputChannelCount: [2] });
    const shelf = ctx.createBiquadFilter();
    shelf.type = 'lowshelf'; shelf.frequency.value = 130; shelf.gain.value = 9;
    const bright = ctx.createBiquadFilter();
    bright.type = 'lowpass'; bright.Q.value = 0.6;
    const engGain = ctx.createGain();
    eng.connect(shelf).connect(bright).connect(engGain);
    // tyres + wind (noise), mixed with the engine before the travel path
    const nsrc = ctx.createBufferSource();
    nsrc.buffer = noise; nsrc.loop = true;
    const roarF = ctx.createBiquadFilter();
    roarF.type = 'lowpass'; roarF.frequency.value = 500;
    const roar = ctx.createGain();
    roar.gain.value = 0;
    nsrc.connect(roarF).connect(roar);
    const windF = ctx.createBiquadFilter();
    windF.type = 'bandpass'; windF.frequency.value = 900; windF.Q.value = 0.5;
    const wind = ctx.createGain();
    wind.gain.value = 0;
    nsrc.connect(windF).connect(wind);
    nsrc.start();
    const src = ctx.createGain();
    engGain.connect(src); roar.connect(src); wind.connect(src);
    // travel path: delay (Doppler) -> air absorption -> distance gain -> pan
    const delay = ctx.createDelay(3);
    const air = ctx.createBiquadFilter();
    air.type = 'lowpass';
    const dist = ctx.createGain();
    const pan = ctx.createStereoPanner();
    src.connect(delay).connect(air).connect(dist).connect(pan).connect(master);

    const pr = eng.parameters;
    let first = true;
    frames.forEach((f, k) => {
      const t = k / fps;
      const c = f.cars[id];
      const set = (prm: AudioParam, v: number) => (first ? prm.setValueAtTime(v, t) : prm.linearRampToValueAtTime(v, t));
      if (!c) { set(dist.gain, 0); return; }
      const [cx, cy, cz, yaw] = f.cam;
      const dx = c.p[0] - cx, dy = c.p[1] - cy, dz = c.p[2] - cz;
      const d = Math.max(1.5, Math.hypot(dx, dy, dz));
      const rpmN = Math.min(1, Math.max(0, (c.rpm - 900) / 6500));
      set(pr.get('rpm')!, c.rpm);
      set(pr.get('load')!, c.load);
      set(bright.frequency, 650 + rpmN * 2100 + c.load * 2300);
      set(engGain.gain, 0.42 + rpmN * 0.18 + c.load * 0.3);
      const v = Math.abs(c.speed);
      set(roar.gain, Math.min(1, v / 45) * 0.25);
      set(roarF.frequency, 200 + Math.min(1, v / 45) * 600);
      // whoosh: strongest when fast and close
      set(wind.gain, Math.min(1, (v / 60) ** 2) * 0.6 / (1 + (d / 6) ** 2) * 3);
      set(delay.delayTime, d / C);
      set(air.frequency, Math.max(900, 18000 / (1 + d / 35)));
      set(dist.gain, Math.min(1.6, 7 / d));
      const ang = Math.atan2(dx, dz) - yaw;
      set(pan.pan, Math.max(-1, Math.min(1, -Math.sin(ang))) * 0.9);
      first = false;
    });
  }
  const buf = await ctx.startRendering();
  return { L: buf.getChannelData(0), R: buf.getChannelData(1) };
}

export function wavBytes(L: Float32Array, R: Float32Array, sr = 48000) {
  const n = L.length;
  const v = new DataView(new ArrayBuffer(44 + n * 4));
  const str = (o: number, s: string) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 2, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 4, true);
  v.setUint16(32, 4, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 4, true);
  for (let i = 0; i < n; i++) {
    v.setInt16(44 + i * 4, Math.max(-1, Math.min(1, L[i])) * 32767, true);
    v.setInt16(46 + i * 4, Math.max(-1, Math.min(1, R[i])) * 32767, true);
  }
  return new Uint8Array(v.buffer);
}
