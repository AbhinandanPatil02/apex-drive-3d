import { test, devices } from '@playwright/test';

// Dev measurement: CPU profile of a phone-like run (Pixel 7 screen, Intel iGPU, CPU slowed PHONE_CPU x),
// driving from the grid. Prints the top functions by self time and the longest frames.
// opt-in: PERF=1 .\node_modules\.bin\playwright.cmd test zz-phone-profile.spec.ts
test.skip(!process.env.PERF, 'dev measurement, set PERF=1');

test.use({
  ...devices['Pixel 7 landscape'],
  launchOptions: { args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] },
});

type Apex = { ready: boolean };

test('phone profile', async ({ page }) => {
  test.setTimeout(240_000);
  const cdp = await page.context().newCDPSession(page);
  await page.goto('/?drive' + (process.env.PHONE_PERF_QS ?? ''));
  await page.waitForFunction(() => (window as unknown as { __apex?: Apex }).__apex?.ready === true, null, { timeout: 180_000 });
  await page.waitForTimeout(3000);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.PHONE_CPU ?? 4) });
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
  await cdp.send('Profiler.start');
  await page.keyboard.down('KeyW');
  const ft = await page.evaluate(
    () =>
      new Promise<number[]>((res) => {
        const out: number[] = [];
        let last = performance.now();
        const t0 = last;
        const f = (now: number) => {
          out.push(now - last);
          last = now;
          if (now - t0 < Number(8000)) requestAnimationFrame(f);
          else res(out);
        };
        requestAnimationFrame(f);
      }),
  );
  await page.keyboard.up('KeyW');
  const { profile } = await cdp.send('Profiler.stop');
  const s = [...ft].sort((a, b) => a - b);
  console.log(`frames ${ft.length} fps ${(1000 / (s.reduce((a, b) => a + b, 0) / s.length)).toFixed(1)} p50 ${s[s.length >> 1].toFixed(1)} max ${s[s.length - 1].toFixed(0)}`);
  const self = new Map<number, number>();
  const dts = profile.timeDeltas ?? [];
  (profile.samples ?? []).forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (dts[i] ?? 0)));
  const byFn = new Map<string, number>();
  let total = 0;
  for (const n of profile.nodes) {
    const t = self.get(n.id) ?? 0;
    total += t;
    const cf = n.callFrame;
    const key = `${cf.functionName || '(anon)'} ${cf.url.split('/').pop()?.split('?')[0]}:${cf.lineNumber + 1}`;
    byFn.set(key, (byFn.get(key) ?? 0) + t);
  }
  console.log(`total sampled ${(total / 1000).toFixed(0)} ms`);
  for (const [k, v] of [...byFn].sort((a, b) => b[1] - a[1]).slice(0, 35)) console.log(`${((v / total) * 100).toFixed(1).padStart(5)}%  ${k}`);
});
