// City scenery placements (street lights, corner chevrons, start gantry, park trees) and building colliders.
// Node-safe: physics tests build the same colliders as the game.
import type { CityPlan } from './cityGen.ts';
import type { Placement } from './scenery.ts';
import { CITY_CURB } from './trackLayout.ts';
import { cityProps } from './cityProps.ts';

export interface BoxCollider {
  x: number;
  z: number;
  hx: number;
  hz: number;
  h: number;
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Street width of the line an axis-aligned circuit leg runs on. */
function legWidth(plan: CityPlan, a: number[], b: number[]) {
  const s = plan.spec;
  if (a[0] === b[0]) return s.avenues.x.includes(a[0]) ? s.avenues.width : s.street;
  return s.avenues.z.includes(a[1]) ? s.avenues.width : s.street;
}

export function cityScenery(plan: CityPlan): Placement[] {
  const out: Placement[] = [];
  const R = rng(plan.spec.seed ^ 0x5eed);
  const put = (asset: string, x: number, z: number, yaw: number, scale = 1, tint = 0.5) =>
    out.push({ asset, x, y: CITY_CURB, z, yaw, scale, tint });
  const inBlock = (x: number, z: number, pad = 0) =>
    plan.blocks.some((b) => x > b.x0 + pad && x < b.x1 - pad && z > b.z0 + pad && z < b.z1 - pad);
  const nearCross = (x: number, z: number, axis: 'x' | 'z', gap: number) =>
    plan.intersections.some((c) => (axis === 'x' ? Math.abs(z - c.z) < c.wz / 2 + gap && Math.abs(x - c.x) < 30 : Math.abs(x - c.x) < c.wx / 2 + gap && Math.abs(z - c.z) < 30));

  // street lights on both sidewalks of every circuit leg, staggered, arms reaching over the road
  plan.legs.forEach(({ a, b }, li) => {
    const w = legWidth(plan, a, b);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const dx = (b[0] - a[0]) / len;
    const dz = (b[1] - a[1]) / len;
    const axis = a[0] === b[0] ? 'x' : 'z';
    const every = 38;
    for (const side of [1, -1]) {
      // left of travel = (dz, -dx)
      const lx = dz * side;
      const lz = -dx * side;
      for (let d = (side > 0 ? 8 : 27) + (li % 3) * 4; d < len - 8; d += every) {
        const x = a[0] + dx * d + lx * (w / 2 + 1.1);
        const z = a[1] + dz * d + lz * (w / 2 + 1.1);
        if (!inBlock(x, z, 0.3) || nearCross(x, z, axis, 5)) continue;
        put('SM_StreetLight', x, z, Math.atan2(-lx, -lz));
      }
    }
  });

  // chevrons on the outside of every circuit corner, facing the approaching car
  const nodes = plan.spec.circuit;
  const n = nodes.length;
  for (let k = 0; k < n; k++) {
    const P = nodes[k];
    const A = nodes[(k - 1 + n) % n];
    const C = nodes[(k + 1) % n];
    const lin = Math.hypot(P[0] - A[0], P[1] - A[1]);
    const lout = Math.hypot(C[0] - P[0], C[1] - P[1]);
    const din = [(P[0] - A[0]) / lin, (P[1] - A[1]) / lin];
    const dout = [(C[0] - P[0]) / lout, (C[1] - P[1]) / lout];
    const cross = din[0] * dout[1] - din[1] * dout[0];
    if (Math.abs(cross) < 1e-6) continue;
    const wIn = legWidth(plan, A, P);
    const wOut = legWidth(plan, P, C);
    const left = [din[1], -din[0]];
    const turnLeft = dout[0] * left[0] + dout[1] * left[1] > 0;
    for (const extra of [-1.6, 1.6]) {
      const ahead = wOut / 2 + 2.2;
      const lat = wIn / 2 + 2.2 + extra + 1.6;
      const x = P[0] + din[0] * ahead - dout[0] * lat;
      const z = P[1] + din[1] * ahead - dout[1] * lat;
      if (!inBlock(x, z, 0.4)) continue;
      put(turnLeft ? 'SM_Sign_ChevronL' : 'SM_Sign_ChevronR', x, z, Math.atan2(-din[0], -din[1]));
    }
  }

  // start/finish gantry spanning the avenue (scaled so its legs stand on the sidewalks)
  const s0 = nodes[0];
  const s1 = nodes[1];
  const w0 = legWidth(plan, s0, s1);
  put('SM_Gantry_Start', s0[0], s0[1], Math.atan2(s1[0] - s0[0], s1[1] - s0[1]) + Math.PI, (w0 + 1.6) / 16);

  // park: trees on a jittered grid, clear of the edges
  for (const bl of plan.blocks) {
    if (bl.kind !== 'park') continue;
    for (let x = bl.x0 + 9; x < bl.x1 - 6; x += 13) {
      for (let z = bl.z0 + 9; z < bl.z1 - 6; z += 13) {
        if (R() < 0.25) continue;
        const jx = x + (R() - 0.5) * 7;
        const jz = z + (R() - 0.5) * 7;
        put('SM_Tree_Broad', jx, jz, R() * Math.PI * 2, 0.8 + R() * 0.5, R());
      }
    }
  }
  out.push(...cityProps(plan));
  return out;
}

/** One box per building (lowest tier is the full footprint). */
export function cityColliders(plan: CityPlan): BoxCollider[] {
  return plan.buildings.map((b) => ({
    x: (b.x0 + b.x1) / 2, z: (b.z0 + b.z1) / 2, hx: (b.x1 - b.x0) / 2, hz: (b.z1 - b.z0) / 2, h: b.tiers[0].y1,
  }));
}
