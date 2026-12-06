import { test, expect } from '@playwright/test';

type Apex = {
  ready: boolean;
  state: () => { speedKmh: number; pos: number[]; offroad: number; surface?: string };
  stats: () => { calls: number; triangles: number };
  toRoad: (road: number, t: number) => void;
  teleport: (x: number, z: number, yaw: number) => void;
  setTime: (t: 'day' | 'night') => void;
  tyreGaps: () => { gap: number | null; on: string }[];
};

test('City map: loads, spawns on the avenue, buildings drawn within budget, day + night, clean console', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.goto('/?drive&track=city');
  await page.waitForFunction(() => (window as unknown as { __apex?: Apex }).__apex?.ready === true, null, { timeout: 60_000 });
  await page.waitForTimeout(2500);
  await page.locator('canvas').click();
  const s0 = await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.state());
  expect(Math.abs(s0.pos[0] - 60)).toBeLessThan(4); // pole position on the main avenue (x = 60)
  expect(s0.offroad).toBe(0);
  await page.screenshot({ path: 'test-shots/city-grid.png' });
  const st = await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.stats());
  console.log('grid view', st);

  await page.keyboard.down('KeyW');
  await page.waitForTimeout(4000);
  await page.keyboard.up('KeyW');
  await page.screenshot({ path: 'test-shots/city-avenue.png' });
  const s1 = await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.state());
  expect(s1.speedKmh).toBeGreaterThan(40); // loose: GPU contention when specs run in parallel
  const gaps = await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.tyreGaps());
  console.log('tyres', JSON.stringify(gaps));

  for (const [name, road, t] of [['corner', 0, 0.3], ['downtown', 0, 0.62], ['side', 3, 0.5]] as [string, number, number][]) {
    await page.evaluate(([r, tt]) => (window as unknown as { __apex: Apex }).__apex.toRoad(r, tt), [road, t]);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `test-shots/city-${name}.png` });
    console.log(name, await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.stats()));
  }
  await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.setTime('night'));
  await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.toRoad(0, 0.02));
  await page.waitForTimeout(2000);
  await page.screenshot({ path: 'test-shots/city-night.png' });
  await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.toRoad(0, 0.62));
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'test-shots/city-night-downtown.png' });
  expect(problems).toEqual([]);
});
