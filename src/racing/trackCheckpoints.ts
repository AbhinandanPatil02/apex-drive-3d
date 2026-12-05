import type { Gate } from '../../shared/checkpoints.ts';
import type { TrackLayout } from '../game/trackLayout.ts';

/**
 * Checkpoint gates around the circuit (road 0): gate 0 on the start/finish line (circuit sample 0), the rest
 * roughly every `spacing` metres, nudged away from junctions so a gate never also spans another road.
 */
export function circuitGates(layout: TrackLayout, spacing = 150, margin = 8): Gate[] {
  const road = layout.roads[0];
  const n = road.samples.length;
  const half = road.half + margin;
  const others = layout.roads.filter((r) => r !== road);
  const clearOfOthers = (i: number) => {
    const p = road.samples[i];
    for (const r of others) {
      for (const q of r.samples) {
        if (Math.hypot(q.x - p.x, q.z - p.z) < half + r.half + 12) return false;
      }
    }
    return true;
  };
  const count = Math.max(3, Math.round(n / spacing));
  const gates: Gate[] = [];
  for (let k = 0; k < count; k++) {
    let i = Math.round((k * n) / count);
    if (k > 0 && !clearOfOthers(i)) {
      // search outward for the closest clear sample
      for (let d = 1; d < spacing / 2; d++) {
        if (clearOfOthers((i + d) % n)) {
          i = (i + d) % n;
          break;
        }
        if (clearOfOthers((i - d + n) % n)) {
          i = (i - d + n) % n;
          break;
        }
      }
    }
    const p = road.samples[i];
    const t = road.tangents[i];
    gates.push({ x: p.x, z: p.z, dx: t.x, dz: t.z, half });
  }
  return gates;
}
