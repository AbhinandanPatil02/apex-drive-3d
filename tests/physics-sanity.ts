// Headless physics checks for the vehicle model. Run: node tests/physics-sanity.ts
import RAPIER from '@dimforge/rapier3d-compat';
import { SPORTS } from '../src/config/cars.ts';
import { VehiclePhysics, type DriveInput } from '../src/vehicles/VehiclePhysics.ts';

await RAPIER.init();
const DT = 1 / 60;

function makeWorld() {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  world.createCollider(RAPIER.ColliderDesc.cuboid(5000, 0.5, 5000).setTranslation(0, -0.5, 0).setFriction(1));
  const car = new VehiclePhysics(RAPIER, world, SPORTS, { x: 0, y: 0.3, z: 0 });
  return { world, car };
}
const idle: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
function run(w: ReturnType<typeof makeWorld>, input: DriveInput, seconds: number, until?: () => boolean) {
  let t = 0;
  for (; t < seconds; t += DT) {
    w.car.step(DT, input);
    w.world.step();
    if (until?.()) break;
  }
  return t;
}
const results: Record<string, string | number> = {};
let ok = true;
const check = (name: string, cond: boolean, info: string) => {
  results[name] = `${cond ? 'PASS' : 'FAIL'}  ${info}`;
  if (!cond) ok = false;
};

// 1. settle
let w = makeWorld();
run(w, idle, 3);
const p = w.car.body.translation();
check('rest height', Math.abs(p.y) < 0.06, `body origin y=${p.y.toFixed(3)} (want ~0)`);
const y1 = w.car.body.translation().y;
run(w, idle, 1);
check('at rest (no drift)', Math.abs(w.car.body.translation().y - y1) < 0.002, `dy=${(w.car.body.translation().y - y1).toFixed(4)}`);

// 2. acceleration 0-100 and direction
const t100 = run(w, { ...idle, throttle: 1 }, 15, () => w.car.speedKmh >= 100);
const z = w.car.body.translation().z;
check('moves forward (+Z)', z > 20 && w.car.speed > 0, `z=${z.toFixed(1)} speed=${w.car.speed.toFixed(1)}`);
check('0-100 km/h', t100 > 3.2 && t100 < 7.5, `${t100.toFixed(2)} s (gear ${w.car.gear})`);
const spin0 = w.car.wheelSpin(2);
run(w, { ...idle, throttle: 1 }, 0.2);
results['wheel spin sign forward'] = Math.sign(w.car.wheelSpin(2) - spin0);

// 3. braking from 100
const z0 = w.car.body.translation().z;
run(w, { ...idle, brake: 1 }, 10, () => w.car.speed < 0.3);
const stop = w.car.body.translation().z - z0;
check('100-0 braking distance', stop > 30 && stop < 48, `${stop.toFixed(1)} m`);

// 4. top speed (long run)
w = makeWorld();
run(w, idle, 1);
run(w, { ...idle, throttle: 1 }, 45);
check('top speed', w.car.speedKmh > 220 && w.car.speedKmh <= SPORTS.maxSpeedKmh + 3, `${w.car.speedKmh.toFixed(0)} km/h gear ${w.car.gear}`);

// 5. steering left at 50 km/h -> yaw turns towards +X (left)
w = makeWorld();
run(w, idle, 1);
run(w, { ...idle, throttle: 0.6 }, 15, () => w.car.speedKmh >= 50);
run(w, { ...idle, throttle: 0.3, steer: 1 }, 2);
const v = w.car.body.linvel();
check('steer left turns left', v.x > 2, `vx=${v.x.toFixed(2)} vz=${v.z.toFixed(2)}`);
const r = w.car.body.rotation();
const roll = Math.asin(2 * (r.w * r.z - r.x * r.y));
check('body roll sane', Math.abs(roll) < 0.12, `roll=${(roll * 57.3).toFixed(1)} deg`);

// 6. coast-down: from ~100 lose speed gently
w = makeWorld();
run(w, idle, 1);
run(w, { ...idle, throttle: 1 }, 15, () => w.car.speedKmh >= 100);
run(w, idle, 5);
check('coast-down 5 s from 100', w.car.speedKmh > 70 && w.car.speedKmh < 95, `${w.car.speedKmh.toFixed(0)} km/h`);

// 7. reverse
w = makeWorld();
run(w, idle, 1);
run(w, { ...idle, brake: 1 }, 3);
check('reverse', w.car.gear === -1 && w.car.speed < -2, `gear=${w.car.gear} speed=${w.car.speed.toFixed(2)}`);

// 8. handbrake turn produces rotation
w = makeWorld();
run(w, idle, 1);
run(w, { ...idle, throttle: 1 }, 15, () => w.car.speedKmh >= 70);
run(w, { ...idle, steer: 1, handbrake: true }, 1.0);
check('handbrake rotates car', Math.abs(w.car.body.angvel().y) > 0.6 || w.car.slip > 0.3,
  `yawRate=${w.car.body.angvel().y.toFixed(2)} slip=${w.car.slip.toFixed(2)}`);
const up = w.car.body.rotation();
check('stays upright', 1 - 2 * (up.x * up.x + up.z * up.z) > 0.9, 'up.y > 0.9');

console.table(results);
process.exit(ok ? 0 : 1);
