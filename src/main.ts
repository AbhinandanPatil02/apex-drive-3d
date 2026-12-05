import { Game } from './game/Game.ts';

const app = document.getElementById('app')!;
const loading = document.getElementById('loading')!;

const game = new Game(app);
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
