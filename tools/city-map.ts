// Top-down SVG of the city plan: streets, blocks, buildings (shade = height), circuit. node tools/city-map.ts out.svg
import { writeFileSync } from 'node:fs';
import { getCityPlan } from '../src/config/tracks.ts';
import { TrackLayout } from '../src/game/trackLayout.ts';
const P = getCityPlan();
const L = new TrackLayout(P.world);
const S = 1;
const parts: string[] = [];
const X = (x: number) => (-x * S).toFixed(1); // +x drawn to the left like the minimap
const Z = (z: number) => (-z * S).toFixed(1);
for (const b of P.blocks) parts.push(`<rect x="${X(b.x1)}" y="${Z(b.z1)}" width="${(b.x1 - b.x0) * S}" height="${(b.z1 - b.z0) * S}" fill="${b.kind === 'park' ? '#4a7a3a' : '#9a978f'}"/>`);
for (const b of P.buildings) {
  const g = Math.max(30, 220 - b.h * 1.3);
  parts.push(`<rect x="${X(b.x1)}" y="${Z(b.z1)}" width="${(b.x1 - b.x0) * S}" height="${(b.z1 - b.z0) * S}" fill="rgb(${g},${g},${g + 15})" stroke="#222" stroke-width="0.4"/>`);
}
L.roads.forEach((r, i) => {
  const d = r.samples.filter((_, k) => k % 3 === 0).map((p, k) => `${k ? 'L' : 'M'}${X(p.x)},${Z(p.z)}`).join('') + (r.closed ? 'Z' : '');
  parts.push(`<path d="${d}" fill="none" stroke="${i === 0 ? '#e33' : '#36f'}" stroke-width="${i === 0 ? 3 : 1.5}" opacity="0.8"/>`);
});
const s0 = L.roads[0].samples[0];
parts.push(`<circle cx="${X(s0.x)}" cy="${Z(s0.z)}" r="6" fill="#ff0"/>`);
for (const g of L.gridSlots()) parts.push(`<circle cx="${X(g.pos.x)}" cy="${Z(g.pos.z)}" r="2" fill="#0f0"/>`);
const hf = L.heightfield;
parts.push(`<rect x="${X(hf.minX + hf.sizeX)}" y="${Z(hf.minZ + hf.sizeZ)}" width="${hf.sizeX}" height="${hf.sizeZ}" fill="none" stroke="#f0f" stroke-dasharray="6 4"/>`);
const W = 900;
writeFileSync(process.argv[2] ?? 'city.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-W / 2} ${-W / 2 - 20} ${W} ${W + 40}" width="${W}" height="${W + 40}" style="background:#333">${parts.join('')}</svg>`);
console.log(`roads ${L.roads.length}, circuit ${L.roads[0].length.toFixed(0)} m, blocks ${P.blocks.length}, buildings ${P.buildings.length}, skyline ${P.skyline.length}, heightfield ${hf.sizeX}x${hf.sizeZ} @${hf.cell}`);
const tiers = P.buildings.reduce((s, b) => s + b.tiers.length, 0);
console.log(`tiers ${tiers} (~${tiers * 10} tris), tallest ${Math.max(...P.buildings.map((b) => b.h)).toFixed(0)} m`);
