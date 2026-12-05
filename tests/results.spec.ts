import { test, expect } from '@playwright/test';

const shot = (n: string) => `${process.env.SHOT_DIR ?? 'test-shots'}/${n}`;
type Any = Record<string, unknown>;
type Win = { __room: Any; __t: { board: (r: Any) => void; openResults: (r: Any, h: boolean) => boolean; update: (r: Any, h?: boolean) => void; close: () => void; calls: () => string[] } };

test('race board: live order, your row, lap counter, finish gaps and DNF', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto('/dev/results.html');
  const rows = page.locator('[data-ui=race-board] li');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toHaveAttribute('data-player', 'b');
  await expect(rows.nth(1)).toHaveClass(/me/);
  await expect(page.locator('[data-ui=race-board] .hd')).toContainText('Lap 2/3');
  await expect(rows.nth(0).locator('.s')).toHaveText('L3');

  // Bob wins in 2:01.5, Alice finishes 3.25 s later; then results phase -> the van is DNF
  await page.evaluate(() => {
    const w = window as unknown as Win;
    const r = structuredClone(w.__room) as { players: { id: string; race: Any }[]; phase: string };
    Object.assign(r.players[1].race, { lap: 3, finished: true, totalMs: 121500, position: 1 });
    Object.assign(r.players[0].race, { lap: 3, finished: true, totalMs: 124750, position: 2 });
    w.__t.board(r as unknown as Any);
    (w as unknown as { __r2: unknown }).__r2 = r;
  });
  await expect(rows.nth(0).locator('.s')).toHaveText('2:01.500');
  await expect(rows.nth(1).locator('.s')).toHaveText('+3.250');
  await expect(page.locator('[data-ui=race-board] .hd')).toContainText('Finished');
  await page.screenshot({ path: shot('raceboard.png'), clip: { x: 0, y: 100, width: 320, height: 220 } });
  await page.evaluate(() => {
    const w = window as unknown as Win & { __r2: Any };
    w.__t.board({ ...w.__r2, phase: 'results' });
  });
  await expect(rows.nth(3).locator('.s')).toHaveText('DNF');
  expect(problems, problems.join('\n')).toEqual([]);
});

test('results: provisional then final, podium, table, host buttons, non-host waits, phone fits', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
  await page.goto('/dev/results.html');
  // provisional (Alice finished, others still racing)
  await page.evaluate(() => {
    const w = window as unknown as Win;
    const r = structuredClone(w.__room) as { players: { id: string; race: Any }[] };
    Object.assign(r.players[0].race, { lap: 3, finished: true, totalMs: 124750, position: 1 });
    Object.assign(r.players[1].race, { position: 2 });
    w.__t.openResults(r as unknown as Any, true);
  });
  const scr = page.locator('[data-screen=results]');
  await expect(scr).toHaveAttribute('data-final', 'false');
  await expect(scr.locator('.you')).toContainText('You finished 1st in 2:04.750');
  await expect(scr.getByRole('button', { name: 'Race again' })).toHaveCount(0); // not final yet

  // final results from the server
  const final = {
    phase: 'results', laps: 3, players: [],
    results: [
      { id: 'b', name: 'Bob', car: 'sports', paint: 0x8a0a0e, position: 1, totalMs: 121500, bestLapMs: 39880 },
      { id: 'a', name: 'Alice', car: 'muscle', paint: null, position: 2, totalMs: 124750, bestLapMs: 40120 },
      { id: 'd', name: 'Dmitri the Unstoppable', car: 'sedan', paint: null, position: 3, totalMs: 131002, bestLapMs: 42500 },
      { id: 'c', name: 'Chandra', car: 'van', paint: 0xd8d8d4, position: 4, totalMs: null, bestLapMs: 51000 },
    ],
  };
  await page.evaluate((f) => (window as unknown as Win).__t.update(f), final);
  await expect(scr).toHaveAttribute('data-final', 'true');
  await expect(scr.locator('.you')).toContainText('You finished 2nd in 2:04.750');
  await expect(scr.locator('.podium .p1 .who')).toHaveText('Bob');
  await expect(scr.locator('.podium .p2')).toHaveClass(/me/);
  await expect(scr.locator('tr[data-player=a] td').nth(4)).toHaveText('+3.250');
  await expect(scr.locator('tr[data-player=c] td').nth(3)).toHaveText('DNF');
  await expect(scr.locator('tr[data-player=b] td.best')).toHaveText('0:39.880');
  await page.screenshot({ path: shot('results.png') });
  await scr.getByRole('button', { name: 'Race again' }).click();
  await scr.getByRole('button', { name: 'Back to lobby' }).click();
  await scr.getByRole('button', { name: 'Leave' }).click();
  expect(await page.evaluate(() => (window as unknown as Win).__t.calls())).toEqual(['restart', 'lobby', 'leave']);

  // the host left: Alice is no longer host -> waits
  await page.evaluate((f) => (window as unknown as Win).__t.update(f, false), final);
  await expect(scr.getByRole('button', { name: 'Race again' })).toHaveCount(0);
  await expect(scr.locator('.wait')).toHaveText('Waiting for the host…');

  await page.setViewportSize({ width: 844, height: 390 });
  await page.screenshot({ path: shot('results-phone.png'), fullPage: true });
  await page.evaluate(() => (window as unknown as Win).__t.close());
  await expect(scr).toHaveCount(0);
  expect(problems, problems.join('\n')).toEqual([]);
});
