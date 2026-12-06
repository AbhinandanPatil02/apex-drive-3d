// Beach props (huts, lifeguard towers, umbrellas + loungers, pier, rocks, lighthouse ...) from the Blender beach
// kit. Owned by the beach-props work (C1); called from TestTrack.ts on maps with a coastline. Node-safe:
// placements also feed the physics colliders (COLLIDERS in scenery.ts).
//
// Kit: blender/scripts/beach_kit.py -> beach.glb. Every asset is one merged draw (+1 for the lighthouse lantern).
// Assets face -Y in Blender = +Z here; "facing the sea" = facing along the shoreline normal (towards +X).
import { coastS, type Coast, type TrackLayout } from './trackLayout.ts';
import type { Placement } from './scenery.ts';
import { palmSpots } from './beach.ts';

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Seaward normal of the shoreline at z (unit x, z). */
function seaward(c: Coast, z: number): [number, number] {
  let d = 0;
  for (const [a, len, ph] of c.waves) d += a * ((2 * Math.PI) / len) * Math.cos((2 * Math.PI * z) / len + ph);
  // shoreline x(z) = c.x + sum(...); tangent (d, 1); seaward normal (1, -d)
  const n = Math.hypot(1, d);
  return [1 / n, -d / n];
}

/** Shoreline x at z, and the point at signed distance s along the seaward normal. */
function at(c: Coast, z: number, s: number): [number, number] {
  let sx = c.x;
  for (const [a, len, ph] of c.waves) sx += a * Math.sin((2 * Math.PI * z) / len + ph);
  const [nx, nz] = seaward(c, z);
  return [sx + nx * s, z + nz * s];
}

export function beachProps(L: TrackLayout): Placement[] {
  const c = L.data.terrain.coast;
  if (!c) return [];
  const out: Placement[] = [];
  const R = rng(0xbeac4);
  const hf = L.heightfield;
  const zMin = hf.minZ + 30;
  const zMax = hf.minZ + hf.sizeZ - 30;
  const palms = palmSpots(L);
  const clear = (x: number, z: number, road: number, palm = 4.5) =>
    L.roadDistance(x, z) > road &&
    palms.every((p) => Math.hypot(p.x - x, p.z - z) > palm) &&
    out.every((p) => Math.hypot(p.x - x, p.z - z) > 5);
  const put = (asset: string, x: number, z: number, yaw: number, y = L.heightAt(x, z), scale = 1) =>
    out.push({ asset, x, y, z, yaw, scale, tint: 0.5 });
  const yawSea = (z: number) => {
    const [nx, nz] = seaward(c, z);
    return Math.atan2(nx, nz);
  };

  // ---- wooden pier into the sea near z = 150: 10 m sections from the wet sand out past the surf
  const pierZ = 150;
  const [nx, nz] = seaward(c, pierZ);
  const pierYaw = Math.atan2(nx, nz);
  for (let k = 0; k < 7; k++) {
    const [x, z] = at(c, pierZ, -4 + k * 10);
    put('SM_PierSection', x, z, pierYaw, 0);
  }
  const nearPier = (x: number, z: number) => {
    const [px, pz] = at(c, pierZ, 0);
    // distance from the pier's centre line
    const dx = x - px;
    const dz = z - pz;
    return Math.abs(dx * nz - dz * nx) < 8 && dx * nx + dz * nz > -12;
  };

  // ---- lifeguard towers on the sand, every ~140 m, looking out to sea
  for (let z = zMin + 40; z < zMax - 60; z += 140) {
    for (let tries = 0; tries < 6; tries++) {
      const zz = z + tries * 9;
      const [x, z2] = at(c, zz, -18);
      if (!clear(x, z2, 14) || nearPier(x, z2)) continue;
      put('SM_LifeguardTower', x, z2, yawSea(zz));
      break;
    }
  }

  // ---- beach huts / cafe kiosks at the back of the sand, in a few small rows
  for (const z0 of [-150, 20, 230]) {
    for (let i = 0; i < 3; i++) {
      const zz = z0 + i * 5.5;
      const [x, z2] = at(c, zz, -35);
      if (!clear(x, z2, 10, 4)) continue;
      put('SM_BeachHut', x, z2, yawSea(zz));
    }
  }

  // ---- parasols + loungers in loose clusters on the dry sand
  for (let z = zMin + 20; z < zMax - 20; z += 40 + R() * 24) {
    const n = 1 + Math.floor(R() * 3);
    for (let i = 0; i < n; i++) {
      const zz = z + i * 4.2 + R() * 1.5;
      const [x, z2] = at(c, zz, -30 + R() * 18);
      if (!clear(x, z2, 10) || nearPier(x, z2)) continue;
      put('SM_BeachSet', x, z2, yawSea(zz) + (R() - 0.5) * 0.5);
    }
  }

  // ---- headland (north): rocks along the waterline and a lighthouse on the highest open ground near the sea
  if (zMax > 360) {
    let best: [number, number, number] | null = null;
    for (let z = 370; z < zMax; z += 6) {
      for (let s = -40; s <= -10; s += 5) {
        const [x, z2] = at(c, z, s);
        if (L.roadDistance(x, z2) < 22) continue;
        const h = L.heightAt(x, z2);
        if (!best || h > best[2]) best = [x, z2, h];
      }
    }
    if (best) put('SM_Lighthouse', best[0], best[1], yawSea(best[1]), best[2] - 0.3);
    for (let z = 370; z < zMax; z += 11 + R() * 10) {
      const [x, z2] = at(c, z, -3 + R() * 10);
      if (L.roadDistance(x, z2) < 12) continue;
      put('SM_Rock', x, z2, R() * Math.PI * 2, L.heightAt(x, z2) - 0.3, 1.2 + R() * 1.6);
    }
  }
  return out.filter((p) => coastS(c, p.x, p.z) < 80);
}
