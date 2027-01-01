import * as THREE from 'three';
import type { TrackLayout } from './trackLayout.ts';
import type { Placement } from './scenery.ts';

/** One draw for all rail lights. No per-post lights or shadow maps. */
export function turnLights(layout: TrackLayout, scenery: Placement[]) {
  const bars: THREE.Matrix4[] = [];
  const bar = new THREE.Object3D();
  for (const rail of layout.rails) {
    const path = layout.railPath(rail);
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      bar.position.lerpVectors(a, b, 0.5);
      bar.lookAt(b);
      bar.position.y += 0.8;
      bar.scale.z = a.distanceTo(b) * 0.78;
      bar.updateMatrix();
      bars.push(bar.matrix.clone());
    }
  }
  for (const p of scenery) {
    if (p.asset !== 'SM_Barrier') continue;
    bar.position.set(p.x, p.y + 0.85, p.z);
    bar.rotation.set(0, p.yaw + Math.PI / 2, 0);
    bar.scale.z = 2.65;
    bar.updateMatrix();
    bars.push(bar.matrix.clone());
  }
  const material = new THREE.MeshBasicMaterial({ toneMapped: false });
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.15, 0.11, 1), material, bars.length);
  mesh.name = 'TurnLights';
  bars.forEach((m, i) => mesh.setMatrixAt(i, m));
  return mesh;
}
