// Bakes the circuit checkpoint gates into shared/circuitGates.json so the multiplayer server (which has no
// three.js / track code) validates laps with exactly the gates the client uses. Run after changing the track:
//   node tools/gen-gates.ts        (tests/checkpoints-sanity.ts fails if the JSON is stale)
import { writeFileSync } from 'node:fs';
import { TrackLayout } from '../src/game/trackLayout.ts';
import { circuitGates } from '../src/racing/trackCheckpoints.ts';

const r = (x: number) => Math.round(x * 1000) / 1000;
const gates = circuitGates(new TrackLayout()).map((g) => ({ x: r(g.x), z: r(g.z), dx: r(g.dx), dz: r(g.dz), half: r(g.half) }));
writeFileSync(new URL('../shared/circuitGates.json', import.meta.url), JSON.stringify(gates, null, 1) + '\n');
console.log(`wrote ${gates.length} gates`);
