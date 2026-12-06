// Test the offline pass-by mix: a car at 220 km/h passes a spectator 8 m away; a second car follows 1 s later.
// Run (vite on PORT): node promo/tools/engineMix-test.ts  -> promo/audio/passby_test.wav
import { chromium } from '@playwright/test';
import { writeFileSync, mkdirSync } from 'node:fs';
const PORT = process.env.PORT ?? '5199';
const b = await chromium.launch();
const p = await b.newPage();
p.on('pageerror', (e) => console.log('pageerror', e.message));
await p.goto(`http://localhost:${PORT}/index.html?mptest`);
const b64 = await p.evaluate(async () => {
  const { renderMix, wavBytes } = await import('/promo/tools/engineMix.ts');
  const fps = 60, frames = [];
  const v = 61; // m/s
  for (let k = 0; k < fps * 5; k++) {
    const t = k / fps;
    frames.push({
      cam: [0, 1.7, -8, 0] as [number, number, number, number], // looking +z at the road (x axis)
      cars: {
        a: { p: [-150 + v * t, 0.5, 0] as [number, number, number], rpm: 6800, load: 1, speed: v },
        b: { p: [-210 + v * t, 0.5, 2] as [number, number, number], rpm: 6500 + 300 * Math.sin(t * 3), load: 1, speed: v },
      },
    });
  }
  const { L, R } = await renderMix({ fps, frames, gain: 0.8 });
  const u = wavBytes(L, R);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
});
mkdirSync('promo/audio', { recursive: true });
writeFileSync('promo/audio/passby_test.wav', Buffer.from(b64, 'base64'));
console.log('promo/audio/passby_test.wav');
await b.close();
