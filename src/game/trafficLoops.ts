// Traffic routes for Meridian City (node-safe: used by Traffic.ts and the tests).
import type { CityPlan } from './cityGen.ts';
import { onCircuitOf } from './cityProps.ts';

export const CRUISE = [9, 12.5]; // m/s range per loop

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Block loops for the plan: right-hand lane all round, block on the right. */
export function trafficLoops(plan: CityPlan, opts: { race: boolean }) {
  const s = plan.spec;
  const widthX = (x: number) => (s.avenues.x.includes(x) ? s.avenues.width : s.street);
  const widthZ = (z: number) => (s.avenues.z.includes(z) ? s.avenues.width : s.street);
  // distance from the curb to the centre of the right-hand (outer) lane
  const laneIn = (w: number) => (w > 16 ? w / 2 - 7.5 : w / 4);
  const onCircuit = onCircuitOf(plan);
  const R = rng(s.seed ^ 0x7aff1c);
  const loops: { corners: [number, number][]; cruise: number }[] = [];
  for (const b of plan.blocks) {
    // the four streets around the block (skip blocks on the city's outer edge)
    const xl = s.xs.find((x) => Math.abs(x + widthX(x) / 2 - b.x0) < 0.6);
    const xr = s.xs.find((x) => Math.abs(x - widthX(x) / 2 - b.x1) < 0.6);
    const zb = s.zs.find((z) => Math.abs(z + widthZ(z) / 2 - b.z0) < 0.6);
    const zt = s.zs.find((z) => Math.abs(z - widthZ(z) / 2 - b.z1) < 0.6);
    if (xl === undefined || xr === undefined || zb === undefined || zt === undefined) continue;
    const midX = (b.x0 + b.x1) / 2;
    const midZ = (b.z0 + b.z1) / 2;
    const edges: [number, number][] = [[xl, midZ], [xr, midZ], [midX, zb], [midX, zt]];
    if (opts.race && edges.some(([x, z]) => onCircuit(x, z))) continue;
    // keep the start straight / grid clear (avenue x = 60 around z -120 .. -40)
    if ((xl === 60 || xr === 60) && b.z1 > -130 && b.z0 < -40) continue;
    const L = b.x0 - laneIn(widthX(xl));
    const Rr = b.x1 + laneIn(widthX(xr));
    const B = b.z0 - laneIn(widthZ(zb));
    const T = b.z1 + laneIn(widthZ(zt));
    loops.push({ corners: [[L, B], [Rr, B], [Rr, T], [L, T]], cruise: CRUISE[0] + R() * (CRUISE[1] - CRUISE[0]) });
  }
  return loops;
}

