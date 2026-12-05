import { test, expect, type Page } from '@playwright/test';

type ApexState = { speedKmh: number; gear: number; rpm: number; pos: number[]; steer: number; lights: Record<string, unknown> };
const state = (page: Page) => page.evaluate(() => (window as unknown as { __apex: { state: () => ApexState } }).__apex.state());

test('M1: scene loads, car drives with the keyboard, console stays clean', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));

  await page.goto('/?drive');
  await page.waitForFunction(() => (window as unknown as { __apex?: { ready: boolean } }).__apex?.ready === true, null, { timeout: 60_000 });
  await page.waitForTimeout(2500); // textures stream in, car settles
  await page.screenshot({ path: 'test-results/m1-01-spawn.png' });

  const s0 = await state(page);
  expect(Math.abs(s0.speedKmh)).toBeLessThan(2);

  await page.locator('canvas').click();
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(4000);
  const s1 = await state(page);
  await page.screenshot({ path: 'test-results/m1-02-accelerating.png' });
  expect(s1.speedKmh).toBeGreaterThan(50);

  await page.keyboard.down('KeyA');
  await page.waitForTimeout(1200);
  const s2 = await state(page);
  expect(s2.steer).toBeGreaterThan(0.02);
  await page.screenshot({ path: 'test-results/m1-03-turning.png' });
  await page.keyboard.up('KeyA');
  await page.keyboard.up('KeyW');

  await page.keyboard.down('KeyS');
  await page.waitForTimeout(3500);
  const s3 = await state(page);
  await page.screenshot({ path: 'test-results/m1-04-braking.png' });
  expect(s3.speedKmh).toBeLessThan(s1.speedKmh);
  await page.keyboard.up('KeyS');

  await page.keyboard.press('KeyL');
  await page.waitForTimeout(200);
  expect((await state(page)).lights.head).toBe(1);

  const stats = await page.evaluate(() => (window as unknown as { __apex: { stats: () => { calls: number; triangles: number } } }).__apex.stats());
  console.log('render stats', stats, 'states', { s1: s1.speedKmh, s3: s3.speedKmh, gear: s1.gear });
  expect(problems, problems.join('\n')).toEqual([]);
});
