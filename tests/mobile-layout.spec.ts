import { test, expect, type Locator } from '@playwright/test';

async function center(control: Locator) {
  const box = (await control.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test.use({ viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true });
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { Element.prototype.requestFullscreen = async () => {}; });
});

test('two thumbs can steer and slide from gas to boost and back', async ({ page }) => {
  await page.goto('/?drive&touch=1');
  const pad = page.locator('.tc.on');
  const key = (id: string) => pad.locator('[data-control=' + id + ']');
  await expect(key('boost')).toBeVisible({ timeout: 30000 });
  await expect(page.locator('.ld')).toHaveCount(0, { timeout: 60000 });
  const gas = await center(key('accelerate')), boost = await center(key('boost'));
  expect(boost.x).toBe(gas.x);
  expect(boost.y).toBeLessThan(gas.y);
  const left = await center(key('left'));
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove', pedal: typeof gas) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [{ id: 1, ...left }, { id: 2, ...pedal }] });
  await touch('touchStart', gas);
  await touch('touchMove', boost);
  await page.waitForFunction(() => {
    const state = (window as any).__apex.state();
    return state.steer > .01 && state.boosting;
  }, null, {timeout:5000});
  await page.screenshot({ path: 'test-shots/two-thumbs.png' });
  await touch('touchMove', gas);
  await expect(key('boost')).not.toHaveClass(/down/);
  await expect(key('accelerate')).toHaveClass(/down/);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(pad.locator('.down')).toHaveCount(0);

  await key('pause').tap();
  await page.getByRole('button', { name: 'Controls' }).tap();
  await page.getByTestId('edit-layout').tap();
  const editor = page.locator('.touch-editor');
  await editor.getByText('Wheel', { exact:true }).tap();
  await page.screenshot({ path: 'test-shots/layout-wheel.png' });
  const nitro = editor.locator('[data-control=boost]');
  const origin = await center(nitro);
  const target = { x: origin.x - 180, y: origin.y + 54 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{id:1, ...origin}] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{id:1, ...target}] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  expect((await center(nitro)).x).toBeCloseTo(target.x, 0);
  await editor.getByText('Save').tap();
  await expect(editor).toHaveCount(0);
  await page.getByTestId('pm-close').tap();
  await expect(key('wheel')).toBeVisible();
  await expect(key('left')).toBeHidden();
  expect((await center(key('boost'))).x).toBeCloseTo(target.x, 0);
  const wheel = await center(key('wheel'));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [
    {id: 1, x: wheel.x + 35, y: wheel.y}, {id: 2, ...target},
  ] });
  await page.waitForFunction(() => {
    const state = (window as any).__apex.state();
    return state.steer < -.01 && state.boosting;
  }, null, {timeout:5000});
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  await expect(pad.locator('.down')).toHaveCount(0);
  await page.goto('/dev/touch.html');
  await expect(key('wheel')).toBeVisible();
  expect((await center(key('boost'))).x).toBeCloseTo(target.x, 0);
});

test('main menu edits, cancels and restores controls on small screens', async ({ page }) => {
  await page.setViewportSize({ width:568, height:320 });
  await page.goto('/');
  await page.getByTestId('mm-controls').tap();
  const edit = page.getByTestId('edit-layout');
  const dialog = page.locator('.touch-editor');
  await edit.tap();
  await dialog.getByText('Wheel', { exact:true }).tap();
  await dialog.getByText('Cancel').tap();
  await edit.tap();
  await expect(dialog.getByText('Buttons', { exact:true })).toHaveAttribute('aria-pressed','true');
  await dialog.getByText('Wheel', { exact:true }).tap();
  await dialog.getByText('Reset').tap();
  await expect(dialog.locator('[data-control=left]')).toBeVisible();
  await dialog.getByText('Save').tap();
  await expect(dialog).toHaveCount(0);
});
