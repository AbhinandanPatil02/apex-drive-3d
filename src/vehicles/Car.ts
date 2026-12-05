import * as THREE from 'three';
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import type { CarConfig } from '../config/cars.ts';
import { CarModel } from './CarModel.ts';
import { VehiclePhysics, type DriveInput, type SurfaceFn } from './VehiclePhysics.ts';

/** Local player car: physics + visuals, with render interpolation between fixed physics steps. */
export class Car {
  readonly physics: VehiclePhysics;
  readonly model: CarModel;
  private prevPos = new THREE.Vector3();
  private currPos = new THREE.Vector3();
  private prevQuat = new THREE.Quaternion();
  private currQuat = new THREE.Quaternion();
  readonly renderPos = new THREE.Vector3();
  readonly renderQuat = new THREE.Quaternion();

  static async create(
    R: typeof RAPIER_NS,
    world: RAPIER_NS.World,
    cfg: CarConfig,
    pos: THREE.Vector3,
    yaw: number,
    surface?: SurfaceFn,
  ) {
    const model = await CarModel.create(cfg.model, cfg.paint);
    return new Car(new VehiclePhysics(R, world, cfg, pos, yaw, surface), model);
  }

  private constructor(physics: VehiclePhysics, model: CarModel) {
    this.physics = physics;
    this.model = model;
    this.capture();
    this.capture();
  }

  /** Call once per fixed physics step, after world.step(). */
  capture() {
    this.prevPos.copy(this.currPos);
    this.prevQuat.copy(this.currQuat);
    const t = this.physics.body.translation();
    const r = this.physics.body.rotation();
    this.currPos.set(t.x, t.y, t.z);
    this.currQuat.set(r.x, r.y, r.z, r.w);
  }

  fixedStep(dt: number, input: DriveInput) {
    this.physics.step(dt, input);
  }

  /** alpha = fraction of the next physics step already elapsed. */
  render(alpha: number) {
    this.renderPos.lerpVectors(this.prevPos, this.currPos, alpha);
    this.renderQuat.slerpQuaternions(this.prevQuat, this.currQuat, alpha);
    const root = this.model.root;
    root.position.copy(this.renderPos);
    root.quaternion.copy(this.renderQuat);
    const p = this.physics;
    for (let i = 0; i < 4; i++) this.model.setWheel(i, p.wheelLocalY(i), p.steerAngle, p.wheelSpin(i));
    this.model.setSteeringWheel(p.steerInput);
  }

  reset(pos?: THREE.Vector3, yaw?: number) {
    this.physics.reset(pos, yaw);
    this.capture();
    this.capture();
  }
}
