// Measures steady full-lock turning radius per car at several speeds. Run: node tools/turn-radius.ts
import RAPIER from '@dimforge/rapier3d-compat';
import { CARS } from '../src/config/cars.ts';
import { VehiclePhysics, type DriveInput } from '../src/vehicles/VehiclePhysics.ts';
await RAPIER.init();
const DT = 1 / 60;
const idle: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
for (const cfg of Object.values(CARS)) {
  const row: string[] = [];
  for (const kmh of [30, 60, 100, 150, 200]) {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 }); world.timestep = DT;
    world.createCollider(RAPIER.ColliderDesc.cuboid(5000, 0.5, 5000).setTranslation(0, -0.5, 0).setFriction(1));
    const car = new VehiclePhysics(RAPIER, world, cfg, { x: 0, y: 0.3, z: 0 });
    const eq = new RAPIER.EventQueue(true);
    const step = (i: DriveInput) => { car.step(DT, i); world.step(eq); eq.drainContactForceEvents(() => {}); };
    for (let t = 0; t < 1; t += DT) step(idle);
    for (let t = 0; t < 40 && car.speedKmh < kmh; t += DT) step({ ...idle, throttle: 1 });
    // hold speed with a simple throttle/brake controller while at full lock
    let ys = 0, vs = 0, n = 0; let prevH: number | null = null;
    for (let t = 0; t < 4; t += DT) {
      const e = kmh - car.speedKmh;
      step({ ...idle, steer: 1, throttle: Math.max(0, Math.min(1, e * 0.3)), brake: Math.max(0, Math.min(1, -e * 0.3)) });
      const lv = car.body.linvel(); const h = Math.atan2(lv.x, lv.z);
      if (t > 2.5 && prevH !== null) { let d = h - prevH; d = Math.atan2(Math.sin(d), Math.cos(d)); ys += Math.abs(d) / DT; vs += Math.hypot(lv.x, lv.z); n++; }
      prevH = h;
    }
    row.push(`${kmh}: ${(vs / ys).toFixed(1)}m@${(vs/n*3.6).toFixed(0)}`);
  }
  console.log(cfg.name.padEnd(12), row.join('  '));
}
