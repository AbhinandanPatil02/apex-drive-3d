// Dev: how many spectators / walkers each map gets.
import { TrackLayout, type WorldData } from '../src/game/trackLayout.ts';
import { buildScenery } from '../src/game/scenery.ts';
import { getCityPlan, worldData } from '../src/config/tracks.ts';
import { cityScenery } from '../src/game/cityScenery.ts';
import { coastScenery } from '../src/game/beach.ts';
import { beachProps } from '../src/game/beachProps.ts';
import { peopleSpots } from '../src/game/peopleSpots.ts';

const v = new TrackLayout();
const plan = getCityPlan();
const c = new TrackLayout(plan.world);
const b = new TrackLayout(worldData('beach') as WorldData);
for (const [name, L, sc, p] of [
  ['valley', v, buildScenery(v), undefined],
  ['city', c, cityScenery(plan), plan],
  ['beach', b, [...coastScenery(b, buildScenery(b)), ...beachProps(b)], undefined],
] as const) {
  const s = peopleSpots(L, sc as never, p);
  console.log(name.padEnd(7), 'spectators', s.spectators.length, 'walkers', s.walkers.length);
}
