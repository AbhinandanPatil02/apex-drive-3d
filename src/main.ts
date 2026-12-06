import * as THREE from 'three';
import { Game } from './game/Game.ts';
import { CARS, SPORTS } from './config/cars.ts';
import type { TimeOfDay } from './game/Lighting.ts';
import type { PaintSpec } from './vehicles/CarModel.ts';
import { MainMenu } from './ui/MainMenu.ts';
import { CarSelect, type CarPick } from './ui/CarSelect.ts';
import { Lobby } from './ui/Lobby.ts';
import { Loading, trackLoads } from './ui/Loading.ts';
import { NetClient } from './net/NetClient.ts';
import { normalizeCode, isValidCode } from '../shared/protocol.ts';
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

/** Build and start a game behind the loading screen (car GLBs, sky and track report progress). */
function launch(carId: string, paint: PaintSpec | undefined, time: TimeOfDay, net?: NetClient, track: TrackId = 'valley') {
  const cfg = structuredClone(CARS[carId] ?? SPORTS);
  if (paint) cfg.paint = paint;
  const l = Loading.show(document.body, net ? `Joining room ${net.code}` : `Loading ${cfg.name}`);
  const untrack = trackLoads(THREE.DefaultLoadingManager, l, 0, 0.85);
  const game = new Game(app, cfg, { time, net, track });
  game
    .init()
    .then(async () => {
      untrack();
      l.set(0.95, 'Starting engines');
      game.start();
      await l.done();
    })
    .catch((err) => {
      untrack();
      console.error(err);
      l.fail(`Failed to start: ${err instanceof Error ? err.message : String(err)}`);
    });
}

/** Online: the lobby resolved (host pressed Start) → drive with the room's client. */
export function startMultiplayer(client: NetClient, carId: string, paint: PaintSpec | undefined, time: TimeOfDay = 'day', track: TrackId = 'valley') {
  launch(carId, paint, time, client, track);
}

if (import.meta.env.DEV) {
  // test hook: Playwright drives rooms directly (create / join / start) without clicking through the lobby
  (window as unknown as { __apexMp: unknown }).__apexMp = { NetClient, startMultiplayer };
}

/** Multiplayer lobby; Back returns to the main menu. */
async function lobbyFlow(code?: string, rejoin = false): Promise<boolean> {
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
    const pick = await CarSelect.open(app, last, { back: true });
    if (!pick) continue;
    try {
      localStorage.setItem(LAST_PICK, JSON.stringify(pick));
    } catch {
      // storage unavailable: the pick just isn't remembered
    }
    launch(pick.carId, pick.paint, pick.time, undefined, pick.track ?? 'valley');
    return;
  }
}

const room = normalizeCode(params.get('room') ?? '');
if (params.has('mptest')) {
  // test page: the spec creates / joins a room and calls startMultiplayer
} else if (room) {
  // shared link: straight to the lobby with the code filled in; Back leads to the main menu
  // ?rejoin=1: back from a race ("Back to lobby") — reconnect straight into the room
  void lobbyFlow(isValidCode(room) ? room : undefined, params.has('rejoin')).then((started) => {
    if (!started) void menuFlow();
  });
} else if (params.has('car') || params.has('time') || params.has('drive') || params.has('track')) {
  // direct links skip the menus (tests, the V car switch, shared links)
  const t = params.get('track');
  launch(params.get('car') ?? 'sports', undefined, params.get('time') === 'night' ? 'night' : 'day', undefined, isTrackId(t) ? t : 'valley');
} else {
  void menuFlow();
}
