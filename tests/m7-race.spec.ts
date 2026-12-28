import { test, expect, type Page, type Browser } from '@playwright/test';

// A full 2-client race against the local server: lobby → countdown → 1 lap (server-validated gates) →
// live positions → finish → results on both → host "Race again" → grid + countdown → "Back to lobby" → room view.
// Cars are moved along the circuit with the toRoad test helper (both clients stream real states; the server
// counts the laps from them), which keeps the test deterministic.

type Room = {
  code: string; phase: string; laps: number;
  players: { id: string; name: string; host: boolean; race: { lap: number; cp: number; position: number; finished: boolean; totalMs: number | null } | null }[];
  results: { id: string; position: number; totalMs: number | null }[] | null;
};
type Apex = {
  ready: boolean;
  net: () => { you: string; room: Room; countdown: string };
  toRoad: (road: number, t: number) => void;
  state: () => { pos: number[] };
};

async function player(browser: Browser, name: string) {
  const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
  const page = await ctx.newPage();
  const problems: string[] = [];
  page.on('console', (m) => {
    const t = m.text();
    if ((m.type() === 'error' || m.type() === 'warning') && !/WebSocket|ERR_CONNECTION|net::|404/.test(t)) problems.push(`${name} ${m.type()}: ${t}`);
  });
  page.on('pageerror', (e) => problems.push(`${name} pageerror: ${e.message}`));
  await page.addInitScript((n) => {
    localStorage.setItem('apex-drive-3d.settings.v2', JSON.stringify({ quality: 'low', shadows: 'off', resolutionScale: 0.6 }));
    localStorage.setItem('apex-drive-3d.nickname', n);
  }, name);
  await page.goto('/?mptest');
  await page.waitForFunction(() => !!(window as unknown as { __apexMp?: unknown }).__apexMp);
  return { ctx, page, problems, name };
}

async function join(page: Page, name: string, car: string, code: string | null): Promise<string> {
  return page.evaluate(async ({ name, car, code }) => {
    type Mp = { NetClient: any; startMultiplayer: (c: unknown, car: string, paint: undefined) => void };
    const mp = (window as unknown as { __apexMp: Mp }).__apexMp;
    const c = code ?? (await mp.NetClient.createRoom());
    const client = new mp.NetClient(c);
    await client.connect({ name, car, paint: null });
    (window as unknown as { __client: unknown }).__client = client;
    let started = false;
    client.on('room', (r: { phase: string }) => {
      if (!started && r.phase !== 'lobby') {
        started = true;
        mp.startMultiplayer(client, car, undefined);
      }
    });
    client.setReady(true);
    return c as string;
  }, { name, car, code });
}

const room = (page: Page) => page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.net().room);
const ready = (page: Page) => page.waitForFunction(() => (window as unknown as { __apex?: Apex }).__apex?.ready === true, null, { timeout: 90_000 });
const phase = (page: Page, ph: string, timeout = 30_000) =>
  page.waitForFunction((ph) => (window as unknown as { __apex?: Apex }).__apex?.net?.()?.room.phase === ph, ph, { timeout });

/** "drive" one lap: step the car along the circuit from just behind the line, through every gate, over the line */
function driveLap(page: Page, seconds: number) {
  return page.evaluate(async (seconds) => {
    const apex = (window as unknown as { __apex: Apex }).__apex;
    const steps = Math.round(seconds * 12);
    for (let i = 0; i <= steps; i++) {
      const t = (0.995 + (1.02 * i) / steps) % 1; // from 0.5 % behind the line to 2 % past it on the next lap
      apex.toRoad(0, t);
      await new Promise((r) => setTimeout(r, 1000 / 12));
    }
  }, seconds);
}

test('M7: 2-client race — countdown, server-validated lap, positions, finish, results, race again, back to lobby', async ({ browser }) => {
  test.setTimeout(300_000);
  const A = await player(browser, 'Alice');
  const B = await player(browser, 'Bob');
  try {
    const code = await join(A.page, 'Alice', 'sports', null);
    await join(B.page, 'Bob', 'muscle', code);
    await A.page.waitForFunction(() => (window as any).__client.room.players.length === 2 && (window as any).__client.room.players.every((p: { ready: boolean }) => p.ready));
    await A.page.evaluate(() => (window as any).__client.setLaps(1));
    await A.page.waitForFunction(() => (window as any).__client.room.laps === 1);
    await A.page.evaluate(() => (window as any).__client.start());
    await Promise.all([ready(A.page), ready(B.page)]);
    // countdown waits for both games to load, then 3-2-1-GO
    await expect(A.page.getByTestId('countdown')).toHaveText(/^[123]$/, { timeout: 30_000 });
    await expect(A.page.locator('.race-target')).toContainText('START');
    await A.page.screenshot({ path: 'test-shots/m7-countdown.png' });
    await Promise.all([phase(A.page, 'racing'), phase(B.page, 'racing')]);

    // both drive a lap (> the 20 s minimum); Alice slightly faster
    const lapA = driveLap(A.page, 24);
    await A.page.waitForTimeout(1500);
    const lapB = driveLap(B.page, 25);
    await A.page.waitForTimeout(9000);
    // mid-race: live positions from the server, shown on the race board
    const mid = await room(A.page);
    const posOf = (r: Room, name: string) => r.players.find((p) => p.name === name)!.race!.position;
    expect(posOf(mid, 'Alice')).toBe(1);
    expect(posOf(mid, 'Bob')).toBe(2);
    expect(mid.players.find((p) => p.name === 'Alice')!.race!.cp).toBeGreaterThan(2);
    await expect(A.page.locator('.rb')).toBeVisible();
    await expect(A.page.locator('.race-target')).toContainText('GATE');
    await expect(B.page.locator('.race-target')).toContainText('GATE');
    await expect(B.page.locator('.map circle[stroke="#49ffdf"]')).toBeVisible();
    await B.page.screenshot({ path: 'test-shots/m7-racing-bob.png' });
    await Promise.all([lapA, lapB]);

    // finish: both get the results with the server's order and times
    await Promise.all([phase(A.page, 'results'), phase(B.page, 'results')]);
    const res = (await room(B.page)).results!;
    expect(res.map((r) => r.position)).toEqual([1, 2]);
    const ids = Object.fromEntries((await room(A.page)).players.map((p) => [p.name, p.id]));
    expect(res[0].id).toBe(ids.Alice);
    expect(res[0].totalMs!).toBeGreaterThan(20_000);
    expect(res[1].totalMs!).toBeGreaterThan(res[0].totalMs!);
    await expect(A.page.locator('.rs')).toBeVisible();
    await expect(B.page.locator('.rs')).toBeVisible();
    await expect(A.page.locator('.race-target')).toBeHidden();
    await A.page.screenshot({ path: 'test-shots/m7-results-host.png' });
    await B.page.screenshot({ path: 'test-shots/m7-results-guest.png' });

    // host: Race again -> both back on the grid with a fresh countdown
    await A.page.locator('.rs').getByRole('button', { name: /race again/i }).click();
    await Promise.all([phase(A.page, 'countdown'), phase(B.page, 'countdown')]);
    await expect(A.page.locator('.rs')).toHaveCount(0);
    await expect(B.page.locator('.rs')).toHaveCount(0);
    await expect(B.page.locator('.race-target')).toContainText('START');
    const again = await room(A.page);
    expect(again.players.every((p) => p.race?.lap === 0 && !p.race.finished)).toBe(true);
    await Promise.all([phase(A.page, 'racing'), phase(B.page, 'racing')]);

    // Back to lobby: needs results; finish this race quickly by both driving a lap again
    await Promise.all([driveLap(A.page, 22), (async () => { await B.page.waitForTimeout(800); await driveLap(B.page, 22); })()]);
    await Promise.all([phase(A.page, 'results'), phase(B.page, 'results')]);
    await A.page.locator('.rs').getByRole('button', { name: /lobby/i }).click();
    // both pages reload into the lobby's room view, same room, still 2 players
    for (const p of [A.page, B.page]) {
      await p.waitForURL(/room=/, { timeout: 30_000 });
      await expect(p.locator('.lb')).toBeVisible({ timeout: 30_000 });
      await expect(p.locator('.lb')).toContainText(code, { timeout: 30_000 });
    }
    await A.page.screenshot({ path: 'test-shots/m7-back-to-lobby.png' });
    const problems = [...A.problems, ...B.problems];
    expect(problems, problems.join('\n')).toEqual([]);
  } finally {
    await A.ctx.close().catch(() => {});
    await B.ctx.close().catch(() => {});
  }
});
