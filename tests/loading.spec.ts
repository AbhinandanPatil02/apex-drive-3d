import { test, expect } from '@playwright/test';

const shot = (n: string) => `${process.env.SHOT_DIR ?? 'test-shots'}/${n}`;
type LD = {
  show: (l?: string) => boolean; set: (p: number, l?: string) => void; track: (a: number, b: number) => boolean;
  item: (u: string, end?: boolean) => void; done: () => Promise<boolean>; fail: (m: string) => void;
};

test('loading screen: progress, labels, LoadingManager tracking, fade out, error state', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto('/dev/loading.html');
  await page.waitForFunction(() => '__ld' in window);
  const scr = page.locator('[data-screen="loading"]');

  await page.evaluate(() => (window as unknown as { __ld: LD }).__ld.show('Loading car'));
  await expect(scr).toBeVisible();
  await expect(scr.locator('.label')).toHaveText('Loading car');
  await page.evaluate(() => (window as unknown as { __ld: LD }).__ld.set(0.4, 'Building track'));
  await expect(scr).toHaveAttribute('aria-valuenow', '40');
  await expect(scr.locator('.label')).toHaveText('Building track');
  await page.evaluate(() => (window as unknown as { __ld: LD }).__ld.set(0.2)); // never goes backwards
  await expect(scr).toHaveAttribute('aria-valuenow', '40');

  // a LoadingManager mapped into 0.5..0.9 of the bar: 1 of 2 items done -> 0.7
  await page.evaluate(() => {
    const l = (window as unknown as { __ld: LD }).__ld;
    l.track(0.5, 0.9);
    l.item('assets/models/cars/muscle.glb');
    l.item('assets/hdr/sky.hdr');
    l.item('assets/models/cars/muscle.glb', true);
  });
  await expect(scr).toHaveAttribute('aria-valuenow', '70');
  await expect(scr.locator('.label')).toHaveText('Loading muscle.glb');
  await page.screenshot({ path: shot('loading.png') });

  expect(await page.evaluate(() => (window as unknown as { __ld: LD }).__ld.done())).toBe(true);
  await expect(scr).toHaveCount(0);

  await page.evaluate(() => { const l = (window as unknown as { __ld: LD }).__ld; l.show(); l.fail('Could not reach the server'); });
  await expect(scr.locator('.label')).toHaveText('Could not reach the server');
  await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
  expect(problems, problems.join('\n')).toEqual([]);
});
