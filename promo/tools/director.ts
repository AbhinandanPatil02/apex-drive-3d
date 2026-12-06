// Reel v2 director: scripted cinematic shots rendered frame-exact through the game's ?cine mode (C2's Cine.ts).
// Every shot: fresh page (memory), scripted cars + a camera path computed here, 60 fps frames piped to ffmpeg,
// and a per-frame log (camera + car poses + rpm/throttle) for the offline Doppler engine mix (engineMix.ts).
// Run (vite dev on PORT, serves the working tree):  node promo/tools/director.ts [shot ...]
// Output: promo/clips2/<shot>.mp4 + promo/clips2/<shot>.mix.json
import { chromium, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';

const PORT = process.env.PORT ?? '5199';
const FPS = 60;
const BAR = 1.875;
const W = 1080, H = 1920;
const ROADS = JSON.parse(readFileSync('promo/tools/roads.json', 'utf8')) as Record<string, { pts: number[][]; closed: boolean }[]>;

type V3 = [number, number, number];
interface Pose { x: number; y: number; z: number; yaw: number; vx: number; vz: number; speedKmh: number; rpm: number; throttle: number; gear: number }
interface Ctx {
  page: Page; k: number; t: number; dt: number;
  poses: Record<string, Pose>;
  /** queue page-side calls before this frame's step: [method, ...args] on __apex.cine (or '@name' for __apex.name) */
  call: (m: string, ...args: unknown[]) => void;
  mem: Record<string, any>;
}
interface Shot {
  name: string; track: 'valley' | 'city' | 'beach'; time: 'day' | 'night'; car?: string;
  secs: number;
  /** cars heard in the engine mix (ids) */
  audio?: string[];
  /** frames simulated before recording (cars get up to speed) */
  pre?: number;
  setup: (page: Page, mem: Record<string, any>) => Promise<void>;
  camera: (c: Ctx) => { pos: V3; look: V3; fov?: number; roll?: number };
}

// ---------------------------------------------------------------------------------------------------- helpers
const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerp3 = (a: V3, b: V3, t: number): V3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
/** exponential smoothing toward a target that survives across frames */
function damp(mem: Record<string, any>, key: string, target: number[], rate: number, dt: number): V3 {
  const cur = (mem[key] ??= [...target]) as number[];
  const a = 1 - Math.exp(-rate * dt);
  for (let i = 0; i < cur.length; i++) cur[i] += (target[i] - cur[i]) * a;
  return cur as V3;
}
function dampAngle(mem: Record<string, any>, key: string, target: number, rate: number, dt: number) {
  const cur = (mem[key] ??= target) as number;
  const d = Math.atan2(Math.sin(target - cur), Math.cos(target - cur));
  return (mem[key] = cur + d * (1 - Math.exp(-rate * dt)));
}
/** car-relative point: fwd metres ahead, side metres to the car's LEFT, up metres */
function rel(p: Pose, yaw: number, fwd: number, side: number, up: number): V3 {
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  return [p.x + fx * fwd + fz * side, p.y + up, p.z + fz * fwd - fx * side];
}
/** road sample point + heading at fraction t (from roads.json, 2 m samples) */
function roadAt(track: string, road: number, t: number) {
  const r = ROADS[track][road].pts;
  const i = Math.floor(((t % 1) + 1) % 1 * r.length);
  const a = r[i], b = r[(i + 1) % r.length];
  return { x: a[0], z: a[1], y: a[2] ?? 0, yaw: Math.atan2(b[0] - a[0], b[1] - a[1]) };
}
/** a spectator spot moved to the fence line (frac of the way to the road); eye height set per frame from the cars */
function fence(spot: any, track: string, frac = 0.38) {
  const rp = roadAt(track, spot.road ?? 0, spot.t);
  return { ...spot, x: spot.x + (rp.x - spot.x) * frac, z: spot.z + (rp.z - spot.z) * frac, gy: rp.y };
}
const roadLen = (track: string, road: number) => ROADS[track][road].pts.length * 2;

// ---------------------------------------------------------------------------------------------------- shots
const kmh = (v: number) => v;
export const SHOTS: Shot[] = [
  // A: cold open, crowd POV on the Valley grandstand; 3 cars pass one bar apart, the last is the hero
  {
    name: 'A_crowd_open', track: 'valley', time: 'day', car: 'sports', secs: 4 * BAR + 1, audio: ['hero', 'c1', 'c2'], pre: 60,
    async setup(page, mem) {
      const spots = await page.evaluate(() => (window as any).__apex.crowdSpots(-17, 21, 40));
      // a front-row fan: lowest eye near the track
      const s0 = spots.sort((a: any, b: any) => a.roadDist - b.roadDist)[0];
      const rp = roadAt('valley', 0, s0.t);
      // stand at the fence: 60 % of the way from the front-row fan to the road, eye 1.5 m over the road
      const s = { ...s0, gy: rp.y, x: s0.x + (rp.x - s0.x) * 0.38, z: s0.z + (rp.z - s0.z) * 0.38, y: 0, up: roadAt('valley', 0, s0.t - 0.04) };
      mem.spot = s;
      console.log('  spot', JSON.stringify(s0), 'road', JSON.stringify(rp));
      const L = roadLen('valley', 0);
      const lead = 3.375; // s between the teleport (190 m upstream at 205 km/h) and the pass
      const order = [['c1', 'muscle', 3], ['c2', 'sedan', 5], ['hero', null, 0]] as const;
      mem.sched = [];
      await page.evaluate(() => (window as any).__apex.cine.place('hero', 900, 900, 0, 0)); // parked out of sight
      for (let i = 0; i < order.length; i++) {
        const [id, car, paint] = order[i];
        if (car) await page.evaluate(([id, car, paint]) => (window as any).__apex.cine.spawn(id, car, paint), [id, car, paint] as const);
        const tPass = 1.0 + 0.5 + BAR * (i + 1); // seconds after setup (pre-roll 1 s)
        mem.sched.push({ at: tPass - lead, id, o: { road: 0, t: s0.t - (205 / 3.6) * lead / L, lateral: i % 2 ? 1.5 : -1.5, speedKmh: 205 } });
      }
    },
    camera(c) {
      const s = c.mem.spot;
      const gy = s.gy;
      const eye: V3 = [s.x, gy + 2.4, s.z];
      // look at the nearest approaching car, smoothly (a fan's head following the cars)
      let best: Pose | null = null, bd = Infinity;
      for (const p of Object.values(c.poses)) {
        const d = Math.hypot(p.x - s.x, p.z - s.z);
        const toward = (s.x - p.x) * p.vx + (s.z - p.z) * p.vz > -400; // still approaching or just passed
        if (toward && d < bd) { bd = d; best = p; }
      }
      const fallback: V3 = [s.up.x, gy + 0.6, s.up.z];
      const tgt: V3 = best && bd < 160 ? [best.x + best.vx * 0.15, best.y + 0.6, best.z + best.vz * 0.15] : fallback;
      const look = damp(c.mem, 'look', tgt, 5, c.dt);
      const sway = 0.03 * Math.sin(c.t * 1.3) + 0.015 * Math.sin(c.t * 3.1);
      return { pos: [eye[0], eye[1] + sway, eye[2]], look, fov: 50 };
    },
  },
  // B: low front tracking of the hero, camera ahead and travelling backwards with it (grille shot)
  {
    name: 'B_front_track', track: 'valley', time: 'day', car: 'sports', secs: 2 * BAR + 0.6, audio: ['hero'], pre: 90,
    async setup(page) {
      await page.evaluate(() => (window as any).__apex.cine.drive('hero', { road: 0, t: 0.9, lateral: 0, speedKmh: 120 }));
    },
    camera(c) {
      const p = c.poses.hero;
      const yaw = dampAngle(c.mem, 'yaw', p.yaw, 6, c.dt);
      const u = ease(c.t / this.secs);
      const dist = lerp(12, 7, u);
      const side = lerp(-1.5, 0.8, u);
      const pos = rel(p, yaw, dist, side, lerp(0.45, 0.6, u));
      const look = rel(p, yaw, 0, 0, 0.55);
      return { pos, look, fov: 36 };
    },
  },
  // C1..C4: morph, identical static camera + parked pose, one pass per car (edit joins them with light sweeps)
  ...(['van', 'sedan', 'muscle', 'sports'] as const).map((car, i): Shot => ({
    name: `C_morph_${i}_${car}`, track: 'valley', time: 'day', car, secs: 4 * BAR * 0.5 + 0.8, pre: 20,
    async setup(page, mem) {
      const r = roadAt('valley', 0, 0.035);
      mem.r = r;
      mem.offset = i * BAR * 0.5; // global time offset: the camera move continues across the cuts
      await page.evaluate(([x, z, yaw]) => (window as any).__apex.cine.place('hero', x, z, yaw, 0), [r.x, r.z, r.yaw] as const);
    },
    camera(c) {
      const r = c.mem.r;
      const p = { x: r.x, y: 0, z: r.z } as Pose;
      const g = (c.t + c.mem.offset) / (2 * BAR + 0.8); // 0..1 over the whole morph
      const ang = lerp(0.55, 0.2, ease(g)); // front-left 3/4 swinging toward the front
      const d = lerp(7.2, 5.6, ease(g));
      const pos = rel({ ...p, y: c.poses.hero.y } as Pose, r.yaw, Math.cos(ang) * d, Math.sin(ang) * d, 0.9);
      return { pos, look: [p.x, c.poses.hero.y + 0.55, p.z], fov: 40 };
    },
  })),
  // C5: the 4 cars side by side on the grid, low truck across their fronts
  {
    name: 'C_lineup', track: 'valley', time: 'day', car: 'sports', secs: 2 * BAR + 0.6, pre: 20,
    async setup(page, mem) {
      const r = roadAt('valley', 0, 0.03);
      mem.r = r;
      const cars = [['c1', 'van'], ['c2', 'sedan'], ['c3', 'muscle']] as const;
      for (const [id, car] of cars) await page.evaluate(([id, car]) => (window as any).__apex.cine.spawn(id, car), [id, car] as const);
      const lat = [4.5, 1.5, -1.5, -4.5];
      const ids = ['c1', 'c2', 'c3', 'hero'];
      for (let i = 0; i < 4; i++) {
        const x = r.x + Math.cos(r.yaw) * lat[i], z = r.z - Math.sin(r.yaw) * lat[i];
        await page.evaluate(([id, x, z, yaw]) => (window as any).__apex.cine.place(id, x, z, yaw, 0), [ids[i], x, z, r.yaw] as const);
      }
    },
    camera(c) {
      const r = c.mem.r;
      const u = ease(c.t / this.secs);
      const base = { x: r.x, y: c.poses.hero.y, z: r.z } as Pose;
      const pos = rel(base, r.yaw, 5.5, lerp(6, -6, u), 0.7);
      const look = rel(base, r.yaw, 0, lerp(3.5, -3.5, u), 0.5);
      return { pos, look, fov: 45 };
    },
  },
  // D: hero colour cycle, orbit while the paint changes on every beat
  {
    name: 'D_colours', track: 'valley', time: 'day', car: 'sports', secs: 2 * BAR + 0.6, pre: 20,
    async setup(page, mem) {
      const r = roadAt('valley', 0, 0.04);
      mem.r = r;
      await page.evaluate(([x, z, yaw]) => (window as any).__apex.cine.place('hero', x, z, yaw, 0), [r.x, r.z, r.yaw] as const);
    },
    camera(c) {
      const r = c.mem.r;
      // paint: beat k -> swatch (k % 8); the edit starts this shot 0.3 s in, so beats land at 0.3 + k*BEAT
      const beat = Math.floor((c.t - 0.3) / (BAR / 4));
      if (beat !== c.mem.beat && beat >= 0) { c.mem.beat = beat; c.call('paint', 'hero', (beat + 1) % 8); }
      const u = c.t / this.secs;
      const ang = lerp(-0.9, 0.9, ease(u)) + Math.PI * 0.15;
      const base = { x: r.x, y: c.poses.hero.y, z: r.z } as Pose;
      return { pos: rel(base, r.yaw, Math.cos(ang) * 6.3, Math.sin(ang) * 6.3, lerp(1.6, 1.0, u)), look: [r.x, base.y + 0.5, r.z], fov: 42 };
    },
  },
  // E: roof opening while rolling, low side 3/4 tracking
  {
    name: 'E_roof', track: 'valley', time: 'day', car: 'sports', secs: 2 * BAR + 0.6, audio: ['hero'], pre: 60,
    async setup(page) {
      await page.evaluate(() => { const c = (window as any).__apex.cine; c.paint('hero', 2); c.roof('hero', 0, false); c.drive('hero', { road: 0, t: 0.93, speedKmh: 35 }); });
    },
    camera(c) {
      if (c.k === 15) c.call('roof', 'hero', 1, true);
      const p = c.poses.hero;
      const yaw = dampAngle(c.mem, 'yaw', p.yaw, 4, c.dt);
      const u = ease(c.t / this.secs);
      return { pos: rel(p, yaw, lerp(2.5, -1.0, u), 4.2, lerp(1.5, 2.4, u)), look: rel(p, yaw, 0, 0, 0.8), fov: 45 };
    },
  },
  // F: break, crowd POV at night, a single pass (played back at half speed)
  {
    name: 'F_night_crowd', track: 'valley', time: 'night', car: 'sports', secs: BAR * 1.2 + 1, audio: ['hero'], pre: 60,
    async setup(page, mem) {
      const spots = await page.evaluate(() => (window as any).__apex.crowdSpots(-17, 21, 40));
      const s = fence(spots.sort((a: any, b: any) => a.roadDist - b.roadDist)[2] ?? spots[0], 'valley', 0.45);
      mem.spot = s;
      const L = roadLen('valley', 0);
      await page.evaluate(([t]) => { const c = (window as any).__apex.cine; c.lights('hero', 1); c.paint('hero', 1); c.drive('hero', { road: 0, t, lateral: -1.2, speedKmh: 210 }); },
        [s.t - (210 / 3.6) * (1.0 + 0.5 + BAR * 0.6) / L] as const);
    },
    camera(c) {
      const s = c.mem.spot;
      const p = c.poses.hero;
      const look = damp(c.mem, 'look', [p.x + p.vx * 0.12, p.y + 0.5, p.z + p.vz * 0.12], 6, c.dt);
      const gy = s.gy;
      return { pos: [s.x, gy + 2.2, s.z], look, fov: 46 };
    },
  },
  // G1: city night, low front tracking (traffic crossing behind)
  {
    name: 'G1_city_front', track: 'city', time: 'night', car: 'sports', secs: 2 * BAR + 0.6, audio: ['hero'], pre: 120,
    async setup(page) {
      await page.evaluate(() => { const c = (window as any).__apex.cine; c.lights('hero', 1); c.paint('hero', 4); c.drive('hero', { road: 0, t: 0.3, speedKmh: 95 }); });
    },
    camera(c) {
      const p = c.poses.hero;
      const yaw = dampAngle(c.mem, 'yaw', p.yaw, 5, c.dt);
      const u = ease(c.t / this.secs);
      return { pos: rel(p, yaw, lerp(6.5, 5.0, u), lerp(1.5, -1.5, u), 0.55), look: rel(p, yaw, 0, 0, 0.6), fov: 46 };
    },
  },
  // G2: city night, side tracking at wheel height
  {
    name: 'G2_city_side', track: 'city', time: 'night', car: 'sports', secs: 2 * BAR + 0.6, audio: ['hero'], pre: 120,
    async setup(page) {
      await page.evaluate(() => { const c = (window as any).__apex.cine; c.lights('hero', 1); c.paint('hero', 4); c.drive('hero', { road: 0, t: 0.62, speedKmh: 110 }); });
    },
    camera(c) {
      const p = c.poses.hero;
      const yaw = dampAngle(c.mem, 'yaw', p.yaw, 5, c.dt);
      const u = ease(c.t / this.secs);
      return { pos: rel(p, yaw, lerp(-1.5, 1.8, u), -5.5, 0.7), look: rel(p, yaw, lerp(0.5, 0, u), 0, 0.6), fov: 44 };
    },
  },
  // G3: city night, crane rising behind the car between the towers
  {
    name: 'G3_city_crane', track: 'city', time: 'night', car: 'sports', secs: 2 * BAR + 0.6, audio: ['hero'], pre: 120,
    async setup(page) {
      await page.evaluate(() => { const c = (window as any).__apex.cine; c.lights('hero', 1); c.paint('hero', 4); c.drive('hero', { road: 0, t: 0.45, speedKmh: 120 }); });
    },
    camera(c) {
      const p = c.poses.hero;
      const yaw = dampAngle(c.mem, 'yaw', p.yaw, 3, c.dt);
      const u = ease(c.t / this.secs);
      return { pos: rel(p, yaw, lerp(-6, -14, u), 0, lerp(1.2, 28, u)), look: rel(p, yaw, lerp(4, 30, u), 0, 0.5), fov: 50 };
    },
  },
  // H1: beach day, side tracking past the pier (camera on the sand side)
  {
    name: 'H1_beach_pier', track: 'beach', time: 'day', car: 'sports', secs: 2 * BAR + 0.6, audio: ['hero'], pre: 60,
    async setup(page) {
      await page.evaluate(() => { const c = (window as any).__apex.cine; c.paint('hero', 5); c.roof('hero', 1, false); c.drive('hero', { road: 0, t: 0.085, speedKmh: 120 }); });
    },
    camera(c) {
      const p = c.poses.hero;
      const yaw = dampAngle(c.mem, 'yaw', p.yaw, 4, c.dt);
      const u = ease(c.t / this.secs);
      return { pos: rel(p, yaw, lerp(-3, 2, u), -7, 1.4), look: rel(p, yaw, 1, 0, 0.6), fov: 48 };
    },
  },
  // H2: beach night, static wide toward the lighthouse, hero passes close (Doppler)
  {
    name: 'H2_lighthouse', track: 'beach', time: 'night', car: 'sports', secs: 2 * BAR + 0.6, audio: ['hero'], pre: 60,
    async setup(page, mem) {
      const r = roadAt('beach', 0, 0.23);
      mem.r = r;
      const L = roadLen('beach', 0);
      // camera 7 m beside the road at t=0.23; hero arrives there 1.6 s into the shot
      await page.evaluate(([t]) => { const c = (window as any).__apex.cine; c.lights('hero', 1); c.paint('hero', 1); c.drive('hero', { road: 0, t, speedKmh: 170 }); },
        [0.23 - (170 / 3.6) * (1.0 + 1.6) / L] as const);
    },
    camera(c) {
      const r = c.mem.r;
      const eye = rel({ x: r.x, y: 0, z: r.z } as Pose, r.yaw, 0, -7, 0);
      eye[1] = c.poses.hero.y + 1.3; // ground-ish height near the road
      const lh: V3 = [247, 30, 484];
      const p = c.poses.hero;
      const near = Math.hypot(p.x - r.x, p.z - r.z) < 45;
      const tgt: V3 = near ? [p.x, p.y + 0.6, p.z] : lerp3([p.x, p.y + 0.6, p.z], lh, 0.65);
      return { pos: eye, look: damp(c.mem, 'look', tgt, 4, c.dt), fov: 50 };
    },
  },
  // I: finale, 4 cars racing past the grandstand at night, crowd POV
  {
    name: 'I_finale', track: 'valley', time: 'night', car: 'sports', secs: 3 * BAR + 2.5, audio: ['hero', 'c1', 'c2', 'c3'], pre: 60,
    async setup(page, mem) {
      const spots = await page.evaluate(() => (window as any).__apex.crowdSpots(-17, 21, 40));
      const s = fence(spots.sort((a: any, b: any) => a.roadDist - b.roadDist)[1] ?? spots[0], 'valley', 0.4);
      mem.spot = s;
      const L = roadLen('valley', 0);
      const cars = [['c1', 'muscle', 3], ['c2', 'van', 6], ['c3', 'sedan', 4], ['hero', null, 1]] as const;
      const lead = 3.4;
      mem.sched = [];
      await page.evaluate(() => (window as any).__apex.cine.place('hero', 900, 900, 0, 0));
      for (let i = 0; i < cars.length; i++) {
        const [id, car, paint] = cars[i];
        if (car) await page.evaluate(([id, car, paint]) => (window as any).__apex.cine.spawn(id, car, paint), [id, car, paint] as const);
        await page.evaluate((id) => (window as any).__apex.cine.lights(id, 1), id);
        const tPass = 1.0 + 2.5 + BAR * 0.5 * (i + 1); // first pass 2.5 s into the recording
        mem.sched.push({ at: tPass - lead, id, o: { road: 0, t: s.t - (200 / 3.6) * lead / L, lateral: [-1.8, 1.8, -1.2, 0.8][i], speedKmh: 200 } });
      }
    },
    camera(c) {
      const s = c.mem.spot;
      let best: Pose | null = null, bd = Infinity;
      for (const p of Object.values(c.poses)) {
        const d = Math.hypot(p.x - s.x, p.z - s.z);
        const ahead = (s.x - p.x) * p.vx + (s.z - p.z) * p.vz > -300;
        if (ahead && d < bd) { bd = d; best = p; }
      }
      const tgt: V3 = best ? [best.x + best.vx * 0.12, best.y + 0.5, best.z + best.vz * 0.12] : [s.x, s.y, s.z + 10];
      const gy = s.gy;
      return { pos: [s.x, gy + 2.3 + 0.02 * Math.sin(c.t * 1.7), s.z], look: damp(c.mem, 'look', tgt, 5, c.dt), fov: 48 };
    },
  },
  // J: logo background, slow low orbit of the hero at night, lights on
  {
    name: 'J_logo_bg', track: 'valley', time: 'night', car: 'sports', secs: 3 * BAR + 0.6, pre: 20,
    async setup(page, mem) {
      const r = roadAt('valley', 0, 0.04);
      mem.r = r;
      await page.evaluate(([x, z, yaw]) => { const c = (window as any).__apex.cine; c.place('hero', x, z, yaw, 0); c.lights('hero', 2); c.paint('hero', 1); }, [r.x, r.z, r.yaw] as const);
    },
    camera(c) {
      const r = c.mem.r;
      const u = c.t / this.secs;
      const ang = lerp(0.3, -0.3, u);
      const base = { x: r.x, y: c.poses.hero.y, z: r.z } as Pose;
      return { pos: rel(base, r.yaw, Math.cos(ang) * 7.5, Math.sin(ang) * 7.5, 0.8), look: [r.x, base.y + 0.6, r.z], fov: 40 };
    },
  },
];

// ---------------------------------------------------------------------------------------------------- runner
const LOCK = 'D:/dev-cache/tmp/render.lock';
const WHO = process.env.WHO ?? 'C3';
async function withLock<T>(what: string, fn: () => Promise<T>): Promise<T> {
  const { existsSync, writeFileSync: wf, unlinkSync, readFileSync: rf } = await import('node:fs');
  for (let i = 0; existsSync(LOCK); i++) {
    if (i % 20 === 0) console.log('  waiting for render lock:', rf(LOCK, 'utf8').trim());
    await new Promise((r) => setTimeout(r, 3000));
  }
  wf(LOCK, `${WHO} ${what} ${new Date().toISOString()}`);
  try { return await fn(); } finally { try { unlinkSync(LOCK); } catch { /* already gone */ } }
}

async function render(shot: Shot) {
  return withLock(shot.name, () => renderUnlocked(shot));
}

async function renderUnlocked(shot: Shot) {
  const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--force_high_performance_gpu'] });
  try {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => console.log('  pageerror', e.message));
    await page.addInitScript(() => localStorage.setItem('apex-drive-3d.settings.v2', JSON.stringify({ quality: 'high', resolutionScale: 1, shadows: 'high', frameCap: 0 })));
    await page.goto(`http://localhost:${PORT}/?drive&cine&track=${shot.track}&time=${shot.time}&car=${shot.car ?? 'sports'}&px=1`);
    await page.waitForFunction(() => (window as any).__apex?.ready && (window as any).__apex.cine, null, { timeout: 120_000 });
    await page.evaluate(() => { for (let i = 0; i < 30; i++) (window as any).__apex.cine.step(1000 / 60); }); // settle + warm shaders
    const mem: Record<string, any> = {};
    await shot.setup(page, mem);
    const ids: string[] = await page.evaluate(() => (window as any).__apex.cine.ids());
    const dt = 1 / FPS;
    let poses: Record<string, Pose> = await page.evaluate((ids) => Object.fromEntries(ids.map((i) => [i, (window as any).__apex.cine.pose(i)])), ids);
    // pre-roll: simulate (cars reach speed, camera smoothing settles), no frames saved
    const total = Math.round(shot.secs * FPS);
    const pre = shot.pre ?? 30;
    const out = `promo/clips2/${shot.name}.mp4`;
    const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '15', '-pix_fmt', 'yuv420p', out], { stdio: ['pipe', 'inherit', 'inherit'] });
    const mix: { cam: number[]; cars: Record<string, { p: number[]; rpm: number; load: number; speed: number }> }[] = [];
    const t0 = Date.now();
    for (let k = -pre; k < total; k++) {
      const calls: unknown[][] = [];
      const pred = Object.fromEntries(Object.entries(poses).map(([i, p]) => [i, { ...p, x: p.x + p.vx * dt, z: p.z + p.vz * dt }]));
      const ctx: Ctx = { page, k, t: k * dt, dt, poses: pred, mem, call: (m, ...a) => calls.push([m, ...a]) };
      for (const e of (mem.sched ?? []) as { at: number; id: string; o: unknown }[]) if (Math.round(e.at * FPS) === k + pre) calls.push(['drive', e.id, e.o]);
      const cam = shot.camera.call(shot, ctx);
      const res = await page.evaluate(([cam, calls, ids, grab]) => {
        const a = (window as any).__apex, c = a.cine;
        for (const [m, ...args] of calls as [string, ...unknown[]][]) (m.startsWith('@') ? a[m.slice(1)] : c[m])(...args);
        c.camera(cam);
        const img = grab ? c.shot(1000 / 60, 'image/jpeg', 0.94) : (c.step(1000 / 60), null);
        return { img, poses: Object.fromEntries((ids as string[]).map((i) => [i, c.pose(i)])) };
      }, [cam, calls, ids, k >= 0] as const);
      poses = res.poses;
      if (k >= 0 && res.img) {
        const buf = Buffer.from(res.img.slice(res.img.indexOf(',') + 1), 'base64');
        if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
        mix.push({
          cam: [...cam.pos, Math.atan2(cam.look[0] - cam.pos[0], cam.look[2] - cam.pos[2])],
          cars: Object.fromEntries((shot.audio ?? []).filter((i) => poses[i]).map((i) => {
            const p = poses[i];
            return [i, { p: [p.x, p.y, p.z], rpm: p.rpm, load: p.throttle, speed: Math.hypot(p.vx, p.vz) }];
          })),
        });
      }
    }
    ff.stdin.end();
    await new Promise((r) => ff.on('close', r));
    writeFileSync(`promo/clips2/${shot.name}.mix.json`, JSON.stringify({ fps: FPS, frames: mix }));
    const hero = poses.hero;
    console.log(`  ${out}: ${total} frames in ${((Date.now() - t0) / 1000).toFixed(0)} s, hero ${hero.speedKmh.toFixed(0)} km/h`);
  } finally {
    await browser.close();
  }
}

mkdirSync('promo/clips2', { recursive: true });
const want = process.argv.slice(2);
for (const s of SHOTS.filter((s) => !want.length || want.some((w) => s.name.startsWith(w)))) {
  console.log('shot', s.name);
  try { await render(s); } catch (e) { console.log('  FAILED', (e as Error).message.split('\n')[0]); }
}
void kmh;
