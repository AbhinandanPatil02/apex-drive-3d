import { test, expect } from '@playwright/test';

const shot = (n: string) => `${process.env.SHOT_DIR ?? 'test-shots'}/${n}`;

test('car select: cards, paint, time, keyboard, Drive resolves the pick; console clean', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto('/dev/carselect.html');
  await expect(page.locator('[data-screen="car-select"]')).toBeVisible();
  await page.waitForFunction(() => document.querySelector('.cs')?.getAttribute('data-loaded') === 'sports', null, { timeout: 30_000 });
  await expect(page.locator('.cs .card')).toHaveCount(4); // sports, muscle, sedan, van
  await page.waitForTimeout(600);
  await page.screenshot({ path: shot('carselect-sports.png') });

  await page.locator('.cs .card[data-car="muscle"]').click();
  await page.waitForFunction(() => document.querySelector('.cs')?.getAttribute('data-loaded') === 'muscle', null, { timeout: 30_000 });
  await page.keyboard.press('ArrowRight'); // -> sedan
  await page.waitForFunction(() => document.querySelector('.cs')?.getAttribute('data-loaded') === 'sedan', null, { timeout: 30_000 });
  await page.getByRole('button', { name: 'Paint: Racing red' }).click();
  await page.locator('.cs .seg button[data-time="night"]').click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: shot('carselect-sedan-red.png') });

  await page.getByRole('button', { name: 'Drive' }).click();
  await page.waitForFunction(() => document.body.dataset.done === '1');
  const pick = await page.evaluate(() => (window as unknown as { __pick: { carId: string; time: string; paint?: { color: number } } }).__pick);
  expect(pick.carId).toBe('sedan');
  expect(pick.time).toBe('night');
  expect(pick.paint?.color).toBe(0x8a0a0e);
  await expect(page.locator('.cs')).toHaveCount(0); // screen removed
  expect(problems, problems.join('\n')).toEqual([]);
});

test('car select: phone landscape layout fits', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.goto('/dev/carselect.html');
  await page.waitForFunction(() => document.querySelector('.cs')?.getAttribute('data-loaded') === 'sports', null, { timeout: 30_000 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: shot('carselect-phone.png') });
  const go = await page.getByRole('button', { name: 'Drive' }).boundingBox();
  expect(go && go.y + go.height <= 390 && go.x + go.width <= 844).toBe(true);
  // the car stays visible: cards are one thin row at the top, controls one row at the bottom
  const cards = await page.locator('.cs .card').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().bottom));
  expect(Math.max(...cards)).toBeLessThan(80);
  const foot = await page.locator('.cs footer').boundingBox();
  expect(foot!.y).toBeGreaterThan(300);
  await ctx.close();
});
