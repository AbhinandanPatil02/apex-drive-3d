import type RAPIER_NS from '@dimforge/rapier3d-compat';
import type { CarConfig } from '../config/cars.ts';

type Rapier = typeof RAPIER_NS;

export interface DriveInput {
  throttle: number; // 0..1
  brake: number; // 0..1 (also reverse when stopped)
  steer: number; // -1 (right) .. 1 (left)
  handbrake: boolean;
}

export const WHEEL_NAMES = ['FL', 'FR', 'RL', 'RR'] as const;

/** Raycast vehicle on Rapier's DynamicRayCastVehicleController with an engine, auto gearbox, aero and anti-roll. */
export class VehiclePhysics {
  readonly body: RAPIER_NS.RigidBody;
  readonly ctrl: RAPIER_NS.DynamicRayCastVehicleController;
  readonly cfg: CarConfig;

  gear = 1; // -1 reverse, 1..n forward
  rpm: number;
  steerAngle = 0;
  speed = 0; // signed forward speed, m/s
  throttleOut = 0;
  braking = false;
  slip = 0; // 0..1 rough tyre slip amount (for audio/fx later)
  private shiftTimer = 0;
  private reverseHold = 0;
  private readonly world: RAPIER_NS.World;

  constructor(R: Rapier, world: RAPIER_NS.World, cfg: CarConfig, pos: { x: number; y: number; z: number }, yaw = 0) {
    this.world = world;
    this.cfg = cfg;
    this.rpm = cfg.engine.idleRpm;
    const [ix, iy, iz] = cfg.inertia;
    const desc = R.RigidBodyDesc.dynamic()
      .setTranslation(pos.x, pos.y, pos.z)
      .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
      .setAdditionalMassProperties(
        cfg.mass,
        { x: cfg.centerOfMass[0], y: cfg.centerOfMass[1], z: cfg.centerOfMass[2] },
        { x: ix, y: iy, z: iz },
        { x: 0, y: 0, z: 0, w: 1 },
      )
      .setLinearDamping(0.0)
      .setAngularDamping(0.25)
      .setCanSleep(false)
      .setCcdEnabled(true);
    this.body = world.createRigidBody(desc);
    for (const c of cfg.colliders) {
      world.createCollider(
        R.ColliderDesc.cuboid(...c.half)
          .setTranslation(...c.offset)
          .setDensity(0)
          .setFriction(0.35)
          .setRestitution(0.05)
          .setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS),
        this.body,
      );
    }

    this.ctrl = world.createVehicleController(this.body);
    this.ctrl.indexUpAxis = 1;
    this.ctrl.setIndexForwardAxis = 2; // Rapier's setter really has this name
    const w = cfg.wheel;
    const s = cfg.suspension;
    const pts = [
      { x: w.track / 2, y: w.connectionY, z: w.axleFront },
      { x: -w.track / 2, y: w.connectionY, z: w.axleFront },
      { x: w.track / 2, y: w.connectionY, z: w.axleRear },
      { x: -w.track / 2, y: w.connectionY, z: w.axleRear },
    ];
    pts.forEach((p, i) => {
      this.ctrl.addWheel(p, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, s.restLength, w.radius);
      this.ctrl.setWheelSuspensionStiffness(i, s.stiffness);
      this.ctrl.setWheelSuspensionCompression(i, s.compression);
      this.ctrl.setWheelSuspensionRelaxation(i, s.relaxation);
      this.ctrl.setWheelMaxSuspensionTravel(i, s.maxTravel);
      this.ctrl.setWheelMaxSuspensionForce(i, 1e6);
      this.ctrl.setWheelFrictionSlip(i, i < 2 ? cfg.tyres.gripFront : cfg.tyres.gripRear);
      this.ctrl.setWheelSideFrictionStiffness(i, cfg.tyres.sideStiffness);
    });
  }

  get speedKmh() {
    return Math.abs(this.speed) * 3.6;
  }

  get gearLabel() {
    if (this.gear < 0) return 'R';
    if (Math.abs(this.speed) < 0.3 && this.throttleOut === 0) return 'N';
    return String(this.gear);
  }

  /** Wheel position in chassis space (suspension travel applied). */
  wheelLocalY(i: number) {
    const len = this.ctrl.wheelSuspensionLength(i) ?? this.cfg.suspension.restLength;
    return this.cfg.wheel.connectionY - len;
  }

  wheelSpin(i: number) {
    return this.ctrl.wheelRotation(i) ?? 0;
  }

  private torqueAt(rpm: number) {
    const c = this.cfg.engine.torqueCurve;
    if (rpm <= c[0][0]) return c[0][1];
    for (let i = 0; i < c.length - 1; i++) {
      if (rpm <= c[i + 1][0]) {
        const t = (rpm - c[i][0]) / (c[i + 1][0] - c[i][0]);
        return c[i][1] + (c[i + 1][1] - c[i][1]) * t;
      }
    }
    return c[c.length - 1][1];
  }

  private forwardVector() {
    const q = this.body.rotation();
    // rotate (0,0,1) by q
    return {
      x: 2 * (q.x * q.z + q.w * q.y),
      y: 2 * (q.y * q.z - q.w * q.x),
      z: 1 - 2 * (q.x * q.x + q.y * q.y),
    };
  }

  private upVector() {
    const q = this.body.rotation();
    return {
      x: 2 * (q.x * q.y - q.w * q.z),
      y: 1 - 2 * (q.x * q.x + q.z * q.z),
      z: 2 * (q.y * q.z + q.w * q.x),
    };
  }

  step(dt: number, input: DriveInput) {
    const cfg = this.cfg;
    const v = this.body.linvel();
    const fwd = this.forwardVector();
    this.speed = v.x * fwd.x + v.y * fwd.y + v.z * fwd.z;
    const absSpeed = Math.abs(this.speed);

    // ---- direction / reverse logic: hold brake when (nearly) stopped to engage reverse
    let throttle = input.throttle;
    let brake = input.brake;
    if (this.gear > 0) {
      if (input.brake > 0 && input.throttle === 0 && this.speed < 0.6) {
        this.reverseHold += dt;
        if (this.reverseHold > 0.15) this.gear = -1;
      } else this.reverseHold = 0;
    }
    if (this.gear < 0) {
      if (input.throttle > 0) {
        if (this.speed < -0.6) {
          brake = input.throttle; // W brakes while rolling backwards
          throttle = 0;
        } else {
          this.gear = 1;
          brake = 0;
        }
      } else {
        throttle = input.brake;
        brake = 0;
      }
    }

    // ---- engine & automatic gearbox
    const gb = cfg.gearbox;
    const ratio = this.gear > 0 ? gb.ratios[this.gear - 1] : gb.reverse;
    const wheelRpm = (absSpeed / cfg.wheel.radius) * (60 / (2 * Math.PI));
    const coupledRpm = wheelRpm * ratio * gb.finalDrive;
    // clutch slip at launch: engine revs up with throttle until coupled
    const launchRpm = cfg.engine.idleRpm + throttle * 2600;
    const targetRpm = Math.max(cfg.engine.idleRpm, coupledRpm, this.gear === 1 || this.gear < 0 ? launchRpm * (absSpeed < 6 ? 1 : 0) : 0);
    this.rpm += (targetRpm - this.rpm) * Math.min(1, dt * 12);

    this.shiftTimer = Math.max(0, this.shiftTimer - dt);
    if (this.gear > 0 && this.shiftTimer === 0) {
      if (coupledRpm > gb.upshiftRpm && this.gear < gb.ratios.length) {
        this.gear++;
        this.shiftTimer = gb.shiftTime;
      } else if (coupledRpm < gb.downshiftRpm && this.gear > 1) {
        const lowerRpm = coupledRpm * (gb.ratios[this.gear - 2] / ratio);
        if (lowerRpm < gb.upshiftRpm - 600) {
          this.gear--;
          this.shiftTimer = gb.shiftTime;
        }
      }
    }

    let driveForce = 0;
    const limiter = this.rpm >= cfg.engine.redlineRpm + 150 || this.speedKmh >= (this.gear < 0 ? 40 : cfg.maxSpeedKmh);
    if (throttle > 0 && this.shiftTimer === 0 && !limiter) {
      const torque = this.torqueAt(this.rpm) * throttle;
      driveForce = (torque * ratio * gb.finalDrive * gb.efficiency) / cfg.wheel.radius;
    } else if (throttle === 0 && this.gear > 0 && absSpeed > 1) {
      // engine braking
      driveForce = -(cfg.engine.engineBrakeNm * (this.rpm / cfg.engine.redlineRpm) * ratio * gb.finalDrive) / cfg.wheel.radius;
    }
    if (this.gear < 0) driveForce = -driveForce;
    this.throttleOut = throttle;

    const f = [0, 0, 0, 0];
    if (cfg.drive === 'RWD') f[2] = f[3] = driveForce / 2;
    else if (cfg.drive === 'FWD') f[0] = f[1] = driveForce / 2;
    else {
      const fr = cfg.awdFront ?? 0.4;
      f[0] = f[1] = (driveForce * fr) / 2;
      f[2] = f[3] = (driveForce * (1 - fr)) / 2;
    }

    // ---- brakes (Rapier's brake value is an impulse per step)
    const b = cfg.brakes;
    const brakeF = [
      (brake * b.maxForce * b.frontBias) / 2,
      (brake * b.maxForce * b.frontBias) / 2,
      (brake * b.maxForce * (1 - b.frontBias)) / 2,
      (brake * b.maxForce * (1 - b.frontBias)) / 2,
    ];
    if (input.handbrake) {
      brakeF[2] += b.handbrakeForce;
      brakeF[3] += b.handbrakeForce;
      f[2] = f[3] = 0;
    }
    // hold the car still when idle
    if (throttle === 0 && brake === 0 && absSpeed < 0.4) for (let i = 0; i < 4; i++) brakeF[i] += 1500;
    this.braking = brake > 0.05;

    // ---- steering: angle shrinks with speed, smoothed
    const st = cfg.steering;
    const fade = Math.min(1, absSpeed / st.fadeSpeed);
    const maxA = st.maxAngle + (st.highSpeedAngle - st.maxAngle) * fade;
    const target = input.steer * maxA;
    const rate = Math.abs(target) > Math.abs(this.steerAngle) && Math.sign(target) === Math.sign(this.steerAngle || target)
      ? st.rate : st.returnRate;
    const delta = target - this.steerAngle;
    this.steerAngle += Math.sign(delta) * Math.min(Math.abs(delta), rate * dt);

    for (let i = 0; i < 4; i++) {
      this.ctrl.setWheelEngineForce(i, f[i]);
      this.ctrl.setWheelBrake(i, brakeF[i] * dt);
      this.ctrl.setWheelSteering(i, i < 2 ? this.steerAngle : 0);
    }
    this.ctrl.setWheelFrictionSlip(2, input.handbrake ? cfg.tyres.handbrakeGripRear : cfg.tyres.gripRear);
    this.ctrl.setWheelFrictionSlip(3, input.handbrake ? cfg.tyres.handbrakeGripRear : cfg.tyres.gripRear);

    this.ctrl.updateVehicle(dt);

    // ---- aero drag, rolling resistance, downforce
    const vmag = Math.hypot(v.x, v.y, v.z);
    if (vmag > 0.01) {
      const drag = cfg.aero.dragArea * vmag * vmag + cfg.aero.rollingResistance * cfg.mass * 9.81 * Math.min(1, vmag);
      const k = (-drag * dt) / vmag;
      this.body.applyImpulse({ x: v.x * k, y: v.y * k, z: v.z * k }, true);
    }
    const up = this.upVector();
    const down = cfg.aero.downforce * this.speed * this.speed * dt;
    this.body.applyImpulse({ x: -up.x * down, y: -up.y * down, z: -up.z * down }, true);

    // ---- anti-roll bars
    this.antiRoll(0, 1, cfg.suspension.antiRollFront, dt, up);
    this.antiRoll(2, 3, cfg.suspension.antiRollRear, dt, up);

    // ---- slip estimate
    const latV = Math.abs(v.x * (fwd.z) - v.z * (fwd.x)); // lateral speed in the ground plane
    this.slip = Math.min(1, Math.max(0, (latV - 1.5) / 6) + (input.handbrake && absSpeed > 3 ? 0.5 : 0));
  }

  private antiRoll(l: number, r: number, k: number, dt: number, up: { x: number; y: number; z: number }) {
    if (!this.ctrl.wheelIsInContact(l) || !this.ctrl.wheelIsInContact(r)) return;
    const rest = this.cfg.suspension.restLength;
    const tl = rest - (this.ctrl.wheelSuspensionLength(l) ?? rest);
    const tr = rest - (this.ctrl.wheelSuspensionLength(r) ?? rest);
    const force = k * (tl - tr) * dt;
    const pl = this.ctrl.wheelHardPoint(l);
    const pr = this.ctrl.wheelHardPoint(r);
    if (!pl || !pr) return;
    this.body.applyImpulseAtPoint({ x: up.x * force, y: up.y * force, z: up.z * force }, pl, true);
    this.body.applyImpulseAtPoint({ x: -up.x * force, y: -up.y * force, z: -up.z * force }, pr, true);
  }

  /** Put the car back on its wheels at its current spot (or a given pose). */
  reset(pos?: { x: number; y: number; z: number }, yaw?: number) {
    const t = pos ?? this.body.translation();
    let y = yaw;
    if (y === undefined) {
      const f = this.forwardVector();
      y = Math.atan2(f.x, f.z);
    }
    this.body.setTranslation({ x: t.x, y: (pos ? t.y : t.y) + (pos ? 0 : 1.0), z: t.z }, true);
    this.body.setRotation({ x: 0, y: Math.sin(y / 2), z: 0, w: Math.cos(y / 2) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.gear = 1;
    this.steerAngle = 0;
    this.rpm = this.cfg.engine.idleRpm;
  }

  dispose() {
    this.world.removeVehicleController(this.ctrl);
    this.world.removeRigidBody(this.body);
  }
}
