// City street props (street lamps on every street, traffic lights, shelters, benches, bins, hydrants, kiosks,
// rooftop billboards) from the Blender city kit (blender/scripts/city_kit.py -> city_props.glb).
// Owned by the city-props work (C1); called from cityScenery.ts. Node-safe: placements also feed the physics
// colliders (COLLIDERS in scenery.ts).
//
// Budget (phones / Low: <= 120 draws in the city at night): every prop is flat-coloured and non-metal, so it is
// one merged draw (+ one for its lit part). Traffic lights only at intersections on the circuit.
import type { CityPlan, StreetSeg } from './cityGen.ts';
import type { Placement } from './scenery.ts';
import { CITY_CURB } from './trackLayout.ts';

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Is (x, z) on the circuit (same test as cityGen's onCircuit)? */
export function onCircuitOf(plan: CityPlan) {
  return (x: number, z: number) =>
    plan.legs.some(({ a, b }) => {
      if (a[0] === b[0] && Math.abs(x - a[0]) < 0.5) return z >= Math.min(a[1], b[1]) - 0.5 && z <= Math.max(a[1], b[1]) + 0.5;
      if (a[1] === b[1] && Math.abs(z - a[1]) < 0.5) return x >= Math.min(a[0], b[0]) - 0.5 && x <= Math.max(a[0], b[0]) + 0.5;
      return false;
    });
}

export function segOnCircuit(plan: CityPlan, s: StreetSeg) {
  const mid = (s.from + s.to) / 2;
  const on = onCircuitOf(plan);
  return s.axis === 'x' ? on(s.at, mid) : on(mid, s.at);
}

/** Grid slots / start line: keep the start area clear (x = 60, z -112 .. -52). */
const nearStart = (x: number, z: number) => Math.abs(x - 60) < 18 && z > -116 && z < -50;

export function cityProps(plan: CityPlan): Placement[] {
  const out: Placement[] = [];
  const R = rng(plan.spec.seed ^ 0xc17e);
  const put = (asset: string, x: number, z: number, yaw: number, y = CITY_CURB, scale = 1) => {
    if (nearStart(x, z)) return;
    out.push({ asset, x, y, z, yaw, scale, tint: 0.5 });
  };
  const onCircuit = onCircuitOf(plan);

  // ---- along every street segment, both sidewalks
  for (const s of plan.segments) {
    const circuit = segOnCircuit(plan, s);
    const len = s.to - s.from;
    const avenue = s.width > 16;
    for (const side of [1, -1]) {
      // position at distance d along the segment, `off` metres from the curb into the sidewalk
      const at = (d: number, off: number): [number, number] => {
        const lat = s.at + side * (s.width / 2 + off);
        const along = s.from + d;
        return s.axis === 'x' ? [lat, along] : [along, lat];
      };
      // facing the road: front (+Z) points back across the curb
      const yaw = s.axis === 'x' ? Math.atan2(-side, 0) : Math.atan2(0, -side);
      const taken: number[] = [];
      const free = (d: number, gap: number) => taken.every((t) => Math.abs(t - d) > gap);

      // street lamps on non-circuit streets (circuit streets already have them, see cityScenery.ts)
      if (!circuit) {
        for (let d = side > 0 ? 10 : 34; d < len - 7; d += 48) {
          const [x, z] = at(d, 1.1);
          put('SM_StreetLight', x, z, yaw);
          taken.push(d);
        }
      }

      // a bus shelter on most avenue sides and some streets, mid-block
      if (len > 40 && (avenue ? R() < 0.7 : R() < 0.22)) {
        const d = len * (0.35 + R() * 0.3);
        if (free(d, 4)) {
          const [x, z] = at(d, 2.5);
          put('SM_BusShelter', x, z, yaw);
          taken.push(d - 2, d, d + 2);
        }
      }
      // newsstand near one end of some sides
      if (R() < 0.18) {
        const d = R() < 0.5 ? 9 : len - 9;
        if (free(d, 4)) {
          const [x, z] = at(d, 2.4);
          put('SM_Kiosk', x, z, yaw);
          taken.push(d);
        }
      }
      // small furniture every ~28 m: back half of the sidewalk (2.2-3.0 m from the curb) so lamp poles at 1.1 m
      // and the curb stay clear; on the circuit everything is >= 2 m from the curb anyway
      for (let d = 6 + R() * 8; d < len - 5; d += 22 + R() * 12) {
        if (!free(d, 2.6)) continue;
        const r = R();
        const off = 2.3 + R() * 0.6;
        const [x, z] = at(d, off);
        if (r < 0.2) put('SM_Bench', x, z, yaw);
        else if (r < 0.4) put('SM_Bin', x, z, yaw);
        else if (r < 0.52) put('SM_Hydrant', ...at(d, 2.0), yaw);
        else if (r < 0.67) put('SM_Planter', x, z, yaw);
        else if (r < 0.77) {
          put('SM_ParkingMeter', ...at(d, 1.9), yaw);
        } else if (r < 0.83) put('SM_Mailbox', x, z, yaw);
        else if (!circuit && r < 0.9) {
          for (const k of [-0.9, 0.9]) put('SM_Bollard', ...at(d + k, 1.5), yaw);
        } else continue;
        taken.push(d);
      }
    }
  }

  // ---- traffic lights at the intersections the circuit runs through: one per approach, on its right-hand
  // corner, mast arm over the approaching lanes. Green for the circuit street, red for the cross streets.
  for (const c of plan.intersections) {
    if (!onCircuit(c.x, c.z)) continue;
    const approaches: { dx: number; dz: number; seg: StreetSeg }[] = [];
    for (const s of plan.segments) {
      if (s.axis === 'x' && Math.abs(s.at - c.x) < 0.5) {
        if (Math.abs(s.to - (c.z - c.wz / 2)) < 1) approaches.push({ dx: 0, dz: 1, seg: s });
        if (Math.abs(s.from - (c.z + c.wz / 2)) < 1) approaches.push({ dx: 0, dz: -1, seg: s });
      } else if (s.axis === 'z' && Math.abs(s.at - c.z) < 0.5) {
        if (Math.abs(s.to - (c.x - c.wx / 2)) < 1) approaches.push({ dx: 1, dz: 0, seg: s });
        if (Math.abs(s.from - (c.x + c.wx / 2)) < 1) approaches.push({ dx: -1, dz: 0, seg: s });
      }
    }
    for (const { dx, dz, seg } of approaches) {
      // right of travel = (-dz, dx); half widths: own street laterally, cross street along
      const lat = (dx === 0 ? c.wx : c.wz) / 2 + 1.0;
      const along = (dx === 0 ? c.wz : c.wx) / 2 + 1.0;
      const x = c.x - dz * lat - dx * along;
      const z = c.z + dx * lat - dz * along;
      put(segOnCircuit(plan, seg) ? 'SM_TrafficLight_Go' : 'SM_TrafficLight_Stop', x, z, Math.atan2(-dx, -dz));
    }
  }

  // ---- rooftop billboards on mid-rise buildings, facing their nearest street (lit at night)
  let boards = 0;
  for (const b of plan.buildings) {
    if (boards >= 14) break;
    const top = b.tiers[b.tiers.length - 1];
    const w = top.x1 - top.x0;
    const dpt = top.z1 - top.z0;
    if (b.h < 14 || b.h > 48 || Math.min(w, dpt) < 11 || R() > 0.22) continue;
    const bl = plan.blocks.find((k) => b.x0 >= k.x0 - 0.5 && b.x1 <= k.x1 + 0.5 && b.z0 >= k.z0 - 0.5 && b.z1 <= k.z1 + 0.5);
    if (!bl) continue;
    // nearest block edge = the street it looks at
    const dists = [
      { d: b.x0 - bl.x0, fx: -1, fz: 0 },
      { d: bl.x1 - b.x1, fx: 1, fz: 0 },
      { d: b.z0 - bl.z0, fx: 0, fz: -1 },
      { d: bl.z1 - b.z1, fx: 0, fz: 1 },
    ].sort((p, q) => p.d - q.d)[0];
    const cx = (top.x0 + top.x1) / 2;
    const cz = (top.z0 + top.z1) / 2;
    const x = dists.fx ? (dists.fx > 0 ? top.x1 - 2 : top.x0 + 2) : cx;
    const z = dists.fz ? (dists.fz > 0 ? top.z1 - 2 : top.z0 + 2) : cz;
    out.push({ asset: 'SM_Billboard', x, y: top.y1, z, yaw: Math.atan2(dists.fx, dists.fz), scale: 1, tint: 0.5 });
    boards++;
  }
  return out;
}
