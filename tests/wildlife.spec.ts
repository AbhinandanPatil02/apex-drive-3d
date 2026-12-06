import { test, expect } from '@playwright/test';

// Sky life: birds and aircraft on every map (C2, src/game/Wildlife.ts). Positions are a pure function of the
// clock; the screenshots pin aircraft in front of the camera via the test hook window.__wildlife.pin.
type Apex = {
  ready: boolean;
  state: () => { pos: number[]; camPos: number[] };
  stats: () => { calls: number; triangles: number };
  teleport: (x: number, z: number, yaw: number) => void;
  setTime: (t: 'day' | 'night') => void;
  wildlife: () => { birds: number; flying: number; planes: { kind: number; x: number; y: number; z: number }[] } | null;
};
type W = { pin: (i: number, x: number | null, y?: number, z?: number, yaw?: number) => void };

for (const map of ['beach', 'city', 'valley'] as const) {
  test(`Wildlife on ${map}: birds + aircraft, day + night, clean console`, async ({ page }) => {
    test.setTimeout(120_000);
    const problems: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`); });
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    await page.goto(`/?drive&track=${map}`);
    await page.waitForFunction(() => (window as unknown as { __apex?: Apex }).__apex?.ready === true, null, { timeout: 60_000 });
    await page.waitForTimeout(1500);
    const w0 = await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.wildlife());
    console.log(map, JSON.stringify(w0));
    expect(w0!.planes.length).toBe(2);
    expect(w0!.planes.every((p) => p.y > 50)).toBe(true);
    // a bird flock near the start on every map within view distance, aircraft moving
    expect(w0!.birds).toBeGreaterThan(5);
    await page.waitForTimeout(2000);
    const w1 = await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.wildlife());
    expect(Math.hypot(w1!.planes[0].x - w0!.planes[0].x, w1!.planes[0].z - w0!.planes[0].z)).toBeGreaterThan(100);
    await page.screenshot({ path: `test-shots/wildlife-${map}.png` });

    // pin both aircraft ahead of the car (camera behind it) for a close look
    const s = await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.state());
    const dl = Math.hypot(s.pos[0] - s.camPos[0], s.pos[2] - s.camPos[2]) || 1;
    const fx = (s.pos[0] - s.camPos[0]) / dl, fz = (s.pos[2] - s.camPos[2]) / dl;
    const yaw = Math.atan2(fx, fz);
    await page.evaluate(([x, z, x2, z2, yaw, s0y]) => {
      const w = (window as unknown as { __wildlife: W }).__wildlife;
      w.pin(0, x, s0y + 32, z, yaw + 1.3);
      w.pin(1, x2, s0y + 16, z2, yaw - 1.5);
    }, [s.pos[0] + fx * 300 + fz * 40, s.pos[2] + fz * 300 - fx * 40, s.pos[0] + fx * 110 - fz * 25, s.pos[2] + fz * 110 + fx * 25, yaw, s.pos[1]]);
    await page.waitForTimeout(600);
    await page.screenshot({ path: `test-shots/wildlife-${map}-aircraft.png` });
    if (map === 'beach') {
      // close look at the gulls standing near the waterline
      await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.teleport(292, 20, 0));
      await page.waitForTimeout(1500);
      await page.screenshot({ path: 'test-shots/wildlife-beach-gulls.png' });
    }
    await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.setTime('night'));
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `test-shots/wildlife-${map}-night.png` });
    const wn = await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.wildlife());
    expect(wn!.flying).toBeLessThan(20); // most birds roost at night (position independent: the car may have moved)
    expect(problems).toEqual([]);
  });
}
