import { test, devices } from '@playwright/test';

// Dev measurement (not part of the milestone suite): a phone-like run. Intel iGPU (no high-performance flag),
// Pixel 7 screen (DPR 2.625), CPU slowed 4x. Drives with the gas held and reports frame-time stats per spot.
// PHONE_PERF_QS adds URL params (e.g. "&lowfx=0") to compare variants.
// opt-in: PERF=1 .\node_modules\.bin\playwright.cmd test zz-phone-perf.spec.ts
test.skip(!process.env.PERF, 'dev measurement, set PERF=1');

test.use({
  ...(process.env.PHONE_DEVICE === '0' ? { viewport: { width: 915, height: 412 } } : devices['Pixel 7 landscape']),
  launchOptions: { args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] },
});

type Apex = { ready: boolean; stats: () => { calls: number; triangles: number }; toRoad: (r: number, t: number) => void; gpu: () => Record<string, number> };

test('phone perf probe', async ({ page }) => {
  test.setTimeout(240_000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.PHONE_CPU ?? 4) });
  await page.goto('/?drive' + (process.env.PHONE_PERF_QS ?? ''));
  await page.waitForFunction(() => (window as unknown as { __apex?: Apex }).__apex?.ready === true, null, { timeout: 180_000 });
  const gpu = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2')!;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '?';
  });
  console.log('GPU', gpu);
  page.on('console', (m) => { if (m.text().startsWith('STALL')) console.log(m.text()); });
  if (process.env.PHONE_NOBLUR) await page.addStyleTag({ content: '*{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}' });
  console.log('after load', JSON.stringify(await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.gpu())));
  await page.waitForTimeout(3000);
  const spots: [string, number, number][] = [['grid', -1, 0], ['circuit-a', 0, 0.3], ['circuit-b', 0, 0.55], ['hill', 1, 0.5], ['circuit-c', 0, 0.8]];
  const all: number[] = [];
  for (const [name, road, t] of spots) {
    if (road >= 0) await page.evaluate(([r, tt]) => (window as unknown as { __apex: Apex }).__apex.toRoad(r, tt), [road, t]);
    await page.waitForTimeout(800);
    await page.keyboard.down('KeyW');
    const ft = await page.evaluate(
      () =>
        new Promise<number[]>((res) => {
          const out: number[] = [];
          let last = performance.now();
          const t0 = last;
          const A = (window as unknown as { __apex: { gpu: () => Record<string, number> } }).__apex;
          let g0 = JSON.stringify(A.gpu());
          const f = (now: number) => {
            if (now - last > 100) {
              const g = JSON.stringify(A.gpu());
              console.log(`STALL ${(now - last).toFixed(0)}ms gpu before ${g0} after ${g}`);
            }
            g0 = JSON.stringify(A.gpu());
            out.push(now - last);
            last = now;
            if (now - t0 < 5000) requestAnimationFrame(f);
            else res(out);
          };
          requestAnimationFrame(f);
        }),
    );
    await page.keyboard.up('KeyW');
    all.push(...ft);
    const s = [...ft].sort((a, b) => a - b);
    const px = await page.evaluate(() => { const c = document.querySelector('canvas')!; return c.width / c.clientWidth; });
    const st = await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.stats());
    console.log(
      `${name.padEnd(10)} fps ${(1000 / (s.reduce((a, b) => a + b, 0) / s.length)).toFixed(0).padStart(3)}  p50 ${s[s.length >> 1].toFixed(1)}ms  p95 ${s[Math.floor(s.length * 0.95)].toFixed(1)}ms  max ${s[s.length - 1].toFixed(0)}ms  >50ms ${s.filter((x) => x > 50).length}  px ${px.toFixed(2)}  calls ${st.calls} tris ${st.triangles}`,
    );
  }
  const s = all.sort((a, b) => a - b);
  console.log(`ALL fps ${(1000 / (s.reduce((a, b) => a + b, 0) / s.length)).toFixed(0)} p95 ${s[Math.floor(s.length * 0.95)].toFixed(1)}ms`);
  await page.screenshot({ path: 'test-shots/phone-perf.png' });
});
