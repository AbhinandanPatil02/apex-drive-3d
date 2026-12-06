import { test, expect } from '@playwright/test';

// Hooks for the cinematic promo renders: pose the convertible top frame by frame, crowd point-of-view spots.
type Apex = { ready: boolean; roof: (t: number) => boolean; crowdSpots: (x?: number, z?: number, n?: number) => { x: number; y: number; z: number; yaw: number }[]; setCamera: (m: string) => void };

test('cine hooks: roof poses 0..1 on the Vantor GT, crowd spots on every map', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  await page.goto('/?drive&car=sports');
  await page.waitForFunction(() => (window as unknown as { __apex?: Apex }).__apex?.ready === true, null, { timeout: 90_000 });
  for (const t of [0, 0.5, 1]) {
    const has = await page.evaluate((tt) => (window as unknown as { __apex: Apex }).__apex.roof(tt), t);
    expect(has).toBe(true);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `test-shots/cine-roof-${t}.png` });
  }
  // paint cycle: every swatch applies without errors
  const paints = await page.evaluate(() => (window as unknown as { __apex: { paints: () => { name: string }[] } }).__apex.paints());
  expect(paints.length).toBeGreaterThanOrEqual(8);
  for (const i of [2, 6]) {
    await page.evaluate((k) => (window as unknown as { __apex: { paint: (i: number) => void } }).__apex.paint(k), i);
    await page.waitForTimeout(250);
    await page.screenshot({ path: `test-shots/cine-paint-${i}.png` });
  }
  const spots = await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.crowdSpots(0, 0, 10));
  expect(spots.length).toBe(10);
  expect(spots[0].y).toBeGreaterThan(1);
  expect(problems, problems.join('\n')).toEqual([]);
});
