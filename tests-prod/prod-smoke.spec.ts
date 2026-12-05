import { test, expect, type Browser } from '@playwright/test';

const API = 'http://127.0.0.1:8788';

async function player(browser: Browser, name: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const problems: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(`${name}: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  await page.addInitScript(() => localStorage.setItem('apex-drive-3d.settings.v1', JSON.stringify({ quality: 'low', resolutionScale: 0.6, shadows: 'off' })));
  return { ctx, page, problems };
}

test('production build: menu -> lobby -> 2-player race start against the Worker cross-origin', async ({ browser, request }) => {
  // the server refuses browser calls from other sites
  const evil = await request.post(`${API}/api/rooms`, { headers: { Origin: 'https://evil.example' } });
  expect(evil.status()).toBe(403);
  const ok = await request.get(`${API}/health`, { headers: { Origin: 'http://127.0.0.1:4174' } });
  expect(ok.headers()['access-control-allow-origin']).toBe('http://127.0.0.1:4174');

  const A = await player(browser, 'A');
  const B = await player(browser, 'B');
  try {
    // A: main menu -> Multiplayer -> create a room
    await A.page.goto('/');
    await A.page.getByTestId('mm-multi').click();
    await A.page.locator('#lb-name').fill('Alice');
    await A.page.getByRole('button', { name: 'Create room' }).click();
    await expect(A.page.locator('[data-screen=lobby][data-view=room]')).toBeVisible({ timeout: 15_000 });
    const code = (await A.page.locator('.lb .bigcode').textContent())!.trim();
    expect(code).toMatch(/^[A-Z2-9]{6}$/);

    // B: opens the invite link
    await B.page.goto(`/?room=${code}`);
    await expect(B.page.locator('#lb-code')).toHaveValue(code);
    await B.page.locator('#lb-name').fill('Bob');
    await B.page.getByRole('button', { name: 'Join', exact: true }).click();
    await expect(B.page.locator('[data-screen=lobby][data-view=room]')).toBeVisible({ timeout: 15_000 });
    await B.page.getByRole('button', { name: 'Ready' }).click();
    await A.page.getByRole('button', { name: 'Start race' }).click();

    // both load into the game; countdown; each sees the other's car
    for (const p of [A.page, B.page]) {
      await expect(p.getByTestId('hud')).toBeVisible({ timeout: 90_000 });
      await expect(p.locator('canvas')).toHaveCount(1);
    }
    await expect(A.page.getByTestId('countdown')).toHaveText(/^(3|2|1|GO)$/, { timeout: 30_000 });
    await A.page.waitForTimeout(5000);
    await expect(A.page.locator('.racebd li')).toHaveCount(2);
    await expect(A.page.locator('[data-testid=map-dot]')).toHaveCount(1, { timeout: 10_000 });
    await expect(B.page.locator('[data-testid=map-dot]')).toHaveCount(1, { timeout: 10_000 });
    await A.page.screenshot({ path: 'test-shots/prod-smoke-alice.png' });
    const problems = [...A.problems, ...B.problems].filter((t) => !/favicon/.test(t));
    expect(problems, problems.join('\n')).toEqual([]);
  } finally {
    await A.ctx.close();
    await B.ctx.close();
  }
});
