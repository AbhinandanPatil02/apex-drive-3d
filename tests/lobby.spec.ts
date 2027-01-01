import { test, expect, type Page } from '@playwright/test';

const shot = (n: string) => `${process.env.SHOT_DIR ?? 'test-shots'}/${n}`;
type Res = { code: string; phase: string; carId: string; paint: number | null; players: number } | null;

function watch(page: Page) {
  const problems: string[] = [];
  page.on('console', (m) => {
    // an unknown room code is looked up on purpose: the browser logs that expected 404
    if ((m.type() === 'error' || m.type() === 'warning') && !/status of 404/.test(m.text())) problems.push(m.text());
  });
  page.on('pageerror', (e) => problems.push(e.message));
  return problems;
}

test('lobby: validation, create, join by link, ready, laps, start resolves both; bad codes give clear errors', async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  const pa = watch(a);
  const pb = watch(b);

  await a.goto('/dev/lobby.html');
  await expect(a.locator('[data-screen=lobby][data-view=home]')).toBeVisible();
  // nickname validation
  await a.locator('#lb-name').fill('x');
  await a.getByRole('button', { name: 'Create room' }).click();
  await expect(a.locator('.lb .err')).toContainText('Nickname must be');
  // unknown code -> clear error
  await a.locator('#lb-name').fill('Alice');
  await a.locator('#lb-code').fill('zzzz22');
  await a.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(a.locator('.lb .err')).toContainText('No room with that code');
  await a.locator('#lb-code').fill('');

  // A creates a room
  await a.getByRole('button', { name: 'Create room' }).click();
  const roomA = a.locator('[data-screen=lobby][data-view=room]');
  await expect(roomA).toBeVisible({ timeout: 15_000 });
  const code = (await roomA.getAttribute('data-code'))!;
  expect(code).toMatch(/^[A-Z2-9]{6}$/);
  await expect(a.locator('.lb .bigcode')).toHaveText(code);
  await expect(a.getByRole('button', { name: 'Start race' })).toBeEnabled(); // solo start allowed

  // B opens the share link (code prefilled), picks a nickname and joins
  await b.goto(`/dev/lobby.html?room=${code}`);
  await expect(b.locator('#lb-code')).toHaveValue(code);
  await b.locator('#lb-name').fill('Bob');
  await b.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(b.locator('[data-screen=lobby][data-view=room]')).toBeVisible({ timeout: 15_000 });

  // both see two players; A is host, B is not ready -> Start disabled
  await expect(a.locator('.lb li')).toHaveCount(2);
  await expect(b.locator('.lb li')).toHaveCount(2);
  await expect(a.locator('.lb li', { hasText: 'Alice (you)' }).locator('.badge.host')).toBeVisible();
  await expect(a.locator('.lb li', { hasText: 'Bob' }).locator('.badge')).toHaveText('NOT READY');
  await expect(a.getByRole('button', { name: 'Start race' })).toBeDisabled();
  await expect(b.getByRole('button', { name: 'Start race' })).toBeHidden();

  // host sets 2 laps; B sees it (and cannot change it)
  await a.getByRole('button', { name: '2 laps' }).click();
  await expect(b.getByRole('button', { name: '2 laps' })).toHaveAttribute('aria-pressed', 'true');
  await expect(b.getByRole('button', { name: '2 laps' })).toBeDisabled();

  // Only the host can cycle a map. The selected layout survives a rejoin.
  await a.locator('[data-track=city]').click();
  await expect(b.locator('[data-track=city]')).toBeDisabled();
  await expect(b.getByText('Map · Downtown · Route 1')).toBeVisible();
  await a.locator('[data-track=city]').click();
  await expect(b.getByText('Map · East Loop · Route 2')).toBeVisible();

  // B gets ready -> A can start
  await b.getByRole('button', { name: 'Ready' }).click();
  await expect(a.locator('.lb li', { hasText: 'Bob' }).locator('.badge')).toHaveText('READY');
  await expect(a.getByRole('button', { name: 'Start race' })).toBeEnabled();
  await a.screenshot({ path: shot('lobby-room.png') });

  // B reloads with ?rejoin=1: straight back into the room, same slot (session token), still ready-able
  const bId = await b.locator('.lb li.me').getAttribute('data-player');
  await b.goto(`/dev/lobby.html?room=${code}&rejoin=1`);
  await expect(b.locator('[data-screen=lobby][data-view=room]')).toBeVisible({ timeout: 15_000 });
  await expect(b.locator('.lb li.me')).toHaveAttribute('data-player', bId!);
  await expect(b.getByText('Map · East Loop · Route 2')).toBeVisible();
  await expect(a.locator('.lb li')).toHaveCount(2);
  if (!(await b.getByRole('button', { name: 'Ready ✓' }).isVisible())) await b.getByRole('button', { name: 'Ready' }).click();
  await expect(a.getByRole('button', { name: 'Start race' })).toBeEnabled({ timeout: 10_000 });

  // a third player cannot join a race in progress
  await a.getByRole('button', { name: 'Start race' }).click();
  for (const p of [a, b]) await p.waitForFunction(() => document.body.dataset.done === '1', null, { timeout: 15_000 });
  const ra = await a.evaluate(() => (window as unknown as { __lobby: Res }).__lobby);
  const rb = await b.evaluate(() => (window as unknown as { __lobby: Res }).__lobby);
  expect(ra).toMatchObject({ code, phase: 'countdown', players: 2 });
  expect(rb).toMatchObject({ code, phase: 'countdown', players: 2 });
  await expect(a.locator('[data-screen=lobby]')).toHaveCount(0);

  const c = await (await browser.newContext()).newPage();
  await c.goto(`/dev/lobby.html?room=${code}`);
  await c.locator('#lb-name').fill('Carol');
  await c.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(c.locator('.lb .err')).toContainText('already running');

  expect([...pa, ...pb], [...pa, ...pb].join('\n')).toEqual([]);
});

test('lobby: phone landscape fits and Back resolves null', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  const p = await ctx.newPage();
  await p.goto('/dev/lobby.html');
  await expect(p.locator('[data-screen=lobby]')).toBeVisible();
  await p.screenshot({ path: shot('lobby-phone.png'), fullPage: true });
  await p.getByRole('button', { name: 'Back' }).click();
  await p.waitForFunction(() => document.body.dataset.done === '1');
  expect(await p.evaluate(() => (window as unknown as { __lobby: Res }).__lobby)).toBeNull();
  await ctx.close();
});
