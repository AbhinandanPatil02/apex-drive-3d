import { test, expect } from '@playwright/test';

type Apex = {
  ready: boolean;
  state: () => { speedKmh: number; pos: number[]; offroad: number; surface?: string };
  stats: () => { calls: number; triangles: number };
  toRoad: (road: number, t: number) => void;
  teleport: (x: number, z: number, yaw: number) => void;
  setTime: (t: 'day' | 'night') => void;
};

test('Beach map: loads, spawns on the promenade, sand + sea + palms, day + night, clean console', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.goto('/?drive&track=beach');
  await page.waitForFunction(() => (window as unknown as { __apex?: Apex }).__apex?.ready === true, null, { timeout: 60_000 });
  await page.waitForTimeout(2500);
  await page.locator('canvas').click();
  const s0 = await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.state());
  expect(s0.pos[0]).toBeGreaterThan(225); // pole position on the seafront promenade
  expect(s0.offroad).toBe(0);
  await page.screenshot({ path: 'test-shots/beach-grid.png' });
  console.log('grid view', await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.stats()));

  await page.keyboard.down('KeyW');
  await page.waitForTimeout(4000);
  await page.keyboard.up('KeyW');
  const s1 = await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.state());
  expect(s1.speedKmh).toBeGreaterThan(40);
  await page.screenshot({ path: 'test-shots/beach-promenade.png' });

  for (const [name, t] of [['north', 0.2], ['headland', 0.3], ['inland', 0.55], ['south', 0.85]] as [string, number][]) {
    await page.evaluate((tt) => (window as unknown as { __apex: Apex }).__apex.toRoad(0, tt), t);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `test-shots/beach-${name}.png` });
    console.log(name, await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.stats()));
  }
  // on the sand, facing the sea
  await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.teleport(285, 60, Math.PI / 2));
  await page.waitForTimeout(1500);
  const sand = await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.state());
  console.log('on the beach', sand.surface, sand.pos);
  await page.screenshot({ path: 'test-shots/beach-sand.png' });

  await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.setTime('night'));
  await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.toRoad(0, 0.02));
  await page.waitForTimeout(2000);
  await page.screenshot({ path: 'test-shots/beach-night.png' });
  expect(problems).toEqual([]);
});
