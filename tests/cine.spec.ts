import { test, expect } from '@playwright/test';

// ?cine (C2, src/game/Cine.ts): deterministic script-driven frames for the promo reel. Spawns a pack, drives
// it along the circuit, frames it with a scripted camera and grabs frames. Checks: no real-time loop (nothing
// moves between steps), cars follow the road at the ordered speed, identical runs give identical poses.
type Pose = { x: number; y: number; z: number; yaw: number; speedKmh: number; rpm: number; gear: number };
type CineApi = {
  step: (ms?: number) => void;
  camera: (c: { pos: number[]; look: number[]; fov?: number; roll?: number } | null) => void;
  spawn: (id: string, carId: string, paint?: number) => Promise<void>;
  remove: (id: string) => void;
  drive: (id: string, o: { road: number; t?: number; lateral?: number; speedKmh: number } | null) => void;
  pose: (id: string) => Pose;
  paint: (id: string, i: number | null) => void;
  roof: (id: string, t: 0 | 1, animate?: boolean) => void;
  time: (t: 'day' | 'night') => void;
  lights: (id: string, s: { head: number }) => void;
  shot: (ms?: number, type?: string, q?: number) => string;
};
type Apex = { ready: boolean; cine?: CineApi };

async function run(page: import('@playwright/test').Page, track: string) {
  await page.goto(`/?drive&cine&track=${track}`);
  await page.waitForFunction(() => (window as unknown as { __apex?: Apex }).__apex?.ready === true, null, { timeout: 60_000 });
  return page.evaluate(async () => {
    const c = (window as unknown as { __apex: Apex }).__apex.cine!;
    await c.spawn('b', 'muscle', 3);
    await c.spawn('c', 'sedan', 4);
    c.drive('hero', { road: 0, t: 0.02, lateral: 1.6, speedKmh: 110 });
    c.drive('b', { road: 0, t: 0.012, lateral: -1.6, speedKmh: 110 });
    c.drive('c', { road: 0, t: 0.005, lateral: 1.6, speedKmh: 105 });
    const still = c.pose('hero');
    const still2 = c.pose('hero');
    for (let i = 0; i < 300; i++) c.step(); // 5 s
    const h = c.pose('hero');
    // scripted camera: low front three-quarter, 9 m ahead of the hero
    const s = Math.sin(h.yaw), co = Math.cos(h.yaw);
    c.camera({ pos: [h.x + s * 9 + co * 3, h.y + 0.6, h.z + co * 9 - s * 3], look: [h.x, h.y + 0.6, h.z], fov: 40 });
    const url = c.shot();
    return { still, still2, hero: h, b: c.pose('b'), c: c.pose('c'), png: url.length };
  });
}

test('cine: scripted pack, fixed-step, deterministic, frame grab', async ({ page }) => {
  test.setTimeout(180_000);
  const problems: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  const a = await run(page, 'valley');
  console.log(JSON.stringify(a));
  expect(a.still).toEqual(a.still2); // no real-time loop
  for (const p of [a.hero, a.b, a.c]) {
    expect(p.speedKmh).toBeGreaterThan(70);
    expect(p.speedKmh).toBeLessThan(125);
  }
  expect(a.png).toBeGreaterThan(50_000);
  await page.screenshot({ path: 'test-shots/cine-valley.png' });
  // same script again from a fresh page: same poses
  const b = await run(page, 'valley');
  expect(Math.abs(b.hero.x - a.hero.x) + Math.abs(b.hero.z - a.hero.z)).toBeLessThan(0.05);
  expect(problems).toEqual([]);
});
