import { test, expect } from '@playwright/test';
import type { Scene, InstancedMesh, MeshBasicMaterial, Mesh, PlaneGeometry } from 'three';
import variants from '../shared/routeGates.json' with { type: 'json' };
import { ROUTES } from '../shared/protocol.ts';
import { ROUTE_NAMES, TRACK_IDS, worldData } from '../src/config/tracks.ts';
import { TrackLayout } from '../src/game/trackLayout.ts';
import { circuitGates } from '../src/racing/trackCheckpoints.ts';

type Apex = {
  scene(): Scene;
  state(): { lap: { gates: number }; pos: number[] };
  toRoad(road: number, t: number): void;
  teleport(x: number, z: number, yaw: number): void;
  setTime(time: 'day' | 'night'): void;
};

test('turn and checkpoint cues grow on approach and stay separated on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto('/?trial&track=valley&route=2&touch=1');
  await expect(page.locator('.hud .route')).toBeVisible({ timeout: 60000 });
  for (const g of variants.valley[0].slice(0, 2)) {
    for (const d of [-2, 2]) {
      await page.evaluate(({ g, d }) => {
        const api = (window as unknown as { __apex: Apex }).__apex;
        api.teleport(g.x + d * g.dx, g.z + d * g.dz, Math.atan2(g.dx, g.dz));
      }, { g, d });
      await page.waitForTimeout(200);
    }
  }
  await expect(page.locator('.hud .route')).toContainText('GATE 2');
  let previous = { turn: 0, gate: 0 };
  for (const t of [.104, .13, .154]) {
    await page.evaluate(t => (window as unknown as { __apex: Apex }).__apex.toRoad(0, t), t);
    await page.waitForTimeout(650);
    // Measure projected bounds in pixels using the actual game camera.
    const bounds = await page.evaluate(() => {
      const scene = (window as unknown as { __apex: Apex }).__apex.scene();
      return new Promise<{ turn: number; gate: number; gap: number }>(resolve => {
        const original = scene.onBeforeRender;
        scene.onBeforeRender = (_renderer, _scene, camera) => {
          scene.onBeforeRender = original;
          function rect(mesh: Mesh<PlaneGeometry>, index?: number) {
            const matrix = mesh.matrixWorld.clone();
            if (index !== undefined) {
              const instance = mesh.matrix.clone();
              (mesh as InstancedMesh<PlaneGeometry>).getMatrixAt(index, instance);
              matrix.multiply(instance);
            }
            const { width, height } = mesh.geometry.parameters;
            const corners = [-1, 1].flatMap(x => [-1, 1].map(y =>
              mesh.position.clone().set(x * width / 2, y * height / 2, 0).applyMatrix4(matrix).project(camera)));
            const xs = corners.map(p => p.x * innerWidth / 2), ys = corners.map(p => p.y * innerHeight / 2);
            return { l: Math.min(...xs), r: Math.max(...xs), b: Math.min(...ys), t: Math.max(...ys) };
          }
          // Follow the same sign through the bend, not whichever is closest.
          const a = rect(scene.getObjectByName('TurnChevrons') as Mesh<PlaneGeometry>, 12);
          const b = rect(scene.getObjectByName('CheckpointLabel') as Mesh<PlaneGeometry>);
          resolve({ turn: a.t - a.b, gate: b.r - b.l, gap: Math.max(a.l - b.r, b.l - a.r, b.b - a.t) });
        };
      });
    });
    expect(bounds.turn).toBeGreaterThan(previous.turn);
    expect(bounds.gate).toBeGreaterThan(previous.gate);
    expect(bounds.gap).toBeGreaterThan(0);
    console.log('Chevron height, checkpoint width and clearance in pixels', bounds);
    previous = bounds;
  }
});

test('repeat selections cycle each route, including on a small phone', async ({ page }) => {
  await page.setViewportSize({ width: 740, height: 360 });
  await page.goto('/');
  await page.getByTestId('mm-free').click();
  const preview = page.locator('.cs .preview');
  await expect(preview).toBeInViewport();
  for (const id of TRACK_IDS) {
    const button = page.locator(`[data-track=${id}]`);
    if (id !== 'valley') await button.click();
    const outlines = new Set();
    for (const route of ROUTES) {
      await expect(preview).toContainText(ROUTE_NAMES[id][route]);
      outlines.add(await preview.locator('path').getAttribute('d'));
      await button.click();
    }
    expect(outlines.size).toBe(ROUTES.length);
    await expect(preview).toContainText(ROUTE_NAMES[id][0]);
  }
  await page.screenshot({ path: 'test-shots/routes-phone.png' });
});

for (const id of TRACK_IDS) {
  test(`${id} loads the selected course and lights the guards at night`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.setViewportSize({ width: 1200, height: 720 });
    await page.goto('/');
    await page.getByTestId('mm-trial').click();
    const button = page.locator(`[data-track=${id}]`);
    if (id !== 'valley') await button.click();
    await button.click();
    await expect(page.locator('.preview')).toContainText(ROUTE_NAMES[id][1]);
    await page.screenshot({ path: `test-shots/route-${id}.png` });
    await page.getByRole('button', { name: 'Start trial' }).click();
    await expect(page.locator('.hud .route')).toBeVisible({ timeout: 60000 });
    const layout = new TrackLayout(worldData(id, 1));
    const t = id === 'city' ? 145 / layout.circuit.length : id === 'valley' ? .131 : .148;
    const info = await page.evaluate(t => {
      const api = (window as unknown as { __apex: Apex }).__apex;
      api.toRoad(0, t);
      const mesh = api.scene().getObjectByName('TurnLights') as InstancedMesh;
      return { bars: mesh.count, day: (mesh.material as MeshBasicMaterial).color.r, ...api.state() };
    }, t);
    expect(info.bars).toBeGreaterThan(10);
    expect(info.lap.gates).toBe(circuitGates(layout).length);
    const point = layout.circuit.samples[layout.circuit.sampleAtT(t)];
    expect(Math.hypot(info.pos[0] - point.x, info.pos[2] - point.z)).toBeLessThan(0.1);
    await page.waitForTimeout(1300);
    const arrow = await page.evaluate(() => {
      const api = (window as unknown as { __apex: Apex }).__apex;
      const marker = api.scene().getObjectByName('TurnChevrons') as InstancedMesh;
      const m = marker.matrix.clone();
      marker.getMatrixAt(0, m);
      return { visible: marker.visible, count: marker.count, left: m.elements[5] < 0 };
    });
    expect(arrow.visible).toBe(true);
    expect(arrow.left).toBe(id !== 'beach');
    expect(arrow.count).toBeGreaterThan(8);
    await page.screenshot({ path: `test-shots/turn-${id}-day.png` });
    const night = await page.evaluate(() => {
      const api = (window as unknown as { __apex: Apex }).__apex;
      api.setTime('night');
      const mesh = api.scene().getObjectByName('TurnLights') as InstancedMesh;
      return (mesh.material as MeshBasicMaterial).color.r;
    });
    expect(night).toBeGreaterThan(info.day);
    await page.waitForTimeout(1000);
    await page.screenshot({ path: `test-shots/turn-${id}-night.png` });
    expect(errors).toEqual([]);
  });
}
