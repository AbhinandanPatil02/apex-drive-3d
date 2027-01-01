// Headless checks for checkpoint gates + lap tracking. Run: node tests/checkpoints-sanity.ts
import { LapTracker, crossGate, type LapEvent } from '../shared/checkpoints.ts';
import { circuitGates } from '../src/racing/trackCheckpoints.ts';
import { TrackLayout } from '../src/game/trackLayout.ts';
import { TRACK_IDS, worldData } from '../src/config/tracks.ts';
import { ROUTES } from '../shared/protocol.ts';
import variants from '../shared/routeGates.json' with { type: 'json' };

let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  ' + info : ''}`);
  if (!ok) fails++;
};

const layout = new TrackLayout();
const gates = circuitGates(layout);
const road = layout.roads[0];
const n = road.samples.length;
check('gate count ~ every 150 m', gates.length >= 10 && gates.length <= 14, `${gates.length} gates, ${n} m`);
check('gate 0 on the start line', Math.hypot(gates[0].x - road.samples[0].x, gates[0].z - road.samples[0].z) < 0.01);

// basic crossing geometry
const g = { x: 0, z: 0, dx: 0, dz: 1, half: 5 };
check('forward crossing', crossGate(g, 0, -1, 0, 1) === 1);
check('backward crossing', crossGate(g, 1, 1, 1, -1) === -1);
check('beside the gate ignored', crossGate(g, 7, -1, 7, 1) === 0);
check('no crossing', crossGate(g, 0, 1, 0, 3) === 0);

// drive the centreline: start on the grid (behind the line), 3 laps, 1 sample (~1 m) per 40 ms (~90 km/h)
function drive(laps: number, lateral = 0, skip?: [number, number]) {
  const t = new LapTracker(gates);
  const events: LapEvent[] = [];
  const pos = (i: number) => {
    const k = ((i % n) + n) % n;
    const p = road.samples[k];
    const l = road.left(k);
    return [p.x + l.x * lateral, p.z + l.z * lateral];
  };
  let prev = pos(-20);
  let now = 0;
  for (let i = -19; i <= laps * n + 5; i++) {
    const k = ((i % n) + n) % n;
    if (skip && k > skip[0] && k < skip[1]) continue; // teleport across a section (shortcut)
    const cur = pos(i);
    now += 40;
    events.push(...t.update(prev[0], prev[1], cur[0], cur[1], now));
    prev = cur;
  }
  return { t, events };
}
const a = drive(3);
const laps = a.events.filter((e) => e.type === 'lap');
check('3 clean laps counted', a.t.lap === 3 && laps.length === 3, `lap=${a.t.lap}`);
check('first event is start', a.events[0]?.type === 'start');
check('every checkpoint hit in order', a.events.filter((e) => e.type === 'checkpoint').length === 3 * (gates.length - 1));
check('lap time sane', Math.abs(a.t.lastLapMs - n * 40) < 200, `${a.t.lastLapMs} ms`);
check('no wrong-way while driving forward', !a.events.some((e) => e.type === 'wrongWay'));
const wide = drive(1, road.half + 5);
check('lap counts when running wide onto the run-off', wide.t.lap === 1);
const cut = drive(2, 0, [Math.round(n * 0.3), Math.round(n * 0.55)]);
check('cutting the track does not count a lap', cut.t.lap === 0 && cut.events.some((e) => e.type === 'missed'), `lap=${cut.t.lap}`);

// reverse direction -> wrong way
const r = new LapTracker(gates);
const p5 = road.samples[5], p0 = road.samples[n - 5];
const ev = r.update(p5.x, p5.z, p0.x, p0.z, 0);
check('reversing over the line = wrong way', ev.some((e) => e.type === 'wrongWay'));

// too-fast lap rejected
const fast = new LapTracker(gates, { minLapMs: 1e9 });
let prev = road.samples[n - 3];
let evs: LapEvent[] = [];
for (let i = -2; i < n + 3; i++) {
  const c = road.samples[((i % n) + n) % n];
  evs = evs.concat(fast.update(prev.x, prev.z, c.x, c.z, i * 40));
  prev = c;
}
check('lap under the minimum time rejected', fast.lap === 0 && evs.some((e) => e.type === 'missed'));

// the multiplayer server validates laps with the baked copy of these gates
{
  const { readFileSync } = await import('node:fs');
  const baked = JSON.parse(readFileSync(new URL('../shared/circuitGates.json', import.meta.url), 'utf8')) as { x: number; z: number }[];
  const live = circuitGates(layout);
  const same = baked.length === live.length && baked.every((g, i) => Math.hypot(g.x - live[i].x, g.z - live[i].z) < 0.01);
  check('shared/circuitGates.json matches the track (else: node tools/gen-gates.ts)', same);
  const { TrackLayout: TL } = await import('../src/game/trackLayout.ts');
  const cityBaked = JSON.parse(readFileSync(new URL('../shared/cityGates.json', import.meta.url), 'utf8')) as { x: number; z: number }[];
  const cityLive = circuitGates(new TL(worldData('city')));
  const beachBaked = JSON.parse(readFileSync(new URL('../shared/beachGates.json', import.meta.url), 'utf8')) as { x: number; z: number }[];
  const beachLive = circuitGates(new TL(worldData('beach')));
  check(`shared/beachGates.json matches the beach circuit (${beachLive.length} gates)`, beachBaked.length === beachLive.length && beachBaked.every((g, i) => Math.hypot(g.x - beachLive[i].x, g.z - beachLive[i].z) < 0.01));
  check(`shared/cityGates.json matches the city circuit (${cityLive.length} gates)`, cityBaked.length === cityLive.length && cityBaked.every((g, i) => Math.hypot(g.x - cityLive[i].x, g.z - cityLive[i].z) < 0.01));
}

for (const track of TRACK_IDS) {
  for (const route of ROUTES.slice(1)) {
    const course = new TrackLayout(worldData(track, route));
    const live = circuitGates(course);
    const baked = variants[track][route - 1];
    const label = `${track} route ${route + 1}`;
    check(`${label} server gates match`, baked.length === live.length && baked.every((g, i) =>
      Math.hypot(g.x - live[i].x, g.z - live[i].z, g.dx - live[i].dx, g.dz - live[i].dz) < .002 && g.half === live[i].half));
    const tracker = new LapTracker(baked);
    const pts = course.circuit.samples;
    let prev = pts.at(-2)!;
    let ms = 0;
    for (const p of [pts.at(-1)!, ...pts, pts[0], pts[1]]) {
      tracker.update(prev.x, prev.z, p.x, p.z, ms += 40);
      prev = p;
    }
    check(`${label} centreline completes a lap`, tracker.lap === 1);
    if (track !== 'city') {
      check(`${label} guardrails clear of the roadway`, course.rails.length > 0 && course.rails.every(r =>
        course.railPath(r).every(p => {
          const near = course.nearest(p.x, p.z)!;
          return near.dist > course.roads[near.road].half + 1;
        })));
    }
  }
}

console.log(fails ? `\n${fails} FAILED` : '\nall checkpoint checks passed');
process.exit(fails ? 1 : 0);
