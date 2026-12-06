import { test, expect, type Page } from '@playwright/test';

type St = { speedKmh: number; paused: boolean; lights: { head: number }; pos: number[]; lap: { started: boolean } };
type Apex = { ready: boolean; state: () => St; stats: () => { calls: number } };
const state = (page: Page) => page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.state());
const ready = (page: Page) =>
  page.waitForFunction(() => (window as unknown as { __apex?: Apex }).__apex?.ready === true, null, { timeout: 60_000 });

function watchConsole(page: Page) {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  return problems;
}

test('M4 HUD: speed, gear, rpm, lap box, minimap, light icons', async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto('/?drive');
  await ready(page);
  await page.waitForTimeout(1500);
  await page.locator('canvas').click();
  await expect(page.getByTestId('hud')).toBeVisible();
  await expect(page.getByTestId('hud-gear')).toHaveText(/N|D/);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(3500);
  const kmh = Number(await page.getByTestId('hud-speed').textContent());
  expect(kmh).toBeGreaterThan(40);
  await expect(page.getByTestId('hud-gear')).toHaveText(/^D\d/);
  await page.keyboard.up('KeyW');
  // crossed the start line: lap timer runs
  expect((await state(page)).lap.started).toBe(true);
  await expect(page.getByTestId('hud-lap')).toContainText('LAP 1');
  // light icons follow the car's lights
  await page.keyboard.press('KeyL');
  await expect(page.getByTestId('icon-low')).toHaveClass(/on/);
  await page.keyboard.press('Shift+KeyL');
  await expect(page.getByTestId('icon-high')).toHaveClass(/on/);
  await page.keyboard.press('KeyH');
  await page.waitForTimeout(200);
  await page.screenshot({ path: 'test-shots/m4-hud-day.png' });
  expect(problems, problems.join('\n')).toEqual([]);
});

test('M4 pause menu: Esc / button, freezes the car, restart, settings persist, key rebinding', async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto('/?drive');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await ready(page);
  await page.waitForTimeout(1500);
  await page.locator('canvas').click();
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(2500);
  await page.keyboard.up('KeyW');

  // Esc pauses: the car stops moving
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('pause-menu')).toBeVisible();
  const p0 = (await state(page)).pos;
  await page.waitForTimeout(800);
  const p1 = (await state(page)).pos;
  expect((await state(page)).paused).toBe(true);
  expect(Math.hypot(p1[0] - p0[0], p1[2] - p0[2])).toBeLessThan(0.01);
  await page.screenshot({ path: 'test-shots/m4-pause.png' });

  // graphics tab: Low preset, FPS counter on
  await page.getByRole('button', { name: 'Graphics' }).click();
  await page.getByTestId('pm-quality').getByRole('button', { name: 'Low' }).click();
  await page.getByTestId('pm-fps').click();
  await page.screenshot({ path: 'test-shots/m4-settings-graphics.png' });
  // audio tab: master volume to 30%
  await page.getByRole('button', { name: 'Audio' }).click();
  await page.getByTestId('pm-vol-master').fill('0.3');
  // controls tab: rebind headlights to K
  await page.getByRole('button', { name: 'Controls' }).click();
  await page.getByTestId('bind-headlights-0').click();
  await page.keyboard.press('KeyK');
  await expect(page.getByTestId('bind-headlights-0')).toHaveText('K');
  await page.screenshot({ path: 'test-shots/m4-settings-controls.png' });

  // Esc resumes
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('pause-menu')).toBeHidden();
  await expect(page.getByTestId('hud-fps')).toBeVisible();
  await page.keyboard.press('KeyK');
  await page.waitForTimeout(200);
  expect((await state(page)).lights.head).toBe(1);

  // pause button + Restart puts the car back on the grid
  await page.getByTestId('pause-button').click();
  await expect(page.getByTestId('pause-menu')).toBeVisible();
  await page.getByTestId('pm-restart').click();
  await expect(page.getByTestId('pause-menu')).toBeHidden();
  await page.waitForTimeout(800);
  const s = await state(page);
  expect(Math.abs(s.pos[0])).toBeLessThan(4);
  expect(s.lap.started).toBe(false);

  // settings survive a reload
  await page.reload();
  await ready(page);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('apex-drive-3d.settings.v2') ?? '{}'));
  expect(saved.quality).toBe('low');
  expect(saved.shadows).toBe('off');
  expect(saved.showFps).toBe(true);
  expect(saved.masterVolume).toBeCloseTo(0.3, 2);
  expect(saved.bindings.headlights).toEqual(['KeyK']);
  await page.locator('canvas').click();
  await page.keyboard.press('KeyK');
  await page.waitForTimeout(200);
  expect((await state(page)).lights.head).toBe(1);
  await page.evaluate(() => localStorage.clear());
  expect(problems, problems.join('\n')).toEqual([]);
});

test('M4 night: headlight beams + cones, ambience runs', async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto('/?time=night');
  await ready(page);
  await page.waitForTimeout(2000);
  await page.locator('canvas').click();
  await page.keyboard.press('KeyL');
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1500);
  await page.keyboard.up('KeyW');
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'test-shots/m4-night-beams.png' });
  const st = await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.stats());
  expect(st.calls).toBeLessThan(200);
  expect(problems, problems.join('\n')).toEqual([]);
});
