import { test, expect, type Page } from '@playwright/test';

type S = { speedKmh: number; gear: number };
const state = (page: Page) => page.evaluate(() => (window as unknown as { __apex: { state: () => S } }).__apex.state());
const shot = (n: string) => `${process.env.SHOT_DIR ?? 'test-results'}/${n}`;

for (const id of ['sports', 'supercar', 'sedan', 'van']) {
  test(`car ${id}: loads, drives, stays in budget, console clean`, async ({ page }) => {
    const problems: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
    page.on('pageerror', (e) => problems.push(e.message));
    await page.goto(`/?car=${id}`);
    await page.waitForFunction(() => (window as unknown as { __apex?: { ready?: boolean } }).__apex?.ready === true, null, { timeout: 60_000 });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: shot(`car-${id}-grid.png`) });
    const stats = await page.evaluate(() => (window as unknown as { __apex: { stats: () => { calls: number } } }).__apex.stats());
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(3000);
    const s = await state(page);
    await page.screenshot({ path: shot(`car-${id}-driving.png`) });
    await page.keyboard.up('KeyW');
    console.log(id, 'speed after 3 s', s.speedKmh.toFixed(0), 'km/h, draws', stats.calls);
    expect(s.speedKmh).toBeGreaterThan(40);
    expect(stats.calls).toBeLessThan(200);
    expect(problems, problems.join('\n')).toEqual([]);
  });
}

test('V switches to the next car', async ({ page }) => {
  await page.goto('/?car=sports');
  await page.waitForFunction(() => (window as unknown as { __apex?: { ready?: boolean } }).__apex?.ready === true, null, { timeout: 60_000 });
  await page.keyboard.press('KeyV');
  await page.waitForURL(/car=supercar/, { timeout: 10_000 });
});
