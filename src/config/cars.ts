// Per-car tuning. Units: metres, kilograms, newtons, seconds, radians.
// Axes (three.js / physics): +Y up, +Z forward, +X = car's left. Car origin = centre of footprint on the ground.

export type Vec3 = [number, number, number];

export interface CarConfig {
  id: string;
  name: string;
  model: string;
  modelLod1: string;
  mass: number;
  centerOfMass: Vec3;
  /** principal inertia about X (pitch), Y (yaw), Z (roll) */
  inertia: Vec3;
  colliders: { half: Vec3; offset: Vec3 }[];
  wheel: { radius: number; track: number; axleFront: number; axleRear: number; connectionY: number };
  suspension: {
    restLength: number;
    /** spring stiffness (Rapier units: N/m per kg of chassis mass) */
    stiffness: number;
    compression: number;
    relaxation: number;
    maxTravel: number;
    /** anti-roll bar stiffness per axle, N/m */
    antiRollFront: number;
    antiRollRear: number;
  };
  tyres: {
    gripFront: number;
    gripRear: number;
    handbrakeGripRear: number;
    sideStiffness: number;
    /** cornering drag: decel (m/s²) per m/s² of lateral acceleration */
    scrub: number;
    /** extra drag from steered front wheels: decel per (rad · m/s) */
    steerDrag: number;
  };
  engine: { torqueCurve: [rpm: number, nm: number][]; idleRpm: number; redlineRpm: number; engineBrakeNm: number };
  gearbox: {
    ratios: number[];
    reverse: number;
    finalDrive: number;
    efficiency: number;
    upshiftRpm: number;
    downshiftRpm: number;
    shiftTime: number;
  };
  drive: 'RWD' | 'FWD' | 'AWD';
  /** front share of drive torque for AWD */
  awdFront?: number;
  brakes: { maxForce: number; frontBias: number; handbrakeForce: number };
  /** max lock = max(highSpeedAngle, maxAngle / (1 + (speed / fadeSpeed)^1.5)) */
  steering: {
    maxAngle: number;
    highSpeedAngle: number;
    fadeSpeed: number;
    /** steering-wheel travel in full-locks per second when turning in / self-centring */
    rate: number;
    returnRate: number;
    /** yaw-rate damping at speed (1/s) */
    yawDamping: number;
  };
  /** rolling resistance comes from the surface under each tyre (see trackLayout SURFACES) */
  aero: { dragArea: number; downforce: number };
  /** nitro boost: seconds of full boost, seconds to refill, extra push (m/s²), extra top speed */
  nitro: { duration: number; recharge: number; accel: number; extraTopSpeedKmh: number };
  /** handling assist: max target yaw rate (rad/s), speed (m/s) where it starts fading, yaw blend (1/s),
   *  velocity-to-heading alignment (rad/s) */
  assist: { yawMax: number; fadeSpeed: number; yawGain: number; align: number };
  maxSpeedKmh: number;
  cameras: { cockpit: Vec3; hood: Vec3 };
}

export const SPORTS: CarConfig = {
  id: 'sports',
  name: 'Vantor GT',
  model: 'assets/models/cars/sports.glb',
  modelLod1: 'assets/models/cars/sports_lod1.glb',
  mass: 1420,
  centerOfMass: [0, 0.46, 0.05],
  inertia: [2350, 2700, 520],
  colliders: [
    { half: [0.9, 0.24, 2.18], offset: [0, 0.42, 0] },
    { half: [0.62, 0.2, 0.95], offset: [0, 0.98, -0.2] },
  ],
  wheel: { radius: 0.335, track: 1.62, axleFront: 1.305, axleRear: -1.315, connectionY: 0.56 },
  suspension: {
    restLength: 0.3,
    stiffness: 32,
    compression: 3.4,
    relaxation: 4.6,
    maxTravel: 0.22,
    antiRollFront: 26000,
    antiRollRear: 18000,
  },
  tyres: { gripFront: 1.4, gripRear: 1.38, handbrakeGripRear: 0.55, sideStiffness: 1.0, scrub: 0.015, steerDrag: 0.005 },
  engine: {
    torqueCurve: [
      [900, 230], [2000, 330], [3500, 400], [5000, 420], [6200, 400], [7000, 360], [7400, 300],
    ],
    idleRpm: 900,
    redlineRpm: 7200,
    engineBrakeNm: 70,
  },
  gearbox: {
    ratios: [3.2, 2.25, 1.68, 1.3, 1.04, 0.85],
    reverse: 3.1,
    finalDrive: 3.6,
    efficiency: 0.86,
    upshiftRpm: 6900,
    downshiftRpm: 3000,
    shiftTime: 0.22,
  },
  drive: 'RWD',
  brakes: { maxForce: 21000, frontBias: 0.64, handbrakeForce: 5200 },
  steering: { maxAngle: 0.58, highSpeedAngle: 0.09, fadeSpeed: 16, rate: 6, returnRate: 6.5, yawDamping: 0.12 },
  aero: { dragArea: 0.39, downforce: 0.55 },
  nitro: { duration: 4, recharge: 9, accel: 4.5, extraTopSpeedKmh: 32 },
  assist: { yawMax: 1.45, fadeSpeed: 34, yawGain: 10, align: 3 },
  maxSpeedKmh: 268,
  cameras: { cockpit: [0.37, 1.085, -0.24], hood: [0, 1.02, 0.55] },
};

export const CARS: Record<string, CarConfig> = { sports: SPORTS };
