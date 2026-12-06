// City traffic: low-poly cars, taxis, vans and buses (blender/scripts/city_kit.py) driving loops around the
// blocks of Meridian City.
//
// Every loop keeps its block on the right and drives in the right-hand lane, so it only ever turns right, in
// the corner quadrant next to its own block: no two loops share a lane or cross, so there is no traffic logic
// to get wrong. A car's position is a pure function of time (shared server clock online), so every player
// sees the same traffic without any network messages. In races, loops that touch the circuit are left out.
//
// Budget: one instanced draw per vehicle type for the body (paint tinted per instance in the shader) + one for
// its lights: 10 draws, ~8-11k triangles.
import * as THREE from 'three';
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import { loadGltfScene } from '../vehicles/CarModel.ts';
import type { CityPlan } from './cityGen.ts';
import { trafficLoops } from './trafficLoops.ts';

type Rapier = typeof RAPIER_NS;

const TYPES = ['SM_Traffic_Sedan', 'SM_Traffic_Hatch', 'SM_Traffic_Taxi', 'SM_Traffic_Van', 'SM_Traffic_Bus'] as const;
type TypeName = (typeof TYPES)[number];
/** collider half extents (x, y, z) and share of the fleet */
const SPEC: Record<TypeName, { half: [number, number, number]; weight: number; mass: number }> = {
  SM_Traffic_Sedan: { half: [0.9, 0.62, 2.3], weight: 0.34, mass: 1350 },
  SM_Traffic_Hatch: { half: [0.86, 0.64, 1.95], weight: 0.26, mass: 1150 },
  SM_Traffic_Taxi: { half: [0.9, 0.62, 2.3], weight: 0.16, mass: 1350 },
  SM_Traffic_Van: { half: [0.98, 1.15, 2.6], weight: 0.14, mass: 2300 },
  SM_Traffic_Bus: { half: [1.25, 1.5, 5.5], weight: 0.1, mass: 11000 },
};
/** player car footprint (half width, half length) for the contact check */
const PLAYER_HALF: [number, number] = [1.0, 2.35];

export interface TrafficPlayer {
  x: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
}
export type Honk = { x: number; z: number; kind: 'blocked' | 'angry' };

/** Do two footprints (centre, yaw, half extents) overlap, grown by `margin`? (2D separating-axis test) */
function obbOverlap(ax: number, az: number, ah: number, aw: number, al: number, bx: number, bz: number, bh: number, bw: number, bl: number, margin: number) {
  const axes = [
    [Math.cos(ah), -Math.sin(ah)], [Math.sin(ah), Math.cos(ah)],
    [Math.cos(bh), -Math.sin(bh)], [Math.sin(bh), Math.cos(bh)],
  ];
  const dx = bx - ax;
  const dz = bz - az;
  for (const [ux, uz] of axes) {
    const ra = aw * Math.abs(Math.cos(ah) * ux - Math.sin(ah) * uz) + al * Math.abs(Math.sin(ah) * ux + Math.cos(ah) * uz);
    const rb = bw * Math.abs(Math.cos(bh) * ux - Math.sin(bh) * uz) + bl * Math.abs(Math.sin(bh) * ux + Math.cos(bh) * uz);
    if (Math.abs(dx * ux + dz * uz) > ra + rb + margin) return false;
  }
  return true;
}
const PAINTS = [0xb8bcc2, 0x1d1f24, 0xe8e8e6, 0x8a1c1c, 0x1f3f78, 0x2f5a3a, 0x6b6f75, 0xc8b89a, 0x4a2a5a, 0x9aa7b5];

const CORNER = 5.2; // m/s through the right turns
const RADIUS = 6; // corner radius (m)
const DS = 0.5; // path sample spacing (m)

interface Loop {
  /** samples: x, z, heading, cumulative time */
  xs: Float32Array;
  zs: Float32Array;
  hs: Float32Array;
  ts: Float32Array;
  period: number;
  /** seconds this loop has been held (free drive: waiting for the player, or behind a crash) */
  hold: number;
  /** crashed cars on this loop (the loop waits while > 0) */
  crashed: number;
  /** seconds the player has been blocking it (for horns) */
  blocked: number;
  nextHonk: number;
}

interface Vehicle {
  type: TypeName;
  index: number;
  loop: Loop;
  phase: number;
  body: RAPIER_NS.RigidBody;
  collider: RAPIER_NS.Collider;
  x: number;
  z: number;
  h: number;
  /** knocked by the player: a dynamic body until it settles and the player has gone */
  crashed: boolean;
  crashT: number;
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Rounded rectangle path (corners in travel order), sampled with time = distance / speed. */
function buildLoop(corners: [number, number][], cruise: number): Loop {
  const xs: number[] = [];
  const zs: number[] = [];
  const hs: number[] = [];
  const ts: number[] = [];
  let t = 0;
  let px = NaN;
  let pz = NaN;
  const push = (x: number, z: number, v: number) => {
    if (!Number.isNaN(px)) t += Math.hypot(x - px, z - pz) / v;
    xs.push(x);
    zs.push(z);
    ts.push(t);
    px = x;
    pz = z;
  };
  const n = corners.length;
  for (let i = 0; i < n; i++) {
    const A = corners[i];
    const B = corners[(i + 1) % n];
    const C = corners[(i + 2) % n];
    const len = Math.hypot(B[0] - A[0], B[1] - A[1]);
    const dx = (B[0] - A[0]) / len;
    const dz = (B[1] - A[1]) / len;
    // straight from the end of the previous arc to the start of the next one
    for (let d = RADIUS; d <= len - RADIUS; d += DS) {
      // ease down to corner speed over the last 12 m and back up over the first 12 m
      const edge = Math.min(d - RADIUS, len - RADIUS - d);
      const v = CORNER + (cruise - CORNER) * Math.min(1, edge / 12);
      push(A[0] + dx * d, A[1] + dz * d, v);
    }
    // right turn at B: arc centre is RADIUS to the right of travel
    const ex = (C[0] - B[0]) / Math.hypot(C[0] - B[0], C[1] - B[1]);
    const ez = (C[1] - B[1]) / Math.hypot(C[0] - B[0], C[1] - B[1]);
    const cx = B[0] - dx * RADIUS + ex * RADIUS;
    const cz = B[1] - dz * RADIUS + ez * RADIUS;
    const a0 = Math.atan2((B[1] - dz * RADIUS) - cz, (B[0] - dx * RADIUS) - cx);
    const a1 = Math.atan2((B[1] + ez * RADIUS) - cz, (B[0] + ex * RADIUS) - cx);
    let da = a1 - a0;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    const steps = Math.max(4, Math.ceil((Math.abs(da) * RADIUS) / DS));
    for (let k = 1; k < steps; k++) {
      const a = a0 + (da * k) / steps;
      push(cx + Math.cos(a) * RADIUS, cz + Math.sin(a) * RADIUS, CORNER);
    }
  }
  // close the loop
  const period = t + Math.hypot(xs[0] - px, zs[0] - pz) / CORNER;
  for (let i = 0; i < xs.length; i++) {
    const j = (i + 1) % xs.length;
    hs.push(Math.atan2(xs[j] - xs[i], zs[j] - zs[i]));
  }
  return { xs: Float32Array.from(xs), zs: Float32Array.from(zs), hs: Float32Array.from(hs), ts: Float32Array.from(ts), period, hold: 0, crashed: 0, blocked: 0, nextHonk: 0 };
}

/** Position on a loop at loop time t (seconds, wrapped). */
function sample(L: Loop, t: number, out: { x: number; z: number; h: number }) {
  const tt = ((t % L.period) + L.period) % L.period;
  let lo = 0;
  let hi = L.ts.length - 1;
  if (tt >= L.ts[hi]) {
    out.x = L.xs[hi];
    out.z = L.zs[hi];
    out.h = L.hs[hi];
    return;
  }
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (L.ts[mid] <= tt) lo = mid;
    else hi = mid;
  }
  const f = (tt - L.ts[lo]) / Math.max(1e-6, L.ts[hi] - L.ts[lo]);
  out.x = L.xs[lo] + (L.xs[hi] - L.xs[lo]) * f;
  out.z = L.zs[lo] + (L.zs[hi] - L.zs[lo]) * f;
  let dh = L.hs[hi] - L.hs[lo];
  while (dh > Math.PI) dh -= Math.PI * 2;
  while (dh < -Math.PI) dh += Math.PI * 2;
  out.h = L.hs[lo] + dh * f;
}

type Part = { geometry: THREE.BufferGeometry; lights: THREE.BufferGeometry | null };

export class Traffic {
  readonly group = new THREE.Group();
  private vehicles: Vehicle[] = [];
  private bodies = new Map<TypeName, THREE.InstancedMesh>();
  private lights = new Map<TypeName, THREE.InstancedMesh>();
  private lightMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: true, fog: true });
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly tmp = { x: 0, z: 0, h: 0 };
  private readonly hazard = new THREE.Color();
  private R!: Rapier;
  private honks: Honk[] = [];
  private clock = 0;
  /** called when the player hits a traffic car (world position, impact speed km/h) */
  onHit: ((x: number, z: number, impactKmh: number) => void) | null = null;

  /** detailed: Medium / High use the detailed traffic kit (traffic.glb, C2); Low keeps the lean city-kit cars. */
  static async create(R: Rapier, world: RAPIER_NS.World, plan: CityPlan, opts: { race: boolean; max: number; detailed?: boolean }) {
    let scene: THREE.Object3D | null = null;
    if (opts.detailed) scene = await loadGltfScene('assets/models/env/traffic.glb').catch(() => null);
    if (!scene || !TYPES.every((n) => scene!.getObjectByName(n))) scene = await loadGltfScene('assets/models/env/city_props.glb');
    const parts = new Map<TypeName, Part>();
    for (const name of TYPES) {
      const node = scene.getObjectByName(name);
      if (node) parts.set(name, Traffic.bake(node));
    }
    return new Traffic(R, world, plan, opts, parts);
  }

  /** One body geometry (vertex colour + paint flag) and one lights geometry (white front, red rear). */
  private static bake(node: THREE.Object3D): Part {
    node.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(node.matrixWorld).invert();
    const body: THREE.BufferGeometry[] = [];
    const lights: THREE.BufferGeometry[] = [];
    node.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      // the tail-light covers would hide the lit rear lamps: the lamps carry the red themselves
      if (mat.name === 'MAT_Red') return;
      let g = mesh.geometry.clone();
      g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld));
      if (g.index) g = g.toNonIndexed();
      for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
      const n = g.attributes.position.count;
      const col = new Float32Array(n * 3);
      if (mat.emissive && mat.emissive.getHex() !== 0) {
        const pos = g.attributes.position;
        for (let i = 0; i < n; i++) col.set(pos.getZ(i) > 0 ? [1, 0.95, 0.85] : [1, 0.06, 0.04], i * 3);
        g.setAttribute('color', new THREE.BufferAttribute(col, 3));
        lights.push(g);
        return;
      }
      const paint = mat.name === 'MAT_Paint' ? 1 : 0;
      for (let i = 0; i < n; i++) col.set([mat.color.r, mat.color.g, mat.color.b], i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.setAttribute('paint', new THREE.BufferAttribute(new Float32Array(n).fill(paint), 1));
      body.push(g);
    });
    // glTF front is +Z after export: lights with z > 0 are the headlights; flip if the model faces -Z
    return { geometry: mergeAll(body), lights: lights.length ? mergeAll(lights) : null };
  }

  private constructor(R: Rapier, world: RAPIER_NS.World, plan: CityPlan, opts: { race: boolean; max: number }, parts: Map<TypeName, Part>) {
    this.group.name = 'Traffic';
    this.R = R;
    const loops = trafficLoops(plan, opts).map((l) => buildLoop(l.corners, l.cruise));
    const pick = rng(plan.spec.seed ^ 0x51ed);
    const plan2: { loop: Loop; phase: number; type: TypeName }[] = [];
    // spread the fleet: one car per loop first, then a second on the longer loops
    for (let pass = 0; pass < 2 && plan2.length < opts.max; pass++) {
      for (const loop of loops) {
        if (plan2.length >= opts.max) break;
        if (pass === 1 && loop.period < 35) continue;
        let r = pick();
        let type: TypeName = 'SM_Traffic_Sedan';
        for (const t of TYPES) {
          if (r < SPEC[t].weight) {
            type = t;
            break;
          }
          r -= SPEC[t].weight;
        }
        plan2.push({ loop, phase: pass === 0 ? pick() * loop.period : (loop.period / 2 + pick() * 4) , type });
      }
    }
    const count = new Map<TypeName, number>();
    for (const p of plan2) count.set(p.type, (count.get(p.type) ?? 0) + 1);
    const bodyMat = paintMaterial();
    for (const [type, n] of count) {
      const part = parts.get(type);
      if (!part) continue;
      const im = new THREE.InstancedMesh(part.geometry, bodyMat, n);
      im.name = `Traffic_${type}`;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
      im.frustumCulled = false;
      im.castShadow = true;
      this.bodies.set(type, im);
      this.group.add(im);
      if (part.lights) {
        const li = new THREE.InstancedMesh(part.lights, this.lightMat, n);
        li.name = `TrafficLights_${type}`;
        li.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        li.frustumCulled = false;
        li.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3).fill(1), 3);
        this.lights.set(type, li);
        this.group.add(li);
      }
    }
    const used = new Map<TypeName, number>();
    const col = new THREE.Color();
    for (const p of plan2) {
      const index = used.get(p.type) ?? 0;
      used.set(p.type, index + 1);
      const body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased());
      const [hx, hy, hz] = SPEC[p.type].half;
      const collider = world.createCollider(R.ColliderDesc.cuboid(hx, hy, hz).setTranslation(0, hy + 0.12, 0).setFriction(0.6), body);
      collider.setMass(SPEC[p.type].mass);
      const v: Vehicle = { type: p.type, index, loop: p.loop, phase: p.phase, body, collider, x: 0, z: 0, h: 0, crashed: false, crashT: 0 };
      this.vehicles.push(v);
      const im = this.bodies.get(p.type);
      if (im) {
        if (p.type === 'SM_Traffic_Taxi' || p.type === 'SM_Traffic_Bus') col.setRGB(1, 1, 1);
        else col.setHex(PAINTS[Math.floor(pick() * PAINTS.length)]);
        im.setColorAt(index, col);
      }
    }
    this.setNight(false);
    this.update(0, 0, null, false);
  }

  get count() {
    return this.vehicles.length;
  }

  /** Lights: dim by day, bright (bloom) at night. */
  setNight(on: boolean) {
    this.lightMat.color.setScalar(on ? 3.2 : 0.55);
  }

  /**
   * timeS: shared clock (server time online). player: the player's car (contact checks, and in free drive the
   * cars hold behind it instead of driving through it). holdForPlayer: free drive only.
   */
  update(timeS: number, dt: number, player: TrafficPlayer | null, holdForPlayer: boolean) {
    const t = this.tmp;
    this.clock += dt;
    const held = new Set<Loop>();
    if (player && holdForPlayer) {
      for (const v of this.vehicles) {
        if (v.crashed) continue;
        const fx = Math.sin(v.h);
        const fz = Math.cos(v.h);
        const rx = player.x - v.x;
        const rz = player.z - v.z;
        const ahead = rx * fx + rz * fz;
        const side = Math.abs(rx * fz - rz * fx);
        if (ahead > 0 && ahead < 14 && side < 2.6) {
          if (!held.has(v.loop) && v.loop.blocked > 1.5 && this.clock > v.loop.nextHonk) {
            this.honks.push({ x: v.x, z: v.z, kind: 'blocked' });
            v.loop.nextHonk = this.clock + 2.5 + Math.random() * 2;
          }
          held.add(v.loop);
        }
      }
    }
    for (const v of this.vehicles) {
      if (held.has(v.loop)) v.loop.blocked += dt / Math.max(1, this.loopsCount(v.loop));
      else if (!v.loop.crashed) v.loop.blocked = 0;
    }
    const loops = new Set(this.vehicles.map((v) => v.loop));
    for (const L of loops) if (held.has(L) || L.crashed > 0) L.hold += dt;

    const blink = Math.floor(this.clock * 3) % 2 === 0;
    for (const v of this.vehicles) {
      const li = this.lights.get(v.type);
      if (v.crashed) {
        // physics drives it: render from the body; settle -> back into the stream once the player has gone
        const p = v.body.translation();
        const r = v.body.rotation();
        v.x = p.x;
        v.z = p.z;
        v.h = 2 * Math.atan2(r.y, r.w);
        this.q.set(r.x, r.y, r.z, r.w);
        this.v.set(p.x, p.y, p.z);
        v.crashT += dt;
        const lv = v.body.linvel();
        const far = !player || Math.hypot(player.x - p.x, player.z - p.z) > 45;
        if (v.crashT > 8 && Math.hypot(lv.x, lv.z) < 0.5 && far) this.recover(v);
        li?.setColorAt(v.index, this.hazard.setRGB(blink ? 1.6 : 0.25, blink ? 0.8 : 0.12, 0.05));
      } else {
        const px = v.x;
        const pz = v.z;
        sample(v.loop, timeS - v.loop.hold + v.phase, t);
        // contact with the player: become a physics body just before the cars touch
        if (player && dt > 0) {
          const [hx, , hz] = SPEC[v.type].half;
          const vx = (t.x - px) / dt;
          const vz = (t.z - pz) / dt;
          const rel = Math.hypot(player.vx - vx, player.vz - vz);
          const margin = 0.25 + Math.min(2.5, rel * 0.05);
          if (Math.abs(player.x - t.x) < 16 && Math.abs(player.z - t.z) < 16 &&
              obbOverlap(t.x, t.z, t.h, hx, hz, player.x, player.z, player.yaw, PLAYER_HALF[0], PLAYER_HALF[1], margin)) {
            this.crash(v, t.x, t.z, t.h, Math.abs(vx) < 40 ? vx : 0, Math.abs(vz) < 40 ? vz : 0, rel * 3.6);
            continue;
          }
        }
        v.x = t.x;
        v.z = t.z;
        v.h = t.h;
        this.q.setFromAxisAngle(this.up, t.h);
        this.v.set(t.x, 0, t.z);
        v.body.setNextKinematicTranslation({ x: t.x, y: 0, z: t.z });
        v.body.setNextKinematicRotation({ x: 0, y: Math.sin(t.h / 2), z: 0, w: Math.cos(t.h / 2) });
        li?.setColorAt(v.index, this.hazard.setRGB(1, 1, 1));
      }
      this.m.compose(this.v, this.q, this.one);
      this.bodies.get(v.type)?.setMatrixAt(v.index, this.m);
      li?.setMatrixAt(v.index, this.m);
    }
    for (const im of this.bodies.values()) im.instanceMatrix.needsUpdate = true;
    for (const im of this.lights.values()) {
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
  }

  /** Horn events since the last call (audio). */
  takeHonks(): Honk[] {
    const h = this.honks;
    this.honks = [];
    return h;
  }

  private loopsCount(L: Loop) {
    let n = 0;
    for (const v of this.vehicles) if (v.loop === L) n++;
    return n;
  }

  private crash(v: Vehicle, x: number, z: number, h: number, vx: number, vz: number, impactKmh: number) {
    const R = this.R;
    v.crashed = true;
    v.crashT = 0;
    v.loop.crashed++;
    v.body.setBodyType(R.RigidBodyType.Dynamic, true);
    v.body.setTranslation({ x, y: 0.02, z }, true);
    v.body.setRotation({ x: 0, y: Math.sin(h / 2), z: 0, w: Math.cos(h / 2) }, true);
    v.body.setLinvel({ x: vx, y: 0, z: vz }, true);
    v.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    v.body.setLinearDamping(0.9); // tyres scrubbing to a stop
    v.body.setAngularDamping(1.8);
    v.body.setEnabledRotations(false, true, false, true); // spins, never rolls over
    v.collider.setMass(SPEC[v.type].mass);
    v.x = x;
    v.z = z;
    v.h = h;
    this.q.setFromAxisAngle(this.up, h);
    this.v.set(x, 0, z);
    this.onHit?.(x, z, impactKmh);
    this.honks.push({ x, z, kind: 'angry' });
  }

  private recover(v: Vehicle) {
    v.crashed = false;
    v.loop.crashed = Math.max(0, v.loop.crashed - 1);
    v.body.setBodyType(this.R.RigidBodyType.KinematicPositionBased, true);
    v.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    v.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }

  /** test hook: positions + headings */
  snapshot() {
    return this.vehicles.map((v) => ({ type: v.type, x: v.x, z: v.z, h: v.h, crashed: v.crashed }));
  }
}

function mergeAll(list: THREE.BufferGeometry[]) {
  // same attribute sets in every piece: concatenate
  const out = new THREE.BufferGeometry();
  for (const name of Object.keys(list[0].attributes)) {
    const size = list[0].attributes[name].itemSize;
    const total = list.reduce((n, g) => n + g.attributes[name].count, 0);
    const arr = new Float32Array(total * size);
    let o = 0;
    for (const g of list) {
      arr.set(g.attributes[name].array as Float32Array, o);
      o += g.attributes[name].count * size;
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  out.computeBoundingSphere();
  return out;
}

/** Vertex-coloured body; the per-instance colour only tints vertices flagged as paint. */
function paintMaterial() {
  const m = new THREE.MeshStandardMaterial({ name: 'MAT_TrafficBody', vertexColors: true, roughness: 0.45, metalness: 0.25 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float paint;')
      .replace(
        '#include <color_vertex>',
        `vColor = vec4(1.0);
#ifdef USE_COLOR
  vColor.rgb *= color.rgb;
#endif
#ifdef USE_INSTANCING_COLOR
  vColor.rgb *= mix(vec3(1.0), instanceColor.rgb, paint);
#endif`,
      );
  };
  m.customProgramCacheKey = () => 'traffic-paint';
  return m;
}
