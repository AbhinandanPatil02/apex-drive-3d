import { test, expect, type CDPSession } from '@playwright/test';

type Apex = { ready: boolean; state: () => { speedKmh: number; steer: number; lights: { head: number }; paused: boolean } };

async function touches(cdp: CDPSession, type: 'touchStart' | 'touchEnd', pts: { x: number; y: number; id: number }[]) {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
}

test('M4 touch in game (phone landscape): gas + steer drive the car, light toggle, pause', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 915, height: 412 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const problems: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto('/?drive');
  await page.waitForFunction(() => (window as unknown as { __apex?: Apex }).__apex?.ready === true, null, { timeout: 60_000 });
  await page.waitForTimeout(1500);
  await expect(page.locator('.tc.on')).toBeVisible();
  const centre = async (name: string) => {
    const b = (await page.getByRole('button', { name, exact: true }).boundingBox())!;
    return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
  };
  const st = () => page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.state());
  const cdp = await ctx.newCDPSession(page);
  const gas = await centre('Accelerate');
  const left = await centre('Steer left');
  await touches(cdp, 'touchStart', [{ ...gas, id: 1 }]);
  await page.waitForTimeout(2500);
  expect((await st()).speedKmh).toBeGreaterThan(30);
  await touches(cdp, 'touchStart', [{ ...gas, id: 1 }, { ...left, id: 2 }]);
  await page.waitForTimeout(400);
  expect((await st()).steer).toBeGreaterThan(0.01);
  await page.screenshot({ path: 'test-shots/m4-touch-game.png' });
  await touches(cdp, 'touchEnd', [{ ...gas, id: 1 }, { ...left, id: 2 }]);
  // headlight toggle button
  await page.getByRole('button', { name: 'Headlights', exact: true }).tap();
  await page.waitForTimeout(200);
  expect((await st()).lights.head).toBeGreaterThan(0);
  // HUD pause button is hidden on phones (the touch overlay has its own); the touch Pause opens the menu
  await expect(page.getByTestId('pause-button')).toBeHidden();
  await page.getByRole('button', { name: 'Pause', exact: true }).tap();
  await expect(page.getByTestId('pause-menu')).toBeVisible();
  expect((await st()).paused).toBe(true);
  await page.getByTestId('pm-resume').tap();
  await expect(page.getByTestId('pause-menu')).toBeHidden();
  expect(problems, problems.join('\n')).toEqual([]);
  await ctx.close();
});
