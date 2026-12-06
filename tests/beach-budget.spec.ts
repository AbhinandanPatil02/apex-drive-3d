import { test, expect } from '@playwright/test';
import { PNG } from 'pngjs';

// Beach map: draw calls / triangles per quality preset at spots around the coastal circuit, day and night. Budgets are asserted; FPS is logged (headless GPU timing is indicative only).
type Apex = {
  ready: boolean;
  toRoad: (road: number, t: number) => void;
  stats: () => { calls: number; triangles: number };
  setQuality?: (q: string) => void;
};
const BUDGET = { low: { calls: 120, tris: 200_000 }, medium: { calls: 200, tris: 500_000 }, high: { calls: 300, tris: 800_000 } } as const;
const SPOTS = [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9];

for (const q of ['low', 'medium', 'high'] as const) {
  test(`Beach budget: ${q}`, async ({ page }) => {
    test.setTimeout(180_000);
    const problems: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
    page.on('pageerror', (e) => problems.push(e.message));
    await page.addInitScript((q) => localStorage.setItem('apex-drive-3d.settings.v2', JSON.stringify({ quality: q, ...(q === 'low' ? { resolutionScale: 0.75, shadows: 'off' } : { resolutionScale: 1, shadows: q }), showFps: true })), q);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`/?drive&car=sports&track=beach${q === 'low' ? '&time=night' : ''}`);
    await page.waitForFunction(() => (window as unknown as { __apex?: Apex }).__apex?.ready === true, null, { timeout: 90_000 });
    const rows: { t: number; calls: number; tris: number; fps: number }[] = [];
    for (const t of SPOTS) {
      await page.evaluate((t) => (window as unknown as { __apex: Apex }).__apex.toRoad(0, t), t);
      await page.waitForTimeout(700);
      const r = await page.evaluate(async () => {
        const apex = (window as unknown as { __apex: Apex }).__apex;
        let maxCalls = 0, maxTris = 0;
        const t0 = performance.now();
        let frames = 0;
        await new Promise<void>((res) => {
          const step = () => {
            const s = apex.stats();
            maxCalls = Math.max(maxCalls, s.calls);
            maxTris = Math.max(maxTris, s.triangles);
            frames++;
            if (performance.now() - t0 < 1000) requestAnimationFrame(step);
            else res();
          };
          requestAnimationFrame(step);
        });
        return { calls: maxCalls, tris: maxTris, fps: Math.round((frames * 1000) / (performance.now() - t0)) };
      });
      rows.push({ t, ...r });
    }
    await page.screenshot({ path: `test-shots/beach-${q}.png` });
    console.log('beach', q, JSON.stringify(rows));
    const worst = { calls: Math.max(...rows.map((r) => r.calls)), tris: Math.max(...rows.map((r) => r.tris)) };
    expect(worst.calls, `${q} draw calls`).toBeLessThanOrEqual(BUDGET[q].calls);
    expect(worst.tris, `${q} triangles`).toBeLessThanOrEqual(BUDGET[q].tris);
    // the post-processing chain (bloom / SMAA / AO) must actually show the scene, not a black frame
    const png = PNG.sync.read(await page.screenshot({ clip: { x: 400, y: 250, width: 1100, height: 500 } }));
    let sum = 0;
    for (let k = 0; k < png.data.length; k += 4) sum += png.data[k] + png.data[k + 1] + png.data[k + 2];
    const lum = sum / (png.data.length / 4) / 3;
    expect(lum, `${q} frame brightness`).toBeGreaterThan(q === 'low' ? 8 : 60); // low runs at night
    expect(problems, problems.join(' | ')).toEqual([]);
  });
}
