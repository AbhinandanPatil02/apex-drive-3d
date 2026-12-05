// Ad-hoc trace of a full-throttle run. Run: node tests/physics-debug.ts
import RAPIER from '@dimforge/rapier3d-compat';
import { SPORTS } from '../src/config/cars.ts';
import { VehiclePhysics } from '../src/vehicles/VehiclePhysics.ts';

await RAPIER.init();
const DT = 1 / 60;
const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
world.timestep = DT;
world.createCollider(RAPIER.ColliderDesc.cuboid(4000, 0.5, 4000).setTranslation(0, -0.5, 0).setFriction(1));
const car = new VehiclePhysics(RAPIER, world, SPORTS, { x: 0, y: 0.3, z: 0 });
const idle = { throttle: 0, brake: 0, steer: 0, handbrake: false };
for (let i = 0; i < 240; i++) {
  car.step(DT, idle);
  world.step();
  if (i % 20 === 0) console.log(`settle t=${(i * DT).toFixed(2)} y=${car.body.translation().y.toFixed(4)} vy=${car.body.linvel().y.toFixed(4)}`);
}
for (let i = 0; i <= 60 * 40; i++) {
  car.step(DT, { ...idle, throttle: 1 });
  world.step();
  if (i % 120 === 0) {
    const v = car.body.linvel();
    const ef = [0, 1, 2, 3].map((k) => (car.ctrl.wheelEngineForce(k) ?? 0).toFixed(0)).join('/');
    const fi = [2, 3].map((k) => (car.ctrl.wheelForwardImpulse(k) ?? 0).toFixed(1)).join('/');
    console.log(`t=${(i * DT).toFixed(0)}s kmh=${car.speedKmh.toFixed(0)} gear=${car.gear} rpm=${car.rpm.toFixed(0)} engF=${ef} fwdImp=${fi} vy=${v.y.toFixed(2)} y=${car.body.translation().y.toFixed(2)}`);
  }
}
