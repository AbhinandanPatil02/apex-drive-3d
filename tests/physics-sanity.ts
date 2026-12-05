// Headless physics checks for the vehicle model. Run: npm run test:physics
import RAPIER from '@dimforge/rapier3d-compat';
import { SPORTS } from '../src/config/cars.ts';
import { VehiclePhysics, type DriveInput, type SurfaceFn } from '../src/vehicles/VehiclePhysics.ts';
import { TrackLayout } from '../src/game/trackLayout.ts';
import { buildTrackPhysics } from '../src/game/TrackPhysics.ts';

await RAPIER.init();
const DT = 1 / 60;
const layout = new TrackLayout();

type W = { world: RAPIER.World; car: VehiclePhysics; eq: RAPIER.EventQueue };

function flatWorld(walls: { pos: [number, number, number]; half: [number, number, number]; yaw: number }[] = []): W {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  world.createCollider(RAPIER.ColliderDesc.cuboid(5000, 0.5, 5000).setTranslation(0, -0.5, 0).setFriction(1));
  for (const w of walls) {
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(...w.half).setTranslation(...w.pos)
        .setRotation({ x: 0, y: Math.sin(w.yaw / 2), z: 0, w: Math.cos(w.yaw / 2) }).setFriction(0.22),
    );
  }
  const car = new VehiclePhysics(RAPIER, world, SPORTS, { x: 0, y: 0.3, z: 0 });
  return { world, car, eq: new RAPIER.EventQueue(true) };
}

function trackWorld(x: number, z: number, yaw = 0): W {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  buildTrackPhysics(RAPIER, world, layout);
  const surface: SurfaceFn = (px, pz) => layout.surfaceAt(px, pz);
  const car = new VehiclePhysics(RAPIER, world, SPORTS, { x, y: layout.heightAt(x, z) + 0.5, z }, yaw, surface);
  return { world, car, eq: new RAPIER.EventQueue(true) };
}

const idle: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
function run(w: W, input: DriveInput, seconds: number, until?: () => boolean, each?: () => void) {
  let t = 0;
  for (; t < seconds; t += DT) {
    w.car.step(DT, input);
    w.world.step(w.eq);
    w.eq.drainContactForceEvents((e) => w.car.reportContactForce(e.totalForceMagnitude(), DT));
    each?.();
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
const speedUp = (w: W, kmh: number) => run(w, { ...idle, throttle: 1 }, 20, () => w.car.speedKmh >= kmh);

// ---------------- core behaviour on flat asphalt
let w = flatWorld();
run(w, idle, 3);
const p = w.car.body.translation();
check('rest height', Math.abs(p.y) < 0.06, `body origin y=${p.y.toFixed(3)} (want ~0)`);
const y1 = w.car.body.translation().y;
run(w, idle, 1);
check('at rest (no drift)', Math.abs(w.car.body.translation().y - y1) < 0.002, `dy=${(w.car.body.translation().y - y1).toFixed(4)}`);

const t100 = speedUp(w, 100);
const z = w.car.body.translation().z;
check('moves forward (+Z)', z > 20 && w.car.speed > 0, `z=${z.toFixed(1)} speed=${w.car.speed.toFixed(1)}`);
check('0-100 km/h', t100 > 3.2 && t100 < 7.5, `${t100.toFixed(2)} s`);

const z0 = w.car.body.translation().z;
run(w, { ...idle, brake: 1 }, 10, () => w.car.speed < 0.3);
const stop = w.car.body.translation().z - z0;
check('100-0 braking distance', stop > 30 && stop < 48, `${stop.toFixed(1)} m`);

w = flatWorld();
run(w, idle, 1);
run(w, { ...idle, throttle: 1 }, 45);
check('top speed', w.car.speedKmh > 220 && w.car.speedKmh <= SPORTS.maxSpeedKmh + 3, `${w.car.speedKmh.toFixed(0)} km/h`);

w = flatWorld();
run(w, idle, 1);
run(w, { ...idle, throttle: 0.6 }, 15, () => w.car.speedKmh >= 50);
run(w, { ...idle, throttle: 0.3, steer: 1 }, 2);
const v = w.car.body.linvel();
check('steer left turns left', v.x > 2, `vx=${v.x.toFixed(2)} vz=${v.z.toFixed(2)}`);

w = flatWorld();
run(w, idle, 1);
speedUp(w, 100);
run(w, idle, 5);
check('coast-down 5 s from 100 (asphalt)', w.car.speedKmh > 70 && w.car.speedKmh < 95, `${w.car.speedKmh.toFixed(0)} km/h`);

w = flatWorld();
run(w, idle, 1);
run(w, { ...idle, brake: 1 }, 3);
check('reverse', w.car.gear === -1 && w.car.speed < -2, `speed=${w.car.speed.toFixed(2)}`);

w = flatWorld();
run(w, idle, 1);
speedUp(w, 70);
run(w, { ...idle, steer: 1, handbrake: true }, 1.0);
check('handbrake rotates car', Math.abs(w.car.body.angvel().y) > 0.6, `yawRate=${w.car.body.angvel().y.toFixed(2)}`);
const up = w.car.body.rotation();
check('stays upright', 1 - 2 * (up.x * up.x + up.z * up.z) > 0.9, 'up.y > 0.9');

// ---------------- smooth steering: key press eases in, release self-centres smoothly
w = flatWorld();
run(w, idle, 1);
speedUp(w, 60);
const trace: number[] = [];
run(w, { ...idle, throttle: 0.4, steer: 1 }, 0.8, undefined, () => trace.push(w.car.steerInput));
const at = (s: number) => trace[Math.round(s * 60) - 1];
let maxJump = 0;
for (let i = 1; i < trace.length; i++) maxJump = Math.max(maxJump, trace[i] - trace[i - 1]);
check('steering is quick', at(0.05) > 0.08 && at(0.25) > 0.85,
  `pos @0.05s=${at(0.05).toFixed(2)} @0.15s=${at(0.15).toFixed(2)} @0.25s=${at(0.25).toFixed(2)}`);
check('no steering jumps', maxJump < 0.12, `max change per step ${maxJump.toFixed(3)}`);
const yawTrace: number[] = [];
run(w, { ...idle, throttle: 0.4 }, 1.2, undefined, () => yawTrace.push(w.car.body.angvel().y));
check('self-centres after release', Math.abs(w.car.steerInput) < 0.02 && Math.abs(yawTrace[yawTrace.length - 1]) < 0.15,
  `pos=${w.car.steerInput.toFixed(3)} yaw=${yawTrace[yawTrace.length - 1].toFixed(3)} rad/s`);

// ---------------- turn response: how fast the car itself rotates at 60 and 100 km/h
for (const kmh of [60, 100, 150, 220]) {
  const tw = flatWorld();
  run(tw, idle, 1);
  speedUp(tw, kmh);
  const yaws: number[] = [];
  run(tw, { ...idle, throttle: 0.5, steer: 1 }, 1.5, undefined, () => yaws.push(tw.car.body.angvel().y));
  const steady = Math.max(...yaws.slice(-30));
  const t80 = (yaws.findIndex((y) => y >= steady * 0.8) + 1) / 60;
  const rq = tw.car.body.rotation();
  check(`upright in hard turn @${kmh}`, 1 - 2 * (rq.x * rq.x + rq.z * rq.z) > 0.9, `up.y=${(1 - 2 * (rq.x * rq.x + rq.z * rq.z)).toFixed(3)}`);
  const need = kmh === 60 ? 0.75 : kmh === 100 ? 0.55 : kmh === 150 ? 0.38 : 0.25;
  check(`turn response @${kmh}`, t80 < 0.55 && steady > need && tw.car.speedKmh > kmh * 0.85,
    `yaw rate ${steady.toFixed(2)} rad/s (${(steady * 57.3).toFixed(0)}°/s), 80% in ${t80.toFixed(2)} s, speed after 1.5 s turn ${tw.car.speedKmh.toFixed(0)} km/h`);
}

// ---------------- nitro boost
{
  const a = flatWorld();
  run(a, idle, 1);
  const tPlain = speedUp(a, 150);
  const b = flatWorld();
  run(b, idle, 1);
  const tBoost = run(b, { ...idle, throttle: 1, boost: true }, 20, () => b.car.speedKmh >= 150);
  check('nitro accelerates harder', tBoost < tPlain * 0.85 && b.car.boost < 1,
    `0-150: ${tPlain.toFixed(2)} s plain, ${tBoost.toFixed(2)} s with nitro, meter ${(b.car.boost * 100).toFixed(0)}%`);
  run(b, { ...idle, throttle: 1, boost: true }, 10);
  check('nitro runs out', b.car.boost < 0.02 && !b.car.boosting, `meter ${(b.car.boost * 100).toFixed(0)}%`);
  run(b, { ...idle, throttle: 0.3 }, 6);
  check('nitro recharges', b.car.boost > 0.4, `meter ${(b.car.boost * 100).toFixed(0)}% after 6 s`);
}

// ---------------- cornering scrub: steering bleeds speed
w = flatWorld();
run(w, idle, 1);
speedUp(w, 80);
run(w, idle, 3);
const straightLoss = 80 - w.car.speedKmh;
w = flatWorld();
run(w, idle, 1);
speedUp(w, 80);
run(w, { ...idle, steer: 0.7 }, 3);
const cornerLoss = 80 - w.car.speedKmh;
check('turning keeps speed', cornerLoss > straightLoss && cornerLoss < straightLoss + 10,
  `coast 3 s from 80: straight -${straightLoss.toFixed(1)} km/h, steering -${cornerLoss.toFixed(1)} km/h`);

// ---------------- off-road: heightfield orientation, bumpiness, drag
{
  const tw = trackWorld(80, 80);
  tw.world.step(); // scene queries need one step
  let maxErr = 0;
  const hill = layout.roads[1];
  // (avoid exact whole-number grid lines: a perfectly vertical ray along one can slip between cells)
  const pts: number[][] = [[95.37, 80.21], [-40.5, 33.3], [300.43, -300.17], [-60.29, 200.33], [120.41, -120.23]];
  for (const i of [150, 300, 420, 600]) pts.push([hill.samples[i].x, hill.samples[i].z]); // on the hill road
  pts.push([-250.31, 60.27], [-200.37, 120.43]); // hillside
  for (const [x, zz] of pts) {
    const hit = tw.world.castRay(new RAPIER.Ray({ x, y: 60, z: zz }, { x: 0, y: -1, z: 0 }), 80, true);
    const hy = hit ? 60 - hit.timeOfImpact : NaN;
    maxErr = Math.max(maxErr, Math.abs(hy - layout.heightAt(x, zz)));
  }
  check('heightfield matches height function', maxErr < 0.02, `max error ${(maxErr * 100).toFixed(1)} cm`);
}
const bumpiness = (tw: W) => {
  const ys: number[] = [];
  run(tw, idle, 4, undefined, () => ys.push(tw.car.body.linvel().y));
  const mean = ys.reduce((s, y) => s + y, 0) / ys.length; // Rapier reports a constant vy offset at rest
  return Math.sqrt(ys.reduce((s, y) => s + (y - mean) ** 2, 0) / ys.length);
};
const gw = trackWorld(80, 60);
run(gw, idle, 1);
speedUp(gw, 80);
const grassSpeed0 = gw.car.speedKmh;
const grassBump = bumpiness(gw);
const grassLoss = grassSpeed0 - gw.car.speedKmh;
const aw = flatWorld();
run(aw, idle, 1);
speedUp(aw, 80);
const asphaltSpeed0 = aw.car.speedKmh;
const asphaltBump = bumpiness(aw);
const asphaltLoss = asphaltSpeed0 - aw.car.speedKmh;
check('grass is bumpy', grassBump > asphaltBump * 4 && grassBump > 0.05,
  `vertical velocity rms: grass ${grassBump.toFixed(3)} vs asphalt ${asphaltBump.toFixed(3)} m/s`);
check('grass slows the car', grassLoss > asphaltLoss * 1.8,
  `coast 4 s from 80: grass -${grassLoss.toFixed(1)} km/h, asphalt -${asphaltLoss.toFixed(1)} km/h`);
check('grass detected', gw.car.offroadWheels === 4, `${gw.car.offroadWheels} wheels off-road`);

// ---------------- world layout
{
  const c = layout.circuit;
  check('circuit length 1.5-2.5 km', c.length > 1500 && c.length < 2500, `${c.length.toFixed(0)} m`);
  let top = 0;
  for (const p of layout.roads[1].samples) top = Math.max(top, p.y);
  check('hill road climbs', top > 15, `summit ${top.toFixed(1)} m`);
  const slots = layout.gridSlots();
  const onRoad = slots.every((s) => layout.surfaceAt(s.pos.x, s.pos.z).id === 'asphalt');
  let minGap = Infinity;
  for (let i = 0; i < slots.length; i++) for (let j = i + 1; j < slots.length; j++) minGap = Math.min(minGap, slots[i].pos.distanceTo(slots[j].pos));
  check('grid: 6 slots on asphalt, spaced', slots.length === 6 && onRoad && minGap > 6, `min gap ${minGap.toFixed(1)} m`);
  // a car dropped on every grid slot settles without overlapping
  const ww = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  ww.timestep = DT;
  buildTrackPhysics(RAPIER, ww, layout);
  const cars = slots.map((s) => new VehiclePhysics(RAPIER, ww, SPORTS, s.pos, s.yaw));
  for (let i = 0; i < 120; i++) { cars.forEach((cc) => cc.step(DT, idle)); ww.step(); }
  const moved = Math.max(...cars.map((cc, i) => Math.hypot(cc.body.translation().x - slots[i].pos.x, cc.body.translation().z - slots[i].pos.z)));
  check('grid: cars settle in place', moved < 0.3, `max drift ${moved.toFixed(2)} m`);
}

// ---------------- crashes
w = flatWorld([{ pos: [0, 0.4, 80], half: [10, 0.4, 0.15], yaw: 0 }]);
run(w, idle, 1);
speedUp(w, 80);
let maxImpact = 0;
run(w, { ...idle, throttle: 0.3 }, 3, undefined, () => (maxImpact = Math.max(maxImpact, w.car.crash)));
const wz = w.car.body.translation().z;
check('head-on rail: stops, no tunnelling', wz < 80 && w.car.speedKmh < 15, `z=${wz.toFixed(2)} speed=${w.car.speedKmh.toFixed(0)} km/h`);
check('head-on rail: impact detected', maxImpact > 0.5, `crash level ${maxImpact.toFixed(2)}`);

// glancing blow at 15 degrees: car should scrape along and lose speed, not bounce off wildly
w = flatWorld([{ pos: [-6, 0.4, 120], half: [0.12, 0.4, 80], yaw: -0.26 }]);
run(w, idle, 1);
speedUp(w, 100);
const vBefore = w.car.speedKmh;
let peak = 0;
run(w, { ...idle, throttle: 0.2 }, 4, undefined, () => (peak = Math.max(peak, w.car.crash)));
const r = w.car.body.rotation();
check('glancing rail hit: loses speed', w.car.speedKmh < vBefore * 0.85 && peak > 0.05,
  `${vBefore.toFixed(0)} -> ${w.car.speedKmh.toFixed(0)} km/h, crash ${peak.toFixed(2)}`);
check('glancing rail hit: stays upright', 1 - 2 * (r.x * r.x + r.z * r.z) > 0.8, 'up.y > 0.8');

console.table(results);
process.exit(ok ? 0 : 1);
