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
  /** glossy paint override; omitted = whole-car matte black */
  paint?: { color: number; metalness: number; roughness: number; clearcoat: number };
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

/** Low, wide mid-engine supercar: AWD, most power and grip, stiffest suspension. */
export const SUPERCAR: CarConfig = {
  ...SPORTS,
  id: 'supercar',
  name: 'Corvane RS',
  model: 'assets/models/cars/supercar.glb',
  modelLod1: 'assets/models/cars/supercar_lod1.glb',
  mass: 1390,
  centerOfMass: [0, 0.42, -0.1],
  inertia: [2300, 2650, 500],
  colliders: [
    { half: [0.98, 0.22, 2.22], offset: [0, 0.40, 0] },
    { half: [0.62, 0.18, 0.9], offset: [0, 0.92, 0] },
  ],
  wheel: { radius: 0.345, track: 1.68, axleFront: 1.295, axleRear: -1.405, connectionY: 0.56 },
  suspension: { ...SPORTS.suspension, stiffness: 38, compression: 3.8, relaxation: 5.0, antiRollFront: 30000, antiRollRear: 22000 },
  tyres: { ...SPORTS.tyres, gripFront: 1.55, gripRear: 1.55 },
  engine: {
    torqueCurve: [[1000, 300], [2500, 480], [4000, 560], [5500, 590], [7000, 560], [8200, 480], [8600, 400]],
    idleRpm: 1000,
    redlineRpm: 8400,
    engineBrakeNm: 85,
  },
  gearbox: { ...SPORTS.gearbox, ratios: [3.1, 2.2, 1.68, 1.33, 1.08, 0.9, 0.76], upshiftRpm: 8100, downshiftRpm: 3600, shiftTime: 0.15 },
  drive: 'AWD',
  awdFront: 0.35,
  brakes: { maxForce: 24000, frontBias: 0.62, handbrakeForce: 5400 },
  aero: { dragArea: 0.36, downforce: 0.9 },
  maxSpeedKmh: 318,
  cameras: { cockpit: [0.38, 1.0, 0.0], hood: [0, 0.95, 0.75] },
  paint: { color: 0xa2280a, metalness: 0.45, roughness: 0.3, clearcoat: 1 },
};

/** American-style muscle coupe: heavy, rear-drive, huge low-down torque, loose rear (slides and burnouts). */
export const MUSCLE: CarConfig = {
  ...SPORTS,
  id: 'muscle',
  name: 'Brutus V8',
  model: 'assets/models/cars/muscle.glb',
  modelLod1: 'assets/models/cars/muscle_lod1.glb',
  mass: 1880,
  centerOfMass: [0, 0.52, 0.12],
  inertia: [3500, 3900, 760],
  colliders: [
    { half: [0.92, 0.30, 2.45], offset: [0, 0.56, 0] },
    { half: [0.68, 0.19, 0.95], offset: [0, 1.17, -0.22] },
  ],
  wheel: { radius: 0.355, track: 1.6, axleFront: 1.52, axleRear: -1.43, connectionY: 0.58 },
  suspension: { ...SPORTS.suspension, restLength: 0.32, stiffness: 26, compression: 2.9, relaxation: 3.8, maxTravel: 0.25, antiRollFront: 22000, antiRollRear: 12000 },
  tyres: { ...SPORTS.tyres, gripFront: 1.3, gripRear: 1.2 },
  engine: {
    torqueCurve: [[800, 460], [2000, 720], [3500, 880], [4800, 870], [5800, 800], [6300, 720]],
    idleRpm: 750,
    redlineRpm: 6200,
    engineBrakeNm: 110,
  },
  gearbox: { ...SPORTS.gearbox, ratios: [3.0, 2.05, 1.52, 1.17, 0.94, 0.76], finalDrive: 3.1, upshiftRpm: 5900, downshiftRpm: 2600, shiftTime: 0.22 },
  drive: 'RWD',
  brakes: { maxForce: 24000, frontBias: 0.64, handbrakeForce: 6000 },
  aero: { dragArea: 0.72, downforce: 0.12 },
  maxSpeedKmh: 305,
  cameras: { cockpit: [0.38, 1.16, -0.12], hood: [0, 1.12, 0.7] },
  paint: { color: 0x8a0a10, metalness: 0.55, roughness: 0.28, clearcoat: 1 },
};

/** Four-door saloon: heavier, FWD, softer suspension, gentler power. */
export const SEDAN: CarConfig = {
  ...SPORTS,
  id: 'sedan',
  name: 'Halden 4',
  model: 'assets/models/cars/sedan.glb',
  modelLod1: 'assets/models/cars/sedan_lod1.glb',
  mass: 1620,
  centerOfMass: [0, 0.52, 0.15],
  inertia: [3000, 3300, 640],
  colliders: [
    { half: [0.88, 0.30, 2.38], offset: [0, 0.50, 0] },
    { half: [0.66, 0.18, 1.1], offset: [0, 1.15, -0.24] },
  ],
  wheel: { radius: 0.345, track: 1.62, axleFront: 1.525, axleRear: -1.355, connectionY: 0.58 },
  suspension: { ...SPORTS.suspension, restLength: 0.32, stiffness: 24, compression: 2.8, relaxation: 3.6, maxTravel: 0.25, antiRollFront: 18000, antiRollRear: 12000 },
  tyres: { ...SPORTS.tyres, gripFront: 1.25, gripRear: 1.28 },
  engine: {
    torqueCurve: [[800, 220], [1800, 320], [3000, 350], [4500, 340], [5800, 300], [6400, 260]],
    idleRpm: 800,
    redlineRpm: 6300,
    engineBrakeNm: 60,
  },
  gearbox: { ...SPORTS.gearbox, ratios: [3.4, 2.2, 1.55, 1.18, 0.95, 0.78], finalDrive: 3.4, upshiftRpm: 6000, downshiftRpm: 2400, shiftTime: 0.3 },
  drive: 'FWD',
  brakes: { maxForce: 20000, frontBias: 0.66, handbrakeForce: 5000 },
  aero: { dragArea: 0.62, downforce: 0.2 },
  maxSpeedKmh: 228,
  cameras: { cockpit: [0.38, 1.14, -0.05], hood: [0, 1.08, 0.6] },
  paint: { color: 0x0a1a3c, metalness: 0.6, roughness: 0.3, clearcoat: 1 },
};

/** Microvan: light, tall, rear-drive, soft and tippy-feeling but kept on its wheels; small eager engine. */
export const VAN: CarConfig = {
  ...SPORTS,
  id: 'van',
  name: 'Ranza Mini',
  model: 'assets/models/cars/van.glb',
  modelLod1: 'assets/models/cars/van_lod1.glb',
  mass: 980,
  centerOfMass: [0, 0.50, -0.05],
  inertia: [1250, 1350, 520],
  colliders: [
    { half: [0.72, 0.30, 1.76], offset: [0, 0.52, 0] },
    { half: [0.68, 0.36, 1.58], offset: [0, 1.30, -0.08] },
  ],
  wheel: { radius: 0.28, track: 1.26, axleFront: 1.19, axleRear: -0.87, connectionY: 0.50 },
  suspension: { ...SPORTS.suspension, restLength: 0.30, stiffness: 20, compression: 2.4, relaxation: 3.0, maxTravel: 0.24, antiRollFront: 9000, antiRollRear: 6000 },
  tyres: { ...SPORTS.tyres, gripFront: 1.05, gripRear: 1.08 },
  engine: {
    torqueCurve: [[800, 70], [2000, 100], [3200, 112], [4500, 108], [5600, 95], [6200, 82]],
    idleRpm: 850,
    redlineRpm: 6200,
    engineBrakeNm: 35,
  },
  gearbox: { ...SPORTS.gearbox, ratios: [3.6, 2.15, 1.42, 1.0, 0.82], finalDrive: 4.3, upshiftRpm: 5900, downshiftRpm: 2300, shiftTime: 0.35 },
  drive: 'RWD',
  brakes: { maxForce: 11000, frontBias: 0.64, handbrakeForce: 3500 },
  aero: { dragArea: 0.85, downforce: 0.05 },
  maxSpeedKmh: 145,
  cameras: { cockpit: [0.32, 1.40, 0.72], hood: [0, 1.30, 1.55] },
  paint: { color: 0x9a9da2, metalness: 0.25, roughness: 0.38, clearcoat: 0.6 },
};

// the Corvane RS stays loadable by id (?car=supercar) but is no longer in the line-up; the Brutus V8 took its slot
export const CARS: Record<string, CarConfig> = { sports: SPORTS, muscle: MUSCLE, supercar: SUPERCAR, sedan: SEDAN, van: VAN };
export const CAR_ORDER = ['sports', 'muscle', 'sedan', 'van'];
