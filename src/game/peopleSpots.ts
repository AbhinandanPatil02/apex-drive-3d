// Where people are: spectators (grandstands, start/finish, the sharpest corners), City pedestrians walking the
// sidewalk loops around the blocks, Beach walkers on the wet sand and beachgoers by the parasols.
// Node-safe (tests). Rendering + animation in People.ts.
import type { TrackLayout } from './trackLayout.ts';
import type { Placement } from './scenery.ts';
import type { CityPlan } from './cityGen.ts';
import { coastS } from './trackLayout.ts';

/** anim modes (vertex shader): 0 idle, 1 cheer, 2 walk, 3 wave */
export type Mode = 0 | 1 | 2 | 3;

export interface Spectator {
  x: number;
  y: number;
  z: number;
  yaw: number;
  mode: Mode;
  /** spectators near the racing line get more excited when a car passes */
  fan: boolean;
}

/** A walker loops a closed polyline at `speed` m/s; position = f(shared clock). */
export interface Walker {
  pts: [number, number][];
  cum: number[];
  len: number;
  speed: number;
  phase: number;
  /** fixed y (city sidewalks) or NaN = follow the terrain */
  y: number;
}

export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function walker(pts: [number, number][], speed: number, phase: number, y: number): Walker {
  const cum = [0];
  for (let i = 1; i <= pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i % pts.length];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  return { pts, cum, len: cum[pts.length], speed, phase, y };
}

/** Position + heading of a walker at time t. */
export function walkerAt(w: Walker, t: number, out: { x: number; z: number; h: number }) {
  let d = (t * w.speed + w.phase) % w.len;
  if (d < 0) d += w.len;
  let i = 0;
  while (i < w.pts.length - 1 && w.cum[i + 1] < d) i++;
  const a = w.pts[i];
  const b = w.pts[(i + 1) % w.pts.length];
  const seg = w.cum[i + 1] - w.cum[i] || 1;
  const f = (d - w.cum[i]) / seg;
  out.x = a[0] + (b[0] - a[0]) * f;
  out.z = a[1] + (b[1] - a[1]) * f;
  out.h = Math.atan2(b[0] - a[0], b[1] - a[1]);
}

export interface PeopleSpots {
  spectators: Spectator[];
  walkers: Walker[];
}

export function peopleSpots(L: TrackLayout, scenery: Placement[], plan?: CityPlan): PeopleSpots {
  const R = rng(0x9e0b1e);
  const spectators: Spectator[] = [];
  const walkers: Walker[] = [];
  const city = !!plan;
  // keep clear of solid scenery (rough radius per asset) and of each other
  const solid = scenery.filter((p) => !p.asset.startsWith('SM_Tree') && p.asset !== 'SM_Bush' && p.asset !== 'SM_Grandstand');
  const blocked = (x: number, z: number) =>
    solid.some((p) => Math.abs(p.x - x) < 3 && Math.abs(p.z - z) < 3 && Math.hypot(p.x - x, p.z - z) < (p.asset === 'SM_House' || p.asset === 'SM_PitGarage' ? 14 : 1.6));
  const road = L.roads[0];
  const n = road.samples.length;
  const edge = road.half;

  // ---- grandstands: rows of fans on the 10 tiers (see env_kits.py: tier i at local front distance 5.5 - 1.1 i, floor 1 + 0.5 i)
  for (const g of scenery.filter((p) => p.asset === 'SM_Grandstand')) {
    const yaw = g.yaw;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    for (let i = 0; i < 10; i++) {
      for (let k = -19; k <= 19; k += 1.0) {
        if (R() < 0.3) continue; // empty seats
        const lx = k + (R() - 0.5) * 0.3;
        const lz = 5.5 - i * 1.1 - 0.15;
        spectators.push({ x: g.x + lx * c + lz * s, y: g.y + 1.0 + i * 0.5, z: g.z - lx * s + lz * c, yaw, mode: R() < 0.3 ? 3 : 1, fan: true });
      }
    }
  }

  // ---- along road 0: start/finish crowd (both sides) + the sharpest corners (outside of the bend)
  const addCrowd = (i: number, side: number, count: number, depth: number, gap: number) => {
    const p = road.samples[i];
    const left = road.left(i);
    const t = road.tangents[i];
    for (let k = 0; k < count; k++) {
      const along = (k - count / 2) * 1.1 + (R() - 0.5) * 0.6;
      const off = edge + gap + R() * depth;
      const x = p.x + left.x * side * off + t.x * along;
      const z = p.z + left.z * side * off + t.z * along;
      if (L.roadDistance(x, z) < edge + gap - 0.5 || blocked(x, z)) continue;
      // face the road
      const yaw = Math.atan2(-left.x * side, -left.z * side) + (R() - 0.5) * 0.6;
      spectators.push({ x, y: L.heightAt(x, z), z, yaw, mode: R() < 0.75 ? 1 : 3, fan: true });
    }
  };
  const startI = 0;
  // with a grandstand at the start the stand holds the crowd: only a few people along the fence
  const s0 = road.samples[startI];
  const stand = scenery.some((p) => p.asset === 'SM_Grandstand' && Math.hypot(p.x - s0.x, p.z - s0.z) < 90);
  for (let d = -24; d <= 24; d += 8) {
    const i = (startI + Math.round(d / 2) + n) % n; // samples ~2 m apart
    const per = stand ? 2 : 8;
    addCrowd(i, 1, per, city ? 2.2 : 4, city ? 1.6 : 6);
    addCrowd(i, -1, per, city ? 2.2 : 4, city ? 1.6 : 6);
  }
  // corners: curvature from heading change over +-6 samples
  const curv: { i: number; k: number; side: number }[] = [];
  for (let i = 0; i < n; i += 3) {
    const a = road.tangents[(i - 6 + n) % n];
    const b = road.tangents[(i + 6) % n];
    const cross = a.x * b.z - a.z * b.x;
    curv.push({ i, k: Math.abs(cross), side: cross > 0 ? 1 : -1 });
  }
  curv.sort((p, q) => q.k - p.k);
  const picked: number[] = [];
  for (const c of curv) {
    if (picked.length >= 6) break;
    if (picked.some((j) => Math.min(Math.abs(j - c.i), n - Math.abs(j - c.i)) < 40)) continue;
    if (Math.min(c.i, n - c.i) < 30) continue; // not the start area again
    picked.push(c.i);
    // outside of the bend: turning left (cross > 0 in x/z) puts the outside on the right
    addCrowd(c.i, -c.side, 12, city ? 2.2 : 5, city ? 1.6 : 7);
  }

  // ---- City: pedestrians on the sidewalk loop of every block (2 m in from the block edge), both directions
  if (plan) {
    for (const b of plan.blocks) {
      const i = 2.0;
      const loop: [number, number][] = [[b.x0 + i, b.z0 + i], [b.x1 - i, b.z0 + i], [b.x1 - i, b.z1 - i], [b.x0 + i, b.z1 - i]];
      const per = 2 + Math.floor(R() * 3);
      for (let k = 0; k < per; k++) {
        const pts = R() < 0.5 ? loop : ([...loop].reverse() as [number, number][]);
        const w = walker(pts, 1.1 + R() * 0.5, 0, 0.1);
        w.phase = R() * w.len;
        walkers.push(w);
      }
    }
  }

  // ---- Beach: walkers along the wet sand, beachgoers beside the parasol sets
  const c = L.data.terrain.coast;
  if (c) {
    const hf = L.heightfield;
    const z0 = hf.minZ + 40;
    const z1 = hf.minZ + hf.sizeZ - 80;
    for (let k = 0; k < 40; k++) {
      const off = -6 - R() * 10;
      const pts: [number, number][] = [];
      for (let z = z0; z <= z1; z += 20) pts.push([shoreX(c, z) + off, z]);
      for (let z = z1; z >= z0; z -= 20) pts.push([shoreX(c, z) + off - 1.5, z]);
      const w = walker(pts, 0.9 + R() * 0.5, 0, NaN);
      w.phase = R() * w.len;
      walkers.push(w);
    }
    for (const p of scenery.filter((q) => q.asset === 'SM_BeachSet')) {
      const cnt = 1 + Math.floor(R() * 2);
      for (let k = 0; k < cnt; k++) {
        const a = p.yaw + (k ? 1.9 : -1.9) + (R() - 0.5) * 0.5;
        const x = p.x + Math.sin(a) * 1.9;
        const z = p.z + Math.cos(a) * 1.9;
        if (coastS(c, x, z) > -2) continue;
        spectators.push({ x, y: L.heightAt(x, z), z, yaw: p.yaw + (R() - 0.5), mode: R() < 0.7 ? 0 : 3, fan: false });
      }
    }
  }
  return { spectators, walkers };
}

function shoreX(c: NonNullable<TrackLayout['data']['terrain']['coast']>, z: number) {
  let sx = c.x;
  for (const [a, len, ph] of c.waves) sx += a * Math.sin((2 * Math.PI * z) / len + ph);
  return sx;
}
