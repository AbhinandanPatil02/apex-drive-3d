import { test, expect, type Page, type Browser, type BrowserContext } from '@playwright/test';

// Needs the local multiplayer server (Playwright's webServer starts `npm run server`; Vite proxies /api).
// Three independent browser contexts = three players with separate storage, sockets and game worlds.

type Net = {
  you: string; status: string; rtt: number; countdown: string;
  room: { code: string; phase: string; players: { id: string; name: string; connected: boolean; host: boolean; slot: number }[] };
  remotes: Record<string, [number, number, number]>;
};
type Apex = { ready: boolean; state: () => { pos: number[]; speedKmh: number }; net: () => Net; dropNet: () => void };

async function player(browser: Browser, name: string) {
  const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
  const page = await ctx.newPage();
  const problems: string[] = [];
  page.on('console', (m) => {
    const t = m.text();
    if ((m.type() === 'error' || m.type() === 'warning') && !/WebSocket|ERR_CONNECTION|net::/.test(t)) problems.push(`${name} ${m.type()}: ${t}`);
  });
  page.on('pageerror', (e) => problems.push(`${name} pageerror: ${e.message}`));
  // low graphics so three WebGL games share the GPU comfortably
  await page.addInitScript(() => localStorage.setItem('apex-drive-3d.settings.v1', JSON.stringify({ quality: 'low', shadows: 'off', resolutionScale: 0.6 })));
  await page.goto('/?mptest');
  await page.waitForFunction(() => !!(window as unknown as { __apexMp?: unknown }).__apexMp);
  return { ctx, page, problems, name };
}

/** connect to a room (creating it if code is empty); the game starts by itself when the host presses Start */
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

const net = (page: Page) => page.evaluate(() => (window as unknown as { __apex: Apex }).__apex?.net?.());
const me = (page: Page) => page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.state());
const ready = (page: Page) => page.waitForFunction(() => (window as unknown as { __apex?: Apex }).__apex?.ready === true, null, { timeout: 90_000 });

test('M6: three players in one room — lobby, start, synced cars, reconnect, leave', async ({ browser }) => {
  test.setTimeout(300_000);
  const players = [await player(browser, 'Alice'), await player(browser, 'Bob'), await player(browser, 'Cara')];
  const [A, B, C] = players;
  let ctxs: BrowserContext[] = players.map((p) => p.ctx);
  try {
    // lobby: Alice creates, Bob and Cara join with the code
    const code = await join(A.page, 'Alice', 'sports', null);
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    await join(B.page, 'Bob', 'van', code);
    await join(C.page, 'Cara', 'sedan', code);
    await A.page.waitForFunction(() => {
      const c = (window as unknown as { __client: { room: { players: { ready: boolean }[] } } }).__client;
      return c.room.players.length === 3 && c.room.players.every((p) => p.ready);
    });

    // host starts: everyone goes to their own grid box with a countdown
    await A.page.evaluate(() => (window as unknown as { __client: { start: () => void } }).__client.start());
    await Promise.all(players.map((p) => ready(p.page)));
    const nets = await Promise.all(players.map((p) => net(p.page)));
    expect(new Set(nets.map((n) => n.room.code)).size).toBe(1);
    expect(nets.map((n) => n.room.players.find((q) => q.id === n.you)!.slot).sort()).toEqual([0, 1, 2]);
    expect(nets[0].room.players.find((q) => q.host)?.name).toBe('Alice');

    // the car is held until GO
    for (const p of players) await p.page.locator('canvas').first().click();
    const startPos = (await me(A.page)).pos;
    await A.page.keyboard.down('KeyW');
    await A.page.waitForTimeout(800);
    const held = (await me(A.page)).pos;
    expect(Math.hypot(held[0] - startPos[0], held[2] - startPos[2])).toBeLessThan(0.5);
    await A.page.waitForFunction(() => (window as unknown as { __apex: Apex }).__apex?.net?.()?.room.phase === 'racing', null, { timeout: 10_000 });
    await A.page.screenshot({ path: 'test-shots/m6-alice-start.png' });

    // everyone sees the other two cars
    for (const p of players) {
      await p.page.waitForFunction(() => Object.keys((window as unknown as { __apex: Apex }).__apex?.net?.()?.remotes ?? {}).length === 2, null, { timeout: 15_000 });
    }

    // Alice drives; Bob and Cara see her car where she is (100 ms interpolation delay -> a few metres at speed)
    await A.page.waitForTimeout(3000);
    const aliceId = nets[0].you;
    const aPos = (await me(A.page)).pos;
    expect((await me(A.page)).speedKmh).toBeGreaterThan(30);
    for (const p of [B, C]) {
      const seen = (await net(p.page)).remotes[aliceId];
      expect(seen, `${p.name} sees Alice`).toBeTruthy();
      const d = Math.hypot(seen[0] - aPos[0], seen[2] - aPos[2]);
      expect(d, `${p.name}'s view of Alice is ${d.toFixed(1)} m off`).toBeLessThan(8);
    }
    await A.page.keyboard.up('KeyW');
    // Bob drives too, Alice watches
    await B.page.keyboard.down('KeyW');
    await B.page.waitForTimeout(2500);
    await B.page.keyboard.up('KeyW');
    await A.page.waitForTimeout(600);
    const bobId = nets[1].you;
    const bPos = (await me(B.page)).pos;
    const aSeesB = (await net(A.page)).remotes[bobId];
    expect(Math.hypot(aSeesB[0] - bPos[0], aSeesB[2] - bPos[2])).toBeLessThan(3);
    await B.page.screenshot({ path: 'test-shots/m6-bob-view.png' });
    await C.page.screenshot({ path: 'test-shots/m6-cara-view.png' });

    // Bob's connection drops: he reconnects with his session token and keeps his slot / id
    await B.page.evaluate(() => (window as unknown as { __apex: Apex }).__apex.dropNet());
    await B.page.waitForFunction(() => (window as unknown as { __apex: Apex }).__apex?.net?.()?.status !== 'open', null, { timeout: 5_000 });
    await B.page.waitForFunction(() => (window as unknown as { __apex: Apex }).__apex?.net?.()?.status === 'open', null, { timeout: 15_000 });
    expect((await net(B.page)).you).toBe(bobId);
    await A.page.waitForFunction((id) => (window as unknown as { __apex: Apex }).__apex?.net?.()?.room.players.find((p) => p.id === id)?.connected === true, bobId, { timeout: 15_000 })
      .catch(async (e) => {
        console.log('A view', JSON.stringify((await net(A.page)).room.players), 'B view', JSON.stringify((await net(B.page)).room.players));
        throw e;
      });

    // Cara closes her browser: the others see her as disconnected (slot kept for 30 s)
    const caraId = nets[2].you;
    await C.ctx.close();
    ctxs = [A.ctx, B.ctx];
    await A.page.waitForFunction((id) => (window as unknown as { __apex: Apex }).__apex?.net?.()?.room.players.find((p) => p.id === id)?.connected === false, caraId, { timeout: 15_000 });

    // Alice (host) leaves via the menu: host passes to Bob
    await A.page.keyboard.press('Escape');
    await A.page.getByTestId('pm-menu').click();
    await B.page.waitForFunction((id) => (window as unknown as { __apex: Apex }).__apex?.net?.()?.room.players.find((p) => p.id === id)?.host === true, bobId, { timeout: 15_000 });
    await B.page.screenshot({ path: 'test-shots/m6-bob-host.png' });

    const problems = players.flatMap((p) => p.problems);
    expect(problems, problems.join('\n')).toEqual([]);
  } finally {
    for (const c of ctxs) await c.close().catch(() => {});
  }
});
