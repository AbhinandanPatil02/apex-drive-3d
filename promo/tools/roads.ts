// Dump road centreline samples (every ~2 m) for the promo autopilot. Run: node promo/tools/roads.ts
import { writeFileSync } from 'node:fs';
import { TrackLayout } from '../../src/game/trackLayout.ts';
import { worldData, TRACK_IDS } from '../../src/config/tracks.ts';
const out: Record<string, unknown> = {};
for (const id of TRACK_IDS) {
  const L = new TrackLayout(worldData(id));
  out[id] = L.roads.map((r, i) => ({
    i, id: L.data.roads[i].id, closed: r.closed, width: L.data.roads[i].width, length: Math.round(r.length),
    pts: r.samples.filter((_, k) => k % 2 === 0).map((p) => [+p.x.toFixed(2), +p.z.toFixed(2), +p.y.toFixed(2)]),
  }));
  console.log(id, (out[id] as { id: string; length: number; closed: boolean }[]).map((r) => `${r.id}:${r.length}m${r.closed ? ' loop' : ''}`).join(', '));
}
writeFileSync('promo/tools/roads.json', JSON.stringify(out));
