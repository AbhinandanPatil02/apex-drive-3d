// Dev: how many of each city prop are placed, and their triangle cost (tris from blender/logs/*.json).
import { readFileSync } from 'node:fs';
import { getCityPlan } from '../src/config/tracks.ts';
import { cityScenery } from '../src/game/cityScenery.ts';

const tris: Record<string, number> = {};
for (const f of ['env_kits', 'city_kit']) {
  const j = JSON.parse(readFileSync(`blender/logs/${f}.json`, 'utf8'));
  for (const k of Object.values(j) as { assets?: Record<string, number> }[]) Object.assign(tris, k?.assets ?? {});
  Object.assign(tris, j.assets ?? {});
}
const counts: Record<string, number> = {};
for (const p of cityScenery(getCityPlan())) counts[p.asset] = (counts[p.asset] ?? 0) + 1;
let total = 0;
for (const [a, n] of Object.entries(counts).sort((x, y) => y[1] * (tris[y[0]] ?? 0) - x[1] * (tris[x[0]] ?? 0))) {
  const t = n * (tris[a] ?? 0);
  total += t;
  console.log(a.padEnd(22), String(n).padStart(4), String(t).padStart(7));
}
console.log('total tris', total);
