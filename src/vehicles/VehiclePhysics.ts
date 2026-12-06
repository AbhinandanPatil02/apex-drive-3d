import type RAPIER_NS from '@dimforge/rapier3d-compat';
import type { CarConfig } from '../config/cars.ts';

type Rapier = typeof RAPIER_NS;

export interface DriveInput {
  throttle: number; // 0..1
  brake: number; // 0..1 (also reverse when stopped)
  steer: number; // -1 (right) .. 1 (left)
  handbrake: boolean;
  /** nitro boost held */
  boost?: boolean;
}

/** What the tyre is touching. Provided by the track (asphalt, grass, ...). */
export interface SurfaceInfo {
  id: string;
  grip: number; // multiplier
  rolling: number; // rolling resistance coefficient
  rough: number; // 0..1
}

export type SurfaceFn = (x: number, z: number) => SurfaceInfo;

const DEFAULT_SURFACE: SurfaceInfo = { id: 'asphalt', grip: 1, rolling: 0.013, rough: 0 };
/** extra deceleration (m/s^2) when braking at full steering lock; see the resistive-forces block */
const TURN_BRAKE_DECEL = 9;

export const WHEEL_NAMES = ['FL', 'FR', 'RL', 'RR'] as const;

type V3 = { x: number; y: number; z: number };

/**
 * Raycast vehicle on Rapier's DynamicRayCastVehicleController, plus:
 * engine torque curve + automatic gearbox, brakes/handbrake, speed-sensitive steering,
 * per-wheel surface grip & rolling resistance, cornering scrub, aero drag/downforce, anti-roll bars,
 * and impact tracking for crash feedback.
 */
export class VehiclePhysics {
  readonly body: RAPIER_NS.RigidBody;
  readonly ctrl: RAPIER_NS.DynamicRayCastVehicleController;
  readonly cfg: CarConfig;
  readonly colliderHandles = new Set<number>();

  gear = 1; // -1 reverse, 1..n forward
  rpm: number;
  steerAngle = 0;
  /** steering-wheel position -1..1 (smoothed driver input) */
  steerInput = 0;
  private steerVel = 0;
  speed = 0; // signed forward speed, m/s
  throttleOut = 0;
  braking = false;
  slip = 0; // 0..1 tyre slip (audio / fx)
  /** 0..1 roughness of the ground under the wheels (camera shake, audio) */
  roughness = 0;
  offroadWheels = 0;
  wheelSurfaces: string[] = ['asphalt', 'asphalt', 'asphalt', 'asphalt'];
  /** strongest impact this step, as a velocity change in m/s (0 = none) */
  impact = 0;
  /** decaying 0..1 "recent crash" level */
  crash = 0;
  /** nitro meter 0..1 */
  boost = 1;
  boosting = false;
  private boostCooldown = 0;
  private shiftTimer = 0;
  private reverseHold = 0;
  private readonly world: RAPIER_NS.World;
  private readonly surface: SurfaceFn;
  private readonly baseMass: number;
  private readonly baseInertia: [number, number, number];

  constructor(
    R: Rapier,
    world: RAPIER_NS.World,
    cfg: CarConfig,
    pos: V3,
    yaw = 0,
    surface?: SurfaceFn,
  ) {
    this.world = world;
    this.cfg = cfg;
    this.surface = surface ?? (() => DEFAULT_SURFACE);
    this.baseMass = cfg.mass;
    this.baseInertia = [...cfg.inertia];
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
      // rounded boxes slide along walls/rails instead of snagging on edges
      const r = Math.min(0.14, c.half[1] * 0.6);
      const col = world.createCollider(
        R.ColliderDesc.roundCuboid(c.half[0] - r, c.half[1] - r, c.half[2] - r, r)
          .setTranslation(...c.offset)
          .setDensity(0)
          .setFriction(0.3)
          .setRestitution(0.08)
          .setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS)
          .setContactForceEventThreshold(cfg.mass * 25),
        this.body,
      );
      this.colliderHandles.add(col.handle);
    }

    this.ctrl = world.createVehicleController(this.body);
    this.ctrl.indexUpAxis = 1;
    this.ctrl.setIndexForwardAxis = 2; // Rapier's setter really has this name
    const w = cfg.wheel;
    const pts = [
      { x: w.track / 2, y: w.connectionY, z: w.axleFront },
      { x: -w.track / 2, y: w.connectionY, z: w.axleFront },
      { x: w.track / 2, y: w.connectionY, z: w.axleRear },
      { x: -w.track / 2, y: w.connectionY, z: w.axleRear },
    ];
    for (const p of pts) this.ctrl.addWheel(p, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, cfg.suspension.restLength, w.radius);
    this.applyConfig();
  }

  /** Push suspension/tyre settings to the controller (call after live-tuning cfg). */
  applyConfig() {
    const s = this.cfg.suspension;
    const c = this.cfg;
    this.body.setAdditionalMassProperties(
      c.mass,
      { x: c.centerOfMass[0], y: c.centerOfMass[1], z: c.centerOfMass[2] },
      {
        x: this.baseInertia[0] * (c.mass / this.baseMass),
        y: this.baseInertia[1] * (c.mass / this.baseMass),
        z: this.baseInertia[2] * (c.mass / this.baseMass),
      },
      { x: 0, y: 0, z: 0, w: 1 },
      true,
    );
    for (let i = 0; i < 4; i++) {
      this.ctrl.setWheelSuspensionRestLength(i, s.restLength);
      this.ctrl.setWheelSuspensionStiffness(i, s.stiffness);
      this.ctrl.setWheelSuspensionCompression(i, s.compression);
      this.ctrl.setWheelSuspensionRelaxation(i, s.relaxation);
      this.ctrl.setWheelMaxSuspensionTravel(i, s.maxTravel);
      this.ctrl.setWheelMaxSuspensionForce(i, 1e6);
      this.ctrl.setWheelSideFrictionStiffness(i, this.cfg.tyres.sideStiffness);
    }
  }

  get speedKmh() {
    return Math.abs(this.speed) * 3.6;
  }

  get gearLabel() {
    if (this.gear < 0) return 'R';
    if (Math.abs(this.speed) < 0.3 && this.throttleOut === 0) return 'N';
    return String(this.gear);
  }

  /** Wheel centre height in chassis space (suspension travel applied). */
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

  private rotate(v: V3): V3 {
    const q = this.body.rotation();
    const tx = 2 * (q.y * v.z - q.z * v.y);
    const ty = 2 * (q.z * v.x - q.x * v.z);
    const tz = 2 * (q.x * v.y - q.y * v.x);
    return {
      x: v.x + q.w * tx + (q.y * tz - q.z * ty),
      y: v.y + q.w * ty + (q.z * tx - q.x * tz),
      z: v.z + q.w * tz + (q.x * ty - q.y * tx),
    };
  }

  /** Feed contact-force events from the world's EventQueue (Newtons) after world.step(). */
  reportContactForce(totalForce: number, dt: number) {
    const dv = (totalForce * dt) / this.cfg.mass;
    this.impact = Math.max(this.impact, dv);
  }

  step(dt: number, input: DriveInput) {
    const cfg = this.cfg;
    // crash feedback decays; impacts from the last world step were reported via reportContactForce
    this.crash = Math.max(this.crash * Math.exp(-dt * 2.5), Math.min(1, this.impact / 4));
    if (this.impact > 0.8) this.absorbCrash(this.impact);
    this.impact = 0;

    const v = this.body.linvel();
    const fwd = this.rotate({ x: 0, y: 0, z: 1 });
    const up = this.rotate({ x: 0, y: 1, z: 0 });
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
    const launch = (this.gear === 1 || this.gear < 0) && absSpeed < 6 ? cfg.engine.idleRpm + throttle * 2600 : 0;
    const targetRpm = Math.max(cfg.engine.idleRpm, coupledRpm, launch);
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
    // ---- nitro: meter drains while held, recharges after a short pause; lifts the speed cap
    this.boosting = !!input.boost && this.boost > 0.01 && this.gear > 0 && throttle > 0.2; // keeps pushing through gear changes
    if (this.boosting) {
      this.boost = Math.max(0, this.boost - dt / cfg.nitro.duration);
      this.boostCooldown = 1.2;
    } else if ((this.boostCooldown -= dt) <= 0) {
      this.boost = Math.min(1, this.boost + dt / cfg.nitro.recharge);
    }
    const topSpeed = cfg.maxSpeedKmh + (this.boosting ? cfg.nitro.extraTopSpeedKmh : 0);
    const limiter = this.rpm >= cfg.engine.redlineRpm + 150 || this.speedKmh >= (this.gear < 0 ? 40 : topSpeed);
    if (throttle > 0 && this.shiftTimer === 0 && !limiter) {
      const torque = this.torqueAt(this.rpm) * throttle;
      driveForce = (torque * ratio * gb.finalDrive * gb.efficiency) / cfg.wheel.radius;
    } else if (throttle === 0 && this.gear > 0 && absSpeed > 1) {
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
    if (throttle === 0 && brake === 0 && absSpeed < 0.4) for (let i = 0; i < 4; i++) brakeF[i] += 1500;
    this.braking = brake > 0.05;

    // ---- steering: available lock shrinks with speed (like a driver's real inputs), smoothed.
    // ~0.40 rad at 18 km/h, ~0.12 rad at 80 km/h, ~0.05 rad at 150 km/h for the sports car.
    const st = cfg.steering;
    const maxA = Math.max(st.highSpeedAngle, st.maxAngle / (1 + Math.pow(absSpeed / st.fadeSpeed, 1.5)));
    // Steering-wheel position (-1..1) moves like a driver's hands: eases in, is rate-limited (slower at speed)
    // and self-centres smoothly. Digital keys therefore give progressive, smooth turn-in.
    const target = Math.max(-1, Math.min(1, input.steer));
    const turningIn = Math.abs(target) > Math.abs(this.steerInput) && Math.sign(target) === Math.sign(this.steerInput || target);
    const hands = 0.7 + 0.3 / (1 + absSpeed / 40);
    const rate = (turningIn ? st.rate : st.returnRate) * hands;
    const desiredVel = Math.max(-rate, Math.min(rate, (target - this.steerInput) * 16));
    this.steerVel += (desiredVel - this.steerVel) * Math.min(1, dt * 30);
    this.steerInput = Math.max(-1, Math.min(1, this.steerInput + this.steerVel * dt));
    if (target === 0 && Math.abs(this.steerInput) < 0.002) this.steerInput = this.steerVel = 0;
    this.steerAngle = this.steerInput * maxA;

    // yaw stability (tyre self-aligning / chassis damping): calms twitchy rotation at speed, not during handbrake slides
    if (!input.handbrake && absSpeed > 5) {
      const w = this.body.angvel();
      const k = st.yawDamping * Math.min(1, absSpeed / 30) * dt;
      this.body.setAngvel({ x: w.x, y: w.y * (1 - k), z: w.z }, true);
    }

    // ---- surface under each wheel (from the previous step's contact points)
    let rollingLoad = 0;
    let rough = 0;
    let offroad = 0;
    for (let i = 0; i < 4; i++) {
      let s = DEFAULT_SURFACE;
      if (this.ctrl.wheelIsInContact(i)) {
        const cp = this.ctrl.wheelContactPoint(i);
        if (cp) s = this.surface(cp.x, cp.z);
        rollingLoad += s.rolling;
        rough += s.rough;
        if (s.id !== 'asphalt') offroad++;
      }
      this.wheelSurfaces[i] = s.id;
      const baseGrip = i < 2 ? cfg.tyres.gripFront : input.handbrake ? cfg.tyres.handbrakeGripRear : cfg.tyres.gripRear;
      this.ctrl.setWheelFrictionSlip(i, baseGrip * s.grip);
      // Rapier ignores a wheel's brake while it has any engine force, so on a braking wheel the (negative)
      // engine-braking force is folded into the brake instead; otherwise driven wheels would never brake.
      let engine = f[i];
      let brakeI = brakeF[i];
      if (brakeI > 0 && engine <= 0) {
        brakeI += -engine;
        engine = 0;
      }
      this.ctrl.setWheelEngineForce(i, engine);
      this.ctrl.setWheelBrake(i, brakeI * dt);
      this.ctrl.setWheelSteering(i, i < 2 ? this.steerAngle : 0);
    }
    this.roughness = rough / 4;
    this.offroadWheels = offroad;

    this.ctrl.updateVehicle(dt);

    // ---- resistive forces, applied opposite to the horizontal velocity
    const vmag = Math.hypot(v.x, v.y, v.z);
    const hmag = Math.hypot(v.x, v.z);
    if (vmag > 0.05) {
      // aero drag + rolling resistance (per wheel, by surface: grass is much "stickier" to roll on)
      let decelForce = cfg.aero.dragArea * vmag * vmag + (rollingLoad / 4) * cfg.mass * 9.81 * Math.min(1, vmag / 2);
      // cornering scrub: tyres running at a slip angle convert part of the lateral force into drag,
      // so steering through a corner bleeds speed like a real car
      const yawRate = this.body.angvel().y;
      const aLat = Math.abs(absSpeed * yawRate);
      const scrub = cfg.tyres.scrub * aLat * (0.5 + 0.5 * Math.min(1, aLat / 9.81)) +
        cfg.tyres.steerDrag * Math.abs(this.steerAngle) * Math.min(absSpeed, 30);
      if (this.ctrl.wheelIsInContact(0) || this.ctrl.wheelIsInContact(1)) decelForce += scrub * cfg.mass * Math.min(1, absSpeed / 3);
      // braking while steering: the yaw assist saturates the tyres sideways and Rapier then scales the brake
      // impulse down to almost nothing, so the car slid on with barely any braking. Restore most of the
      // straight-line deceleration here (less on grass).
      if (brake > 0.05 && this.gear >= 0 && this.speed > 1 && this.ctrl.wheelIsInContact(0) && this.ctrl.wheelIsInContact(1)) {
        const turning = Math.min(1, Math.abs(this.steerInput) * 2);
        const grip = 1 - 0.45 * (this.offroadWheels / 4);
        decelForce += cfg.mass * TURN_BRAKE_DECEL * brake * turning * grip;
      }
      // never reverse the car's direction from resistance alone
      const maxImpulse = cfg.mass * hmag;
      const imp = Math.min(decelForce * dt, maxImpulse * 0.5);
      if (hmag > 0.05) this.body.applyImpulse({ x: (-v.x / hmag) * imp, y: 0, z: (-v.z / hmag) * imp }, true);
    }
    // ---- racing-game handling assist: steering sets a target yaw rate that stays strong at speed, and the
    // car's momentum is turned to follow its heading (speed is kept, not scrubbed off). Off for handbrake
    // slides and reversing; reduced on grass.
    let contacts = 0;
    for (let i = 0; i < 4; i++) if (this.ctrl.wheelIsInContact(i)) contacts++;
    const as = cfg.assist;
    if (contacts >= 3 && this.speed > 2 && !input.handbrake && as.yawMax > 0) {
      const surf = 1 - 0.45 * (this.offroadWheels / 4);
      const w = this.body.angvel();
      const vFactor = Math.min(1, this.speed / 7) / (1 + Math.pow(this.speed / as.fadeSpeed, 1.5));
      const target = this.steerInput * as.yawMax * vFactor * surf;
      const gain = (Math.abs(this.steerInput) > 0.02 ? as.yawGain : as.yawGain * 0.6) * surf;
      this.body.setAngvel({ x: w.x, y: w.y + (target - w.y) * Math.min(1, gain * dt), z: w.z }, true);

      // rotate horizontal velocity towards the heading (keeps |v|)
      const lv = this.body.linvel();
      const hs = Math.hypot(lv.x, lv.z);
      const fx = fwd.x, fz = fwd.z;
      const fl = Math.hypot(fx, fz);
      if (hs > 2 && fl > 0.5) {
        const velAng = Math.atan2(lv.x, lv.z);
        const headAng = Math.atan2(fx / fl, fz / fl);
        let d = headAng - velAng;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        if (Math.abs(d) < 1.2) {
          const step = Math.sign(d) * Math.min(Math.abs(d), as.align * surf * dt);
          const na = velAng + step;
          this.body.setLinvel({ x: Math.sin(na) * hs, y: lv.y, z: Math.cos(na) * hs }, true);
        }
      }
    }

    // nitro thrust (only with driven wheels on the ground)
    if (this.boosting && this.speedKmh < topSpeed) {
      let grounded = 0;
      for (let i = 0; i < 4; i++) if (this.ctrl.wheelIsInContact(i)) grounded++;
      if (grounded >= 2) {
        const imp = cfg.mass * cfg.nitro.accel * dt;
        this.body.applyImpulse({ x: fwd.x * imp, y: 0, z: fwd.z * imp }, true);
      }
    }
    const down = cfg.aero.downforce * this.speed * this.speed * dt;
    this.body.applyImpulse({ x: -up.x * down, y: -up.y * down, z: -up.z * down }, true);

    // ---- anti-roll bars
    this.antiRoll(0, 1, cfg.suspension.antiRollFront, dt, up);
    this.antiRoll(2, 3, cfg.suspension.antiRollRear, dt, up);

    // ---- slip estimate (lateral sliding)
    const latV = Math.abs(v.x * fwd.z - v.z * fwd.x);
    this.slip = Math.min(1, Math.max(0, (latV - 1.5) / 6) + (input.handbrake && absSpeed > 3 ? 0.5 : 0));
  }

  /**
   * Rigid-body contacts are nearly elastic along the wall; a real car crumples, absorbs energy and gets
   * knocked off line. Remove part of the speed and add a yaw jolt proportional to the impact.
   */
  private absorbCrash(impactDv: number) {
    const v = this.body.linvel();
    const loss = Math.min(0.4, 0.07 * impactDv);
    this.body.setLinvel({ x: v.x * (1 - loss), y: v.y, z: v.z * (1 - loss) }, true);
    const w = this.body.angvel();
    const jolt = (Math.random() - 0.5) * 0.9 * Math.min(1, impactDv / 6);
    this.body.setAngvel({ x: w.x, y: w.y + jolt, z: w.z }, true);
  }

  private antiRoll(l: number, r: number, k: number, dt: number, up: V3) {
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

  /** Upright the car at a pose (or lift it where it is, keeping its heading). */
  reset(pos?: V3, yaw?: number) {
    const t = pos ?? this.body.translation();
    let y = yaw;
    if (y === undefined) {
      const f = this.rotate({ x: 0, y: 0, z: 1 });
      y = Math.atan2(f.x, f.z);
    }
    this.body.setTranslation({ x: t.x, y: pos ? t.y : t.y + 1.0, z: t.z }, true);
    this.body.setRotation({ x: 0, y: Math.sin(y / 2), z: 0, w: Math.cos(y / 2) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.gear = 1;
    this.steerAngle = this.steerInput = this.steerVel = 0;
    this.rpm = this.cfg.engine.idleRpm;
    this.crash = 0;
    this.boost = 1;
    this.boosting = false;
  }

  dispose() {
    this.world.removeVehicleController(this.ctrl);
    this.world.removeRigidBody(this.body);
  }
}
