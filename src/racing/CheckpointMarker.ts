import * as THREE from 'three';
import type { TrackLayout } from '../game/trackLayout.ts';
import type { Gate } from '../../shared/checkpoints.ts';

/** Visual only. Gate validation stays with LapTracker and the multiplayer server. */
export class CheckpointMarker extends THREE.Group {
  private material = new THREE.MeshBasicMaterial({ toneMapped: false, fog: false });
  private current?: Gate;
  private chevron = new THREE.Group();

  constructor(halfWidth: number) {
    super();
    this.name = 'NextCheckpoint';
    this.visible = false;
    this.add(this.chevron);
    const post = new THREE.BoxGeometry(.32, 5, .32);
    const bar = new THREE.BoxGeometry(1.65, .38, .24);
    for (const side of [-1, 1]) {
      const pole = new THREE.Mesh(post, this.material);
      pole.position.set(side * (halfWidth + .4), 1.7, 0);
      const arrow = new THREE.Mesh(bar, this.material);
      arrow.position.set(side * .64, 0, 0);
      arrow.rotation.z = side * .6;
      this.add(pole);
      this.chevron.add(arrow);
    }
  }

  /** Keep the pointer readable on distant bends, even when the gate is seen edge-on. */
  faceDriver(position: THREE.Vector3) {
    if (!this.visible) return;
    const size = THREE.MathUtils.clamp(this.position.distanceTo(position) / 42, 1, 5);
    this.chevron.scale.setScalar(size);
    this.chevron.position.y = 4.55 + (size - 1) * 2;
    this.chevron.rotation.y = Math.atan2(position.x - this.position.x, position.z - this.position.z) - this.rotation.y;
  }

  pointTo(layout: TrackLayout, gate: Gate | undefined, line: boolean) {
    if (gate === this.current) return;
    this.current = gate;
    this.visible = !!gate;
    if (!gate) return;
    this.position.set(gate.x, layout.heightAt(gate.x, gate.z), gate.z);
    this.rotation.y = Math.atan2(gate.dx, gate.dz);
    this.material.color.setHex(line ? 0xffcf3f : 0x49ffdf);
  }
}
