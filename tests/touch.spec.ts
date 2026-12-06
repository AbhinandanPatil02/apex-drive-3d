import { test, expect, type Page, type CDPSession } from '@playwright/test';

const shot = (n: string) => `${process.env.SHOT_DIR ?? 'test-shots'}/${n}`;
type T = { down: () => string[]; presses: () => { action: string; shift: boolean }[]; setLights: (s: unknown) => void };

async function center(page: Page, aria: string) {
  const b = (await page.getByRole('button', { name: aria, exact: true }).boundingBox())!;
  return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
}

/** raw multi-touch through CDP (Playwright's tap() is single-finger) */
async function touches(cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', pts: { x: number; y: number; id: number }[]) {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p) => ({ x: p.x, y: p.y, id: p.id })) });
}

for (const dev of [{ name: 'pixel', w: 915, h: 412 }, { name: 'iphone', w: 844, h: 390 }]) {
  test(`touch controls (${dev.name} landscape): multi-touch steer + gas, slide steer, toggles, >= 36 px targets`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: dev.w, height: dev.h }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const problems: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
    await page.goto('/dev/touch.html');
    await expect(page.locator('.tc.on')).toBeVisible();
    const t = () => page.evaluate(() => (window as unknown as { __touch: T }).__touch.down());

    // every button is a >= 36 px target (compact on request so the car stays visible; ~9.5 mm on a phone)
    for (const b of await page.locator('.tc button').all()) {
      const r = await b.boundingBox();
      if (!r) continue; // hidden (e.g. the portrait-only "Play in landscape" button)
      expect(Math.min(r.width, r.height)).toBeGreaterThanOrEqual(36);
    }

    const cdp = await ctx.newCDPSession(page);
    const left = await center(page, 'Steer left');
    const right = await center(page, 'Steer right');
    const gas = await center(page, 'Accelerate');
    // two fingers at once: steer left + accelerate
    await touches(cdp, 'touchStart', [{ ...left, id: 1 }, { ...gas, id: 2 }]);
    expect((await t()).sort()).toEqual(['accelerate', 'left']);
    await page.screenshot({ path: shot(`touch-${dev.name}.png`) });
    // slide the steering finger across to the right button without lifting
    await touches(cdp, 'touchMove', [{ ...right, id: 1 }, { ...gas, id: 2 }]);
    expect((await t()).sort()).toEqual(['accelerate', 'right']);
    // lift the steering finger: gas stays held
    await touches(cdp, 'touchEnd', [{ ...right, id: 1 }]); // CDP touchEnd releases the listed fingers
    expect(await t()).toEqual(['accelerate']);
    await touches(cdp, 'touchEnd', [{ ...gas, id: 2 }]);
    expect(await t()).toEqual([]);

    // toggles produce one-shot presses (high beam = headlights + shift)
    await page.evaluate(() => (window as unknown as { __touch: T }).__touch.presses());
    for (const a of ['Headlights', 'High beams', 'Left indicator', 'Hazards', 'Change camera', 'Pause']) await page.getByRole('button', { name: a, exact: true }).tap();
    const p = await page.evaluate(() => (window as unknown as { __touch: T }).__touch.presses());
    expect(p).toEqual([
      { action: 'headlights', shift: false }, { action: 'headlights', shift: true }, { action: 'indicatorLeft', shift: false },
      { action: 'hazards', shift: false }, { action: 'camera', shift: false }, { action: 'pause', shift: false },
    ]);
    // toggles mirror the light state
    await page.evaluate(() => (window as unknown as { __touch: T }).__touch.setLights({ head: 2, indL: true, indR: false, hazard: false }));
    await expect(page.getByRole('button', { name: 'High beams', exact: true })).toHaveClass(/lit/);
    await expect(page.getByRole('button', { name: 'Left indicator', exact: true })).toHaveClass(/blink/);
    expect(problems, problems.join('\n')).toEqual([]);
    await ctx.close();
  });
}

test('touch controls: portrait shows the rotate-to-landscape prompt', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.goto('/dev/touch.html');
  await expect(page.locator('.tc .rotate')).toBeVisible();
  await ctx.close();
});
