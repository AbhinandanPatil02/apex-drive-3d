// Measures sliding while braking: straight, and while steering. Run: node tools/brake-slide.ts
import RAPIER from '@dimforge/rapier3d-compat';
import { CARS } from '../src/config/cars.ts';
import { VehiclePhysics, type DriveInput } from '../src/vehicles/VehiclePhysics.ts';
await RAPIER.init();
const DT = 1 / 60;
const idle: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
for (const cfg of Object.values(CARS)) {
  const out: string[] = [];
  for (const steer of [0, 0.5, 1]) {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 }); world.timestep = DT;
    world.createCollider(RAPIER.ColliderDesc.cuboid(5000, 0.5, 5000).setTranslation(0, -0.5, 0).setFriction(1));
    const car = new VehiclePhysics(RAPIER, world, cfg, { x: 0, y: 0.3, z: 0 });
    const eq = new RAPIER.EventQueue(true);
    const step = (i: DriveInput) => { car.step(DT, i); world.step(eq); eq.drainContactForceEvents(() => {}); };
    for (let t = 0; t < 1; t += DT) step(idle);
    for (let t = 0; t < 40 && car.speedKmh < 120; t += DT) step({ ...idle, throttle: 1 });
    let maxSlip = 0, maxYaw = 0, dist = 0, t = 0;
    const p0 = car.body.translation();
    for (; t < 10 && car.speedKmh > 1; t += DT) {
      step({ ...idle, brake: 1, steer });
      const lv = car.body.linvel(), q = car.body.rotation();
      const fx = 2 * (q.x * q.z + q.w * q.y), fz = 1 - 2 * (q.x * q.x + q.y * q.y);
      const hs = Math.hypot(lv.x, lv.z);
      if (hs > 3) { let d = Math.atan2(lv.x, lv.z) - Math.atan2(fx, fz); d = Math.atan2(Math.sin(d), Math.cos(d)); maxSlip = Math.max(maxSlip, Math.abs(d)); }
      maxYaw = Math.max(maxYaw, Math.abs(car.body.angvel().y));
    }
    const p1 = car.body.translation();
    dist = Math.hypot(p1.x - p0.x, p1.z - p0.z);
    out.push(`steer${steer}: ${dist.toFixed(0)}m ${t.toFixed(1)}s slip${(maxSlip * 57.3).toFixed(0)}° yaw${maxYaw.toFixed(2)}`);
  }
  console.log(cfg.name.padEnd(11), out.join(' | '));
}
