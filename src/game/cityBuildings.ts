// City buildings: merged box geometry (a few draws for the whole city) + one facade material whose windows are
// drawn in the shader from per-vertex facade data. Day: reflective glass; night: a random share of windows lit.
import * as THREE from 'three';
import { STYLE, type Building } from './cityGen.ts';

const ROOF = new THREE.Color(0.3, 0.3, 0.31);
const UNIT = new THREE.Color(0.55, 0.56, 0.56);

/**
 * Geometry for a set of buildings. Attributes: position, normal, color (wall colour), fuv (u = metres along the
 * wall, v = metres above the ground) and fac (style + 8 if shopfront, floor height, bay width, seed).
 */
export function buildingGeometry(list: Building[]) {
  const pos: number[] = [];
  const nrm: number[] = [];
  const col: number[] = [];
  const fuv: number[] = [];
  const fac: number[] = [];
  const idx: number[] = [];
  const quad = (
    a: number[], b: number[], c: number[], d: number[], n: number[], color: THREE.Color | number[],
    uv: number[][], f: number[],
  ) => {
    const v = pos.length / 3;
    for (const [p, t] of [[a, uv[0]], [b, uv[1]], [c, uv[2]], [d, uv[3]]] as [number[], number[]][]) {
      pos.push(p[0], p[1], p[2]);
      nrm.push(n[0], n[1], n[2]);
      if (color instanceof THREE.Color) col.push(color.r, color.g, color.b);
      else col.push(color[0], color[1], color[2]);
      fuv.push(t[0], t[1]);
      fac.push(f[0], f[1], f[2], f[3]);
    }
    idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
  };
  for (const b of list) {
    for (const t of b.tiers) {
      const plain = t.style === STYLE.plain;
      const color = plain ? UNIT : b.color;
      const shop = b.shop && t.y0 === 0 ? 8 : 0;
      const f = [t.style + shop, b.floorH, b.bay, b.seed];
      const { x0, x1, z0, z1, y0, y1 } = t;
      const w = x1 - x0;
      const d = z1 - z0;
      // walls (counter-clockwise seen from outside); u runs left to right when facing the wall
      quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], color, [[0, y0], [w, y0], [w, y1], [0, y1]], f); // -Z
      quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], color, [[0, y0], [w, y0], [w, y1], [0, y1]], f); // +Z
      quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], color, [[0, y0], [d, y0], [d, y1], [0, y1]], f); // -X
      quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], color, [[0, y0], [d, y0], [d, y1], [0, y1]], f); // +X
      // roof
      quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], plain ? UNIT : ROOF, [[0, 0], [0, 0], [0, 0], [0, 0]], [0, 1, 1, 0]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('fuv', new THREE.Float32BufferAttribute(fuv, 2));
  g.setAttribute('fac', new THREE.Float32BufferAttribute(fac, 4));
  g.setIndex(idx);
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

/** Facade material shared by every building. `night` (0..1) lights the windows. */
export function facadeMaterial() {
  const uniforms = { uNight: { value: 0 } };
  const m = new THREE.MeshStandardMaterial({ name: 'MAT_Facade', vertexColors: true, roughness: 0.86, metalness: 0 });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = uniforms.uNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 fuv;\nattribute vec4 fac;\nvarying vec2 vFuv;\nvarying vec4 vFac;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFuv = fuv;\nvFac = fac;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec2 vFuv;
varying vec4 vFac;
uniform float uNight;
float fHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
float fWin = 0.0;
float fLit = 0.0;
float fWinR = 0.0;
vec3 fTint = vec3(1.0, 0.66, 0.34);
float fStyle = mod(vFac.x, 8.0);
if (fStyle > 0.5) {
  vec2 g = vFuv / vec2(vFac.z, vFac.y);
  vec2 cell = floor(g);
  // integer seed: varyings carry tiny interpolation errors that the hash would turn into per-pixel noise
  float sq = floor(vFac.w * 97.0 + 0.5);
  vec2 f = fract(g);
  vec2 fw = max(fwidth(g), vec2(1e-4));
  vec2 lo = vec2(0.22, 0.3);
  vec2 hi = vec2(0.78, 0.82);
  if (fStyle > 1.5 && fStyle < 2.5) { lo = vec2(0.05, 0.1); hi = vec2(0.95, 0.97); }
  else if (fStyle > 2.5) { lo = vec2(-0.1, 0.34); hi = vec2(1.1, 0.86); }
  if (vFac.x > 7.5 && cell.y < 0.5) { lo = vec2(0.06, 0.03); hi = vec2(0.94, 0.8); }
  vec2 a = smoothstep(lo - fw, lo + fw, f) * (1.0 - smoothstep(hi - fw, hi + fw, f));
  fWin = a.x * a.y;
  // ribbon windows: thin mullion every bay
  if (fStyle > 2.5) fWin *= 1.0 - smoothstep(0.47 - fw.x, 0.47 + fw.x, abs(f.x - 0.5));
  // far away the grid is smaller than a pixel: use its average instead of shimmering
  float cov = clamp(hi.x - lo.x, 0.0, 1.0) * (hi.y - lo.y);
  fWin = mix(fWin, cov, smoothstep(0.25, 0.7, max(fw.x, fw.y)));
  float h = fHash(cell + vec2(sq, sq * 1.618));
  fWinR = fHash(cell.yx + vec2(sq * 0.37, 11.0));
  // night: whole floors tend to be busy or empty; shopfronts are almost all lit
  bool shopRow = vFac.x > 7.5 && cell.y < 0.5;
  float floorBusy = fHash(vec2(cell.y * 1.31, sq + 4.0));
  float pLit = shopRow ? 0.88 : mix(0.06, 0.78, floorBusy * floorBusy);
  fLit = step(h, pLit) * (shopRow ? 1.25 : 0.5 + 0.8 * fHash(cell.yx + 3.7));
  // inside the window: brighter towards the ceiling, blinds pulled part-way down on some, shopfronts get a
  // centre mullion and a dark kick plate
  vec2 w = clamp((f - lo) / max(hi - lo, vec2(1e-3)), 0.0, 1.0);
  float blind = fHash(cell + vec2(9.1, sq));
  float shade = 0.7 + 0.45 * w.y;
  if (!shopRow && blind < 0.45) shade *= mix(1.0, 0.3, step(1.0 - (0.25 + blind), w.y));
  if (shopRow) shade *= step(0.12, w.y) * (1.0 - (1.0 - smoothstep(0.0, fw.x * 3.0, abs(f.x - 0.5) - 0.01)));
  fLit *= shade;
  // tint: homes warm (tungsten), offices mostly cool (fluorescent / LED), shops warm with a few coloured signs
  float tv = fHash(cell + vec2(5.3, sq));
  vec3 warm = vec3(1.0, 0.64, 0.32);
  vec3 neutral = vec3(1.0, 0.84, 0.62);
  vec3 cool = vec3(0.72, 0.84, 1.0);
  if (shopRow) fTint = tv < 0.12 ? vec3(1.0, 0.35, 0.55) : tv < 0.22 ? vec3(0.35, 0.95, 0.9) : neutral;
  else if (fStyle < 1.5) fTint = tv < 0.7 ? warm : neutral;
  else fTint = tv < 0.6 ? cool : tv < 0.85 ? neutral : warm;
  // plinth: darker base course along the street (non-shop facades)
  if (vFac.x < 7.5) diffuseColor.rgb *= mix(0.62, 1.0, smoothstep(0.85, 0.95, vFuv.y));
  // per-floor tone variation on the wall
  diffuseColor.rgb *= (0.9 + 0.1 * fHash(vec2(cell.y, sq))) * 0.86; // walls a touch darker: pale plaster glared in full sun
  vec3 glass = fStyle > 1.5 && fStyle < 2.5 ? vec3(0.34, 0.42, 0.5) : vec3(0.22, 0.26, 0.3);
  diffuseColor.rgb = mix(diffuseColor.rgb, glass * (0.85 + 0.3 * h) * (1.0 - 0.8 * uNight), fWin);
  // floor slab line between storeys (subtle), punched and ribbon facades
  if (fStyle < 2.5 && fStyle > 0.5 || fStyle > 2.5) diffuseColor.rgb *= 1.0 - 0.12 * (1.0 - smoothstep(0.0, fw.y * 1.5 + 0.015, f.y)) * (1.0 - smoothstep(0.25, 0.7, fw.y));
}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, mix(0.06 + 0.12 * fWinR, 0.45, uNight), fWin);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, mix(0.9, 0.3, uNight), fWin);')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance += fWin * uNight * (fLit * fTint * 0.75 + vec3(0.012, 0.014, 0.02));`);
  };
  m.customProgramCacheKey = () => 'city-facade-v2';
  return { material: m, uniforms };
}
