import { test, expect, type Page } from '@playwright/test';

const hood = (page: Page) => page.evaluate(() => (window as unknown as { __apex: { state: () => { hood: number } } }).__apex.state().hood);

test('Hood opens/closes with B, paint renders, audio starts and runs while driving, console clean', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));

  await page.goto('/');
  await page.waitForFunction(() => (window as unknown as { __apex?: { ready: boolean } }).__apex?.ready === true, null, { timeout: 60_000 });
  await page.waitForTimeout(2500);
  await page.locator('canvas').click();
  expect(await hood(page)).toBe(0);

  // orbit the camera round to the front-left of the car and hold it there for the shots
  const box = (await page.locator('canvas').boundingBox())!;
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 520, cy - 160, { steps: 12 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'test-results/hood-01-closed.png' });

  await page.keyboard.press('KeyB');
  await page.waitForFunction(() => (window as unknown as { __apex: { state: () => { hood: number } } }).__apex.state().hood === 1, null, { timeout: 5000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'test-results/hood-02-open.png' });

  await page.keyboard.press('KeyB');
  await page.waitForFunction(() => (window as unknown as { __apex: { state: () => { hood: number } } }).__apex.state().hood === 0, null, { timeout: 5000 });
  expect(await hood(page)).toBe(0);
  await page.mouse.up();

  // audio: started by the first click; drive, boost and lift off (crackle) with no errors
  expect(await page.evaluate(() => (window as unknown as { __apex: { state: () => { audio: boolean } } }).__apex.state().audio)).toBe(true);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1500);
  await page.keyboard.down('ShiftLeft');
  await page.waitForTimeout(1000);
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.up('KeyW');
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'test-results/hood-03-driving.png' });
  expect(problems, problems.join('\n')).toEqual([]);
});
