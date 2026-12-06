import { test, expect } from '@playwright/test';

// Reverse warning: only the van plays its piezo tune; every other car is silent in reverse.
type S = { gear: number; audio: boolean; reverseAlarm: { notes: number; pitches: number[]; level: number } };
const state = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (window as unknown as { __apex: { state: () => S } }).__apex.state());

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
    // loudness of the reverse sound itself, sampled through the tune (it has short rests)
    let loudest = 0;
    for (let i = 0; i < 20; i++) {
      await page.waitForTimeout(125);
      loudest = Math.max(loudest, (await state(page)).reverseAlarm.level);
    }
    await page.keyboard.up('KeyS');
    const s = await state(page);
    console.log(car, JSON.stringify(s.reverseAlarm));
    expect(s.audio).toBe(true);
    if (car === 'van') {
      expect(s.reverseAlarm.notes).toBeGreaterThan(3);
      expect(s.reverseAlarm.pitches.length).toBeGreaterThanOrEqual(4); // a tune
      expect(loudest).toBeGreaterThan(0.2); // clearly audible over the engine (engine RMS ~0.3)
    } else {
      expect(s.reverseAlarm.notes).toBe(0); // no reverse sound
      expect(loudest).toBe(0);
    }
    expect(problems, problems.join('\n')).toEqual([]);
  });
}
