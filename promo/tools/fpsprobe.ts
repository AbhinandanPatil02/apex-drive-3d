import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-angle=d3d11','--enable-gpu','--ignore-gpu-blocklist','--force_high_performance_gpu'] });
for (const [w,h,q] of [[1080,1920,'high'],[1080,1920,'medium'],[720,1280,'high']] as const) {
  const p = await b.newPage({ viewport: { width: w, height: h } });
  await p.addInitScript((q) => localStorage.setItem('apex-drive-3d.settings.v2', JSON.stringify({ quality: q, shadows: q, frameCap: 0 })), q);
  await p.goto('https://apex-drive-3d.mrsinchan002.workers.dev/?drive&track=valley&px=1');
  await p.waitForFunction(() => (window as any).__apex?.ready, null, { timeout: 120000 });
  await p.waitForTimeout(3000);
  const f0 = await p.evaluate(() => (window as any).__apex.frames()); await p.waitForTimeout(4000);
  const f1 = await p.evaluate(() => (window as any).__apex.frames());
  const g = await p.evaluate(() => { const c = document.createElement('canvas').getContext('webgl2')!; const e = c.getExtension('WEBGL_debug_renderer_info'); return e ? c.getParameter(e.UNMASKED_RENDERER_WEBGL) : '?'; });
  console.log(w, h, q, ((f1 - f0) / 4).toFixed(1), 'fps', g);
  await p.close();
}
await b.close();
