import { test, expect, type Page, type Browser } from '@playwright/test';

// City map in multiplayer: host picks the map in the room, both games load Meridian City, and the server
// validates a lap with the city's checkpoint gates (shared/cityGates.json).
// Cars are moved along the circuit with the toRoad test helper (both clients stream real states; the server
// counts the laps from them), which keeps the test deterministic.

type Room = {
  code: string; phase: string; laps: number; track?: string;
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
    type Mp = { NetClient: any; startMultiplayer: (c: unknown, car: string, paint: undefined, time: string, track: string) => void };
    const mp = (window as unknown as { __apexMp: Mp }).__apexMp;
    const c = code ?? (await mp.NetClient.createRoom());
    const client = new mp.NetClient(c);
    await client.connect({ name, car, paint: null });
    (window as unknown as { __client: unknown }).__client = client;
    let started = false;
    client.on('room', (r: { phase: string; track?: string }) => {
      if (!started && r.phase !== 'lobby') {
        started = true;
        mp.startMultiplayer(client, car, undefined, 'day', r.track ?? 'valley');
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

for (const route of [0, 1]) test(`City race route ${route + 1}: both players load the host's course and complete a lap`, async ({ browser }) => {
  test.setTimeout(240_000);
  const A = await player(browser, 'Alice');
  const B = await player(browser, 'Bob');
  try {
    const code = await join(A.page, 'Alice', 'sports', null);
    await join(B.page, 'Bob', 'supercar', code);
    await A.page.waitForFunction(() => (window as any).__client.room.players.length === 2 && (window as any).__client.room.players.every((p: { ready: boolean }) => p.ready));
    // a guest can't change the map
    await B.page.evaluate(() => (window as any).__client.setTrack('city'));
    await B.page.waitForTimeout(500);
    expect(await A.page.evaluate(() => (window as any).__client.room.track)).toBe('valley');
    await A.page.evaluate(() => (window as any).__client.setTrack('city'));
    if (route) await A.page.evaluate(() => (window as any).__client.setTrack('city'));
    await A.page.evaluate(() => (window as any).__client.setLaps(1));
    await B.page.waitForFunction(route => {
      const room = (window as any).__client.room;
      return room.track === 'city' && room.route === route && room.laps === 1;
    }, route);
    await A.page.evaluate(() => (window as any).__client.start());
    await Promise.all([ready(A.page), ready(B.page)]);
    // both on the city grid (main avenue, x = 60)
    for (const p of [A.page, B.page]) {
      const s = await p.evaluate(() => (window as unknown as { __apex: Apex }).__apex.state());
      expect(Math.abs(s.pos[0] - 60)).toBeLessThan(6);
    }
    await Promise.all([phase(A.page, 'racing'), phase(B.page, 'racing')]);
    await A.page.screenshot({ path: 'test-shots/city-race-start.png' });
    const lapA = driveLap(A.page, 24);
    await A.page.waitForTimeout(1500);
    const lapB = driveLap(B.page, 25);
    await A.page.waitForTimeout(9000);
    const mid = await room(A.page);
    expect(mid.players.find((p) => p.name === 'Alice')!.race!.cp).toBeGreaterThan(2);
    await B.page.screenshot({ path: 'test-shots/city-race-bob.png' });
    await Promise.all([lapA, lapB]);
    await Promise.all([phase(A.page, 'results'), phase(B.page, 'results')]);
    const res = (await room(B.page)).results!;
    expect(res.map((r) => r.position)).toEqual([1, 2]);
    expect(res[0].totalMs!).toBeGreaterThan(20_000);
    expect(A.problems).toEqual([]);
    expect(B.problems).toEqual([]);
  } finally {
    await A.ctx.close();
    await B.ctx.close();
  }
});
