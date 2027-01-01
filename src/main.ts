import * as THREE from 'three';
import { CARS, SPORTS } from './config/cars.ts';
import type { TimeOfDay } from './game/Lighting.ts';
import type { PaintSpec } from './vehicles/CarModel.ts';
import { MainMenu } from './ui/MainMenu.ts';
import { CarSelect, type CarPick } from './ui/CarSelect.ts';
import { Lobby } from './ui/Lobby.ts';
import { Loading, trackLoads } from './ui/Loading.ts';
import { NetClient } from './net/NetClient.ts';
import { normalizeCode, isValidCode, ROUTES, type Route } from '../shared/protocol.ts';
import { landscapeOnFirstTap } from './ui/landscape.ts';
import { isTrackId, type TrackId } from './config/tracks.ts';

const app = document.getElementById('app')!;
document.getElementById('loading')?.remove(); // the static "LOADING…" placeholder; the menus / Loading take over
const params = new URLSearchParams(location.search);
landscapeOnFirstTap(); // phones: fullscreen + landscape lock on the first tap (works with auto-rotate off)
const LAST_PICK = 'apex-drive-3d.lastPick.v1';

function lastPick(): Partial<CarPick> {
  try {
    const p = JSON.parse(localStorage.getItem(LAST_PICK) ?? '{}') as Partial<CarPick>;
    return p && typeof p === 'object' ? p : {};
  } catch {
    return {};
  }
}

// Keep Rapier and world generation off the menu path. The browser shares the
// in-flight import with launch, which handles any failure on the loading screen.
const loadGame = () => import('./game/Game.ts');
function prepareGame() {
  void loadGame().catch(() => {});
}

/** Build and start a game behind the loading screen (car GLBs, sky and track report progress). */
async function launch(carId: string, paint: PaintSpec | undefined, time: TimeOfDay, net?: NetClient, track: TrackId = 'valley', trial = false, route: Route = 0) {
  const cfg = structuredClone(CARS[carId] ?? SPORTS);
  if (paint) cfg.paint = paint;
  const l = Loading.show(document.body, 'Loading driving physics and tracks…');
  let engineReady = false;
  try {
    const { Game } = await loadGame();
    engineReady = true;
    l.set(0.1, net ? `Joining room ${net.code}` : `Loading ${cfg.name}`);
    const untrack = trackLoads(THREE.DefaultLoadingManager, l, 0.1, 0.85);
    try {
      const game = new Game(app, cfg, { time, net, track, trial, route });
      await game.init();
      l.set(0.95, 'Starting engines');
      game.start();
    } finally {
      untrack();
    }
    await l.done();
  } catch (err) {
    console.error(err);
    net?.leave();
    l.fail(engineReady ? startupError(err) : 'Could not download the driving engine. Check your connection and reload.');
  }
}

function startupError(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return /webgl/i.test(message)
    ? 'Apex Drive needs WebGL 2. Enable hardware acceleration or try another browser.'
    : `Failed to start: ${message}`;
}

/** Online: the lobby resolved (host pressed Start) → drive with the room's client. */
export function startMultiplayer(client: NetClient, carId: string, paint: PaintSpec | undefined, time: TimeOfDay = 'day', track: TrackId = 'valley') {
  launch(carId, paint, time, client, client.room?.track ?? track, false, client.room?.route);
}

if (import.meta.env.DEV) {
  // test hook: Playwright drives rooms directly (create / join / start) without clicking through the lobby
  (window as unknown as { __apexMp: unknown }).__apexMp = { NetClient, startMultiplayer };
}

/** Multiplayer lobby; Back returns to the main menu. */
async function lobbyFlow(code?: string, rejoin = false): Promise<boolean> {
  prepareGame();
  const last = lastPick();
  const res = await Lobby.open(app, { code, rejoin, carId: last.carId, paint: last.paint });
  if (!res) return false;
  startMultiplayer(res.client, res.pick.carId, res.pick.paint, 'day', res.client.room?.track ?? 'valley');
  return true;
}

/** Main menu → Free Drive (car select → drive) or Multiplayer (lobby → race). */
async function menuFlow() {
  for (;;) {
    const last = lastPick();
    const choice = await MainMenu.open(app, last);
    if (choice === 'multi') {
      if (await lobbyFlow()) return;
      continue;
    }
    const trial = choice === 'trial';
    prepareGame();
    const pick = await CarSelect.open(app, last, { back: true, confirm: trial ? 'Start trial' : 'Drive' });
    if (!pick) continue;
    try {
      localStorage.setItem(LAST_PICK, JSON.stringify(pick));
    } catch {
      // storage unavailable: the pick just isn't remembered
    }
    launch(pick.carId, pick.paint, pick.time, undefined, pick.track, trial, pick.route);
    return;
  }
}

async function start() {
  if (params.has('mptest')) return;
  const room = normalizeCode(params.get('room') ?? '');
  if (room) {
    if (await lobbyFlow(isValidCode(room) ? room : undefined, params.has('rejoin'))) return;
  } else if (['car', 'time', 'drive', 'track', 'trial'].some(key => params.has(key))) {
    // Direct links skip the menus (tests, the V car switch, shared links).
    const t = params.get('track');
    const route = ROUTES.find(r => String(r + 1) === params.get('route'));
    return launch(params.get('car') ?? 'sports', undefined, params.get('time') === 'night' ? 'night' : 'day', undefined, isTrackId(t) ? t : 'valley', params.has('trial'), route);
  }
  await menuFlow();
}

void start().catch(err => {
  console.error(err);
  Loading.show(document.body).fail(startupError(err));
});
