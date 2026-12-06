// Scenery placement (buildings, props, vegetation) derived from world.json + deterministic rules.
// Node-safe: physics tests build the same colliders as the game.
import type { TrackLayout } from './trackLayout.ts';
import { noise } from './trackLayout.ts';

export interface Placement {
  asset: string;
  x: number;
  y: number;
  z: number;
  /** radians; asset front (+Z) points along (sin yaw, 0, cos yaw) */
  yaw: number;
  scale: number;
  /** 0..1 per-instance variation (colour) */
  tint: number;
}

/** Collider shapes in asset-local space (metres, three.js axes: +Y up, +Z = asset front). */
export type ColliderShape =
  | { kind: 'box'; half: [number, number, number]; offset: [number, number, number] }
  | { kind: 'cyl'; r: number; halfH: number; offset: [number, number, number] };

const box = (hx: number, hy: number, hz: number, ox = 0, oy = hy, oz = 0): ColliderShape =>
  ({ kind: 'box', half: [hx, hy, hz], offset: [ox, oy, oz] });
const cyl = (r: number, h: number, oy = h / 2): ColliderShape => ({ kind: 'cyl', r, halfH: h / 2, offset: [0, oy, 0] });

export const COLLIDERS: Record<string, ColliderShape[]> = {
  SM_PitGarage: [box(20, 2.8, 6, 0, 2.8, -0.2)],
  SM_Grandstand: [box(20.4, 5.4, 6.2)],
  SM_ControlTower: [box(2.75, 3.75, 2.75)],
  SM_Shed: [box(2.5, 1.7, 2.0)],
  SM_House: [box(4.5, 2.6, 3.5)],
  SM_Gantry_Start: [box(0.3, 3.5, 0.3, -8, 3.5, 0), box(0.3, 3.5, 0.3, 8, 3.5, 0)],
  SM_StreetLight: [cyl(0.17, 8.6)],
  SM_Barrier: [box(1.5, 0.4, 0.28)],
  SM_TyreStack: [cyl(0.38, 0.82)],
  SM_Sign_ChevronL: [box(0.65, 0.95, 0.08)],
  SM_Sign_ChevronR: [box(0.65, 0.95, 0.08)],
  SM_Sign_Marker1: [box(0.35, 0.95, 0.06)],
  SM_Sign_Marker2: [box(0.35, 0.95, 0.06)],
  SM_Sign_Marker3: [box(0.35, 0.95, 0.06)],
  SM_Sign_Junction: [box(0.65, 1.4, 0.08)],
  SM_Tree_Pine: [cyl(0.28, 4)],
  SM_Tree_Broad: [cyl(0.32, 4)],
  SM_Rock: [box(1.1, 0.4, 0.85, 0, 0.25)],
  // city kit (blender/scripts/city_kit.py)
  SM_TrafficLight_Go: [cyl(0.14, 5.6)],
  SM_TrafficLight_Stop: [cyl(0.14, 5.6)],
  SM_BusShelter: [box(2.2, 1.3, 0.85)],
  SM_Bench: [box(0.92, 0.4, 0.3, 0, 0.4, 0.05)],
  SM_Bin: [cyl(0.31, 0.96)],
  SM_Hydrant: [cyl(0.19, 0.8)],
  SM_Bollard: [cyl(0.11, 0.95)],
  SM_ParkingMeter: [cyl(0.1, 1.42)],
  SM_Mailbox: [box(0.26, 0.6, 0.24)],
  SM_Kiosk: [box(1.25, 1.45, 0.85)],
  SM_Planter: [box(0.72, 0.4, 0.72)],
  // beach kit (blender/scripts/beach_kit.py)
  SM_LifeguardTower: [box(1.6, 2.3, 1.6)],
  SM_BeachHut: [box(1.6, 1.6, 1.6)],
  SM_BeachSet: [box(1.0, 0.45, 0.95, 0, 0.45, -0.15)],
  SM_PierSection: [box(2.0, 0.6, 5.0, 0, 2.0)],
  SM_Lighthouse: [cyl(3.3, 16)],
};

/** Approximate footprint radius used to keep trees away from objects. */
const CLEAR: Record<string, number> = {
  SM_PitGarage: 26, SM_Grandstand: 26, SM_ControlTower: 9, SM_Shed: 7, SM_House: 12, SM_Gantry_Start: 10,
};

/** Lamp head of SM_StreetLight in asset space (for night light pools). */
export const LAMP_OFFSET: [number, number, number] = [0, 8.05, 2.55];

interface SceneryData {
  objects: { asset: string; x: number; z: number; yaw: number }[];
  pitWall?: { x: number; fromZ: number; toZ: number };
  streetlights: { road: number; fromM: number; toM: number; every: number; sides: number[]; offset: number }[];
  vegetation: {
    seed: number; spacing: number; clearRoad: number; clearCircuit: number; maxDist: number; density: number;
    clearings?: { x: number; z: number; r: number }[];
  };
}

function hash01(i: number, j: number, seed: number) {
  let h = (i * 73856093) ^ (j * 19349663) ^ (seed * 83492791);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

export function buildScenery(L: TrackLayout) {
  const data = L.data.scenery as unknown as SceneryData | undefined;
  const out: Placement[] = [];
  if (!data) return out;
  const put = (asset: string, x: number, z: number, yaw: number, scale = 1, tint = 0.5, sink = 0.02) => {
    out.push({ asset, x, y: L.heightAt(x, z) - sink, z, yaw, scale, tint });
  };
  const faceAgainst = (tx: number, tz: number) => Math.atan2(-tx, -tz); // front faces oncoming traffic

  // --- explicit objects (buildings sit on the lowest corner so they never float)
  for (const o of data.objects) {
    const yaw = (o.yaw * Math.PI) / 180;
    const r = CLEAR[o.asset] ? 3 : 0.3;
    let y = Infinity;
    for (const [dx, dz] of [[0, 0], [r, r], [-r, r], [r, -r], [-r, -r]]) y = Math.min(y, L.heightAt(o.x + dx, o.z + dz));
    out.push({ asset: o.asset, x: o.x, y: y - 0.03, z: o.z, yaw, scale: 1, tint: 0.5 });
  }

  // --- pit wall: concrete barriers end to end
  if (data.pitWall) {
    for (let z = data.pitWall.fromZ + 1.5; z <= data.pitWall.toZ - 1.5 + 1e-6; z += 3) put('SM_Barrier', data.pitWall.x, z, Math.PI / 2, 1, 0.5, 0);
  }

  // --- street lights along road stretches (arm reaches over the road)
  for (const s of data.streetlights) {
    const road = L.roads[s.road];
    const n = road.samples.length;
    for (let m = s.fromM; m <= s.toM; m += s.every) {
      let i = Math.round(m);
      i = road.closed ? ((i % n) + n) % n : m < 0 || (s.fromM < 0 && s.toM <= 0) ? n - 1 + i : i;
      if (i < 0 || i >= n) continue;
      const p = road.samples[i];
      const l = road.left(i);
      for (const side of s.sides) {
        const off = side * (road.half + s.offset);
        const x = p.x + l.x * off;
        const z = p.z + l.z * off;
        if (L.padAt(x, z, -1) && !L.padAt(x, z, -4)) continue; // not on pad edges
        const nr = L.nearest(x, z);
        if (nr && nr.dist < L.roads[nr.road].half + 1.5) continue; // junctions: would stand on the other road
        // arm (asset +Z) points back across the road
        put('SM_StreetLight', x, z, Math.atan2(-l.x * side, -l.z * side), 1, 0.5, 0.05);
      }
    }
  }

  // --- corner furniture on the circuit from kerb runs: chevrons on the outside, braking boards before
  const c = L.circuit;
  const n = c.samples.length;
  const runs: { from: number; to: number; side: number }[] = [];
  for (let i = 0; i < n; i++) {
    if (c.kerb[i] && !c.kerb[(i - 1 + n) % n]) {
      let j = i;
      while (c.kerb[(j + 1) % n] === c.kerb[i] && j - i < n) j++;
      runs.push({ from: i, to: j, side: c.kerb[i] });
    }
  }
  for (const r of runs) {
    const mid = Math.round((r.from + r.to) / 2) % n;
    const off = -r.side * (c.half + 4.2);
    for (const k of [-12, 0, 12]) {
      const i = (mid + k + n) % n;
      const p = c.samples[i];
      const l = c.left(i);
      const t = c.tangents[i];
      // left-hand corner (kerb on the left) shows "<<" (ChevronR asset), right-hand ">>" (ChevronL)
      put(r.side > 0 ? 'SM_Sign_ChevronR' : 'SM_Sign_ChevronL', p.x + l.x * off, p.z + l.z * off, faceAgainst(t.x, t.z), 1, 0.5, 0.02);
    }
    // braking boards if the approach is straight for 220 m+
    let turn = 0;
    for (let k = 20; k <= 300; k += 10) {
      const a = c.heading((r.from - k + n) % n);
      const b = c.heading((r.from - k + 10 + n) % n);
      turn += Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
      if (turn > 0.2) {
        if (k < 220) turn = -1;
        break;
      }
    }
    if (turn >= 0) {
      for (const [dist, name] of [[100, 'SM_Sign_Marker1'], [200, 'SM_Sign_Marker2'], [300, 'SM_Sign_Marker3']] as const) {
        const i = (r.from - dist + n) % n;
        const p = c.samples[i];
        const l = c.left(i);
        const t = c.tangents[i];
        const o = -r.side * (c.half + 3.5);
        if (L.padAt(p.x + l.x * o, p.z + l.z * o, 2)) continue;
        put(name, p.x + l.x * o, p.z + l.z * o, faceAgainst(t.x, t.z), 1, 0.5, 0.02);
      }
    }
  }

  // --- tyre stacks at both ends of every guardrail (crash cushions)
  for (const rail of L.rails) {
    const path = L.railPath(rail, undefined, 2);
    for (const [a, b] of [[path[0], path[1]], [path[path.length - 1], path[path.length - 2]]]) {
      const dx = a.x - b.x;
      const dz = a.z - b.z;
      const len = Math.hypot(dx, dz) || 1;
      for (const k of [0.9, 1.7]) put('SM_TyreStack', a.x + (dx / len) * k, a.z + (dz / len) * k, 0, 1, 0.5, 0);
    }
  }

  // --- junction signs ~45 m before the hill road turn-offs (right-hand side, facing traffic)
  if (L.roads.length > 1) {
    const hill = L.roads[1];
    for (const end of [hill.samples[0], hill.samples[hill.samples.length - 1]]) {
      const near = L.nearest(end.x, end.z);
      if (!near || near.road !== 0) continue;
      const i = (near.index - 45 + n) % n;
      const p = c.samples[i];
      const l = c.left(i);
      const t = c.tangents[i];
      put('SM_Sign_Junction', p.x - l.x * (c.half + 3), p.z - l.z * (c.half + 3), faceAgainst(t.x, t.z), 1, 0.5, 0.02);
    }
  }

  // --- vegetation: jittered grid, clustered by noise, denser on hills; clear of roads, pads and buildings
  const v = data.vegetation;
  const hf = L.heightfield;
  const cx = hf.minX + hf.sizeX / 2;
  const cz = hf.minZ + hf.sizeZ / 2;
  const blockers = out.filter((p) => CLEAR[p.asset]).map((p) => ({ x: p.x, z: p.z, r: CLEAR[p.asset] }));
  for (const cl of v.clearings ?? []) blockers.push({ x: cl.x, z: cl.z, r: cl.r });
  const N = Math.ceil(v.maxDist / v.spacing);
  for (let gi = -N; gi <= N; gi++) {
    for (let gj = -N; gj <= N; gj++) {
      const h1 = hash01(gi, gj, v.seed);
      const h2 = hash01(gi, gj, v.seed + 1);
      const x = cx + (gi + h1 - 0.5) * v.spacing;
      const z = cz + (gj + h2 - 0.5) * v.spacing;
      if (Math.hypot(x - cx, z - cz) > v.maxDist) continue;
      const hill = L.macro(x, z);
      const cluster = noise(x / 85 + 31, z / 85 - 7);
      const chance = v.density * (cluster > 0.5 ? 1.6 : 0.35) * (hill > 6 ? 1.5 : 1);
      const h3 = hash01(gi, gj, v.seed + 2);
      const near = L.nearest(x, z);
      const roadClear = near ? near.dist - L.roads[near.road].half : 1e3;
      if (L.padAt(x, z, 6) || blockers.some((b) => Math.hypot(x - b.x, z - b.z) < b.r)) continue;
      const minClear = near && near.road === 0 ? v.clearCircuit : v.clearRoad;
      const tint = hash01(gi, gj, v.seed + 3);
      const yaw = h1 * Math.PI * 2;
      if (roadClear < minClear) {
        // bushes may sit a little closer to the road than trees (outside the run-off)
        if (roadClear > minClear - 7 && roadClear > 9 && h3 < 0.22) put('SM_Bush', x, z, yaw, 0.8 + h2 * 0.6, tint, 0.15);
        continue;
      }
      if (h3 > chance) {
        if (hill > 7 && h3 > 0.93) put('SM_Rock', x, z, yaw, 0.6 + h2 * 1.2, tint, 0.2);
        continue;
      }
      const pine = hill > 5 ? h2 < 0.8 : h2 < 0.3;
      put(pine ? 'SM_Tree_Pine' : 'SM_Tree_Broad', x, z, yaw, 0.8 + hash01(gi, gj, v.seed + 4) * 0.5, tint, 0.1);
    }
  }
  return out;
}
