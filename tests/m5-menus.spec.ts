import { test, expect, type Page } from '@playwright/test';

type Apex = { ready: boolean; state: () => { car: string; time: string; speedKmh: number; paused: boolean } };
const ready = (page: Page) =>
  page.waitForFunction(() => (window as unknown as { __apex?: Apex }).__apex?.ready === true, null, { timeout: 60_000 });
const state = (page: Page) => page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.state());

test('M5 flow: main menu → settings/controls/about → car select (back) → supercar at night → drive → back to menu', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();

  // main menu with the studio car
  const menu = page.locator('[data-screen=main-menu]');
  await expect(menu).toBeVisible();
  await expect(menu).toHaveAttribute('data-loaded', 'sports', { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: /APEX DRIVE 3D/ })).toBeVisible();
  await expect(page.getByTestId('mm-multi')).toBeDisabled();
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'test-shots/m5-main-menu.png' });

  // keyboard focus moves through the items
  await expect(page.getByTestId('mm-free')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('mm-settings')).toBeFocused();

  // Settings (standalone pause-menu tabs, no Game tab) + Esc closes
  await page.getByTestId('mm-settings').click();
  await expect(page.getByTestId('pause-menu')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await page.getByRole('button', { name: 'Graphics' }).click();
  await page.getByTestId('pm-fps').click();
  await page.screenshot({ path: 'test-shots/m5-menu-settings.png' });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('pause-menu')).toBeHidden();
  // Controls opens on the key list
  await page.getByTestId('mm-controls').click();
  await expect(page.getByTestId('bind-headlights-0')).toBeVisible();
  await page.getByTestId('pm-close').click();
  // About
  await page.getByTestId('mm-about').click();
  await expect(page.getByTestId('mm-about-panel')).toBeVisible();
  await page.getByTestId('mm-about-close').click();
  await expect(page.getByTestId('mm-about-panel')).toBeHidden();

  // Free Drive → car select → Back → menu again
  await page.getByTestId('mm-free').click();
  const cs = page.locator('[data-screen=car-select]');
  await expect(cs).toBeVisible();
  await expect(menu).toHaveCount(0);
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(menu).toBeVisible();

  // pick the supercar, red paint, night, drive
  await page.getByTestId('mm-free').click();
  await page.locator('.cs .card[data-car=supercar]').click();
  await page.getByRole('button', { name: 'Paint: Racing red' }).click();
  await page.locator('.cs [data-time=night]').click();
  await expect(cs).toHaveAttribute('data-loaded', 'supercar', { timeout: 30_000 });
  await page.getByRole('button', { name: 'Drive', exact: true }).click();
  await ready(page);
  await expect(cs).toHaveCount(0);
  await expect(page.locator('canvas')).toHaveCount(1); // menu + car-select renderers are gone
  const s = await state(page);
  expect(s.car).toBe('supercar');
  expect(s.time).toBe('night');
  await expect(page.getByTestId('hud-fps')).toBeVisible(); // the setting changed in the main menu applies in game
  await page.locator('canvas').click();
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(2000);
  await page.keyboard.up('KeyW');
  expect((await state(page)).speedKmh).toBeGreaterThan(20);
  await page.screenshot({ path: 'test-shots/m5-drive-supercar-night.png' });

  // pause → Return to menu: the menu shows the last car
  await page.keyboard.press('Escape');
  await page.getByTestId('pm-menu').click();
  await expect(page.locator('[data-screen=main-menu]')).toHaveAttribute('data-loaded', 'supercar', { timeout: 30_000 });
  await page.evaluate(() => localStorage.clear());
  expect(problems, problems.join('\n')).toEqual([]);
});
