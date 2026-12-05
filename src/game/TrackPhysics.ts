// Rapier colliders for the test track. No DOM use, so Node physics tests can build the same world.
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { TrackLayout } from './trackLayout.ts';

type Rapier = typeof RAPIER_NS;

export const RAIL_OFFSET = 9.0; // metres from centreline
export const RAIL_HEIGHT = 0.78;

export interface Block {
  size: [number, number, number];
  pos: [number, number, number];
  yaw: number;
  pitch: number;
  kind: 'ramp' | 'block';
}

export const BLOCKS: Block[] = [
  { size: [6, 0.4, 9], pos: [-30, 0.55, 60], yaw: 0, pitch: -0.13, kind: 'ramp' },
  { size: [6, 0.4, 7], pos: [-45, 0.35, 90], yaw: 0, pitch: 0.09, kind: 'ramp' },
  { size: [2, 1.2, 2], pos: [-28, 0.6, 20], yaw: 0.4, pitch: 0, kind: 'block' },
  { size: [2, 1.2, 2], pos: [-36, 0.6, 28], yaw: 0.4, pitch: 0, kind: 'block' },
  { size: [2, 1.2, 2], pos: [-24, 0.6, 34], yaw: 0.4, pitch: 0, kind: 'block' },
];

export function buildTrackPhysics(R: Rapier, world: RAPIER_NS.World, layout: TrackLayout) {
  // uneven ground around the track (flat road), flat ground further out
  const hf = layout.heightfield;
  const { nrows, ncols, heights } = layout.buildHeights();
  world.createCollider(
    R.ColliderDesc.heightfield(nrows, ncols, heights, { x: hf.sizeX, y: 1, z: hf.sizeZ })
      .setTranslation(hf.minX + hf.sizeX / 2, 0, hf.minZ + hf.sizeZ / 2)
      .setFriction(0.9),
  );
  world.createCollider(R.ColliderDesc.cuboid(1500, 1, 1500).setTranslation(0, -1, 0).setFriction(0.9));

  // guardrails: one thin box per 2 m segment
  for (const rail of layout.rails) {
    const path = layout.railPath(rail, RAIL_OFFSET);
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i];
      const b = path[i + 1];
      const len = a.distanceTo(b);
      const mid = a.clone().add(b).multiplyScalar(0.5);
      const yaw = Math.atan2(b.x - a.x, b.z - a.z);
      world.createCollider(
        R.ColliderDesc.cuboid(0.12, RAIL_HEIGHT / 2, len / 2 + 0.06)
          .setTranslation(mid.x, RAIL_HEIGHT / 2, mid.z)
          .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
          .setFriction(0.22)
          .setRestitution(0.05),
      );
    }
  }

  for (const b of BLOCKS) {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(b.pitch, b.yaw, 0, 'YXZ'));
    world.createCollider(
      R.ColliderDesc.cuboid(b.size[0] / 2, b.size[1] / 2, b.size[2] / 2)
        .setTranslation(...b.pos)
        .setRotation(q)
        .setFriction(0.6),
    );
  }
}
