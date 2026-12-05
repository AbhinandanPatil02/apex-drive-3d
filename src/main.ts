import { Game } from './game/Game.ts';
import { CARS, SPORTS } from './config/cars.ts';
import type { TimeOfDay } from './game/Lighting.ts';
import type { PaintSpec } from './vehicles/CarModel.ts';
import { MainMenu } from './ui/MainMenu.ts';
import { CarSelect, type CarPick } from './ui/CarSelect.ts';

const app = document.getElementById('app')!;
const loading = document.getElementById('loading')!;
const params = new URLSearchParams(location.search);
const LAST_PICK = 'apex-drive-3d.lastPick.v1';

function lastPick(): Partial<CarPick> {
  try {
    const p = JSON.parse(localStorage.getItem(LAST_PICK) ?? '{}') as Partial<CarPick>;
    return p && typeof p === 'object' ? p : {};
  } catch {
    return {};
  }
}

function startGame(carId: string, paint: PaintSpec | undefined, time: TimeOfDay) {
  loading.classList.remove('done');
  const cfg = structuredClone(CARS[carId] ?? SPORTS);
  if (paint) cfg.paint = paint;
  const game = new Game(app, cfg, { time });
  game
    .init()
    .then(() => {
      game.start();
      loading.classList.add('done');
    })
    .catch((err) => {
      console.error(err);
      loading.textContent = `Failed to start: ${err instanceof Error ? err.message : String(err)}`;
    });
}

/** Main menu → car select (Back returns to the menu) → drive. */
async function menuFlow() {
  loading.classList.add('done');
  for (;;) {
    const last = lastPick();
    await MainMenu.open(app, last); // only Free Drive leaves the menu for now (Multiplayer arrives in M7)
    const pick = await CarSelect.open(app, last, { back: true });
    if (!pick) continue;
    try {
      localStorage.setItem(LAST_PICK, JSON.stringify(pick));
    } catch {
      // storage unavailable: the pick just isn't remembered
    }
    startGame(pick.carId, pick.paint, pick.time);
    return;
  }
}

// Direct links skip the menus: ?car=<id>, ?time=day|night or ?drive (used by tests, the V car switch, shared links)
if (params.has('car') || params.has('time') || params.has('drive')) {
  startGame(params.get('car') ?? 'sports', undefined, params.get('time') === 'night' ? 'night' : 'day');
} else {
  void menuFlow();
}
