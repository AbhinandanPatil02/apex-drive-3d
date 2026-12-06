import { test, expect } from '@playwright/test';

// People: spectators / pedestrians / beachgoers load on every map, the nearest are drawn (one instanced draw),
// and the console stays clean (the shader compiles).
type Apex = {
  ready: boolean;
  people: () => { total: number; drawn: number; cap: number } | null;
  stats: () => { calls: number; triangles: number };
  toRoad: (r: number, t: number) => void;
};

for (const [track, time, at] of [
  ['valley', 'day', 0],
  ['city', 'day', 0],
  ['city', 'night', 0.3],
  ['beach', 'day', 0],
] as const) {
  test(`people on ${track} (${time})`, async ({ page }) => {
    const problems: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
    page.on('pageerror', (e) => problems.push(e.message));
    await page.goto(`/?drive&track=${track}&time=${time}`);
    await page.waitForFunction(() => (window as unknown as { __apex?: Apex }).__apex?.ready === true, null, { timeout: 90_000 });
    if (at) await page.evaluate((t) => (window as unknown as { __apex: Apex }).__apex.toRoad(0, t), at);
    // first frames can be slow while shaders compile: wait for the picker to see the camera
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.people()?.drawn ?? 0), { timeout: 20_000 })
      .toBeGreaterThan(5);
    await page.waitForTimeout(800);
    const p = await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.people());
    const st = await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.stats());
    console.log(track, time, JSON.stringify(p), JSON.stringify(st));
    expect(p!.total).toBeGreaterThan(100);
    expect(p!.drawn).toBeGreaterThan(5);
    await page.screenshot({ path: `test-shots/people-${track}-${time}.png` });
    expect(problems, problems.join('\n')).toEqual([]);
  });
}
