// Cinematic render mode (?cine): deterministic, script-driven frames for the promo reel (C3 renders an image
// sequence and edits it). No HUD, no player input, no real-time loop: every frame is produced by
// window.__apex.cine.step(ms), which advances physics / animation by exactly that time and renders once.
//
//   step(ms = 1000/60)                       one frame (fixed physics steps inside); canvas is readable after it
//   camera({ pos, look, fov?, roll? } | null) override the camera rig for following frames (null = rig again)
//   spawn(id, carId, paintIndex?)            extra car (physics + model); the player car is 'hero'
//   remove(id)
//   place(id, x, z, yaw, speedKmh = 0)
//   drive(id, { road, t?, lateral, speedKmh } | null)  follow road `road` at a constant speed, `lateral` metres
//                                             left (+) / right (-) of the centreline; t (0..1) places the car first
//   pose(id) -> { x, y, z, yaw, vx, vz, speedKmh, rpm, throttle, gear }
//   time('day' | 'night'), lights(id, { head })
//   paint(id, swatchIndex | null)            car-select swatch (null = the car's own default)
//   roof(id, 0 | 1, animate = true)          convertible top: 0 open .. 1 closed (sports car only)
//   beams(k, spot = 1)                       hero headlight glow cones x k (0 = off) and its spot lights x spot
//                                            (looking into the lights from close by: e.g. beams(0, 0.25))
//   fill(intensity, colour?)                 soft light travelling with the camera (night shots; 0 = off)
//   shot(ms?, type = 'image/png', quality?)  step one frame and return the canvas as a data URL (same task)
import * as THREE from 'three';
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import { CARS, type CarConfig } from '../config/cars.ts';
import { Car } from '../vehicles/Car.ts';
import type { DriveInput } from '../vehicles/VehiclePhysics.ts';
import type { LightState } from '../vehicles/CarModel.ts';
import { SWATCHES } from '../ui/CarSelect.ts';
import type { TrackLayout } from './trackLayout.ts';

export interface CineHost {
  R: typeof RAPIER_NS;
  world: RAPIER_NS.World;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  layout: TrackLayout;
  hero: Car;
  heroCfg: CarConfig;
  heroInput: DriveInput;
  /** advance the game by exactly `ms` and render one frame */
  frame: (ms: number) => void;
  setTime: (t: 'day' | 'night') => void;
  /** scale the hero's soft headlight beam cones (0 = off; the light on the road stays) */
  beams: (k: number, spot?: number) => void;
  heroLights: (head: number) => void;
  /** HUD / overlays to hide */
  container: HTMLElement;
  canvas: HTMLCanvasElement;
}

interface DriveOrder {
  road: number;
  lateral: number;
  speed: number; // m/s
  idx: number; // progress along the road (sample index)
  iErr: number; // speed integral
}

interface Entry {
  car: Car;
  cfg: CarConfig;
  input: DriveInput;
  drive: DriveOrder | null;
  lights: LightState;
}

const blankInput = (): DriveInput => ({ throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false });

export class Cine {
  private cars = new Map<string, Entry>();
  private fill: THREE.PointLight | null = null;
  private setFill(intensity: number, color: number) {
    if (!this.fill) {
      // created once (adding a light recompiles shaders); off = intensity 0
      this.fill = new THREE.PointLight(color, 0, 40, 2);
      this.h.scene.add(this.fill);
    }
    this.fill.color.setHex(color);
    this.fill.intensity = intensity;
  }
  private cam: { pos: THREE.Vector3; look: THREE.Vector3; fov: number; roll: number } | null = null;

  constructor(private h: CineHost) {
    this.cars.set('hero', {
      car: h.hero, cfg: h.heroCfg, input: h.heroInput, drive: null,
      lights: { head: 0, tail: true, brake: false, reverse: false, indL: false, indR: false },
    });
    // no HUD / overlays: only the canvas stays visible
    for (const el of Array.from(h.container.children) as HTMLElement[]) if (el !== h.canvas) el.style.display = 'none';
    for (const el of Array.from(document.body.children) as HTMLElement[]) {
      if (el !== h.container && !el.contains(h.canvas)) el.style.display = 'none';
    }
  }

  // ---------------------------------------------------------------- API (window.__apex.cine)
  api() {
    return {
      step: (ms = 1000 / 60) => this.h.frame(ms),
      camera: (c: { pos: number[]; look: number[]; fov?: number; roll?: number } | null) => {
        this.cam = c ? { pos: new THREE.Vector3(...c.pos), look: new THREE.Vector3(...c.look), fov: c.fov ?? 55, roll: c.roll ?? 0 } : null;
      },
      spawn: async (id: string, carId: string, paintIndex?: number) => this.spawn(id, carId, paintIndex),
      remove: (id: string) => this.remove(id),
      place: (id: string, x: number, z: number, yaw: number, speedKmh = 0) => this.place(id, x, z, yaw, speedKmh),
      drive: (id: string, o: { road: number; t?: number; lateral?: number; speedKmh: number } | null) => this.drive(id, o),
      pose: (id: string) => this.pose(id),
      time: (t: 'day' | 'night') => this.h.setTime(t),
      lights: (id: string, s: { head: number }) => this.setLights(id, s.head),
      ids: () => [...this.cars.keys()],
      paint: (id: string, i: number | null) => this.get(id).car.model.setPaint(i == null ? undefined : SWATCHES[i]?.paint),
      roof: (id: string, t: 0 | 1, animate = true) => {
        const m = this.get(id).car.model;
        if (animate) m.roofTo(t);
        else m.setRoof(t);
      },
      beams: (k: number, spot = 1) => this.h.beams(k, spot),
      fill: (intensity: number, color = 0xffe6cc) => this.setFill(intensity, color),
      shot: (ms = 1000 / 60, type = 'image/png', quality?: number) => {
        this.h.frame(ms);
        return this.h.canvas.toDataURL(type, quality);
      },
    };
  }

  private get(id: string) {
    const e = this.cars.get(id);
    if (!e) throw new Error(`cine: no car '${id}'`);
    return e;
  }

  async spawn(id: string, carId: string, paintIndex?: number) {
    if (this.cars.has(id)) this.remove(id);
    const base = CARS[carId];
    if (!base) throw new Error(`cine: unknown car '${carId}'`);
    const cfg = structuredClone(base);
    const paint = paintIndex != null ? SWATCHES[paintIndex]?.paint : undefined;
    if (paint) cfg.paint = paint;
    const L = this.h.layout;
    const p = L.circuit.samples[0];
    // parked out of the way until placed
    const car = await Car.create(this.h.R, this.h.world, cfg, new THREE.Vector3(p.x + 4000, p.y + 50, p.z), 0, (x, z) => L.surfaceAt(x, z));
    this.h.scene.add(car.model.root);
    const lights = { head: 0, tail: true, brake: false, reverse: false, indL: false, indR: false };
    car.model.setLights(lights);
    this.cars.set(id, { car, cfg, input: blankInput(), drive: null, lights });
  }

  remove(id: string) {
    if (id === 'hero') throw new Error('cine: the hero cannot be removed (park it with place)');
    const e = this.cars.get(id);
    if (!e) return;
    this.cars.delete(id);
    e.car.model.root.removeFromParent();
    this.h.world.removeRigidBody(e.car.physics.body); // also removes its colliders
  }

  place(id: string, x: number, z: number, yaw: number, speedKmh = 0) {
    const e = this.get(id);
    e.car.reset(new THREE.Vector3(x, this.h.layout.heightAt(x, z) + 0.55, z), yaw);
    const v = speedKmh / 3.6;
    e.car.physics.body.setLinvel({ x: Math.sin(yaw) * v, y: 0, z: Math.cos(yaw) * v }, true);
    e.car.render(1); // pose() and the camera see the new spot before the next step
    if (e.drive) e.drive.idx = this.nearestIndex(e.drive.road, x, z, -1);
  }

  drive(id: string, o: { road: number; t?: number; lateral?: number; speedKmh: number } | null) {
    const e = this.get(id);
    if (!o) {
      e.drive = null;
      Object.assign(e.input, blankInput(), { brake: 0.3 });
      return;
    }
    const road = this.h.layout.roads[o.road];
    if (!road) throw new Error(`cine: no road ${o.road}`);
    const lateral = o.lateral ?? 0;
    e.drive = { road: o.road, lateral, speed: o.speedKmh / 3.6, idx: 0, iErr: 0 };
    if (o.t != null) {
      const i = road.sampleAtT(o.t);
      const p = road.samples[i];
      const l = road.left(i);
      this.place(id, p.x + l.x * lateral, p.z + l.z * lateral, road.heading(i), o.speedKmh);
      e.drive.idx = i;
    } else {
      const t = e.car.physics.body.translation();
      e.drive.idx = this.nearestIndex(o.road, t.x, t.z, -1);
    }
  }

  pose(id: string) {
    const e = this.get(id);
    const p = e.car.physics;
    const r = e.car.renderPos;
    const q = e.car.renderQuat;
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const v = p.body.linvel();
    return {
      x: r.x, y: r.y, z: r.z, yaw: Math.atan2(fwd.x, fwd.z), vx: v.x, vz: v.z,
      speedKmh: p.speedKmh, rpm: p.rpm, throttle: p.throttleOut, gear: p.gear,
    };
  }

  setLights(id: string, head: number) {
    const e = this.get(id);
    if (id === 'hero') return this.h.heroLights(head);
    e.lights.head = head;
    e.car.model.setLights(e.lights);
  }

  // ---------------------------------------------------------------- per physics step / frame (called by Game)
  /** Before the physics step: autopilot inputs for every driven car, then the extra cars' physics. */
  fixedStep(dt: number) {
    for (const [id, e] of this.cars) {
      if (e.drive) this.autopilot(e, dt);
      if (id !== 'hero') e.car.fixedStep(dt, e.input);
    }
  }

  /** After world.step: the extra cars' interpolation state. */
  capture() {
    for (const [id, e] of this.cars) if (id !== 'hero') e.car.capture();
  }

  render(alpha: number, dt: number) {
    for (const [id, e] of this.cars) {
      if (id === 'hero') continue;
      e.car.render(alpha);
      e.car.model.updateRoof(dt);
      const braking = e.input.brake > 0.05;
      if (braking !== e.lights.brake) {
        e.lights.brake = braking;
        e.car.model.setLights(e.lights);
      }
    }
  }

  /** After the camera rig: the scripted camera wins. */
  applyCamera() {
    const c = this.cam;
    if (!c) return;
    const cam = this.h.camera;
    cam.position.copy(c.pos);
    cam.up.set(0, 1, 0);
    cam.lookAt(c.look);
    if (c.roll) cam.rotateZ(c.roll);
    if (cam.fov !== c.fov) {
      cam.fov = c.fov;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld();
    // the fill rides 1.5 m above the lens, a little behind it
    if (this.fill) this.fill.position.copy(cam.position).add(new THREE.Vector3(0, 1.5, 0)).addScaledVector(cam.getWorldDirection(new THREE.Vector3()), -1);
  }

  // ---------------------------------------------------------------- autopilot
  /** mean distance between road samples (m) */
  private spacingCache = new Map<unknown, number>();
  private spacing(road: TrackLayout['roads'][number]) {
    let v = this.spacingCache.get(road);
    if (v == null) {
      const s = road.samples;
      let d = 0;
      for (let i = 1; i < s.length; i++) d += Math.hypot(s[i].x - s[i - 1].x, s[i].z - s[i - 1].z);
      v = d / Math.max(1, s.length - 1);
      this.spacingCache.set(road, v);
    }
    return v;
  }

  private nearestIndex(roadIdx: number, x: number, z: number, around: number) {
    const s = this.h.layout.roads[roadIdx].samples;
    const n = s.length;
    let best = 0;
    let bd = Infinity;
    const from = around < 0 ? 0 : around - 15;
    const to = around < 0 ? n : around + 40;
    for (let k = from; k < to; k++) {
      const i = ((k % n) + n) % n;
      const d = (s[i].x - x) ** 2 + (s[i].z - z) ** 2;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return best;
  }

  /**
   * Pure pursuit on the road centreline + lateral offset (steering), PI speed control (throttle / brake).
   * Deterministic: depends only on the physics state, which steps at a fixed dt.
   */
  private autopilot(e: Entry, dt: number) {
    const d = e.drive!;
    const L = this.h.layout;
    const road = L.roads[d.road];
    const s = road.samples;
    const n = s.length;
    const body = e.car.physics.body;
    const t = body.translation();
    const r = body.rotation();
    const q = new THREE.Quaternion(r.x, r.y, r.z, r.w);
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const left = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    d.idx = this.nearestIndex(d.road, t.x, t.z, d.idx);
    const v = e.car.physics.speed;
    const la = Math.round(Math.max(7, Math.abs(v) * 0.6));
    const at = (k: number) => (road.closed ? (((d.idx + k) % n) + n) % n : Math.min(n - 1, d.idx + k));
    const j = at(la);
    const lj = road.left(j);
    const tx = s[j].x + lj.x * d.lateral - t.x;
    const tz = s[j].z + lj.z * d.lateral - t.z;
    const lx = tx * left.x + tz * left.z;
    const lz = tx * fwd.x + tz * fwd.z;
    const ld = Math.max(1, Math.hypot(lx, lz));
    const alpha = Math.atan2(lx, lz);
    const cfg = e.cfg;
    const wb = cfg.wheel.axleFront - cfg.wheel.axleRear;
    const delta = Math.atan((2 * wb * Math.sin(alpha)) / ld);
    const st = cfg.steering;
    const maxA = Math.max(st.highSpeedAngle, st.maxAngle / (1 + Math.pow(Math.abs(v) / st.fadeSpeed, 1.5)));
    e.input.steer = THREE.MathUtils.clamp(delta / maxA, -1, 1);
    // corners ahead: slow to what the tyres hold (lateral ~7 m/s^2), then hold the ordered speed
    let target = d.speed;
    for (let k = 10; k <= 90; k += 10) {
      const a = road.heading(at(k));
      const b = road.heading(at(k + 12));
      const turn = Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
      if (turn > 1e-3) {
        const radius = (12 * this.spacing(road)) / turn;
        const vmax = Math.sqrt(8.5 * radius);
        // reachable by braking (~6 m/s^2) over the distance k
        target = Math.min(target, Math.sqrt(vmax * vmax + 2 * 6 * k));
      }
    }
    const err = target - v;
    d.iErr = THREE.MathUtils.clamp(d.iErr + err * dt, -4, 4);
    const u = 0.35 * err + 0.25 * d.iErr;
    e.input.throttle = THREE.MathUtils.clamp(u, 0, 1);
    e.input.brake = THREE.MathUtils.clamp(-u * 0.6, 0, 1);
    e.input.handbrake = false;
    e.input.boost = false;
  }
}
