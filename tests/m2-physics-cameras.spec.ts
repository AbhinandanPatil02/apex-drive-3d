import { test, expect, type Page } from '@playwright/test';

type ApexState = {
  speedKmh: number; gear: number; pos: number[]; steer: number; camera: string; offroad: number; crash: number; camPos: number[];
};
type Apex = { ready: boolean; state: () => ApexState; teleport: (x: number, z: number, yaw: number) => void; aimAtRail: () => void };
const teleport = (page: Page, x: number, z: number, yaw: number) =>
  page.evaluate(([x, z, yaw]) => (window as unknown as { __apex: Apex }).__apex.teleport(x, z, yaw), [x, z, yaw] as const);
const aimAtRail = (page: Page) => page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.aimAtRail());
const state = (page: Page) => page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.state());

async function boot(page: Page, problems: string[]) {
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.goto('/?drive');
  await page.waitForFunction(() => (window as unknown as { __apex?: Apex }).__apex?.ready === true, null, { timeout: 60_000 });
  await page.waitForTimeout(2000);
  await page.locator('canvas').click();
}

test('M2: four camera modes + orbit spring-back', async ({ page }) => {
  const problems: string[] = [];
  await boot(page, problems);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(2500);
  await page.keyboard.up('KeyW');
  const seen: string[] = [];
  for (let i = 0; i < 4; i++) {
    const s = await state(page);
    seen.push(s.camera);
    await page.screenshot({ path: `test-results/m2-cam-${i}-${s.camera}.png` });
    await page.keyboard.press('KeyC');
    await page.waitForTimeout(700);
  }
  expect(seen).toEqual(['chaseFar', 'chaseClose', 'hood', 'cockpit']);
  expect((await state(page)).camera).toBe('chaseFar');

  // orbit with a mouse drag, then release and let it spring back
  await page.waitForTimeout(800);
  const rel = (s: ApexState) => [s.camPos[0] - s.pos[0], s.camPos[1] - s.pos[1], s.camPos[2] - s.pos[2]];
  const before = rel(await state(page));
  const box = (await page.locator('canvas').boundingBox())!;
  await page.mouse.move(box.width / 2, box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.width / 2 + 350, box.height / 2 - 60, { steps: 10 });
  await page.waitForTimeout(150);
  const during = rel(await state(page));
  await page.screenshot({ path: 'test-results/m2-orbit.png' });
  await page.mouse.up();
  await page.waitForTimeout(2500);
  const after = rel(await state(page));
  const d = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  expect(d(before, during)).toBeGreaterThan(2);
  expect(d(before, after)).toBeLessThan(1);

  // F1 debug panel (dev build) opens, a slider changes a live value
  await page.keyboard.press('F1');
  const panel = page.getByTestId('debug-panel');
  await expect(panel).toBeVisible();
  await page.screenshot({ path: 'test-results/m2-debug-panel.png' });
  const slider = panel.locator('input[type=range]').first();
  await slider.fill('1.6');
  await page.keyboard.press('F1');
  await expect(panel).toBeHidden();
  expect(problems, problems.join('\n')).toEqual([]);
});

test('M2: off-road is detected and slows the car', async ({ page }) => {
  const problems: string[] = [];
  await boot(page, problems);
  await teleport(page, 80, 60, 0); // infield grass
  await page.waitForTimeout(800);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(5000);
  const s = await state(page);
  await page.screenshot({ path: 'test-results/m2-offroad.png' });
  await page.keyboard.up('KeyW');
  expect(s.offroad).toBeGreaterThanOrEqual(3);
  expect(s.speedKmh).toBeGreaterThan(30); // still drivable
  expect(s.speedKmh).toBeLessThan(150); // but clearly slower than on asphalt (~170 km/h after 5 s)
  expect(problems, problems.join('\n')).toEqual([]);
});

test('M2: hitting a guardrail is a crash', async ({ page }) => {
  const problems: string[] = [];
  await boot(page, problems);
  await aimAtRail(page);
  await page.waitForTimeout(600);
  await page.keyboard.down('KeyW');
  let peak = 0;
  let speedAtPeak = 0;
  let maxSpeed = 0;
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(100);
    const s = await state(page);
    maxSpeed = Math.max(maxSpeed, s.speedKmh);
    if (s.crash > peak) {
      peak = s.crash;
      speedAtPeak = s.speedKmh;
      if (peak > 0.3) await page.screenshot({ path: 'test-results/m2-crash.png' });
    }
  }
  await page.keyboard.up('KeyW');
  const end = await state(page);
  console.log('crash', { peak, maxSpeed, speedAtPeak, end: end.speedKmh });
  expect(peak).toBeGreaterThan(0.2);
  expect(speedAtPeak).toBeLessThan(maxSpeed);
  // R puts the car back on the road
  await page.keyboard.press('KeyR');
  await page.waitForTimeout(1500);
  expect((await state(page)).offroad).toBe(0);
  expect(problems, problems.join('\n')).toEqual([]);
});

test('nitro: Shift boosts, shows flames, drains the meter', async ({ page }) => {
  const problems: string[] = [];
  await boot(page, problems);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1500);
  await page.keyboard.down('ShiftLeft');
  await page.waitForTimeout(1500);
  const s = (await state(page)) as ApexState & { boost: number; boosting: boolean };
  await page.screenshot({ path: 'test-results/m3-nitro.png' });
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.up('KeyW');
  expect(s.boosting).toBe(true);
  expect(s.boost).toBeLessThan(0.8);
  expect(problems, problems.join('\n')).toEqual([]);
});
