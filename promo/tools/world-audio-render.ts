// Offline render of WorldAudio scenarios to WAV (sanity + listening). Needs vite dev on PORT.
// Run: node promo/tools/world-audio-render.ts   ->  promo/audio/world_<scenario>.wav + levels printed
import { chromium } from '@playwright/test';
import { writeFileSync, mkdirSync } from 'node:fs';

const PORT = process.env.PORT ?? '5199';
const b = await chromium.launch();
const p = await b.newPage();
p.on('console', (m) => console.log('  [page]', m.text()));
p.on('pageerror', (e) => console.log('  pageerror', e.message));
await p.goto(`http://localhost:${PORT}/index.html?mptest`);
const res = await p.evaluate(async () => {
  const { WorldAudio } = await import('/src/audio/WorldAudio.ts');
  const SR = 48000;
  type F = Parameters<InstanceType<typeof WorldAudio>['update']>[1];
  const scenarios: Record<string, (t: number) => F> = {
    // car drives past a grandstand at 50 m/s: crowd density rises then falls
    crowd_pass: (t) => ({ x: 0, y: 1, z: 0, yaw: 0, speed: 50, track: 'valley', night: false, crowd: Math.max(0, 1 - Math.abs(t - 4) / 2.5), walkers: 0, planes: [] }),
    city: (t) => ({ x: 0, y: 1, z: 0, yaw: 0, speed: 10, track: 'city', night: false, crowd: 0, walkers: 0.5 + 0.5 * Math.sin(t), planes: [] }),
    beach: () => ({ x: 0, y: 1, z: 0, yaw: 0, speed: 20, track: 'beach', night: false, crowd: 0, walkers: 0, planes: [] }),
    // jet flies over left->right at 200 m altitude, 90 m/s; prop at 120 m, 45 m/s
    planes: (t) => ({ x: 0, y: 1, z: 0, yaw: 0, speed: 0, track: 'valley', night: false, crowd: 0, walkers: 0,
      planes: [{ x: -700 + 90 * t * 2, y: 200, z: 300, kind: 'jet' }, { x: 400 - 45 * t, y: 120, z: -150, kind: 'prop' }] }),
  };
  // traffic: hits at 15 / 40 / 80 km/h, then blocked beeps, an angry blast and a distant honk
  const events: Record<string, [number, (w: InstanceType<typeof WorldAudio>) => void][]> = {
    traffic: [[0.5, (w) => w.hit(5, 5, 15)], [2, (w) => w.hit(-5, 5, 40)], [3.5, (w) => w.hit(0, 6, 80)],
      [5, (w) => w.honk(10, 10, 'blocked')], [6, (w) => w.honk(-20, 15, 'angry')], [7.5, (w) => w.honk(0, 0, 'distant')]],
  };
  scenarios.traffic = () => ({ x: 0, y: 1, z: 0, yaw: 0, speed: 0, track: 'valley', night: false, crowd: 0, walkers: 0, planes: [] });
  const out: Record<string, { wav: string; rms: number[]; peak: number }> = {};
  for (const [name, fr] of Object.entries(scenarios)) {
    const secs = 8;
    const ctx = new OfflineAudioContext(2, SR * secs, SR);
    const noise = ctx.createBuffer(1, SR * 2, SR);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const bus = ctx.createGain();
    bus.connect(ctx.destination);
    const w = new WorldAudio();
    w.attach({ ctx: ctx as unknown as AudioContext, bus, noise });
    const step = 0.05;
    for (let t = step; t < secs; t += step) {
      const tt = t;
      ctx.suspend(tt).then(() => { w.update(step, fr(tt)); for (const [at, fn] of events[name] ?? []) if (at > tt - step && at <= tt) fn(w); ctx.resume(); });
    }
    const buf = await ctx.startRendering();
    const L = buf.getChannelData(0), R = buf.getChannelData(1);
    const rms: number[] = [];
    let peak = 0;
    for (let s = 0; s < secs; s++) {
      let a = 0;
      for (let i = s * SR; i < (s + 1) * SR; i++) { a += L[i] * L[i] + R[i] * R[i]; peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i])); }
      rms.push(+Math.sqrt(a / (2 * SR)).toFixed(4));
    }
    // 16-bit WAV
    const n = L.length, bytes = new DataView(new ArrayBuffer(44 + n * 4));
    const str = (o: number, s: string) => [...s].forEach((c, i) => bytes.setUint8(o + i, c.charCodeAt(0)));
    str(0, 'RIFF'); bytes.setUint32(4, 36 + n * 4, true); str(8, 'WAVEfmt '); bytes.setUint32(16, 16, true);
    bytes.setUint16(20, 1, true); bytes.setUint16(22, 2, true); bytes.setUint32(24, SR, true); bytes.setUint32(28, SR * 4, true);
    bytes.setUint16(32, 4, true); bytes.setUint16(34, 16, true); str(36, 'data'); bytes.setUint32(40, n * 4, true);
    for (let i = 0; i < n; i++) {
      bytes.setInt16(44 + i * 4, Math.max(-1, Math.min(1, L[i] * 3)) * 32767, true);
      bytes.setInt16(46 + i * 4, Math.max(-1, Math.min(1, R[i] * 3)) * 32767, true);
    }
    let s = '';
    const u = new Uint8Array(bytes.buffer);
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
    out[name] = { wav: btoa(s), rms, peak: +peak.toFixed(3) };
  }
  return out;
});
mkdirSync('promo/audio', { recursive: true });
for (const [k, v] of Object.entries(res)) {
  writeFileSync(`promo/audio/world_${k}.wav`, Buffer.from(v.wav, 'base64'));
  console.log(k.padEnd(11), 'peak', v.peak, 'rms/s', v.rms.join(' '));
}
await b.close();
