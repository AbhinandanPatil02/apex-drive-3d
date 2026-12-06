import { test, expect } from '@playwright/test';

// Reverse warning: the van plays its multi-note piezo tune, every other car a single beep at its own pitch.
type S = { gear: number; audio: boolean; reverseAlarm: { notes: number; pitches: number[] } };
const state = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (window as unknown as { __apex: { state: () => S } }).__apex.state());

const result: Record<string, number[]> = {};
for (const car of ['van', 'sedan', 'muscle', 'sports'] as const) {
  test(`reverse alarm: ${car}`, async ({ page }) => {
    const problems: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
    page.on('pageerror', (e) => problems.push(e.message));
    await page.goto(`/?drive&car=${car}`);
    await page.waitForFunction(() => (window as unknown as { __apex?: { ready: boolean } }).__apex?.ready === true, null, { timeout: 90_000 });
    await page.waitForTimeout(1500);
    await page.locator('canvas').click(); // starts audio
    expect((await state(page)).reverseAlarm.notes).toBe(0);
    await page.keyboard.down('KeyS');
    await expect.poll(async () => (await state(page)).gear, { timeout: 8000 }).toBeLessThan(0);
    await page.waitForTimeout(2500);
    await page.keyboard.up('KeyS');
    const s = await state(page);
    console.log(car, JSON.stringify(s.reverseAlarm));
    expect(s.audio).toBe(true);
    expect(s.reverseAlarm.notes).toBeGreaterThan(3);
    if (car === 'van') expect(s.reverseAlarm.pitches.length).toBeGreaterThanOrEqual(4); // a tune
    else expect(s.reverseAlarm.pitches.length).toBe(1); // a plain beep
    result[car] = s.reverseAlarm.pitches;
    expect(problems, problems.join('\n')).toEqual([]);
  });
}
test.afterAll(() => {
  const beeps = ['sedan', 'muscle', 'sports'].map((c) => result[c]?.[0]).filter((f) => f !== undefined);
  expect(new Set(beeps).size).toBe(beeps.length); // each car its own pitch
});
