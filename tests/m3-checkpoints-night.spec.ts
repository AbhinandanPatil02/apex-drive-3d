import { test, expect, type Page } from '@playwright/test';

type Lap = { done: number; next: number; gates: number; started: boolean };
type St = { speedKmh: number; lap: Lap; time: string; lights: { head: number } };
type Apex = {
  ready: boolean;
  state: () => St;
  stats: () => { calls: number; triangles: number };
  toRoad: (road: number, t: number) => void;
  setTime: (t: 'day' | 'night') => void;
};
const state = (page: Page) => page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.state());
const toRoad = (page: Page, r: number, t: number) =>
  page.evaluate(([rr, tt]) => (window as unknown as { __apex: Apex }).__apex.toRoad(rr, tt), [r, t]);
const drive = async (page: Page, ms: number) => {
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(ms);
  await page.keyboard.up('KeyW');
};

test('M3 checkpoints: lap timer starts on the line, gates count in order', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.goto('/?drive');
  await page.waitForFunction(() => (window as unknown as { __apex?: Apex }).__apex?.ready === true, null, { timeout: 60_000 });
  await page.waitForTimeout(1500);
  await page.locator('canvas').click();

  const s0 = await state(page);
  expect(s0.lap.started).toBe(false);
  expect(s0.lap.gates).toBeGreaterThanOrEqual(10);

  // grid -> across the start/finish line
  await drive(page, 3500);
  const s1 = await state(page);
  expect(s1.lap.started).toBe(true);
  expect(s1.lap.next).toBe(1);

  // just before gate 1 (~1/12 of the lap), drive through it
  const g1 = 1 / s1.lap.gates;
  await toRoad(page, 0, g1 - 0.012);
  await page.waitForTimeout(400);
  await drive(page, 3500);
  const s2 = await state(page);
  expect(s2.lap.next).toBe(2);
  await page.screenshot({ path: 'test-shots/m3-checkpoint.png' });
  expect(problems, problems.join('\n')).toEqual([]);
});

test('M3 night preset: dark sky, lamps, headlights, budgets', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.goto('/?time=night');
  await page.waitForFunction(() => (window as unknown as { __apex?: Apex }).__apex?.ready === true, null, { timeout: 60_000 });
  await page.waitForTimeout(2500);
  await page.locator('canvas').click();
  expect((await state(page)).time).toBe('night');
  // at night the car starts with dipped beams on; L switches them off and on again
  expect((await state(page)).lights.head).toBe(1);
  await page.keyboard.press('KeyL');
  await page.waitForTimeout(300);
  expect((await state(page)).lights.head).toBe(0);
  await page.screenshot({ path: 'test-shots/m3-night-grid-nolights.png' });
  await page.keyboard.press('KeyL');
  await page.waitForTimeout(300);
  expect((await state(page)).lights.head).toBe(1);
  await page.screenshot({ path: 'test-shots/m3-night-grid-headlights.png' });
  await page.keyboard.press('Shift+KeyL');
  await page.waitForTimeout(300);
  expect((await state(page)).lights.head).toBe(2);
  await page.screenshot({ path: 'test-shots/m3-night-highbeam.png' });
  const st = await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.stats());
  console.log('night stats at grid', st);
  expect(st.calls).toBeLessThan(200);

  // hill road (street lights along it) and back to day with N
  await toRoad(page, 1, 0.2);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'test-shots/m3-night-hill.png' });
  await page.keyboard.press('KeyN');
  await page.waitForTimeout(500);
  expect((await state(page)).time).toBe('day');
  await page.screenshot({ path: 'test-shots/m3-day-hill.png' });
  expect(problems, problems.join('\n')).toEqual([]);
});
