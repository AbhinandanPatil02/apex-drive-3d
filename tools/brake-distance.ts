// 100-0 km/h straight-line braking distance per car. Run: node tools/brake-distance.ts
import RAPIER from '@dimforge/rapier3d-compat';
import { CARS } from '../src/config/cars.ts';
import { VehiclePhysics, type DriveInput } from '../src/vehicles/VehiclePhysics.ts';
await RAPIER.init();
const DT = 1 / 60; const idle: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
for (const cfg of Object.values(CARS)) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 }); world.timestep = DT;
  world.createCollider(RAPIER.ColliderDesc.cuboid(5000, 0.5, 5000).setTranslation(0, -0.5, 0).setFriction(1));
  const car = new VehiclePhysics(RAPIER, world, cfg, { x: 0, y: 0.3, z: 0 }); const eq = new RAPIER.EventQueue(true);
  const step = (i: DriveInput) => { car.step(DT, i); world.step(eq); eq.drainContactForceEvents(() => {}); };
  for (let t = 0; t < 1; t += DT) step(idle);
  for (let t = 0; t < 40 && car.speedKmh < 100; t += DT) step({ ...idle, throttle: 1 });
  const p0 = car.body.translation(); let maxPitch = 0;
  for (let t = 0; t < 10 && car.speedKmh > 0.5; t += DT) { step({ ...idle, brake: 1 }); maxPitch = Math.max(maxPitch, Math.abs(car.body.angvel().x)); }
  const p1 = car.body.translation();
  console.log(cfg.name.padEnd(11), `100-0: ${Math.hypot(p1.x - p0.x, p1.z - p0.z).toFixed(1)} m`);
}
