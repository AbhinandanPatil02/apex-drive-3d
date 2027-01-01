// Bakes the circuit checkpoint gates of every map into shared/ (valley: circuitGates.json, city: cityGates.json,
// beach: beachGates.json)
// so the multiplayer server (which has no three.js / track code) validates laps with exactly the gates the client
// uses. Run after changing a track:
//   node tools/gen-gates.ts        (tests/checkpoints-sanity.ts fails if a JSON is stale)
import { writeFileSync } from 'node:fs';
import { TrackLayout } from '../src/game/trackLayout.ts';
import { circuitGates } from '../src/racing/trackCheckpoints.ts';
import { TRACK_IDS, worldData, type TrackId } from '../src/config/tracks.ts';
import { ROUTES, type Route } from '../shared/protocol.ts';

const r = (x: number) => Math.round(x * 1000) / 1000;
function bake(id: TrackId, route: Route) {
  return circuitGates(new TrackLayout(worldData(id, route))).map(g =>
    ({ x: r(g.x), z: r(g.z), dx: r(g.dx), dz: r(g.dz), half: r(g.half) }));
}
for (const [id, file] of [['valley', 'circuitGates.json'], ['city', 'cityGates.json'], ['beach', 'beachGates.json']] as const) {
  const gates = bake(id, 0);
  writeFileSync(new URL(`../shared/${file}`, import.meta.url), JSON.stringify(gates, null, 1) + '\n');
  console.log(`${id}: wrote ${gates.length} gates to shared/${file}`);
}
const variants = Object.fromEntries(TRACK_IDS.map(id => [id, ROUTES.slice(1).map(route => bake(id, route))]));
writeFileSync(new URL('../shared/routeGates.json', import.meta.url), JSON.stringify(variants, null, 1) + '\n');
