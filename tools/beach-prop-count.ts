// Dev: beach prop counts, triangle cost and where they landed (s = signed distance from the shoreline).
import { readFileSync } from 'node:fs';
import BEACH from '../src/config/beach.json' with { type: 'json' };
import { TrackLayout, coastS, type WorldData } from '../src/game/trackLayout.ts';
import { beachProps } from '../src/game/beachProps.ts';

const tris: Record<string, number> = JSON.parse(readFileSync('blender/logs/beach_kit.json', 'utf8')).assets;
const L = new TrackLayout(BEACH as unknown as WorldData);
const c = L.data.terrain.coast!;
const list = beachProps(L);
const by: Record<string, { n: number; s: number[]; road: number }> = {};
for (const p of list) {
  const e = (by[p.asset] ??= { n: 0, s: [], road: Infinity });
  e.n++;
  e.s.push(Math.round(coastS(c, p.x, p.z)));
  e.road = Math.min(e.road, L.roadDistance(p.x, p.z));
}
let total = 0;
for (const [a, e] of Object.entries(by)) {
  total += e.n * (tris[a] ?? 0);
  console.log(a.padEnd(18), String(e.n).padStart(3), 'tris', e.n * (tris[a] ?? 0), 'minRoad', e.road.toFixed(1), 's', e.s.slice(0, 12).join(','));
}
console.log('total tris', total);
const lh = list.find((p) => p.asset === 'SM_Lighthouse');
console.log('lighthouse', lh && [lh.x.toFixed(0), lh.y.toFixed(1), lh.z.toFixed(0)]);
