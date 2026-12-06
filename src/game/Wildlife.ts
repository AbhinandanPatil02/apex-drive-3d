// Sky life for every map: birds (one instanced draw: gulls, pigeons, crows, a hawk; wings flap in the vertex
// shader) and aircraft (one instanced draw: an airliner with contrails, a prop plane, a banner-towing plane over
// the beach, a news helicopter over the city; rotors spin and nav lights blink in the shader).
// Everything is a pure function of the shared clock (server time online), so every player sees the same sky.
import * as THREE from 'three';
import type { TrackId } from '../config/tracks.ts';
import { coastS, type TrackLayout } from './trackLayout.ts';
import type { CityPlan } from './cityGen.ts';

const TAU = Math.PI * 2;
function hash(i: number, seed: number) {
  let h = (i * 73856093) ^ (seed * 83492791);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

// ---------------------------------------------------------------- birds
type BirdKind = 'gull' | 'pigeon' | 'crow' | 'hawk';
const BIRD: Record<BirdKind, { scale: number; color: [number, number, number]; freq: number }> = {
  gull: { scale: 1.25, color: [1, 1, 1], freq: 8 },
  pigeon: { scale: 0.7, color: [0.52, 0.54, 0.6], freq: 15 },
  crow: { scale: 0.9, color: [0.1, 0.1, 0.11], freq: 11 },
  hawk: { scale: 1.25, color: [0.42, 0.3, 0.2], freq: 6 },
};

/** A group of birds: `pose(t, i)` gives position, heading (yaw), bank, flap amplitude, folded (perched). */
interface Flock {
  kind: BirdKind;
  n: number;
  /** flying flocks thin out at night (birds roost) */
  night: number;
  pose: (t: number, i: number, out: BirdPose) => void;
}
interface BirdPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  bank: number;
  amp: number;
  fold: number;
}

/** Unit bird (gull proportions, span 1.3 m), +Z forward. Vertex colour: body white, wings grey, tips dark. */
function birdGeometry() {
  const pos: number[] = [];
  const col: number[] = [];
  const tri = (a: number[], b: number[], c: number[], k: number) => {
    pos.push(...a, ...b, ...c);
    for (let q = 0; q < 3; q++) col.push(k, k, k);
  };
  // body: elongated octahedron (|x| <= 0.065 so the shader leaves it rigid)
  const nose = [0, 0.01, 0.3];
  const tail = [0, 0.02, -0.22];
  const ring = [[0, 0.065, 0.03], [0.06, 0, 0.03], [0, -0.06, 0.03], [-0.06, 0, 0.03]];
  for (let k = 0; k < 4; k++) {
    const a = ring[k];
    const b = ring[(k + 1) % 4];
    tri(nose, a, b, 1);
    tri(tail, b, a, 1);
  }
  tri([-0.06, 0.02, -0.3], [0.06, 0.02, -0.3], [0, 0.02, -0.12], 0.9); // tail fan
  // wings: inner panel (grey) + outer panel (dark tip), mirrored
  for (const s of [1, -1]) {
    const r = [0.07 * s, 0.01, 0.09];
    const rb = [0.07 * s, 0.01, -0.09];
    const m = [0.36 * s, 0.03, 0.07];
    const mb = [0.36 * s, 0.03, -0.1];
    const t = [0.66 * s, 0.0, -0.13];
    const tb = [0.5 * s, 0.01, -0.14];
    tri(r, m, mb, 0.82);
    tri(r, mb, rb, 0.82);
    tri(m, t, tb, 0.3);
    tri(m, tb, mb, 0.3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

function birdMaterial(uniforms: { uTime: { value: number } }) {
  const m = new THREE.MeshStandardMaterial({ name: 'MAT_Bird', vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nattribute vec4 aFlap;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  float r = abs(transformed.x);
  if (r > 0.066) {
    float side = sign(transformed.x);
    float fold = aFlap.w;
    float a = aFlap.y * sin(uTime * aFlap.x + aFlap.z);
    // outer wing bends further than the inner wing; folded wings tuck back along the body
    float a2 = a * (1.0 + 0.8 * smoothstep(0.3, 0.6, r)) + 0.08;
    float rr = r * mix(1.0, 0.22, fold);
    transformed.x = side * rr * cos(a2);
    transformed.y += rr * sin(a2) * (1.0 - fold);
    transformed.z -= fold * r * 0.32;
  }
}`);
  };
  m.customProgramCacheKey = () => 'bird-v1';
  return m;
}

// ---------------------------------------------------------------- aircraft
const Part = { Body: 0, Contrail: 1, Banner: 2, MainRotor: 3, Prop: 4, TailRotor: 5 } as const;
type PlaneKind = 0 | 1 | 2; // airliner, light plane, helicopter

class PlaneBuilder {
  pos: number[] = [];
  nrm: number[] = [];
  col: number[] = [];
  kind: number[] = [];
  part: number[] = [];
  pivot: number[] = [];
  glow: number[] = [];
  add(g: THREE.BufferGeometry, color: number[], kind: PlaneKind, part: number = Part.Body, pivot = [0, 0, 0], glow = [0, 0, 0, 0]) {
    const ng = g.index ? g.toNonIndexed() : g;
    ng.computeVertexNormals();
    const p = ng.attributes.position;
    const n = ng.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      this.nrm.push(n.getX(i), n.getY(i), n.getZ(i));
      this.col.push(color[0], color[1], color[2]);
      this.kind.push(kind);
      this.part.push(part);
      this.pivot.push(pivot[0], pivot[1], pivot[2]);
      this.glow.push(glow[0], glow[1], glow[2], glow[3]);
    }
  }
  box(w: number, h: number, l: number, x: number, y: number, z: number, color: number[], kind: PlaneKind, part: number = Part.Body, pivot?: number[], glow?: number[]) {
    this.add(new THREE.BoxGeometry(w, h, l).translate(x, y, z), color, kind, part, pivot, glow);
  }
  light(x: number, y: number, z: number, rgb: number[], mode: number, kind: PlaneKind, s = 0.45) {
    s *= kind === 0 ? 2.2 : 1.6; // oversized so they read as glows from the ground
    this.box(s, s, s, x, y, z, rgb, kind, Part.Body, undefined, [rgb[0], rgb[1], rgb[2], mode]);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('kind', new THREE.Float32BufferAttribute(this.kind, 1));
    g.setAttribute('part', new THREE.Float32BufferAttribute(this.part, 1));
    g.setAttribute('pivot', new THREE.Float32BufferAttribute(this.pivot, 3));
    g.setAttribute('glow', new THREE.Float32BufferAttribute(this.glow, 4));
    g.computeBoundingSphere();
    return g;
  }
}

/** Sweep a geometry's vertices back with distance from the centreline (wings, tail planes). */
function swept(g: THREE.BufferGeometry, k: number, axis: 'x' | 'y' = 'x') {
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) - k * Math.abs(axis === 'x' ? p.getX(i) : p.getY(i)));
  return g;
}

function aircraftGeometry() {
  const B = new PlaneBuilder();
  const WHITE = [0.94, 0.95, 0.96];
  const GREY = [0.66, 0.68, 0.7];
  const DARK = [0.2, 0.21, 0.23];
  const RED = [1, 0.08, 0.05];
  const GREEN = [0.1, 1, 0.25];
  const STROBE = [1, 1, 1];
  // --- 0: airliner, ~38 m, origin at the wing root, +Z forward
  const fus = new THREE.CylinderGeometry(1.95, 1.95, 30, 12, 1).rotateX(Math.PI / 2).translate(0, 0, 1);
  B.add(fus, WHITE, 0);
  B.add(new THREE.ConeGeometry(1.95, 5, 12).rotateX(Math.PI / 2).translate(0, -0.15, 18.5), WHITE, 0);
  B.add(new THREE.ConeGeometry(1.95, 8, 12).rotateX(-Math.PI / 2).translate(0, 0.5, -18), WHITE, 0);
  B.box(4.2, 0.6, 0.05, 0, 0.7, 15.6, DARK, 0); // cockpit windows band
  B.add(new THREE.BoxGeometry(3.8, 0.35, 0.05).translate(0, 0.25, 16.4), DARK, 0);
  B.add(swept(new THREE.BoxGeometry(34, 0.45, 5.5).translate(0, -0.9, 1.5), 0.42), GREY, 0);
  B.add(swept(new THREE.BoxGeometry(12, 0.3, 3).translate(0, 0.6, -18.5), 0.5), GREY, 0);
  B.add(swept(new THREE.BoxGeometry(0.4, 6.5, 4.2).translate(0, 4.6, -18.2), 0.55, 'y'), [0.08, 0.22, 0.58], 0);
  for (const s of [-1, 1]) {
    B.add(new THREE.CylinderGeometry(1.15, 1.0, 4.4, 10).rotateX(Math.PI / 2).translate(6.2 * s, -2.1, 0.6), GREY, 0);
    B.add(new THREE.CylinderGeometry(0.9, 0.9, 0.1, 10).rotateX(Math.PI / 2).translate(6.2 * s, -2.1, 2.85), DARK, 0);
    // contrails: two crossed ribbons per engine, widening behind the aircraft (hidden at night)
    for (const rot of [0, Math.PI / 2]) {
      const len = 520;
      const g = new THREE.PlaneGeometry(1, len, 1, 8).rotateX(-Math.PI / 2).translate(0, 0, -len / 2 - 8);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const t = -p.getZ(i) / (len + 8);
        p.setX(i, p.getX(i) * (1.2 + 9 * t));
      }
      g.rotateZ(rot).translate(6.2 * s, -2.1, 0);
      B.add(g, [0.97, 0.97, 0.98], 0, Part.Contrail, [0, 0, 0], [0.35, 0.35, 0.38, 0]); // material is double-sided
    }
  }
  B.light(-17.2, -0.75, -5.8, RED, 0, 0, 0.6);
  B.light(17.2, -0.75, -5.8, GREEN, 0, 0, 0.6);
  B.light(0, 2.05, 2, RED, 1, 0, 0.55);
  B.light(0, -2.05, 0, RED, 1, 0, 0.55);
  B.light(0, 0.6, -22, STROBE, 2, 0, 0.5);
  B.light(-17.2, -0.75, -6.6, STROBE, 2, 0, 0.45);
  B.light(17.2, -0.75, -6.6, STROBE, 2, 0, 0.45);

  // --- 1: light high-wing plane (~8 m), banner on tow (beach only)
  const CREAM = [0.95, 0.93, 0.88];
  const STRIPE = [0.78, 0.1, 0.08];
  B.box(1.2, 1.35, 3.8, 0, 0, 0.4, CREAM, 1);
  B.box(1.0, 1.0, 1.3, 0, -0.05, 2.9, STRIPE, 1);
  B.box(0.75, 0.8, 3.6, 0, 0.15, -3.1, CREAM, 1);
  B.box(1.21, 0.45, 2.4, 0, 0.35, 0.9, DARK, 1); // cabin windows
  B.box(11, 0.14, 1.55, 0, 0.78, 0.5, CREAM, 1);
  B.box(1.2, 0.15, 1.56, -5, 0.78, 0.5, STRIPE, 1);
  B.box(1.2, 0.15, 1.56, 5, 0.78, 0.5, STRIPE, 1);
  B.box(3.4, 0.1, 0.9, 0, 0.3, -4.7, CREAM, 1);
  B.box(0.1, 1.35, 1.0, 0, 0.95, -4.7, STRIPE, 1);
  for (const s of [-1, 1]) B.box(0.12, 0.55, 0.55, 0.7 * s, -0.9, 0.9, DARK, 1);
  B.box(0.12, 0.45, 0.45, 0, -0.8, 2.9, DARK, 1);
  B.box(0.18, 1.9, 0.06, 0, -0.05, 3.62, DARK, 1, Part.Prop, [0, -0.05, 3.62]);
  B.light(-5.55, 0.78, 0.5, RED, 0, 1);
  B.light(5.55, 0.78, 0.5, GREEN, 0, 1);
  B.light(0, 1.7, -5.1, STROBE, 2, 1, 0.3);
  B.box(0.05, 0.05, 24, 0, -0.1, -17.2, DARK, 1, Part.Banner);
  const bannerCols = [[1, 0.82, 0.1], [0.92, 0.2, 0.12], [1, 1, 1], [0.1, 0.5, 0.85], [1, 0.82, 0.1], [0.92, 0.2, 0.12], [1, 1, 1]];
  bannerCols.forEach((c, k) => B.box(0.06, 2.6, 2.0, 0, -0.2, -30.2 - k * 2.0, c, 1, Part.Banner));

  // --- 2: news helicopter (~12 m)
  const BLUE = [0.1, 0.3, 0.72];
  B.add(new THREE.SphereGeometry(1.25, 10, 7).scale(1.05, 1, 1.75).translate(0, 0, 0.4), BLUE, 2);
  B.add(new THREE.SphereGeometry(1.0, 8, 5, 0, TAU, 0, Math.PI / 2.4).scale(1.05, 0.9, 1.3).rotateX(Math.PI / 2.6).translate(0, 0.15, 1.6), DARK, 2);
  B.box(0.38, 0.38, 5.4, 0, 0.25, -4.1, WHITE, 2);
  B.box(0.08, 1.3, 0.85, 0, 0.75, -6.8, BLUE, 2);
  B.box(1.6, 0.06, 0.45, 0, 0.3, -6.4, WHITE, 2);
  for (const s of [-1, 1]) B.box(0.1, 0.1, 3.4, 0.95 * s, -1.45, 0.4, DARK, 2);
  B.box(0.25, 0.5, 0.25, 0, 1.4, 0.4, DARK, 2);
  B.box(11, 0.06, 0.32, 0, 1.68, 0.4, DARK, 2, Part.MainRotor, [0, 1.68, 0.4]);
  B.box(0.32, 0.06, 11, 0, 1.69, 0.4, DARK, 2, Part.MainRotor, [0, 1.68, 0.4]);
  B.box(0.05, 1.5, 0.18, 0.22, 0.75, -6.9, DARK, 2, Part.TailRotor, [0.22, 0.75, -6.9]);
  B.light(0, -1.2, 0.4, RED, 1, 2, 0.35);
  B.light(0, 1.45, -6.9, STROBE, 2, 2, 0.3);
  B.light(-0.8, 1.05, -6.4, RED, 0, 2, 0.25);
  B.light(0.8, 1.05, -6.4, GREEN, 0, 2, 0.25);
  return B.geometry();
}

function aircraftMaterial(uniforms: { uTime: { value: number }; uNight: { value: number } }) {
  const m = new THREE.MeshStandardMaterial({ name: 'MAT_Aircraft', vertexColors: true, roughness: 0.45, metalness: 0.2, side: THREE.DoubleSide });
  m.fog = false; // aircraft are far away and high: fog would erase them
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uNight = uniforms.uNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uTime;
uniform float uNight;
attribute float kind;
attribute float part;
attribute vec3 pivot;
attribute vec4 glow;
attribute vec2 aPlane; // kind, banner on
varying vec4 vGlow;
vec2 rot2(vec2 v, float a) { float c = cos(a), s = sin(a); return vec2(c * v.x - s * v.y, s * v.x + c * v.y); }`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vGlow = glow;
bool hide = abs(kind - aPlane.x) > 0.5 || (part > 0.5 && part < 1.5 && uNight > 0.5) || (part > 1.5 && part < 2.5 && aPlane.y < 0.5);
if (hide) transformed = vec3(0.0);
else if (part > 2.5) {
  vec3 q = transformed - pivot;
  if (part < 3.5) q.xz = rot2(q.xz, uTime * 32.0);
  else if (part < 4.5) q.xy = rot2(q.xy, uTime * 55.0);
  else q.yz = rot2(q.yz, uTime * 60.0);
  transformed = q + pivot;
}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uNight;\nvarying vec4 vGlow;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  float blink = vGlow.a < 0.5 ? 1.0 : vGlow.a < 1.5 ? step(0.82, fract(uTime * 0.9)) : max(step(0.94, fract(uTime * 0.8)), step(0.94, fract(uTime * 0.8 + 0.09)));
  bool isTrail = vGlow.a < 0.5 && vGlow.r > 0.3 && vGlow.r < 0.4;
  totalEmissiveRadiance += vGlow.rgb * (isTrail ? 1.0 : blink * mix(0.8, 5.0, uNight));
}`);
  };
  m.customProgramCacheKey = () => 'aircraft-v1';
  return m;
}

// ---------------------------------------------------------------- per-map setup
interface PlaneRoute {
  kind: PlaneKind;
  banner: boolean;
  /** position + heading at time t */
  at: (t: number, out: THREE.Vector3) => { yaw: number; pitch: number; bank: number };
}

/** Straight crossing over the map centre, repeating every `period` s (airliner). */
function crossing(cx: number, cz: number, dirDeg: number, alt: number, speed: number, period: number, offset: number): PlaneRoute['at'] {
  const a = (dirDeg * Math.PI) / 180;
  const dx = Math.sin(a);
  const dz = Math.cos(a);
  const half = (speed * period) / 2;
  return (t, out) => {
    const d = (((t + offset) % period) + period) % period;
    const s = d * speed - half;
    out.set(cx + dx * s + dz * 600, alt, cz + dz * s - dx * 600);
    return { yaw: a, pitch: 0, bank: 0 };
  };
}

/** Racetrack-shaped loop: two straights joined by half circles (light plane patrols). */
function stadium(cx: number, cz: number, len: number, r: number, alt: number, speed: number, dirDeg: number): PlaneRoute['at'] {
  const a = (dirDeg * Math.PI) / 180;
  const total = 2 * len + TAU * r;
  const bank = Math.min(0.5, Math.atan((speed * speed) / (9.81 * r)));
  return (t, out) => {
    let d = (((t * speed) % total) + total) % total;
    let lx: number, lz: number, yaw: number, b = 0;
    if (d < len) {
      lx = r; lz = -len / 2 + d; yaw = 0;
    } else if ((d -= len) < Math.PI * r) {
      const th = d / r;
      lx = r * Math.cos(th); lz = len / 2 + r * Math.sin(th); yaw = th; b = bank;
    } else if ((d -= Math.PI * r) < len) {
      lx = -r; lz = len / 2 - d; yaw = Math.PI;
    } else {
      d -= len;
      const th = Math.PI + d / r;
      lx = r * Math.cos(th); lz = -len / 2 + r * Math.sin(th); yaw = th; b = bank;
    }
    // local frame: straights along local Z; rotate into the world by dirDeg
    const c = Math.cos(a), s = Math.sin(a);
    out.set(cx + lx * c + lz * s, alt + 4 * Math.sin(t * 0.21), cz - lx * s + lz * c);
    return { yaw: yaw + a, pitch: 0, bank: -b };
  };
}

/** Circling orbit (helicopter over the city). */
function orbit(cx: number, cz: number, r: number, alt: number, speed: number): PlaneRoute['at'] {
  return (t, out) => {
    const th = (t * speed) / r;
    out.set(cx + r * Math.cos(th), alt + 6 * Math.sin(t * 0.13), cz + r * Math.sin(th));
    // moving along +theta: velocity (-sin, cos) → yaw = atan2(-sin, cos)
    return { yaw: Math.atan2(-Math.sin(th), Math.cos(th)), pitch: 0.1, bank: -0.22 };
  };
}

function circleFlock(kind: BirdKind, n: number, cx: number, cz: number, r: number, alt: number, speed: number, seed: number, night = 0.2): Flock {
  return {
    kind, n, night,
    pose: (t, i, o) => {
      const h = hash(i, seed);
      const rr = r * (0.8 + 0.4 * h) + 5 * Math.sin(t * 0.17 + i);
      const w = (speed / r) * (seed % 2 ? 1 : -1);
      const th = w * t + i * 0.42 + h * 0.6;
      const cxw = cx + 14 * Math.sin(t * 0.05 + seed);
      const czw = cz + 14 * Math.cos(t * 0.04 + seed);
      o.x = cxw + rr * Math.cos(th);
      o.z = czw + rr * Math.sin(th);
      o.y = alt + 4 * Math.sin(t * 0.3 + i * 1.7) + 6 * h;
      o.yaw = Math.atan2(-Math.sin(th) * Math.sign(w), Math.cos(th) * Math.sign(w));
      o.bank = -0.35 * Math.sign(w);
      // gulls/hawks glide with occasional bursts of flapping; small birds flap most of the time
      const burst = Math.max(0, Math.sin(t * 0.35 + i * 2.1));
      o.amp = kind === 'gull' || kind === 'hawk' ? 0.08 + 0.55 * burst ** 6 : 0.45 + 0.3 * burst;
      o.fold = 0;
    },
  };
}

function perched(kind: BirdKind, spots: { x: number; y: number; z: number }[], seed: number): Flock {
  return {
    kind, n: spots.length, night: 1,
    pose: (t, i, o) => {
      const p = spots[i];
      o.x = p.x;
      o.y = p.y;
      o.z = p.z;
      // turn now and then; a short wing stretch every ~30 s
      const h = hash(i, seed);
      o.yaw = h * TAU + 0.8 * Math.round(Math.sin(t * 0.07 + h * 20));
      o.bank = 0;
      const stretch = Math.max(0, Math.sin(t * 0.21 + h * 40)) ** 40;
      o.amp = 0.6 * stretch;
      o.fold = 1 - stretch;
    },
  };
}

/** City plaza flock: sits pecking, lifts off together, circles the park, lands again (60 s cycle). */
function plazaFlock(n: number, cx: number, cz: number, y0: number, seed: number): Flock {
  return {
    kind: 'pigeon', n, night: 0.3,
    pose: (t, i, o) => {
      const h = hash(i, seed);
      const h2 = hash(i, seed + 1);
      const gx = cx + (h - 0.5) * 16;
      const gz = cz + (h2 - 0.5) * 16;
      const cyc = ((t % 60) + 60) % 60;
      const th = t * 0.45 + i * 0.4;
      const ax = cx + 22 * Math.cos(th);
      const az = cz + 22 * Math.sin(th);
      const ay = y0 + 18 + 3 * Math.sin(t + i);
      // blend ground → air (lift-off 20–25 s) and air → ground (52–58 s)
      const up = cyc < 20 ? 0 : cyc < 25 ? (cyc - 20) / 5 : cyc < 52 ? 1 : cyc < 58 ? 1 - (cyc - 52) / 6 : 0;
      const k = up * up * (3 - 2 * up);
      o.x = gx + (ax - gx) * k;
      o.z = gz + (az - gz) * k;
      o.y = y0 + (ay - y0) * k + (k === 0 ? 0.04 * Math.abs(Math.sin(t * 3 + i)) : 0);
      o.yaw = k > 0.05 ? Math.atan2(-Math.sin(th), Math.cos(th)) : h * TAU + Math.round(Math.sin(t * 0.3 + i));
      o.bank = -0.3 * k;
      o.amp = k > 0 && k < 1 ? 0.95 : k === 1 ? 0.5 : 0;
      o.fold = k === 0 ? 1 : 0;
    },
  };
}

export interface WildlifeSnapshot {
  birds: number;
  flying: number;
  planes: { kind: number; x: number; y: number; z: number }[];
}

export class Wildlife {
  readonly group = new THREE.Group();
  private flocks_: Flock[] = [];
  private routes: PlaneRoute[] = [];
  private birds: THREE.InstancedMesh;
  private flap: THREE.InstancedBufferAttribute;
  private planes_: THREE.InstancedMesh;
  private uniforms = { uTime: { value: 0 }, uNight: { value: 0 } };
  private night = false;
  private low = false;
  private shown = { birds: 0, flying: 0 };
  /** each bird's own colour (instances are compacted every frame after the distance cull) */
  private colors: THREE.Color[] = [];

  constructor(track: TrackId, L: TrackLayout, city?: CityPlan) {
    this.group.name = 'Wildlife';
    const hf = L.heightfield;
    const cx = hf.minX + hf.sizeX / 2;
    const cz = hf.minZ + hf.sizeZ / 2;
    if (track === 'beach') this.setupBeach(L, cx, cz);
    else if (track === 'city' && city) this.setupCity(city, cx, cz);
    else this.setupValley(L, cx, cz);

    const nBirds = this.flocks_.reduce((a, f) => a + f.n, 0);
    this.birds = new THREE.InstancedMesh(birdGeometry(), birdMaterial(this.uniforms), Math.max(1, nBirds));
    this.flap = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, nBirds) * 4), 4);
    this.flap.setUsage(THREE.DynamicDrawUsage);
    this.birds.geometry.setAttribute('aFlap', this.flap);
    this.birds.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.birds.frustumCulled = false;
    this.birds.castShadow = false;
    this.birds.name = 'Birds';
    let k = 0;
    const c = new THREE.Color();
    for (const f of this.flocks_) {
      for (let i = 0; i < f.n; i++, k++) {
        const b = BIRD[f.kind].color;
        const v = 0.92 + 0.16 * hash(k, 77);
        this.colors.push(c.setRGB(b[0] * v, b[1] * v, b[2] * v).clone());
        this.birds.setColorAt(k, c);
      }
    }

    const geo = aircraftGeometry();
    const aPlane = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, this.routes.length) * 2), 2);
    this.routes.forEach((r, i) => aPlane.setXY(i, r.kind, r.banner ? 1 : 0));
    geo.setAttribute('aPlane', aPlane);
    this.planes_ = new THREE.InstancedMesh(geo, aircraftMaterial(this.uniforms), Math.max(1, this.routes.length));
    this.planes_.count = this.routes.length;
    this.planes_.frustumCulled = false;
    this.planes_.name = 'Aircraft';
    this.group.add(this.birds, this.planes_);
    this.update(0, 0, new THREE.Vector3());
    // test hook (Playwright screenshots of the aircraft): window.__wildlife.pin(i, x, y, z, yawRad)
    if (typeof window !== 'undefined') (window as unknown as { __wildlife?: Wildlife }).__wildlife = this;
  }

  private pinned = new Map<number, { x: number; y: number; z: number; yaw: number }>();
  /** Test only: hold aircraft `i` at a fixed spot (null releases it). */
  pin(i: number, x: number | null, y = 0, z = 0, yaw = 0) {
    if (x === null) this.pinned.delete(i);
    else this.pinned.set(i, { x, y, z, yaw });
  }

  private setupBeach(L: TrackLayout, cx: number, cz: number) {
    const c = L.data.terrain.coast!;
    const shore = (z: number) => -coastS(c, 0, z);
    // gulls wheeling over the surf and the sea
    this.flocks_.push(circleFlock('gull', 10, shore(-40) - 10, -40, 32, 17, 7, 5)); // over the start / finish
    for (const [z, off, r, alt, n, seed] of [[-150, 40, 45, 22, 9, 1], [90, 25, 35, 16, 8, 2], [330, 70, 60, 30, 10, 3], [520, 30, 40, 40, 6, 4]]) {
      this.flocks_.push(circleFlock('gull', n, shore(z) + off, z, r, alt, 7 + (seed % 3), seed));
    }
    // gulls standing on the sand near the waterline
    const spots: { x: number; y: number; z: number }[] = [];
    for (let i = 0; i < 26; i++) {
      const z = -260 + i * 22 + hash(i, 9) * 14;
      const x = shore(z) - 6 - hash(i, 10) * 18;
      spots.push({ x, y: L.heightAt(x, z) + 0.13, z });
    }
    this.flocks_.push(perched('gull', spots, 11));
    // airliner high over the bay; banner plane up and down the coast over the water
    this.routes.push({ kind: 0, banner: false, at: crossing(cx, cz, 160, 820, 105, 140, 0) });
    this.routes.push({ kind: 1, banner: true, at: stadium(shore(100) + 150, 100, 900, 120, 75, 38, 0) });
  }

  private setupCity(plan: CityPlan, cx: number, cz: number) {
    // pigeons perched along roof edges of the low and mid-rise buildings
    const roofs: { x: number; y: number; z: number }[] = [];
    const low = plan.buildings.filter((b) => b.h < 32).slice(0, 400);
    for (let i = 0; i < 30 && low.length; i++) {
      const b = low[Math.floor(hash(i, 21) * low.length)];
      const side = Math.floor(hash(i, 22) * 4);
      const u = 0.2 + 0.6 * hash(i, 23);
      for (let j = 0; j < 2; j++) {
        const uu = Math.min(0.95, u + j * 0.03);
        const x = side === 0 ? b.x0 + 0.5 : side === 1 ? b.x1 - 0.5 : b.x0 + (b.x1 - b.x0) * uu;
        const z = side === 2 ? b.z0 + 0.5 : side === 3 ? b.z1 - 0.5 : b.z0 + (b.z1 - b.z0) * uu;
        roofs.push({ x, y: b.h + 0.2, z });
      }
    }
    this.flocks_.push(perched('pigeon', roofs, 24));
    // a flock on the park lifting off and landing; pigeons and crows circling between the towers
    const park = plan.blocks.find((b) => b.kind === 'park');
    if (park) this.flocks_.push(plazaFlock(18, (park.x0 + park.x1) / 2, (park.z0 + park.z1) / 2, 0.15, 25));
    this.flocks_.push(circleFlock('pigeon', 12, cx - 120, cz + 60, 40, 34, 9, 26));
    this.flocks_.push(circleFlock('pigeon', 14, 60, -20, 26, 24, 9, 29)); // over the start avenue
    this.flocks_.push(circleFlock('crow', 6, cx + 150, cz - 200, 50, 55, 8, 27));
    this.flocks_.push(circleFlock('gull', 5, cx + 40, cz + 260, 70, 80, 7, 28, 0));
    // airliner on approach, news helicopter circling downtown
    this.routes.push({ kind: 0, banner: false, at: crossing(cx, cz, 70, 650, 95, 130, 40) });
    this.routes.push({ kind: 2, banner: false, at: orbit(cx - 30, cz + 40, 190, 140, 24) });
  }

  private setupValley(L: TrackLayout, cx: number, cz: number) {
    this.flocks_.push(circleFlock('crow', 8, 80, 120, 45, 26, 9, 31));
    this.flocks_.push(circleFlock('crow', 9, -15, 70, 30, 20, 9, 30)); // over the start / finish
    this.flocks_.push(circleFlock('crow', 7, -240, 60, 60, 60, 9, 32));
    this.flocks_.push(circleFlock('hawk', 2, 300, -120, 70, 90, 8, 33, 0));
    this.flocks_.push(circleFlock('pigeon', 10, 30, -40, 30, 18, 10, 34));
    // crows on the infield meadow
    const spots: { x: number; y: number; z: number }[] = [];
    for (let i = 0; i < 10; i++) {
      const x = 70 + (hash(i, 35) - 0.5) * 70;
      const z = 120 + (hash(i, 36) - 0.5) * 70;
      spots.push({ x, y: L.heightAt(x, z) + 0.1, z });
    }
    this.flocks_.push(perched('crow', spots, 37));
    this.routes.push({ kind: 0, banner: false, at: crossing(cx, cz, -110, 900, 110, 150, 70) });
    this.routes.push({ kind: 1, banner: false, at: stadium(cx, cz, 700, 260, 180, 42, 35) });
  }

  setNight(on: boolean) {
    this.night = on;
    this.uniforms.uNight.value = on ? 1 : 0;
  }

  setLowDetail(low: boolean) {
    this.low = low;
  }

  private pose: BirdPose = { x: 0, y: 0, z: 0, yaw: 0, bank: 0, amp: 0, fold: 0 };
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();

  /** clockS: shared clock in seconds (server time online). cam: the camera, for the bird distance cull. */
  update(clockS: number, dt: number, cam: THREE.Vector3) {
    void dt;
    const t = clockS % 3600; // keeps shader time precise
    this.uniforms.uTime.value = t;
    const o = this.pose;
    const maxD2 = (this.low ? 260 : 450) ** 2;
    let k = 0;
    let flying = 0;
    let fi = 0;
    for (const f of this.flocks_) {
      const keep = this.night ? f.night : 1;
      const base = BIRD[f.kind];
      for (let i = 0; i < f.n; i++) {
        if (i >= Math.ceil(f.n * keep)) continue;
        f.pose(t, i, o);
        if ((o.x - cam.x) ** 2 + (o.z - cam.z) ** 2 > maxD2) continue;
        this.e.set(0, o.yaw, o.bank, 'YXZ');
        this.q.setFromEuler(this.e);
        const sc = base.scale * (0.9 + 0.2 * hash(fi + i, 5));
        this.m.compose(this.v.set(o.x, o.y, o.z), this.q, this.s.set(sc, sc, sc));
        this.birds.setMatrixAt(k, this.m);
        this.flap.setXYZW(k, base.freq * (0.9 + 0.2 * hash(fi + i, 6)), o.amp, hash(fi + i, 7) * TAU, o.fold);
        this.birds.setColorAt(k, this.colors[fi + i]);
        if (o.fold < 0.5) flying++;
        k++;
      }
      fi += f.n;
    }
    this.birds.count = k;
    this.birds.instanceMatrix.needsUpdate = true;
    this.flap.needsUpdate = true;
    if (this.birds.instanceColor) this.birds.instanceColor.needsUpdate = true;
    this.shown = { birds: k, flying };

    this.routes.forEach((r, i) => {
      let a = r.at(t, this.v);
      const pin = this.pinned.get(i);
      if (pin) {
        this.v.set(pin.x, pin.y, pin.z);
        a = { yaw: pin.yaw, pitch: 0, bank: 0 };
      }
      this.e.set(-a.pitch, a.yaw, a.bank, 'YXZ');
      this.q.setFromEuler(this.e);
      this.m.compose(this.v, this.q, this.s.set(1, 1, 1));
      this.planes_.setMatrixAt(i, this.m);
    });
    this.planes_.instanceMatrix.needsUpdate = true;
  }

  /** For audio (C3): current aircraft positions. */
  planes(): { x: number; y: number; z: number; kind: 'jet' | 'prop' | 'heli' }[] {
    const p = new THREE.Vector3();
    return this.routes.map((r, i) => {
      this.planes_.getMatrixAt(i, this.m);
      p.setFromMatrixPosition(this.m);
      return { x: p.x, y: p.y, z: p.z, kind: r.kind === 0 ? 'jet' : r.kind === 1 ? 'prop' : 'heli' };
    });
  }

  /** For audio (C3): centre of each bird group this frame (flying or perched), with its species and size. */
  flocks(): { x: number; y: number; z: number; kind: BirdKind; n: number; flying: boolean }[] {
    const o = this.pose;
    const t = this.uniforms.uTime.value;
    return this.flocks_.map((f) => {
      let x = 0, y = 0, z = 0, fl = 0;
      for (let i = 0; i < f.n; i++) {
        f.pose(t, i, o);
        x += o.x; y += o.y; z += o.z; fl += o.fold < 0.5 ? 1 : 0;
      }
      const keep = Math.ceil(f.n * (this.night ? f.night : 1));
      return { x: x / f.n, y: y / f.n, z: z / f.n, kind: f.kind, n: keep, flying: fl > f.n / 2 };
    });
  }

  snapshot(): WildlifeSnapshot {
    const p = new THREE.Vector3();
    const planes = this.routes.map((r, i) => {
      this.planes_.getMatrixAt(i, this.m);
      p.setFromMatrixPosition(this.m);
      return { kind: r.kind, x: p.x, y: p.y, z: p.z };
    });
    return { birds: this.shown.birds, flying: this.shown.flying, planes };
  }
}
