// Rapier colliders for the world. No DOM use, so Node physics tests can build the same world.
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { TrackLayout } from './trackLayout.ts';
import { COLLIDERS, type Placement } from './scenery.ts';

type Rapier = typeof RAPIER_NS;

/** Circuit guardrail distance from the centreline (half width + 2.5 m). Other roads: layout.railOffset(rail). */
export const RAIL_OFFSET = 9.0;
export const RAIL_HEIGHT = 0.78;

/** Axis-aligned solid box standing on the ground (city buildings). */
export interface GroundBox {
  x: number;
  z: number;
  hx: number;
  hz: number;
  h: number;
}

export function buildTrackPhysics(R: Rapier, world: RAPIER_NS.World, layout: TrackLayout, scenery: Placement[] = [], boxes: GroundBox[] = []) {
  for (const b of boxes) {
    world.createCollider(R.ColliderDesc.cuboid(b.hx, b.h / 2, b.hz).setTranslation(b.x, b.h / 2, b.z).setFriction(0.35).setRestitution(0.05));
  }
  // ground: one heightfield over the whole drivable area (roads flat across, embankments, bumpy grass, hills)
  const hf = layout.heightfield;
  const { nrows, ncols, heights } = layout.buildHeights();
  world.createCollider(
    R.ColliderDesc.heightfield(nrows, ncols, heights, { x: hf.sizeX, y: 1, z: hf.sizeZ })
      .setTranslation(hf.minX + hf.sizeX / 2, 0, hf.minZ + hf.sizeZ / 2)
      .setFriction(0.9),
  );
  // safety floor + invisible boundary walls at the edge of the heightfield
  const cx = hf.minX + hf.sizeX / 2;
  const cz = hf.minZ + hf.sizeZ / 2;
  world.createCollider(R.ColliderDesc.cuboid(hf.sizeX, 1, hf.sizeZ).setTranslation(cx, -6, cz));
  const wallH = 60;
  for (const [x, z, hx, hz] of [
    [hf.minX - 1, cz, 1, hf.sizeZ / 2 + 2], [hf.minX + hf.sizeX + 1, cz, 1, hf.sizeZ / 2 + 2],
    [cx, hf.minZ - 1, hf.sizeX / 2 + 2, 1], [cx, hf.minZ + hf.sizeZ + 1, hf.sizeX / 2 + 2, 1],
  ]) {
    world.createCollider(R.ColliderDesc.cuboid(hx, wallH, hz).setTranslation(x, wallH - 10, z).setFriction(0.3));
  }

  // guardrails: one thin box per 2 m segment, following the slope
  for (const rail of layout.rails) {
    const path = layout.railPath(rail);
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i];
      const b = path[i + 1];
      const len = a.distanceTo(b);
      const mid = a.clone().add(b).multiplyScalar(0.5);
      const dir = b.clone().sub(a).normalize();
      // yaw from XZ, then pitch along the slope (keeps the box upright)
      const yaw = Math.atan2(dir.x, dir.z);
      const pitch = -Math.asin(Math.max(-1, Math.min(1, dir.y)));
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
      world.createCollider(
        R.ColliderDesc.cuboid(0.12, RAIL_HEIGHT / 2, len / 2 + 0.06)
          .setTranslation(mid.x, mid.y + RAIL_HEIGHT / 2, mid.z)
          .setRotation(q)
          .setFriction(0.22)
          .setRestitution(0.05),
      );
    }
  }

  // scenery: static colliders for buildings, poles, barriers, signs, tree trunks, rocks (inside the drivable area)
  const hfMaxX = hf.minX + hf.sizeX;
  const hfMaxZ = hf.minZ + hf.sizeZ;
  for (const p of scenery) {
    const shapes = COLLIDERS[p.asset];
    if (!shapes || p.x < hf.minX || p.x > hfMaxX || p.z < hf.minZ || p.z > hfMaxZ) continue;
    const q = { x: 0, y: Math.sin(p.yaw / 2), z: 0, w: Math.cos(p.yaw / 2) };
    const cs = Math.cos(p.yaw);
    const sn = Math.sin(p.yaw);
    for (const s of shapes) {
      const [ox, oy, oz] = s.offset.map((v) => v * p.scale);
      // rotate the local offset by yaw (three.js Y rotation)
      const wx = p.x + ox * cs + oz * sn;
      const wz = p.z - ox * sn + oz * cs;
      const desc = s.kind === 'box'
        ? R.ColliderDesc.cuboid(s.half[0] * p.scale, s.half[1] * p.scale, s.half[2] * p.scale)
        : R.ColliderDesc.cylinder(s.halfH * p.scale, s.r * p.scale);
      world.createCollider(desc.setTranslation(wx, p.y + oy, wz).setRotation(q).setFriction(0.5).setRestitution(0.05));
    }
  }
}