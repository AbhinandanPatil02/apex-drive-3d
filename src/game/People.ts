// People: spectators, pedestrians and beachgoers. ONE instanced draw for everybody (blender/scripts/people_kit.py
// -> people.glb, SM_Person ~240 tris). Clothes / skin / hair colours are per-instance tints; limbs swing in the
// vertex shader (idle sway, cheering with arms up + little jumps, walking, waving). Only the nearest N people
// within `radius` of the camera are drawn (N by quality), re-picked a few times a second.
// Walkers are a pure function of the shared clock, so online players see the same street life.
import * as THREE from 'three';
import { loadGltfScene } from '../vehicles/CarModel.ts';
import { peopleSpots, rng, walkerAt, type PeopleSpots } from './peopleSpots.ts';
import type { TrackLayout } from './trackLayout.ts';
import type { Placement } from './scenery.ts';
import type { CityPlan } from './cityGen.ts';

const ROLES: Record<string, number> = { fixed: 0, skin: 1, shirt: 2, pants: 3, hair: 4 };
const PARTS: Record<string, number> = { body: 0, armL: 1, armR: 2, legL: 3, legR: 4, longhair: 5, cap: 6 };

const SKIN = [0xf1d0b5, 0xe0b08f, 0xc68f6a, 0xa86f4c, 0x7d4e33, 0x5a3624];
const SHIRT = [0xd23a2e, 0x2f6fd6, 0xf2f2ee, 0x1d1f24, 0x2f9a5a, 0xf2b632, 0xe56fa0, 0x6b4bc8, 0x26a3b8, 0xf07b2a, 0x9aa3ad];
const PANTS = [0x23324f, 0x1d1f24, 0x6b6157, 0x3d5a80, 0xc7b79a, 0x4d4f53, 0x7b2d2d];
const HAIR = [0x1a120c, 0x2e1d12, 0x5a3a1e, 0x8c6a3a, 0xc9a56b, 0x7a7a78, 0x111111];

interface Person {
  /** index into spectators (>= 0) or walkers (< 0: -1 - index) */
  ref: number;
  skin: THREE.Color;
  shirt: THREE.Color;
  pants: THREE.Color;
  hair: THREE.Color;
  flags: number; // 1 long hair, 2 cap
  scale: number;
  phase: number;
}

export class People {
  readonly group = new THREE.Group();
  private mesh: THREE.InstancedMesh;
  private spots: PeopleSpots;
  private people: Person[] = [];
  private visible: number[] = [];
  private pickTimer = 0;
  private readonly cap: number;
  private readonly radius: number;
  private readonly uTime = { value: 0 };
  private readonly aSkin: THREE.InstancedBufferAttribute;
  private readonly aShirt: THREE.InstancedBufferAttribute;
  private readonly aPants: THREE.InstancedBufferAttribute;
  private readonly aHair: THREE.InstancedBufferAttribute;
  private readonly aAnim: THREE.InstancedBufferAttribute;
  private readonly heightAt: (x: number, z: number) => number;
  private readonly layout: TrackLayout;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly w = { x: 0, z: 0, h: 0 };

  static async create(L: TrackLayout, scenery: Placement[], plan: CityPlan | undefined, quality: 'low' | 'medium' | 'high') {
    const scene = await loadGltfScene('assets/models/env/people.glb');
    const node = scene.getObjectByName('SM_Person');
    if (!node) throw new Error('people.glb: SM_Person missing');
    return new People(People.bake(node), L, scenery, plan, quality);
  }

  /** One geometry with role / part attributes from the material names (MAT_P_<role>_<part>). */
  private static bake(node: THREE.Object3D) {
    node.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(node.matrixWorld).invert();
    const parts: THREE.BufferGeometry[] = [];
    node.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const geo = mesh.geometry;
      const groups = geo.groups.length ? geo.groups : [{ start: 0, count: geo.index ? geo.index.count : geo.attributes.position.count, materialIndex: 0 }];
      for (const g of groups) {
        const mat = mats[g.materialIndex ?? 0] as THREE.MeshStandardMaterial;
        const [, , role, part] = mat.name.split('_');
        let sub = geo.clone();
        if (sub.index) {
          sub.setIndex(Array.from(sub.index.array).slice(g.start, g.start + g.count));
          sub = sub.toNonIndexed();
        }
        sub.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld));
        for (const k of Object.keys(sub.attributes)) if (k !== 'position' && k !== 'normal') sub.deleteAttribute(k);
        const n = sub.attributes.position.count;
        const col = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) col.set([mat.color.r, mat.color.g, mat.color.b], i * 3);
        sub.setAttribute('color', new THREE.BufferAttribute(col, 3));
        sub.setAttribute('role', new THREE.BufferAttribute(new Float32Array(n).fill(ROLES[role] ?? 0), 1));
        sub.setAttribute('part', new THREE.BufferAttribute(new Float32Array(n).fill(PARTS[part] ?? 0), 1));
        parts.push(sub);
      }
    });
    const out = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'color', 'role', 'part']) {
      const size = parts[0].attributes[name].itemSize;
      const total = parts.reduce((s, g) => s + g.attributes[name].count, 0);
      const arr = new Float32Array(total * size);
      let o = 0;
      for (const g of parts) {
        arr.set(g.attributes[name].array as Float32Array, o);
        o += g.attributes[name].count * size;
      }
      out.setAttribute(name, new THREE.BufferAttribute(arr, size));
    }
    return out;
  }

  private constructor(geometry: THREE.BufferGeometry, L: TrackLayout, scenery: Placement[], plan: CityPlan | undefined, quality: 'low' | 'medium' | 'high') {
    this.group.name = 'People';
    this.heightAt = (x, z) => L.heightAt(x, z);
    this.layout = L;
    this.cap = quality === 'low' ? 28 : quality === 'medium' ? 90 : 160;
    this.radius = quality === 'low' ? 90 : 150;
    this.spots = peopleSpots(L, scenery, plan);
    const R = rng(0x5eed);
    const pick = <T,>(a: T[]) => a[Math.floor(R() * a.length)];
    const mk = (ref: number): Person => {
      const long = R() < 0.4;
      return {
        ref,
        skin: new THREE.Color(pick(SKIN)),
        shirt: new THREE.Color(pick(SHIRT)),
        pants: new THREE.Color(pick(PANTS)),
        hair: new THREE.Color(pick(HAIR)),
        flags: (long ? 1 : 0) | (R() < 0.18 ? 2 : 0),
        scale: R() < 0.08 ? 0.72 : 0.92 + R() * 0.14, // a few kids
        phase: R() * 100,
      };
    };
    this.spots.spectators.forEach((_, i) => this.people.push(mk(i)));
    this.spots.walkers.forEach((_, i) => this.people.push(mk(-1 - i)));

    const cap = this.cap;
    this.aSkin = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    this.aShirt = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    this.aPants = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    this.aHair = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    this.aAnim = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    for (const a of [this.aSkin, this.aShirt, this.aPants, this.aHair, this.aAnim]) a.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('iSkin', this.aSkin);
    geometry.setAttribute('iShirt', this.aShirt);
    geometry.setAttribute('iPants', this.aPants);
    geometry.setAttribute('iHair', this.aHair);
    geometry.setAttribute('iAnim', this.aAnim);
    this.mesh = new THREE.InstancedMesh(geometry, this.material(), cap);
    this.mesh.name = 'People';
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = quality !== 'low';
    this.mesh.count = 0;
    this.group.add(this.mesh);
  }

  get total() {
    return this.people.length;
  }

  /** Fans' eye positions (1.6 m up) and facing, nearest to (x, z) first: crowd point-of-view camera spots. */
  eyeSpots(x: number, z: number, n: number) {
    return this.spots.spectators
      .filter((s) => s.fan)
      .map((s) => ({ x: s.x, y: s.y + 1.6, z: s.z, yaw: s.yaw, d: Math.hypot(s.x - x, s.z - z) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, n)
      .map((s) => {
        const near = this.layout.nearest(s.x, s.z);
        return { x: s.x, y: s.y, z: s.z, yaw: s.yaw, road: near?.road ?? 0, t: near?.t ?? 0, roadDist: near?.dist ?? 0 };
      });
  }

  /** 0..1: how many spectators are within ~45 m (for crowd audio). */
  nearCrowd(x: number, z: number) {
    let n = 0;
    for (const s of this.spots.spectators) if (s.fan && Math.abs(s.x - x) < 45 && Math.abs(s.z - z) < 45) n++;
    return Math.min(1, n / 60);
  }

  /** 0..1: how many pedestrians are walking within ~30 m at time t (for street murmur audio). */
  nearWalkers(x: number, z: number, timeS: number) {
    let n = 0;
    for (const wk of this.spots.walkers) {
      walkerAt(wk, timeS, this.w);
      if (Math.abs(this.w.x - x) < 30 && Math.abs(this.w.z - z) < 30) n++;
    }
    return Math.min(1, n / 8);
  }

  /** timeS: shared clock. cam: camera position (picks who is drawn). car: player car (fans cheer harder). */
  update(timeS: number, dt: number, cam: THREE.Vector3, car: THREE.Vector3) {
    this.uTime.value = timeS;
    this.pickTimer -= dt;
    if (this.pickTimer <= 0) {
      this.pickTimer = 0.35;
      this.pick(timeS, cam);
    }
    const w = this.w;
    let n = 0;
    for (const idx of this.visible) {
      const p = this.people[idx];
      let x: number, y: number, z: number, h: number, mode: number, excite = 0;
      if (p.ref >= 0) {
        const s = this.spots.spectators[p.ref];
        x = s.x; y = s.y; z = s.z; h = s.yaw; mode = s.mode;
        if (s.fan) {
          const d = Math.hypot(car.x - x, car.z - z);
          excite = d < 40 ? 1 : d < 90 ? (90 - d) / 50 : 0;
          if (mode === 1) excite = Math.max(excite, 0.25);
        }
      } else {
        const wk = this.spots.walkers[-1 - p.ref];
        walkerAt(wk, timeS, w);
        x = w.x; z = w.z; h = w.h; mode = 2;
        y = Number.isNaN(wk.y) ? this.heightAt(x, z) : wk.y;
      }
      this.q.setFromAxisAngle(this.up, h);
      this.v.set(x, y, z);
      this.s.setScalar(p.scale);
      this.m.compose(this.v, this.q, this.s);
      this.mesh.setMatrixAt(n, this.m);
      this.aAnim.setXYZW(n, mode, p.phase, p.flags, excite);
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.aAnim.needsUpdate = true;
  }

  /** test hook */
  snapshot() {
    return { total: this.people.length, drawn: this.mesh.count, cap: this.cap, visible: this.visible.length, cam: this.lastCam.toArray().map(Math.round) };
  }

  private readonly lastCam = new THREE.Vector3();
  private pick(timeS: number, cam: THREE.Vector3) {
    this.lastCam.copy(cam);
    const r2 = this.radius * this.radius;
    const near: { i: number; d: number }[] = [];
    const w = this.w;
    this.people.forEach((p, i) => {
      let x: number, z: number;
      if (p.ref >= 0) {
        x = this.spots.spectators[p.ref].x;
        z = this.spots.spectators[p.ref].z;
      } else {
        walkerAt(this.spots.walkers[-1 - p.ref], timeS, w);
        x = w.x;
        z = w.z;
      }
      const d = (x - cam.x) ** 2 + (z - cam.z) ** 2;
      if (d < r2) near.push({ i, d });
    });
    near.sort((a, b) => a.d - b.d);
    this.visible = near.slice(0, this.cap).map((e) => e.i);
    // colours only change on re-pick
    this.visible.forEach((idx, k) => {
      const p = this.people[idx];
      this.aSkin.setXYZ(k, p.skin.r, p.skin.g, p.skin.b);
      this.aShirt.setXYZ(k, p.shirt.r, p.shirt.g, p.shirt.b);
      this.aPants.setXYZ(k, p.pants.r, p.pants.g, p.pants.b);
      this.aHair.setXYZ(k, p.hair.r, p.hair.g, p.hair.b);
    });
    for (const a of [this.aSkin, this.aShirt, this.aPants, this.aHair]) a.needsUpdate = true;
  }

  private material() {
    const m = new THREE.MeshStandardMaterial({ name: 'MAT_People', vertexColors: true, roughness: 0.85, metalness: 0 });
    const uTime = this.uTime;
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = uTime;
      sh.vertexShader = sh.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
attribute float role;
attribute float part;
attribute vec3 iSkin;
attribute vec3 iShirt;
attribute vec3 iPants;
attribute vec3 iHair;
attribute vec4 iAnim; // mode, phase, flags, excite
uniform float uTime;
// swing a limb (pivot height py) forward by angle a about the local X axis
vec3 swing(vec3 p, float py, float a) {
  float dy = p.y - py;
  return vec3(p.x, py + dy * cos(a) + p.z * sin(a), p.z * cos(a) - dy * sin(a));
}
`,
        )
        .replace(
          '#include <beginnormal_vertex>',
          `#include <beginnormal_vertex>
float mode = iAnim.x;
float t = uTime + iAnim.y;
float excite = iAnim.w;
float aL = 0.0; float aR = 0.0; float lL = 0.0; float lR = 0.0; float lift = 0.0;
if (mode < 0.5) { // idle: slow sway
  aL = 0.06 * sin(t * 0.9); aR = -aL;
} else if (mode < 1.5) { // cheer: arms up, pumping; jumps when excited
  float pump = sin(t * (6.0 + 4.0 * excite));
  float up = mix(0.25, 2.75, smoothstep(0.15, 0.6, excite + 0.15 * sin(t * 0.7)));
  aL = up + 0.3 * pump; aR = up - 0.3 * pump;
  lift = 0.09 * excite * max(0.0, sin(t * 7.0));
} else if (mode < 2.5) { // walk
  float st = sin(t * 5.4);
  lL = 0.42 * st; lR = -lL; aL = -0.38 * st; aR = -aL;
  lift = 0.025 * abs(cos(t * 5.4));
} else { // wave: right arm up waving, left relaxed
  aR = 2.7 + 0.35 * sin(t * 8.0); aL = 0.05;
  lift = 0.05 * excite * max(0.0, sin(t * 6.0));
}
float ang = 0.0; float py = 0.0;
if (part > 0.5 && part < 1.5) { ang = aL; py = 1.42; }
else if (part > 1.5 && part < 2.5) { ang = aR; py = 1.42; }
else if (part > 2.5 && part < 3.5) { ang = lL; py = 0.9; }
else if (part > 3.5 && part < 4.5) { ang = lR; py = 0.9; }
float flags = iAnim.z;
float hide = 0.0;
if (part > 4.5 && part < 5.5 && mod(flags, 2.0) < 0.5) hide = 1.0;
if (part > 5.5 && flags < 1.5) hide = 1.0;
objectNormal = swing(objectNormal + vec3(0.0, py, 0.0), py, ang) - vec3(0.0, py, 0.0);
`,
        )
        .replace(
          '#include <begin_vertex>',
          `vec3 transformed = swing(position, py, ang);
transformed.y += lift;
if (hide > 0.5) transformed = vec3(0.0, 1.6, 0.0);
`,
        )
        .replace(
          '#include <color_vertex>',
          `vColor = vec4(1.0);
vec3 base = color.rgb;
if (role > 0.5 && role < 1.5) base = iSkin;
else if (role > 1.5 && role < 2.5) base = iShirt;
else if (role > 2.5 && role < 3.5) base = iPants;
else if (role > 3.5) base = iHair;
vColor.rgb = base;
`,
        );
    };
    m.customProgramCacheKey = () => 'people-v1';
    return m;
  }
}
