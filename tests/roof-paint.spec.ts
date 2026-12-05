import { test, expect, type Page } from '@playwright/test';

type S = { roof: number; audio: boolean; audioLevel: number; rpm: number; speedKmh: number; decel: number; brakeFx: number; gear: number; beeps: number };
// screenshots go to SHOT_DIR when set (another session's test run wipes test-results/)
const shot = (n: string) => `${process.env.SHOT_DIR ?? 'test-results'}/${n}`;
const state = (page: Page) => page.evaluate(() => (window as unknown as { __apex: { state: () => S } }).__apex.state());

test('Convertible roof opens/closes with B, paint renders, audio runs while driving, console clean', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));

  await page.goto('/');
  await page.waitForFunction(() => (window as unknown as { __apex?: { ready: boolean } }).__apex?.ready === true, null, { timeout: 60_000 });
  await page.waitForTimeout(2500);
  await page.locator('canvas').click();
  expect((await state(page)).roof).toBe(0);

  // orbit the camera to the front-left of the car and hold it there for the shots
  const box = (await page.locator('canvas').boundingBox())!;
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 520, cy - 160, { steps: 12 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: shot('roof-01-closed.png') });

  await page.keyboard.press('KeyB');
  await page.waitForTimeout(900);
  await page.screenshot({ path: shot('roof-02-folding.png') });
  await page.waitForFunction(() => (window as unknown as { __apex: { state: () => S } }).__apex.state().roof === 1, null, { timeout: 8000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: shot('roof-03-open.png') });

  await page.keyboard.press('KeyB');
  await page.waitForFunction(() => (window as unknown as { __apex: { state: () => S } }).__apex.state().roof === 0, null, { timeout: 8000 });
  await page.mouse.up();

  // audio: started by the first click; drive, boost and lift off with no errors
  expect((await state(page)).audio).toBe(true);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1500);
  const driving = await state(page);
  console.log('engine', driving.rpm, 'level', driving.audioLevel);
  expect(driving.audioLevel).toBeGreaterThan(0.02);
  expect(Number.isFinite(driving.audioLevel)).toBe(true);
  await page.keyboard.down('ShiftLeft');
  await page.waitForTimeout(1000);
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.up('KeyW');
  await page.waitForTimeout(600);
  await page.screenshot({ path: shot('roof-04-driving.png') });

  // hard braking from speed: deceleration registers, brake scrub sounds, camera lurches, car stops
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1500);
  await page.keyboard.up('KeyW');
  const before = await state(page);
  await page.keyboard.down('KeyS');
  let decel = 0;
  let scrub = 0;
  for (let i = 0; i < 5; i++) {
    await page.waitForTimeout(150);
    const b = await state(page);
    decel = Math.max(decel, b.decel);
    scrub = Math.max(scrub, b.brakeFx);
    if (i === 1) await page.screenshot({ path: shot('roof-05-braking.png') });
  }
  console.log('brake from', before.speedKmh.toFixed(0), 'km/h: decel', decel.toFixed(1), 'scrub', scrub.toFixed(3));
  expect(decel).toBeGreaterThan(5);
  expect(scrub).toBeGreaterThan(0.3); // tyre screech on a hard stop from speed
  await page.waitForFunction(() => (window as unknown as { __apex: { state: () => S } }).__apex.state().gear < 0 || (window as unknown as { __apex: { state: () => S } }).__apex.state().speedKmh < 3, null, { timeout: 10_000 });
  // keep holding S: the car reverses and the "ti-ni-ni-ni" chime plays
  await page.waitForFunction(() => (window as unknown as { __apex: { state: () => S } }).__apex.state().gear < 0, null, { timeout: 10_000 });
  const b0 = (await state(page)).beeps;
  await page.waitForTimeout(1500);
  const rev = await state(page);
  console.log('reverse', rev.speedKmh.toFixed(1), 'km/h, chime notes', rev.beeps - b0);
  expect(rev.beeps - b0).toBeGreaterThanOrEqual(4);
  await page.keyboard.up('KeyS');
  expect(problems, problems.join('\n')).toEqual([]);
});
