// Render the offline Doppler engine track for each promo/clips2/<shot>.mix.json -> <shot>.engine.wav (vite on PORT).
import { chromium } from '@playwright/test';
import { readdirSync, readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
const PORT = process.env.PORT ?? '5199';
const want = process.argv.slice(2);
const files = readdirSync('promo/clips2').filter((f) => f.endsWith('.mix.json')).filter((f) => !want.length || want.some((w) => f.startsWith(w)));
const b = await chromium.launch();
const p = await b.newPage();
p.on('pageerror', (e) => console.log('pageerror', e.message));
await p.goto(`http://localhost:${PORT}/index.html?mptest`);
for (const f of files) {
  const name = f.replace('.mix.json', '');
  const out = `promo/clips2/${name}.engine.wav`;
  if (!want.length && existsSync(out) && statSync(out).mtimeMs > statSync(`promo/clips2/${f}`).mtimeMs) continue;
  const data = JSON.parse(readFileSync(`promo/clips2/${f}`, 'utf8'));
  if (!data.frames.some((fr: any) => Object.keys(fr.cars).length)) continue;
  const b64 = await p.evaluate(async (data) => {
    const { renderMix, wavBytes } = await import('/promo/tools/engineMix.ts');
    const { L, R } = await renderMix({ ...data, gain: 0.8 });
    const u = wavBytes(L, R);
    let s = '';
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
    return btoa(s);
  }, data);
  writeFileSync(out, Buffer.from(b64, 'base64'));
  console.log(out);
}
await b.close();
