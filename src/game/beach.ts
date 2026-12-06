// Beach map (Saltwind Bay) dressing for the coast: sand shading on the terrain, the sea (opaque, animated,
// depth-coloured, surf at the shoreline) and palm trees. All driven by terrain.coast in src/config/beach.json.
// Rendering only, except palmSpots/palmBoxes, which are Node-safe (physics colliders for the trunks).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { coastS, noise, type Coast, type TrackLayout } from './trackLayout.ts';
import type { Placement } from './scenery.ts';
import type { GroundBox } from './TrackPhysics.ts';

function hash(i: number, j: number, seed: number) {
  let h = (i * 73856093) ^ (j * 19349663) ^ (seed * 83492791);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

// ---------------------------------------------------------------- scenery rules
const INLAND_ONLY = new Set(['SM_Tree_Pine', 'SM_Tree_Broad', 'SM_Bush', 'SM_Rock']);

/** No trees on the beach or in the sea; no pines at all (palms take their place). */
export function coastScenery(L: TrackLayout, list: Placement[]) {
  const c = L.data.terrain.coast;
  if (!c) return list;
  return list.filter((p) => {
    if (!INLAND_ONLY.has(p.asset)) return true;
    const s = coastS(c, p.x, p.z);
    if (p.asset === 'SM_Tree_Pine') return false; // coastal: palms and broadleaf scrub, no pine forest
    return s < -c.beach - 45;
  });
}

export interface PalmSpot {
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** trunk height (m) */
  h: number;
  /** lean (radians, towards yaw) */
  lean: number;
}

/** Palms: a loose line along the back of the beach, groves in the village and on the seaward grass. */
export function palmSpots(L: TrackLayout, avoid: Placement[] = []): PalmSpot[] {
  const c = L.data.terrain.coast;
  if (!c) return [];
  const out: PalmSpot[] = [];
  const hf = L.heightfield;
  const houses = avoid.filter((p) => p.asset === 'SM_House' || p.asset === 'SM_Shed' || p.asset === 'SM_Gantry_Start');
  const step = 9;
  for (let gz = Math.floor(hf.minZ / step); gz * step < hf.minZ + hf.sizeZ; gz++) {
    for (let gx = Math.floor(hf.minX / step); gx * step < hf.minX + hf.sizeX; gx++) {
      const x = (gx + hash(gx, gz, 5)) * step;
      const z = (gz + hash(gx, gz, 6)) * step;
      const s = coastS(c, x, z);
      if (s > -4) continue;
      // density: highest along the top of the beach, groves inland
      const back = Math.abs(s + c.beach - 6);
      const grove = noise(x / 70 + 13, z / 70 - 4) > 0.55 ? 0.12 : 0.025;
      const chance = back < 14 ? 0.5 : s > -c.beach ? 0.06 : Math.max(grove, 0.16 * (1 - (-s - c.beach) / 140));
      if (hash(gx, gz, 7) > chance) continue;
      const n = L.nearest(x, z);
      if (n && n.dist < L.roads[n.road].half + 4.5) continue;
      if (houses.some((h) => Math.hypot(h.x - x, h.z - z) < (h.asset === 'SM_Gantry_Start' ? 12 : 9))) continue;
      const r = hash(gx, gz, 8);
      out.push({
        x, z, y: L.heightAt(x, z) - 0.1,
        // palms lean towards the sea (+X) and the light, with some scatter
        yaw: Math.PI / 2 + (r - 0.5) * 1.6,
        h: 7 + hash(gx, gz, 9) * 6,
        lean: 0.08 + hash(gx, gz, 10) * 0.22,
      });
    }
  }
  return out;
}

/** Trunk colliders (thin boxes from below the ground to above the car). */
export function palmBoxes(spots: PalmSpot[]): GroundBox[] {
  return spots.map((p) => ({ x: p.x, z: p.z, hx: 0.22, hz: 0.22, h: p.y + 4 }));
}

// ---------------------------------------------------------------- palms (2 instanced draws)
function trunkGeometry(seg: number, ring: number) {
  // unit trunk: 1 m tall, bends forward (+Z) as it rises; scaled per instance
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= seg; j++) {
    const t = j / seg;
    const r = 0.2 * (1 - 0.35 * t);
    const cz = 0.18 * t * t; // curve
    // ring bands: alternating tones read as the scarred trunk
    const tone = j % 2 ? 0.78 : 1;
    for (let i = 0; i < ring; i++) {
      const a = (i / ring) * Math.PI * 2;
      pos.push(Math.cos(a) * r, t, cz + Math.sin(a) * r);
      col.push(0.36 * tone, 0.3 * tone, 0.23 * tone);
    }
  }
  for (let j = 0; j < seg; j++) {
    for (let i = 0; i < ring; i++) {
      const a = j * ring + i;
      const b = j * ring + ((i + 1) % ring);
      idx.push(a, a + ring, b, b, a + ring, b + ring);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function crownGeometry(N: number, S: number, nuts: boolean) {
  // fronds: solid drooping blades (no alpha), each a strip of S segments with a raised midrib
  const parts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < N; k++) {
    const yaw = (k / N) * Math.PI * 2 + (k % 2) * 0.2;
    const len = 3.6 + (k % 3) * 0.5;
    const pos: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    for (let j = 0; j <= S; j++) {
      const t = j / S;
      const d = t * len;
      const y = 0.55 * Math.sin(t * Math.PI * 0.9) - 1.5 * t * t; // arch up then droop
      const w = 0.62 * Math.sin(Math.PI * Math.min(1, 0.15 + t * 0.95));
      const g = 0.78 + 0.22 * t;
      // left edge, midrib (raised), right edge
      pos.push(-w, y - 0.12 * w, d, 0, y + 0.06, d, w, y - 0.12 * w, d);
      for (let q = 0; q < 3; q++) col.push(0.2 * g, (q === 1 ? 0.42 : 0.36) * g, 0.12 * g);
    }
    for (let j = 0; j < S; j++) {
      const a = j * 3;
      idx.push(a, a + 3, a + 1, a + 1, a + 3, a + 4, a + 1, a + 4, a + 2, a + 2, a + 4, a + 5);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.rotateY(yaw);
    parts.push(g);
  }
  // a few coconuts
  for (let k = 0; nuts && k < 3; k++) {
    const a = (k / 3) * Math.PI * 2;
    const s = new THREE.IcosahedronGeometry(0.17, 0).translate(Math.cos(a) * 0.25, -0.25, Math.sin(a) * 0.25);
    s.deleteAttribute('uv');
    s.deleteAttribute('normal');
    const cc = new Float32Array(s.attributes.position.count * 3);
    for (let i = 0; i < cc.length; i += 3) cc.set([0.36, 0.26, 0.12], i);
    s.setAttribute('color', new THREE.BufferAttribute(cc, 3));
    parts.push(s);
  }
  const merged = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
  merged.computeVertexNormals();
  return merged;
}

/**
 * Palms in two LODs (full detail near the camera, a cheap version further out, none past the fog), each LOD one
 * instanced draw for trunks + one for crowns. update(camPos) re-sorts instances when the camera has moved.
 */
export function buildPalms(spots: PalmSpot[]) {
  const group = new THREE.Group();
  group.name = 'Palms';
  const trunkMat = new THREE.MeshStandardMaterial({ name: 'MAT_PalmTrunk', vertexColors: true, roughness: 0.92 });
  const leafMat = new THREE.MeshStandardMaterial({ name: 'MAT_PalmLeaf', vertexColors: true, roughness: 0.7, side: THREE.DoubleSide });
  const n = Math.max(1, spots.length);
  const lods = [
    { trunk: new THREE.InstancedMesh(trunkGeometry(8, 6), trunkMat, n), crown: new THREE.InstancedMesh(crownGeometry(9, 5, true), leafMat, n) },
    { trunk: new THREE.InstancedMesh(trunkGeometry(3, 4), trunkMat, n), crown: new THREE.InstancedMesh(crownGeometry(7, 2, false), leafMat, n) },
  ];
  const trunkM: THREE.Matrix4[] = [];
  const crownM: THREE.Matrix4[] = [];
  const tints: THREE.Color[] = [];
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  spots.forEach((p, i) => {
    e.set(p.lean, p.yaw, 0, 'YXZ');
    q.setFromEuler(e);
    const base = new THREE.Vector3(p.x, p.y, p.z);
    trunkM.push(new THREE.Matrix4().compose(base, q, new THREE.Vector3(1 + p.h / 40, p.h, 1 + p.h / 40)));
    // crown sits on the (curved, leaning) trunk tip
    const tip = new THREE.Vector3(0, p.h, 0.18 * p.h).applyQuaternion(q).add(base);
    const sc = 0.85 + (p.h - 7) / 20;
    crownM.push(new THREE.Matrix4().compose(tip, new THREE.Quaternion().setFromEuler(new THREE.Euler(0, p.yaw + i * 1.3, 0)), new THREE.Vector3(sc, sc, sc)));
    const v = 0.85 + ((i * 37) % 10) / 33;
    tints.push(new THREE.Color(v, v * (0.95 + ((i * 13) % 5) / 50), v * 0.9));
  });
  for (const [k, l] of lods.entries()) {
    l.trunk.name = `PalmTrunks_LOD${k}`;
    l.crown.name = `PalmCrowns_LOD${k}`;
    l.trunk.castShadow = l.crown.castShadow = k === 0;
    l.trunk.frustumCulled = l.crown.frustumCulled = false; // instances span the map; the count is culled by distance
    l.trunk.count = l.crown.count = 0;
    group.add(l.trunk, l.crown);
  }
  const last = new THREE.Vector3(1e9, 0, 0);
  let lastLow: boolean | undefined;
  return {
    group,
    update(cam: THREE.Vector3, low: boolean) {
      if (low === lastLow && cam.distanceToSquared(last) < 15 * 15) return;
      last.copy(cam);
      lastLow = low;
      const nearR = (low ? 70 : 140) ** 2;
      const farR = (low ? 260 : 560) ** 2;
      const cnt = [0, 0];
      for (let i = 0; i < spots.length; i++) {
        const d = (spots[i].x - cam.x) ** 2 + (spots[i].z - cam.z) ** 2;
        if (d > farR) continue;
        // Low: one LOD only (the simple palm) = 2 draws instead of 4 (phone draw-call budget)
        const k = d < nearR && !low ? 0 : 1;
        const l = lods[k];
        l.trunk.setMatrixAt(cnt[k], trunkM[i]);
        l.crown.setMatrixAt(cnt[k], crownM[i]);
        l.crown.setColorAt(cnt[k], tints[i]);
        cnt[k]++;
      }
      for (const [k, l] of lods.entries()) {
        l.trunk.count = l.crown.count = cnt[k];
        l.trunk.instanceMatrix.needsUpdate = l.crown.instanceMatrix.needsUpdate = true;
        if (l.crown.instanceColor) l.crown.instanceColor.needsUpdate = true;
      }
    },
  };
}

// ---------------------------------------------------------------- sand on the terrain
const coastGLSL = (c: Coast) => {
  const w = [...c.waves, [0, 1, 0], [0, 1, 0]].slice(0, 2);
  const f = (v: number) => v.toFixed(4);
  return `float coastS(vec2 p) {
  return p.x - (${f(c.x)} + ${f(w[0][0])} * sin(6.28318 * p.y / ${f(w[0][1])} + ${f(w[0][2])}) + ${f(w[1][0])} * sin(6.28318 * p.y / ${f(w[1][1])} + ${f(w[1][2])}));
}
float cHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
float cNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(cHash(i), cHash(i + vec2(1, 0)), f.x), mix(cHash(i + vec2(0, 1)), cHash(i + vec2(1, 1)), f.x), f.y);
}`;
};

/** Turns the grass terrain material into grass + sand (dry, wet, under water) following the coastline. */
export function applySand(mat: THREE.MeshStandardMaterial, c: Coast) {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCoastW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCoastW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vCoastW;\n${coastGLSL(c)}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
{
  float s = coastS(vCoastW.xz);
  float n = cNoise(vCoastW.xz * 0.08) * 10.0 + cNoise(vCoastW.xz * 0.5) * 2.5;
  float sand = smoothstep(${(-c.beach - 10).toFixed(1)}, ${(-c.beach + 2).toFixed(1)}, s + n - 6.0);
  float lum = dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15));
  vec3 dry = vec3(0.8, 0.64, 0.42) * (0.8 + 0.3 * lum) * (0.92 + 0.16 * cNoise(vCoastW.xz * 1.7));
  // wet band at the waterline, darker seabed under the water
  float wet = smoothstep(-9.0, 2.0, s + 2.0 * cNoise(vCoastW.xz * 0.3));
  vec3 sandCol = mix(dry, vec3(0.5, 0.42, 0.31) * (0.9 + 0.3 * lum), wet);
  // seaward grass dries out a little
  diffuseColor.rgb *= mix(vec3(1.0), vec3(1.08, 1.04, 0.86), smoothstep(-160.0, ${(-c.beach).toFixed(1)}, s));
  diffuseColor.rgb = mix(diffuseColor.rgb, sandCol, sand);
}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
{
  float s2 = coastS(vCoastW.xz);
  roughnessFactor = mix(roughnessFactor, mix(0.95, 0.5, smoothstep(-6.0, 3.0, s2)), smoothstep(${(-c.beach - 6).toFixed(1)}, ${(-c.beach + 4).toFixed(1)}, s2));
}`);
  };
  mat.customProgramCacheKey = () => 'coast-sand-v3';
  mat.needsUpdate = true;
}

// ---------------------------------------------------------------- the sea
/**
 * Opaque sea at y = 0 (no big transparent surfaces: phone friendly): shallow turquoise over the sand,
 * deep blue further out, sun glitter from animated wave normals, surf lines rolling onto the beach.
 */
export function buildSea(L: TrackLayout, low: boolean) {
  const c = L.data.terrain.coast!;
  const hf = L.heightfield;
  const cz = hf.minZ + hf.sizeZ / 2;
  const half = L.data.terrain.outerSize / 2 + 600;
  // x lines: fine across the surf zone, coarse far out; z lines fine where the drivable area is
  let minShore = Infinity;
  for (let z = cz - half; z <= cz + half; z += 20) minShore = Math.min(minShore, -coastS(c, 0, z)); // shoreline x at this z
  const xs: number[] = [];
  const near = low ? 8 : 5;
  for (let x = minShore - 10; x < minShore + 170; x += near) xs.push(x);
  for (let x = minShore + 170, st = 20; x < hf.minX + hf.sizeX / 2 + half; x += st, st = Math.min(160, st * 1.25)) xs.push(x);
  const zs: number[] = [];
  for (let z = cz - half; z < hf.minZ - 40; z += 60) zs.push(z);
  for (let z = hf.minZ - 40; z < hf.minZ + hf.sizeZ + 40; z += near) zs.push(z);
  for (let z = hf.minZ + hf.sizeZ + 40; z <= cz + half; z += 60) zs.push(z);
  const nx = xs.length;
  const pos: number[] = [];
  const attr: number[] = [];
  for (const z of zs) {
    for (const x of xs) {
      pos.push(x, 0, z);
      attr.push(Math.max(0, -L.macro(x, z)), coastS(c, x, z));
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < zs.length - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      // skip quads entirely over dry land (the terrain hides them anyway)
      if (attr[a * 2] === 0 && attr[(a + 1) * 2] === 0 && attr[(a + nx) * 2] === 0 && attr[(a + nx + 1) * 2] === 0) continue;
      idx.push(a, a + nx, a + 1, a + 1, a + nx, a + nx + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('sea', new THREE.Float32BufferAttribute(attr, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();

  const uniforms = { uTime: { value: 0 }, uNight: { value: 0 } };
  const mat = new THREE.MeshStandardMaterial({ name: 'MAT_Sea', color: 0xffffff, roughness: 0.08, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uNight = uniforms.uNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 sea;\nvarying vec2 vSea;\nvarying vec3 vSeaW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSea = sea;\nvSeaW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uTime;
uniform float uNight;
varying vec2 vSea;
varying vec3 vSeaW;
float sHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
float sNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(sHash(i), sHash(i + vec2(1, 0)), f.x), mix(sHash(i + vec2(0, 1)), sHash(i + vec2(1, 1)), f.x), f.y);
}
// wave slope (d/dx, d/dz) from a few travelling sines, swell coming in from the sea (-X direction)
vec2 waveSlope(vec2 p, float t) {
  vec2 s = vec2(0.0);
  vec4 dirs[4];
  dirs[0] = vec4(-0.94, 0.34, 0.16, 1.1);
  dirs[1] = vec4(-0.7, -0.71, 0.27, 1.7);
  dirs[2] = vec4(-0.2, 0.98, 0.55, 2.4);
  dirs[3] = vec4(0.6, -0.8, 1.3, 3.3);
  for (int i = 0; i < 4; i++) {
    float k = dirs[i].z;
    float a = 0.05 / k;
    float ph = k * dot(dirs[i].xy, p) - dirs[i].w * t;
    s += dirs[i].xy * (a * k * cos(ph));
  }
  return s;
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
float depth = vSea.x;
float shoreD = vSea.y;
vec3 shallow = vec3(0.22, 0.74, 0.7);
vec3 mid = vec3(0.04, 0.42, 0.55);
vec3 deep = vec3(0.02, 0.13, 0.3);
vec3 seaCol = mix(shallow, mid, smoothstep(0.0, 1.8, depth));
seaCol = mix(seaCol, deep, smoothstep(2.0, 11.0, depth));
// sand showing through the very shallow water
seaCol = mix(vec3(0.62, 0.66, 0.52), seaCol, smoothstep(0.0, 0.45, depth));
// surf: lines of foam rolling in, breaking on the beach
float t = uTime;
float swash = sin(t * 0.55) * 1.6;
float n = sNoise(vSeaW.xz * vec2(0.08, 0.03)) * 6.0;
float edge = 1.0 - smoothstep(0.0, 0.18, depth + 0.03 * sin(t * 0.55 + 1.0));
float line = 0.0;
for (int i = 0; i < 3; i++) {
  float fi = float(i);
  float front = mod(t * 2.2 + fi * 9.0 + n, 27.0); // distance out from the shore the wave front has reached
  float d = shoreD - (27.0 - front) - swash;
  line += smoothstep(1.6, 0.0, abs(d)) * smoothstep(42.0, 6.0, shoreD) * smoothstep(-2.0, 4.0, shoreD) * (0.35 + 0.65 * sNoise(vSeaW.xz * 0.35 + fi * 7.0));
}
float foam = clamp(edge * 0.9 + line * 0.75, 0.0, 1.0);
foam *= 0.6 + 0.4 * sNoise(vSeaW.xz * 1.3 + vec2(t * 0.2, 0.0));
diffuseColor.rgb = mix(seaCol, vec3(0.92, 0.95, 0.95), foam) * (1.0 - 0.75 * uNight);`)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
{
  vec2 sl = waveSlope(vSeaW.xz, uTime) + 0.12 * (vec2(sNoise(vSeaW.xz * 0.9 + uTime * 0.3), sNoise(vSeaW.zx * 0.9 - uTime * 0.25)) - 0.5);
  sl *= 1.0 - 0.7 * foam;
  vec3 nW = normalize(vec3(-sl.x, 1.0, -sl.y));
  normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.06, 0.75, foam);');
  };
  mat.customProgramCacheKey = () => 'sea-v1';
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'Sea';
  mesh.receiveShadow = false;
  return {
    mesh,
    update(dt: number) {
      uniforms.uTime.value = (uniforms.uTime.value + dt) % 1000;
    },
    setNight(on: boolean) {
      uniforms.uNight.value = on ? 1 : 0;
    },
    get night() {
      return uniforms.uNight.value > 0.5;
    },
  };
}
