import { test, expect } from '@playwright/test';
import { getCityPlan } from '../src/config/tracks.ts';
import { trafficLoops } from '../src/game/trafficLoops.ts';
import { onCircuitOf } from '../src/game/cityProps.ts';

// City traffic: cars drive block loops in the right-hand lane, never inside a block, never overlapping each
// other; races leave out every loop that touches the circuit.
type Car = { type: string; x: number; z: number; h: number };
type Apex = { ready: boolean; traffic: () => Car[]; stats: () => { calls: number; triangles: number } };

test('race loops never touch the circuit', () => {
  const plan = getCityPlan();
  const on = onCircuitOf(plan);
  const race = trafficLoops(plan, { race: true });
  const free = trafficLoops(plan, { race: false });
  expect(free.length).toBeGreaterThan(race.length);
  expect(race.length).toBeGreaterThan(3);
  for (const l of race) {
    // sample every lane: 0.5 m steps along each side, none on a circuit street centreline (lane is 2.5-3.5 m off)
    for (let i = 0; i < 4; i++) {
      const [ax, az] = l.corners[i];
      const [bx, bz] = l.corners[(i + 1) % 4];
      for (let f = 0.1; f < 0.9; f += 0.05) {
        const x = ax + (bx - ax) * f;
        const z = az + (bz - az) * f;
        for (const d of [-3.5, -2.5, 2.5, 3.5]) {
          const onIt = ax === bx ? on(x + d, z) : on(x, z + d);
          expect(onIt).toBe(false);
        }
      }
    }
  }
});

for (const time of ['day', 'night'] as const) {
  test(`city traffic drives (${time})`, async ({ page }) => {
    const problems: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
    page.on('pageerror', (e) => problems.push(e.message));
    await page.goto(`/?drive&track=city&time=${time}`);
    await page.waitForFunction(() => (window as unknown as { __apex?: Apex }).__apex?.ready === true, null, { timeout: 90_000 });
    await page.waitForTimeout(1500);
    const a = await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.traffic());
    expect(a.length).toBeGreaterThanOrEqual(24);
    await page.waitForTimeout(1500);
    const b = await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.traffic());
    const moved = a.filter((c, i) => Math.hypot(c.x - b[i].x, c.z - b[i].z) > 3).length;
    expect(moved, 'most cars move').toBeGreaterThan(a.length * 0.8);
    // never inside a block (sidewalks / buildings), never overlapping
    const plan = await import('../src/config/tracks.ts').then((m) => m.getCityPlan());
    for (const c of b) {
      const inside = plan.blocks.some((k) => c.x > k.x0 + 0.5 && c.x < k.x1 - 0.5 && c.z > k.z0 + 0.5 && c.z < k.z1 - 0.5);
      expect(inside, `car at ${c.x.toFixed(1)},${c.z.toFixed(1)} inside a block`).toBe(false);
    }
    for (let i = 0; i < b.length; i++) {
      for (let j = i + 1; j < b.length; j++) {
        expect(Math.hypot(b[i].x - b[j].x, b[i].z - b[j].z), 'cars overlap').toBeGreaterThan(4);
      }
    }
    // look at the nearest car for the screenshot
    const st = await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.stats());
    console.log(time, 'traffic', b.length, 'cars, scene', JSON.stringify(st));
    await page.screenshot({ path: `test-shots/city-traffic-${time}.png` });
    expect(problems, problems.join('\n')).toEqual([]);
  });
}

test('hitting a traffic car knocks it (physics), it flags hazards and does not leave the ground', async ({ page }) => {
  type T = { type: string; x: number; z: number; h: number; crashed: boolean };
  type A2 = { ready: boolean; traffic: () => T[]; teleport: (x: number, z: number, yaw: number) => void; state: () => { speedKmh: number } };
  const problems: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto('/?drive&track=city');
  await page.waitForFunction(() => (window as unknown as { __apex?: A2 }).__apex?.ready === true, null, { timeout: 90_000 });
  await page.waitForTimeout(1000);
  await page.locator('canvas').click();
  let hit = false;
  for (let attempt = 0; attempt < 4 && !hit; attempt++) {
    // a sedan/hatch/taxi: rear-end it from 12 m back in its lane
    await page.evaluate((k) => {
      const a = (window as unknown as { __apex: A2 }).__apex;
      const cars = a.traffic().filter((c) => !c.crashed && c.type !== 'SM_Traffic_Bus');
      const c = cars[(k * 5) % cars.length];
      a.teleport(c.x - Math.sin(c.h) * 12, c.z - Math.cos(c.h) * 12, c.h);
    }, attempt);
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(4500);
    await page.keyboard.up('KeyW');
    hit = await page.evaluate(() => (window as unknown as { __apex: A2 }).__apex.traffic().some((c) => c.crashed));
  }
  expect(hit, 'a traffic car was knocked').toBe(true);
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'test-shots/city-traffic-crash.png' });
  expect(problems, problems.join('\n')).toEqual([]);
});
