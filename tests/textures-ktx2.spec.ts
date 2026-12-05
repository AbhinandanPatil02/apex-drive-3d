import { test, expect } from '@playwright/test';

const shot = (n: string) => `${process.env.SHOT_DIR ?? 'test-shots'}/${n}`;
type S = { ktx2: number; fallback: number; failed: number };

for (const mode of ['ktx2', 'jpg'] as const) {
  test(`textures load as ${mode}, render, console clean`, async ({ page }) => {
    const problems: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
    page.on('pageerror', (e) => problems.push(e.message));
    await page.goto(`/dev/textures.html${mode === 'jpg' ? '?ktx2=0' : ''}`);
    await page.waitForFunction(() => {
      const s = (window as unknown as { __tex?: { stats: () => S } }).__tex?.stats();
      return !!s && s.ktx2 + s.fallback + s.failed >= 9;
    }, null, { timeout: 30_000 });
    await page.waitForTimeout(500);
    const s = await page.evaluate(() => (window as unknown as { __tex: { stats: () => S } }).__tex.stats());
    expect(s.failed).toBe(0);
    if (mode === 'ktx2') expect(s).toMatchObject({ ktx2: 9, fallback: 0 });
    else expect(s).toMatchObject({ ktx2: 0, fallback: 9 });
    await page.screenshot({ path: shot(`textures-${mode}.png`) });
    expect(problems, problems.join('\n')).toEqual([]);
  });
}
