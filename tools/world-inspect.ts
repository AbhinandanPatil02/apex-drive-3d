// Dev tool: inspect the world layout (lengths, grades, timings) and write a top-down SVG map.
import { writeFileSync } from 'node:fs';
import { TrackLayout } from '../src/game/trackLayout.ts';

const t0 = performance.now();
const L = new TrackLayout();
const t1 = performance.now();
const hf = L.heightfield;
const H = L.buildHeights();
const t2 = performance.now();
console.log(`layout ${(t1 - t0).toFixed(0)} ms, heightfield ${hf.sizeX}x${hf.sizeZ} m (${H.heights.length} pts) in ${(t2 - t1).toFixed(0)} ms`);
for (const r of L.roads) {
  let maxGrade = 0, minY = Infinity, maxY = -Infinity, kerbs = 0;
  for (let i = 1; i < r.samples.length; i++) {
    const a = r.samples[i - 1], b = r.samples[i];
    maxGrade = Math.max(maxGrade, Math.abs(b.y - a.y) / Math.hypot(b.x - a.x, b.z - a.z));
    minY = Math.min(minY, b.y); maxY = Math.max(maxY, b.y);
    if (r.kerb[i]) kerbs++;
  }
  console.log(`${r.id}: ${r.length.toFixed(0)} m, height ${minY.toFixed(1)}..${maxY.toFixed(1)} m, max grade ${(maxGrade * 100).toFixed(1)}%, kerbs ${kerbs} m`);
}
// junction height check
const hill = L.roads[1];
for (const i of [0, hill.samples.length - 1]) {
  const p = hill.samples[i];
  const n = L.nearest(p.x + 0.01, p.z);
  console.log(`hill end ${i}: y=${p.y.toFixed(3)} ground=${L.heightAt(p.x, p.z).toFixed(3)} nearest=${L.roads[n!.road].id}`);
}
console.log('grid', L.gridSlots().map((s) => `(${s.pos.x.toFixed(1)},${s.pos.z.toFixed(1)})`).join(' '));
// self-intersection / clearance check: other parts of the same road closer than 2 road widths
for (const [ri, r] of L.roads.entries()) {
  let worst = Infinity, where = '';
  for (let i = 0; i < r.samples.length; i += 3) {
    for (let j = 0; j < r.samples.length; j += 3) {
      const gap = Math.abs(i - j);
      const sep = r.closed ? Math.min(gap, r.samples.length - gap) : gap;
      if (sep < 120) continue;
      const d = Math.hypot(r.samples[i].x - r.samples[j].x, r.samples[i].z - r.samples[j].z);
      if (d < worst) { worst = d; where = `${i}/${j}`; }
    }
  }
  console.log(`${r.id} min self-clearance ${worst.toFixed(1)} m at ${where} (road ${ri})`);
}
// SVG map with height shading
const step = 15, nx = Math.ceil(hf.sizeX / step), nz = Math.ceil(hf.sizeZ / step);
const g = L.sampleGrid(hf.minX, hf.minZ, nx, nz, step);
let maxH = 0; for (const v of g) maxH = Math.max(maxH, v);
const sc = 1.2;
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${hf.sizeX * sc}" height="${hf.sizeZ * sc}" style="background:#334">`;
const X = (x: number) => ((x - hf.minX) * sc).toFixed(1);
const Z = (z: number) => ((hf.minZ + hf.sizeZ - z) * sc).toFixed(1); // north up
for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
  const v = g[j * nx + i] / Math.max(1, maxH);
  svg += `<rect x="${X(hf.minX + i * step)}" y="${Z(hf.minZ + (j + 1) * step)}" width="${step * sc + 0.5}" height="${step * sc + 0.5}" fill="rgb(${60 + v * 160 | 0},${90 + v * 130 | 0},${50 + v * 90 | 0})"/>`;
}
for (const r of L.roads) {
  const d = r.samples.map((p, i) => `${i ? 'L' : 'M'}${X(p.x)},${Z(p.z)}`).join('') + (r.closed ? 'Z' : '');
  svg += `<path d="${d}" fill="none" stroke="#222" stroke-width="${r.width * sc}" stroke-linejoin="round"/>`;
  r.samples.forEach((p, i) => {
    if (i % 4 === 0 && r.kerb[i]) {
      const q = p.clone().addScaledVector(r.left(i), r.kerb[i] * r.half);
      svg += `<circle cx="${X(q.x)}" cy="${Z(q.z)}" r="2" fill="#e33"/>`;
    }
  });
}
for (const rail of L.rails) {
  const pts = L.railPath(rail, undefined, 6);
  svg += `<path d="${pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.x)},${Z(p.z)}`).join('')}" fill="none" stroke="#ddd" stroke-width="2"/>`;
}
for (const s of L.gridSlots()) svg += `<circle cx="${X(s.pos.x)}" cy="${Z(s.pos.z)}" r="3" fill="#ff0"/>`;
const p0 = L.circuit.samples[0];
svg += `<circle cx="${X(p0.x)}" cy="${Z(p0.z)}" r="6" fill="#fff"/></svg>`;
writeFileSync(process.argv[2] ?? 'world-map.svg', svg);

