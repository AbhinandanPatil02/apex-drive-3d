import { test, expect } from '@playwright/test';
import gates from '../shared/circuitGates.json' with { type: 'json' };
import { Group } from 'three';
import { formatLap, LapTracker } from '../shared/checkpoints.ts';
import { TrackLayout } from '../src/game/trackLayout.ts';
import { TimeTrial } from '../src/racing/TimeTrial.ts';

test('sector gains are independent of the lap gap, including at the finish', () => {
  expect(formatLap(59999.8)).toBe('1:00.000');
  const trial = new TimeTrial('test.sectors', new TrackLayout(), new LapTracker(gates.slice(0, 3)), new Group());
  const gate = (index: number, splitMs: number) => trial.event({ type: 'checkpoint', index, splitMs });
  gate(1, 8000);
  gate(2, 16000);
  trial.event({ type: 'lap', lap: 1, lapMs: 24000, best: true });
  expect(trial.sector).toEqual({ index: 3, time: 8000, delta: null });
  gate(1, 9000);
  gate(2, 16500);
  expect(trial.delta).toBe(500);
  expect(trial.sector).toEqual({ index: 2, time: 7500, delta: -500 });
  trial.event({ type: 'lap', lap: 2, lapMs: 23750, best: true });
  expect(trial.delta).toBe(-250);
  expect(trial.sector).toEqual({ index: 3, time: 7250, delta: -750 });
  trial.event({ type: 'missed', expected: 1 });
  expect(trial.sector).toBeNull();
  expect(trial.delta).toBeNull();
  expect(trial.bestMs).toBe(23750);
});

type Apex = {
  teleport(x: number, z: number, yaw: number): void;
  scene(): { getObjectByName(name: string): { visible: boolean } };
};

test('time trial starts on the line, excludes pauses and replays a saved lap', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  await page.getByTestId('mm-trial').click();
  await page.getByRole('button', { name: 'Start trial' }).click();
  const route = page.locator('.hud .route span');
  const timer = page.locator('.hud .laptime');
  await expect(route).toHaveText('CROSS START', { timeout: 30000 });
  await page.locator('canvas').click();
  await page.screenshot({ path: 'test-shots/trial-start.png' });
  await page.keyboard.down('KeyW');
  await expect(route).toHaveText('GATE 1 / 11', { timeout: 10000 });
  await page.keyboard.up('KeyW');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('pause-menu')).toBeVisible();
  const seconds = async () => Number((await timer.innerText()).split(':')[1]);
  const frozen = await seconds();
  await page.waitForTimeout(1500);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('pause-menu')).toBeHidden();
  await expect.poll(seconds).toBeGreaterThan(frozen);
  expect(await seconds()).toBeLessThan(frozen + 1);

  // Cross each real gate using the existing pose helper, respecting the minimum lap time.
  const cross = async (index: number) => {
    for (const offset of [-2, 2]) {
      await page.evaluate(({ g, offset }) => {
        const api = (window as unknown as { __apex: Apex }).__apex;
        api.teleport(g.x + offset * g.dx, g.z + offset * g.dz, Math.atan2(g.dx, g.dz));
      }, { g: gates[index], offset });
      await page.waitForTimeout(180);
    }
  };
  await cross(0);
  await expect(page.getByTestId('toast')).toContainText('missed');
  for (let i = 1; i < gates.length; i++) await cross(i);
  await expect(route).toHaveText('FINISH');
  await expect.poll(seconds, { timeout: 25000 }).toBeGreaterThan(20);
  await cross(0);
  await expect(page.getByTestId('toast')).toContainText('Personal best');
  const sector = page.locator('.hud .sector');
  await expect(sector.locator('span')).toHaveText(`SECTOR ${gates.length}`);
  await expect(sector.locator('b').first()).toContainText('s');
  await expect(sector.locator('b').last()).toHaveText('—');
  const best = await page.locator('.hud .best').innerText();

  await page.goto('/?trial');
  await expect(page.locator('.hud .best')).toHaveText(best, { timeout: 30000 });
  await cross(0);
  await cross(1);
  await expect(page.locator('.hud .split b')).toContainText('s');
  await expect(sector.locator('span')).toHaveText('SECTOR 1');
  await expect(sector.locator('b').last()).toHaveText(await page.locator('.hud .split b').innerText());
  await page.waitForFunction(() => (window as unknown as { __apex: Apex }).__apex.scene().getObjectByName('PersonalBest').visible);
  await page.keyboard.press('KeyR');
  await expect(route).toHaveText('CROSS START');
  await expect(sector.locator('span')).toHaveText('SECTOR');
  await expect(sector.locator('b').last()).toHaveText('—');
  await expect(page.locator('.hud .best')).toHaveText(best);
  expect(errors).toEqual([]);
});

test('time trial fits a landscape phone', async ({ page }) => {
  await page.setViewportSize({ width: 740, height: 360 });
  await page.goto('/?touch=1');
  await page.screenshot({ path: 'test-shots/trial-menu-phone.png' });
  await page.getByTestId('mm-trial').click();
  await page.locator('.cs [data-track=beach]').click();
  await page.screenshot({ path: 'test-shots/trial-select-phone.png' });
  await page.getByRole('button', { name: 'Start trial' }).click();
  await expect(page.locator('.hud.touch .route')).toBeVisible({ timeout: 30000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'test-shots/trial-phone.png' });
  await page.setViewportSize({ width: 568, height: 320 });
  const lapBox = (await page.locator('.hud .lapbox').boundingBox())!;
  const indicator = (await page.locator('.tc [data-control=indicatorLeft]').boundingBox())!;
  expect(indicator.x).toBeGreaterThan(lapBox.x + lapBox.width);
  await page.screenshot({ path: 'test-shots/trial-small-phone.png' });
});
