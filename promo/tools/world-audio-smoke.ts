// Smoke test: each map loads with WorldAudio wired in, no page errors, audio running. Needs vite on PORT.
import { chromium } from '@playwright/test';
const PORT = process.env.PORT ?? '5199';
const b = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
for (const [track, time] of [['valley', 'day'], ['city', 'night'], ['beach', 'day']] as const) {
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  const errs: string[] = [];
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(`http://localhost:${PORT}/?drive&track=${track}&time=${time}`);
  await p.waitForFunction(() => (window as any).__apex?.ready, null, { timeout: 120000 });
  await p.keyboard.down('KeyW');
  await p.waitForTimeout(6000);
  await p.keyboard.up('KeyW');
  const s = await p.evaluate(() => { const a = (window as any).__apex; return { st: a.state() }; });
  console.log(track, time, 'audio', s.st.audio, 'level', s.st.audioLevel.toFixed(3), 'speed', s.st.speedKmh.toFixed(0), 'errors', errs.length, errs.slice(0, 3).join(' | '));
  await p.close();
}
await b.close();
