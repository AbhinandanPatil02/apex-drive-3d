import { test } from '@playwright/test';

// Dev measurement (not part of the milestone suite): draw-call / triangle breakdown at a few viewpoints.
type Apex = { ready: boolean; stats: () => { calls: number; triangles: number }; toRoad: (r: number, t: number) => void };
const A = () => (window as unknown as { __apex: Apex }).__apex;

test('perf breakdown', async ({ page }) => {
  await page.goto('/?drive');
  await page.waitForFunction(() => (window as unknown as { __apex?: Apex }).__apex?.ready === true, null, { timeout: 60_000 });
  await page.waitForTimeout(3000);
  const views: [string, number, number][] = [['grid', -1, 0], ['hill', 1, 0.5], ['circuit', 0, 0.55]];
  for (const [name, road, t] of views) {
    if (road >= 0) {
      await page.evaluate(([r, tt]) => (window as unknown as { __apex: Apex }).__apex.toRoad(r, tt), [road, t]);
      await page.waitForTimeout(1500);
    }
    const fps = await page.evaluate(
      () =>
        new Promise<number>((res) => {
          let n = 0;
          const t0 = performance.now();
          const f = () => (++n < 120 ? requestAnimationFrame(f) : res((n * 1000) / (performance.now() - t0)));
          requestAnimationFrame(f);
        }),
    );
    const st = await page.evaluate(A).catch(() => null);
    void st;
    const stats = await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.stats());
    const bd = await page.evaluate(() =>
      (window as unknown as { __scenery: { drawBreakdown: () => Record<string, { meshes: number; shadow: number; tris: number }> } }).__scenery.drawBreakdown(),
    );
    const rows = Object.entries(bd).sort((a, b) => b[1].meshes - a[1].meshes);
    let m = 0, s = 0;
    for (const [, v] of rows) { m += v.meshes; s += v.shadow; }
    console.log(`\n== ${name}: fps ${fps.toFixed(0)} calls ${stats.calls} tris ${stats.triangles} | meshes ${m} shadowCasters ${s}`);
    for (const [k, v] of rows.slice(0, 40)) console.log(`  ${k.padEnd(34)} m${v.meshes} s${v.shadow} t${Math.round(v.tris)}`);
    await page.screenshot({ path: `test-shots/perf-${name}.png` });
  }
});
