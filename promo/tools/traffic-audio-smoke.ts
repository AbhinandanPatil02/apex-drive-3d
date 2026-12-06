// In-game check: ram a city traffic car, confirm it crashes and an 'angry' honk + hit sound plays (audio level spike), no errors.
import { chromium } from '@playwright/test';
const PORT = process.env.PORT ?? '5199';
const b = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs: string[] = [];
p.on('pageerror', (e) => errs.push(e.message));
p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
await p.addInitScript(() => {
  // count sounds: oscillators started after load (hit thud / horn tones)
  const w = window as any;
  w.__osc = 0;
  const orig = OscillatorNode.prototype.start;
  OscillatorNode.prototype.start = function (...a: any[]) { w.__osc++; return orig.apply(this, a as any); };
});
await p.goto(`http://localhost:${PORT}/?drive&track=city&time=day`);
await p.waitForFunction(() => (window as any).__apex?.ready, null, { timeout: 120000 });
await p.keyboard.press('KeyX');
await p.waitForTimeout(1500);
for (let attempt = 0; attempt < 4; attempt++) {
  // park 25 m behind a moving traffic car, aimed at it, and floor it
  const tgt = await p.evaluate(() => {
    const a = (window as any).__apex;
    const cars = a.traffic().filter((c: any) => !c.crashed);
    const c = cars[Math.floor(Math.random() * cars.length)];
    const fx = Math.sin(c.h), fz = Math.cos(c.h);
    a.teleport(c.x - fx * 25, c.z - fz * 25, c.h);
    return c;
  });
  const osc0 = await p.evaluate(() => (window as any).__osc);
  await p.keyboard.down('KeyW');
  let peak = 0, crashed = 0;
  for (let i = 0; i < 25; i++) {
    await p.waitForTimeout(120);
    const s = await p.evaluate(() => { const a = (window as any).__apex; return { lvl: a.state().audioLevel, cr: a.traffic().filter((c: any) => c.crashed).length }; });
    peak = Math.max(peak, s.lvl);
    crashed = s.cr;
  }
  await p.keyboard.up('KeyW');
  await p.waitForTimeout(1500);
  const osc1 = await p.evaluate(() => (window as any).__osc);
  console.log(`attempt ${attempt}: target ${tgt.type}, crashed cars ${crashed}, new oscillators ${osc1 - osc0}, peak level ${peak.toFixed(3)}`);
  if (crashed > 0) break;
}
console.log('errors', errs.length, errs.slice(0, 3).join(' | '));
await b.close();
