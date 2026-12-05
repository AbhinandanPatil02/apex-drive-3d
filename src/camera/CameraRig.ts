import * as THREE from 'three';
import type { Vec3 } from '../config/cars.ts';

export type CameraMode = 'chaseFar' | 'chaseClose' | 'hood' | 'cockpit';
export const CAMERA_MODES: CameraMode[] = ['chaseFar', 'chaseClose', 'hood', 'cockpit'];
export const CAMERA_LABELS: Record<CameraMode, string> = {
  chaseFar: 'Chase (far)', chaseClose: 'Chase (close)', hood: 'Hood', cockpit: 'Cockpit',
};

export interface CameraSettings {
  distance: number; // multiplier on chase distance
  height: number; // multiplier on chase height
  sensitivity: number; // orbit drag sensitivity
  mouseLook?: number; // head-look drag sensitivity in hood / cockpit views
}

/** Returns distance to the first obstacle along a ray (excluding the player's car), or null. */
export type CameraRaycast = (origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number) => number | null;

export interface CarView {
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  speed: number; // signed m/s
  cockpit: Vec3;
  hood: Vec3;
}

const UP = new THREE.Vector3(0, 1, 0);
const CHASE = {
  chaseFar: { dist: 6.6, height: 2.05, look: 1.05, fov: 60 },
  chaseClose: { dist: 4.4, height: 1.5, look: 0.95, fov: 64 },
};

/**
 * Four camera modes cycled with C. Chase cams follow with damped position and a lagging heading
 * (so turns swing the view), avoid clipping through scenery with a raycast, and shake on rough
 * ground and crashes. Mouse/touch drag orbits; the view springs back after release.
 */
export class CameraRig {
  mode: CameraMode = 'chaseFar';
  settings: CameraSettings = { distance: 1, height: 1, sensitivity: 1 };
  shake = 0; // externally driven 0..1
  /** nitro 0..1: widens FOV for a sense of speed */
  boost = 0;
  private boostFov = 0;
  /** braking 0..1 (deceleration): the view lurches forward and dips like a body under hard braking */
  brake = 0;
  private lurch = 0; // damped spring following `brake`, so it rebounds when the brake is released
  private lurchVel = 0;

  private orbitYaw = 0;
  private orbitPitch = 0;
  private dragging = false;
  private releaseTimer = 0;
  private heading = 0;
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private blendFromPos = new THREE.Vector3();
  private blendFromQuat = new THREE.Quaternion();
  private blend = 1;
  private initialised = false;
  private time = 0;

  constructor(readonly camera: THREE.PerspectiveCamera, private raycast: CameraRaycast, dom: HTMLElement) {
    let lastX = 0;
    let lastY = 0;
    let pointerId = -1;
    dom.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || pointerId !== -1) return;
      // touches on UI controls never reach the canvas; any canvas drag orbits the camera
      pointerId = e.pointerId;
      this.dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      dom.setPointerCapture(e.pointerId);
    });
    dom.addEventListener('pointermove', (e) => {
      if (e.pointerId !== pointerId) return;
      const inCar = this.mode === 'hood' || this.mode === 'cockpit';
      const s = 0.005 * (inCar ? this.settings.mouseLook ?? 1 : this.settings.sensitivity);
      this.orbitYaw -= (e.clientX - lastX) * s;
      this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + (e.clientY - lastY) * s, -0.35, 0.9);
      lastX = e.clientX;
      lastY = e.clientY;
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      pointerId = -1;
      this.dragging = false;
      this.releaseTimer = 0;
    };
    dom.addEventListener('pointerup', end);
    dom.addEventListener('pointercancel', end);
  }

  setMode(mode: CameraMode) {
    if (mode === this.mode) return;
    this.blendFromPos.copy(this.camera.position);
    this.blendFromQuat.copy(this.camera.quaternion);
    this.blend = 0;
    this.mode = mode;
    this.orbitYaw = 0;
    this.orbitPitch = 0;
  }

  next() {
    this.setMode(CAMERA_MODES[(CAMERA_MODES.indexOf(this.mode) + 1) % CAMERA_MODES.length]);
    return this.mode;
  }

  /** Snap (no damping) — after resets/teleports. */
  snap() {
    this.initialised = false;
  }

  update(dt: number, car: CarView) {
    this.boostFov += (this.boost * 9 - this.boostFov) * (1 - Math.exp(-dt * (this.boost > this.boostFov / 9 ? 5 : 2)));
    // brake lurch: under-damped spring (stiffness 70, damping 10) -> quick dive, small rebound on release
    const h = Math.min(dt, 1 / 30);
    this.lurchVel += ((this.brake - this.lurch) * 70 - this.lurchVel * 10) * h;
    this.lurch += this.lurchVel * h;
    this.time += dt;
    // orbit springs back after release
    if (!this.dragging) {
      this.releaseTimer += dt;
      if (this.releaseTimer > 0.5) {
        const k = 1 - Math.exp(-dt * 3.5);
        this.orbitYaw += this.wrap(-this.orbitYaw) * k;
        this.orbitPitch += -this.orbitPitch * k;
      }
    }
    const carFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(car.quat);
    const carHeading = Math.atan2(carFwd.x, carFwd.z);
    if (!this.initialised) this.heading = carHeading;
    // heading lags the car (more at speed, never more than ~35 degrees)
    const lag = 1 - Math.exp(-dt * 5);
    this.heading += this.wrap(carHeading - this.heading) * lag;
    const maxLag = 0.6;
    const diff = this.wrap(carHeading - this.heading);
    if (Math.abs(diff) > maxLag) this.heading = carHeading - Math.sign(diff) * maxLag;

    let targetPos: THREE.Vector3;
    let targetQuat: THREE.Quaternion;
    let fov: number;
    let near = 0.1;

    if (this.mode === 'chaseFar' || this.mode === 'chaseClose') {
      const c = CHASE[this.mode];
      const speedPull = Math.min(Math.abs(car.speed) * 0.02, 1.2);
      const dist = (c.dist + speedPull - this.lurch * 0.75) * this.settings.distance;
      const height = (c.height - this.lurch * 0.12) * this.settings.height;
      const yaw = this.heading + this.orbitYaw + Math.PI; // behind the car
      const pitch = Math.atan2(height, dist) + this.orbitPitch;
      const pivot = car.pos.clone().addScaledVector(UP, c.look - this.lurch * 0.1);
      const dir = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
      const want = Math.hypot(dist, height);
      const hit = this.raycast(pivot, dir, want + 0.3);
      const actual = hit !== null ? Math.max(1.2, hit - 0.3) : want;
      const desired = pivot.clone().addScaledVector(dir, actual);
      const lookAt = pivot.clone().addScaledVector(new THREE.Vector3(Math.sin(this.heading), 0, Math.cos(this.heading)), 2.0);

      if (!this.initialised) {
        this.pos.copy(desired);
        this.look.copy(lookAt);
        this.initialised = true;
      }
      // pull in instantly when blocked, ease out otherwise
      const kp = hit !== null ? 1 : 1 - Math.exp(-dt * 10);
      this.pos.lerp(desired, kp);
      this.look.lerp(lookAt, 1 - Math.exp(-dt * 14));
      targetPos = this.pos.clone();
      const m = new THREE.Matrix4().lookAt(targetPos, this.look, UP);
      targetQuat = new THREE.Quaternion().setFromRotationMatrix(m);
      fov = c.fov + Math.min(Math.abs(car.speed) * 0.1, 10) + this.boostFov - this.lurch * 4;
    } else {
      const local = this.mode === 'hood' ? car.hood : car.cockpit;
      // head nods forward under braking
      const headLocal = new THREE.Vector3(local[0], local[1] - this.lurch * 0.025, local[2] + this.lurch * 0.05);
      targetPos = headLocal.applyQuaternion(car.quat).add(car.pos);
      // look forward along the car, with head-look from orbit
      const look = new THREE.Quaternion().setFromEuler(new THREE.Euler(-this.orbitPitch * 0.6 - this.lurch * 0.06, this.orbitYaw, 0, 'YXZ'));
      const facing = new THREE.Quaternion().setFromAxisAngle(UP, Math.PI); // camera looks down -Z
      targetQuat = car.quat.clone().multiply(look).multiply(facing);
      fov = (this.mode === 'cockpit' ? 70 : 66) + this.boostFov * 0.7;
      near = 0.04;
      this.initialised = true;
      this.pos.copy(targetPos);
      this.look.copy(targetPos).add(new THREE.Vector3(0, 0, 1).applyQuaternion(car.quat));
    }

    // smooth transition between modes
    if (this.blend < 1) {
      this.blend = Math.min(1, this.blend + dt / 0.45);
      const t = this.blend * this.blend * (3 - 2 * this.blend);
      targetPos = this.blendFromPos.clone().lerp(targetPos, t);
      targetQuat = this.blendFromQuat.clone().slerp(targetQuat, t);
    }

    // shake: rough ground + crashes
    if (this.shake > 0.001) {
      const s = this.shake * (this.mode === 'cockpit' || this.mode === 'hood' ? 0.6 : 1);
      const n = (f: number, o: number) => Math.sin(this.time * f + o) * 0.6 + Math.sin(this.time * f * 2.3 + o * 1.7) * 0.4;
      targetPos = targetPos.clone().add(new THREE.Vector3(n(31, 1), n(37, 2), n(29, 3)).multiplyScalar(0.035 * s));
      targetQuat = targetQuat.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(n(23, 4) * 0.012 * s, 0, n(19, 5) * 0.01 * s)));
    }

    this.camera.position.copy(targetPos);
    this.camera.quaternion.copy(targetQuat);
    if (Math.abs(this.camera.fov - fov) > 0.05 || this.camera.near !== near) {
      this.camera.fov += (fov - this.camera.fov) * (1 - Math.exp(-dt * 6));
      this.camera.near = near;
      this.camera.updateProjectionMatrix();
    }
  }

  private wrap(a: number) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }
}
