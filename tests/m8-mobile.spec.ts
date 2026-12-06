import { test, expect, devices, type Page } from '@playwright/test';

// Phone emulation (Chromium with Pixel 7 / iPhone 14 metrics, touch, DPR 2.6–3): first run picks Low,
// menu → car select → drive works by tapping, the game stays inside the Low budget, and the HUD / touch
// controls don't overlap in landscape or portrait.
type Apex = { ready: boolean; stats: () => { calls: number; triangles: number }; toRoad: (r: number, t: number) => void };

const PHONES = [
  { name: 'Pixel 7', d: devices['Pixel 7'] },
  { name: 'iPhone 14', d: devices['iPhone 14'] },
];

async function overlaps(page: Page) {
  return page.evaluate(() => {
    const sel = ['.hud .lapbox', '.hud .map', '.hud .speedo', '.tc button'];
    const boxes: { n: string; r: DOMRect }[] = [];
    for (const s of sel) {
      document.querySelectorAll(s).forEach((e, i) => {
        const r = (e as HTMLElement).getBoundingClientRect();
        const st = getComputedStyle(e as HTMLElement);
        if (r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none') boxes.push({ n: `${s}#${i}`, r });
      });
    }
    const out: string[] = [];
    for (let i = 0; i < boxes.length; i++) {
      const a = boxes[i].r;
      if (a.right > innerWidth + 1 || a.bottom > innerHeight + 1 || a.left < -1 || a.top < -1) out.push(`${boxes[i].n} off-screen`);
      for (let j = i + 1; j < boxes.length; j++) {
        const b = boxes[j].r;
        const ix = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const iy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ix > 2 && iy > 2) out.push(`${boxes[i].n} overlaps ${boxes[j].n}`);
      }
    }
    return out;
  });
}

for (const { name, d } of PHONES) {
  test(`M8 mobile ${name}: auto Low, tap through menus, drive, budget, layout`, async ({ browser }) => {
    test.setTimeout(180_000);
    const { width, height } = d.viewport;
    const ctx = await browser.newContext({
      userAgent: d.userAgent, deviceScaleFactor: d.deviceScaleFactor, isMobile: true, hasTouch: true,
      viewport: { width: height, height: width }, // landscape
    });
    // real fullscreen (the first tap asks for it) would block the viewport resizes below; record the request instead
    await ctx.addInitScript(() => {
      const w = window as unknown as { __fullscreenCalls: number };
      w.__fullscreenCalls = 0;
      Element.prototype.requestFullscreen = function () { w.__fullscreenCalls++; return Promise.resolve(); };
    });
    const page = await ctx.newPage();
    const problems: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
    page.on('pageerror', (e) => problems.push(e.message));
    try {
      await page.goto('/');
      await page.getByTestId('mm-free').tap();
      const cs = page.locator('.cs');
      await expect(cs).toBeVisible();
      await expect(cs).toHaveAttribute('data-loaded', /.+/, { timeout: 30_000 });
      await page.screenshot({ path: `test-shots/m8-${name.replace(' ', '')}-carselect.png` });
      await page.getByRole('button', { name: 'Drive', exact: true }).tap();
      await page.waitForFunction(() => (window as unknown as { __apex?: Apex }).__apex?.ready === true, null, { timeout: 90_000 });
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('apex-drive-3d.settings.v2') ?? '{}'));
      expect(saved.quality, 'first run on a phone picks Low').toBe('low');
      await expect(page.locator('.tc.on')).toBeVisible();
      await page.waitForTimeout(1200);
      // budget: worst of a few spots
      let worst = { calls: 0, tris: 0 };
      for (const t of [0, 0.3, 0.9]) {
        await page.evaluate((t) => (window as unknown as { __apex: Apex }).__apex.toRoad(0, t), t);
        await page.waitForTimeout(600);
        const s = await page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.stats());
        worst = { calls: Math.max(worst.calls, s.calls), tris: Math.max(worst.tris, s.triangles) };
      }
      console.log(name, 'low budget', JSON.stringify(worst));
      expect(worst.calls).toBeLessThanOrEqual(120);
      expect(worst.tris).toBeLessThanOrEqual(200_000);
      // phones render sharp (Low phone cap 1.75 at 100%) but never above the cap; adaptive resolution may lower it
      const px = await page.evaluate(() => { const c = document.querySelector('canvas')!; return c.width / c.clientWidth; });
      expect(px).toBeLessThanOrEqual(1.76);
      expect(px).toBeGreaterThan(0.9);
      await page.screenshot({ path: `test-shots/m8-${name.replace(' ', '')}-landscape.png` });
      expect(await overlaps(page), 'landscape layout').toEqual([]);
      // portrait: the game asks to turn the phone (a dedicated landscape layout, brief §5)
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(800);
      await expect(page.locator('.tc .rotate')).toBeVisible();
      // with auto-rotate off the phone never turns: the button asks for fullscreen + a landscape lock
      await page.evaluate(() => {
        const w = window as unknown as { __lockCalls: string[] };
        w.__lockCalls = [];
        Object.defineProperty(screen.orientation, 'lock', {
          configurable: true,
          value: (o: string) => { w.__lockCalls.push(o); return Promise.resolve(); },
        });
      });
      await page.locator('.tc .rotate button.land').tap();
      await expect.poll(() => page.evaluate(() => (window as unknown as { __lockCalls: string[] }).__lockCalls)).toEqual(['landscape']);
      expect(await page.evaluate(() => (window as unknown as { __fullscreenCalls: number }).__fullscreenCalls)).toBeGreaterThan(0);
      await page.screenshot({ path: `test-shots/m8-${name.replace(' ', '')}-portrait.png` });
      // and back to landscape: game continues, layout intact
      await page.setViewportSize({ width: height, height: width });
      await page.waitForTimeout(800);
      await expect(page.locator('.tc .rotate')).toBeHidden();
      expect(await overlaps(page), 'landscape layout after rotating back').toEqual([]);
      // pause menu on a phone (no Esc key): from any tab, the header's Back button returns to the game
      await page.getByRole('button', { name: 'Pause' }).tap();
      await expect(page.getByTestId('pm-close')).toBeVisible();
      await page.locator('.pm nav button', { hasText: 'Graphics' }).tap();
      await page.screenshot({ path: `test-shots/m8-${name.replace(' ', '')}-pause.png` });
      // frame-rate cap: phones default to an even 60; picking 30 really renders at ~30
      const cap = await page.evaluate(() => JSON.parse(localStorage.getItem('apex-drive-3d.settings.v2') ?? '{}').frameCap);
      expect(cap ?? 60, 'phones default to a 60 fps cap').toBe(60);
      await page.getByTestId('pm-framecap').getByRole('button', { name: '30' }).tap();
      await page.getByTestId('pm-close').tap();
      await expect(page.locator('.pm')).toBeHidden();
      const frames = () => page.evaluate(() => (window as unknown as { __apex: { frames: () => number } }).__apex.frames());
      const f0 = await frames();
      await page.waitForTimeout(2000);
      const fps30 = ((await frames()) - f0) / 2;
      console.log(name, 'fps with 30 cap', fps30);
      expect(fps30).toBeGreaterThan(22);
      expect(fps30).toBeLessThan(36);
      expect(problems, problems.join('\n')).toEqual([]);
    } finally {
      await ctx.close();
    }
  });
}
