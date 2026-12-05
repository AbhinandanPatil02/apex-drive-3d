import { Game } from './game/Game.ts';
import { CARS, SPORTS } from './config/cars.ts';

const app = document.getElementById('app')!;
const loading = document.getElementById('loading')!;

const carId = new URLSearchParams(location.search).get('car') ?? 'sports';
const game = new Game(app, structuredClone(CARS[carId] ?? SPORTS));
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
