import * as THREE from 'three';

/** M1 chase camera: damped follow behind the car. (M2 adds close/hood/cockpit modes, orbit and collision.) */
export class ChaseCamera {
  distance = 6.2;
  height = 2.0;
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private initialised = false;

  constructor(readonly camera: THREE.PerspectiveCamera) {}

  update(dt: number, carPos: THREE.Vector3, carQuat: THREE.Quaternion, speed: number) {
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(carQuat);
    fwd.y = 0;
    fwd.normalize();
    const dist = this.distance + Math.min(Math.abs(speed) * 0.025, 1.6);
    const desired = carPos.clone().addScaledVector(fwd, -dist).add(new THREE.Vector3(0, this.height, 0));
    const target = carPos.clone().add(new THREE.Vector3(0, 1.0, 0)).addScaledVector(fwd, 2.5);
    if (!this.initialised) {
      this.pos.copy(desired);
      this.look.copy(target);
      this.initialised = true;
    }
    const k = 1 - Math.exp(-dt * 6);
    const kl = 1 - Math.exp(-dt * 12);
    this.pos.lerp(desired, k);
    this.pos.y = Math.max(this.pos.y, carPos.y + 0.8);
    this.look.lerp(target, kl);
    this.camera.position.copy(this.pos);
    this.camera.lookAt(this.look);
    const fov = 60 + Math.min(Math.abs(speed) * 0.12, 9);
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov += (fov - this.camera.fov) * k;
      this.camera.updateProjectionMatrix();
    }
  }
}
