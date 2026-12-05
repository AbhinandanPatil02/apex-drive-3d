import { test, expect, type Page } from '@playwright/test';

type ApexState = { speedKmh: number; pos: number[]; offroad: number };
type Apex = {
  ready: boolean;
  state: () => ApexState;
  stats: () => { calls: number; triangles: number };
  toRoad: (road: number, t: number) => void;
};
const W = () => (window as unknown as { __apex: Apex }).__apex;
const state = (page: Page) => page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.state());
const stats = (page: Page) => page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.stats());
void W;

test('M3 world: grid spawn, hill road elevation, budgets, clean console', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.goto('/?drive');
  await page.waitForFunction(() => (window as unknown as { __apex?: Apex }).__apex?.ready === true, null, { timeout: 60_000 });
  await page.waitForTimeout(2500);
  await page.locator('canvas').click();

  // spawned on pole position, on the main straight, on asphalt
  const s0 = await state(page);
  expect(s0.offroad).toBe(0);
  expect(Math.abs(s0.pos[0])).toBeLessThan(4);
  await page.screenshot({ path: 'test-shots/m3-grid.png' });
  const st0 = await stats(page);

  // drive off the line down the straight
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(3000);
  await page.keyboard.up('KeyW');
  await page.screenshot({ path: 'test-shots/m3-straight.png' });

  // hill road: a third of the way up, then near the summit
  await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.toRoad(1, 0.3));
  await page.waitForTimeout(1200);
  const lowY = (await state(page)).pos[1];
  await page.screenshot({ path: 'test-shots/m3-hill-climb.png' });
  await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.toRoad(1, 0.5));
  await page.waitForTimeout(1200);
  const s2 = await state(page);
  await page.screenshot({ path: 'test-shots/m3-hill-top.png' });
  expect(s2.offroad).toBe(0);
  expect(s2.pos[1]).toBeGreaterThan(15);
  expect(s2.pos[1]).toBeGreaterThan(lowY + 4);
  // the car sits on the road surface (not fallen through, not floating)
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(2000);
  await page.keyboard.up('KeyW');
  const s3 = await state(page);
  expect(s3.speedKmh).toBeGreaterThan(20);
  await page.screenshot({ path: 'test-shots/m3-hill-drive.png' });

  const scen = await page.evaluate(() => (window as unknown as { __apex: { scenery: () => Record<string, number> } }).__apex.scenery());
  console.log('scenery', JSON.stringify(scen));
  expect(scen.SM_PitGarage).toBe(1);
  expect(scen.SM_Grandstand).toBe(1);
  expect((scen.SM_Tree_Pine ?? 0) + (scen.SM_Tree_Pine_LOD1 ?? 0) + (scen.SM_Tree_Pine_LOD2 ?? 0)).toBeGreaterThan(500);
  console.log('render stats at grid', st0, 'on hill', await stats(page), 'heights', { lowY, top: s2.pos[1] });
  expect(st0.calls).toBeLessThan(200);
  expect(st0.triangles).toBeLessThan(500_000);
  expect(problems, problems.join('\n')).toEqual([]);
});
