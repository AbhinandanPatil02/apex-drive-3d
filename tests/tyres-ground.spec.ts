import { test, expect } from '@playwright/test';
type A = { toRoad: (r: number, t: number) => void; teleport: (x: number, z: number, y: number) => void; tyreGaps: () => { gap: number; on: string }[]; state: () => { pos: number[] } };
// Regression for tyres looking sunk into the ground (FIX2 road staircase, FIX_3 night lamp pools drawn over tyres)
test('tyres sit on the visible ground everywhere (roads, edges, verges, under lamp pools at night)', async ({ page }) => {
  let worst = 0;
  await page.goto('/?car=sports&time=night');
  await page.waitForFunction(() => (window as any).__apex?.ready === true, null, { timeout: 60_000 });
  await page.waitForTimeout(1500);
  const report = async (label: string) => {
    await page.waitForTimeout(2500);
    const g = await page.evaluate(() => (window as unknown as { __apex: A }).__apex.tyreGaps());
    console.log(label.padEnd(26), g.map((w) => `${w.gap}@${w.on}`).join('  '));
    for (const w of g) if (w.gap !== null) worst = Math.max(worst, Math.abs(w.gap));
  };
  await report('grid (spawn)');
  for (const [r, t] of [[0, 0.1], [0, 0.4], [0, 0.7], [1, 0.3], [1, 0.6]] as const) {
    await page.evaluate(([r, t]) => (window as unknown as { __apex: A }).__apex.toRoad(r, t), [r, t]);
    await report(`road ${r} t=${t}`);
  }
  // edge / verge: offset sideways from a road sample
  for (const off of [4, 6, 7.5, 9, 12]) {
    await page.evaluate((off) => {
      const a = (window as unknown as { __apex: A }).__apex;
      a.toRoad(0, 0.25);
      const p = a.state().pos;
      a.teleport(p[0] + off, p[2], 0);
    }, off);
    await report(`circuit +${off} m sideways`);
  }
  expect(worst).toBeLessThan(0.03); // tyre bottom within 3 cm of what is drawn under it
});
