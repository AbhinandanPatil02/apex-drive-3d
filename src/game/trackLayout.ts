// World layout (roads, terrain, surfaces, grid) shared by rendering, physics and Node tests. No DOM use here.
// Data comes from src/config/world.json; everything else is derived deterministically from it.
import * as THREE from 'three';
import WORLD from '../config/world.json' with { type: 'json' };

export type SurfaceId = 'asphalt' | 'kerb' | 'grass' | 'sidewalk' | 'sand' | 'water';

export interface Surface {
  id: SurfaceId;
  /** multiplier on tyre grip */
  grip: number;
  /** rolling resistance coefficient (force = c * load) */
  rolling: number;
  /** 0..1 roughness used for camera shake / audio */
  rough: number;
}

export const SURFACES: Record<SurfaceId, Surface> = {
  asphalt: { id: 'asphalt', grip: 1.0, rolling: 0.013, rough: 0 },
  kerb: { id: 'kerb', grip: 0.95, rolling: 0.016, rough: 0.35 },
  grass: { id: 'grass', grip: 0.62, rolling: 0.12, rough: 1 },
  /** city pavement / plazas: firm but dusty, a little slower than the road */
  sidewalk: { id: 'sidewalk', grip: 0.88, rolling: 0.02, rough: 0.15 },
  /** beach: loose, wheels dig in (slower than grass, a little more grip) */
  sand: { id: 'sand', grip: 0.66, rolling: 0.2, rough: 0.55 },
  /** shallow sea: heavy drag, little grip */
  water: { id: 'water', grip: 0.4, rolling: 0.55, rough: 0.8 },
};

/** Coastline (beach map): the sea lies on +X beyond x = x + sum(a sin(2 pi z / len + ph)). */
export interface Coast {
  x: number;
  waves: number[][];
  /** sand band width inland of the shoreline (m) */
  beach: number;
  /** land height at the top of the beach (m) */
  land: number;
  /** seabed falls to -1.1 m over this distance, then to -depth */
  shelf: number;
  depth: number;
}

/** Signed distance (along X) from the shoreline: < 0 on land, > 0 at sea. */
export function coastS(c: Coast, x: number, z: number) {
  let sx = c.x;
  for (const [a, len, ph] of c.waves) sx += a * Math.sin((2 * Math.PI * z) / len + ph);
  return x - sx;
}

/** Height of the coast profile at shoreline distance s (land plateau, beach slope, sea shelf, deep sea). */
export function coastBase(c: Coast, s: number) {
  if (s <= -c.beach) return c.land + 0.012 * Math.min(-s - c.beach, 250);
  if (s <= 0) return 0.25 + (c.land - 0.25) * smoothstep(-s / c.beach);
  if (s <= c.shelf) return 0.25 - 1.35 * smoothstep(s / c.shelf);
  return -1.1 - (c.depth - 1.1) * smoothstep(Math.min(1, (s - c.shelf) / 220));
}

export interface RailSection {
  road: number;
  from: number; // curve parameter 0..1
  to: number;
  side: 1 | -1; // +1 = left of travel direction, -1 = right
}

export interface HeightfieldSpec {
  minX: number;
  minZ: number;
  sizeX: number;
  sizeZ: number;
  cell: number;
}

export interface WorldData {
  name: string;
  /** flat: no grass bumps (city) */
  terrain: { margin: number; cell: number; hills: { x: number; z: number; h: number; sigma: number }[]; outerSize: number; flat?: boolean; coast?: Coast };
  roads: {
    id: string; closed: boolean; width: number; points: number[][];
    rails: { from: number; to: number; side: number }[]; kerbs: boolean; centreLine: boolean;
  }[];
  grid: { road: string; slots: number; firstGap: number; spacing: number; lateral: number };
  pads?: { id: string; x: number; z: number; w: number; d: number; yaw: number }[];
  scenery?: Record<string, unknown>;
  /** city blocks (sidewalks + buildings, axis-aligned); everything else near the streets is asphalt */
  blocks?: { x0: number; z0: number; x1: number; z1: number }[];
}

/** Flat concrete area (pit apron, building bases): level at height h, blended into the ground over 3 m. */
export interface Pad {
  id: string;
  x: number;
  z: number;
  hw: number; // half width (local X)
  hd: number; // half depth (local Z)
  cos: number;
  sin: number;
  h: number;
}
const PAD_BLEND = 3;

/** City: sidewalk (block) surface height above the street. */
export const CITY_CURB = 0.1;

/** Rendered road strips sit this far above the road samples (circuit, other roads): physics matches it. */
export const ROAD_LIFT = [0.02, 0.015];

/** One road: centreline spline in XZ plus 1 m samples carrying the (smoothed) road height. */
export class Road {
  readonly id: string;
  readonly closed: boolean;
  readonly width: number;
  readonly half: number;
  readonly curve: THREE.CatmullRomCurve3;
  readonly length: number;
  /** centreline samples every ~1 m; y = road surface height */
  readonly samples: THREE.Vector3[] = [];
  /** horizontal unit tangents */
  readonly tangents: THREE.Vector3[] = [];
  /** per sample: +1 kerb on the left edge, -1 on the right, 0 none */
  kerb: Int8Array;
  readonly centreLine: boolean;

  constructor(d: WorldData['roads'][number], height: (x: number, z: number) => number) {
    this.id = d.id;
    this.closed = d.closed;
    this.width = d.width;
    this.half = d.width / 2;
    this.centreLine = d.centreLine;
    const pts = d.points.map(([x, z]) => new THREE.Vector3(x, 0, z));
    this.curve = new THREE.CatmullRomCurve3(pts, d.closed, 'centripetal');
    this.length = this.curve.getLength();
    const n = Math.ceil(this.length);
    const count = d.closed ? n : n + 1;
    for (let i = 0; i < count; i++) {
      const t = i / n;
      const p = this.curve.getPointAt(Math.min(1, t));
      const tan = this.curve.getTangentAt(Math.min(1, t));
      tan.y = 0;
      tan.normalize();
      p.y = height(p.x, p.z);
      this.samples.push(p);
      this.tangents.push(tan);
    }
    this.smoothHeights(22, 3);
    this.kerb = new Int8Array(this.samples.length);
  }

  /** t (0..1) of sample i */
  tOf(i: number) {
    return this.closed ? i / this.samples.length : i / (this.samples.length - 1);
  }

  sampleAtT(t: number) {
    const n = this.samples.length;
    return this.closed ? ((Math.round(t * n) % n) + n) % n : Math.max(0, Math.min(n - 1, Math.round(t * (n - 1))));
  }

  private smoothHeights(radius: number, passes: number) {
    const n = this.samples.length;
    let h = this.samples.map((p) => p.y);
    for (let pass = 0; pass < passes; pass++) {
      const out = new Array<number>(n);
      for (let i = 0; i < n; i++) {
        let s = 0;
        let c = 0;
        for (let k = -radius; k <= radius; k++) {
          let j = i + k;
          if (this.closed) j = ((j % n) + n) % n;
          else if (j < 0 || j >= n) continue;
          s += h[j];
          c++;
        }
        out[i] = s / c;
      }
      h = out;
    }
    h.forEach((y, i) => (this.samples[i].y = y));
  }

  heading(i: number) {
    const t = this.tangents[i];
    return Math.atan2(t.x, t.z);
  }

  /** left-of-travel unit vector at sample i */
  /** Road surface height at (x, z) near sample i: linear between the two samples either side of the point. */
  surfaceY(i: number, x: number, z: number) {
    const n = this.samples.length;
    const p = this.samples[i];
    const t = this.tangents[i];
    const along = (x - p.x) * t.x + (z - p.z) * t.z;
    let j = along >= 0 ? i + 1 : i - 1;
    if (this.closed) j = (j + n) % n;
    else if (j < 0 || j >= n) return p.y;
    const q = this.samples[j];
    const seg = Math.hypot(q.x - p.x, q.z - p.z) || 1;
    const f = Math.min(1, Math.abs(along) / seg);
    return p.y + (q.y - p.y) * f;
  }

  left(i: number) {
    const t = this.tangents[i];
    return new THREE.Vector3(t.z, 0, -t.x);
  }
}

/** Cheap deterministic value noise. */
function hash(ix: number, iz: number) {
  let h = (ix * 374761393 + iz * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
export function noise(x: number, z: number) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iz);
  const b = hash(ix + 1, iz);
  const c = hash(ix, iz + 1);
  const d = hash(ix + 1, iz + 1);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}

const CELL = 12; // spatial hash cell (m)
const REACH = 3; // cells searched around a point → ≥36 m
const SHOULDER = 1.0; // flat strip beyond the road edge
const MAX_EMBANK = 26;
const smoothstep = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const cellKey = (cx: number, cz: number) => (cx + 4096) * 8192 + (cz + 4096);

export class TrackLayout {
  readonly data: WorldData;
  readonly roads: Road[];
  readonly rails: RailSection[] = [];
  readonly heightfield: HeightfieldSpec;
  readonly pads: Pad[] = [];
  /** packed (road << 20 | sample) per spatial cell */
  private grid = new Map<number, number[]>();

  constructor(data: WorldData = WORLD as WorldData) {
    this.data = data;
    this.roads = data.roads.map((r) => new Road(r, (x, z) => this.macro(x, z)));
    this.roads.forEach((road, ri) => {
      road.samples.forEach((p, i) => {
        const k = cellKey(Math.floor(p.x / CELL), Math.floor(p.z / CELL));
        const list = this.grid.get(k);
        const packed = (ri << 20) | i;
        if (list) list.push(packed);
        else this.grid.set(k, [packed]);
      });
      for (const r of data.roads[ri].rails) this.rails.push({ road: ri, from: r.from, to: r.to, side: r.side > 0 ? 1 : -1 });
    });
    this.joinOpenEnds();
    this.roads.forEach((r, ri) => {
      if (data.roads[ri].kerbs) this.detectKerbs(r, ri);
    });
    for (const p of data.pads ?? []) {
      // level: the road height if a road is close (pit apron meets the track), else the terrain
      const n = this.nearest(p.x, p.z);
      const h = n && n.dist < 40 ? this.roads[n.road].samples[n.index].y : this.macro(p.x, p.z);
      const a = (p.yaw * Math.PI) / 180;
      this.pads.push({ id: p.id, x: p.x, z: p.z, hw: p.w / 2, hd: p.d / 2, cos: Math.cos(a), sin: Math.sin(a), h });
    }

    // physics heightfield = bounding box of all roads + margin
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const r of this.roads) {
      for (const p of r.samples) {
        minX = Math.min(minX, p.x);
        maxX = Math.max(maxX, p.x);
        minZ = Math.min(minZ, p.z);
        maxZ = Math.max(maxZ, p.z);
      }
    }
    const m = data.terrain.margin;
    const cell = data.terrain.cell;
    const x0 = Math.floor((minX - m) / 10) * 10;
    const z0 = Math.floor((minZ - m) / 10) * 10;
    this.heightfield = {
      minX: x0, minZ: z0, cell,
      sizeX: Math.ceil((maxX + m - x0) / 10) * 10,
      sizeZ: Math.ceil((maxZ + m - z0) / 10) * 10,
    };
  }

  /** The race circuit (first road). */
  get circuit() {
    return this.roads[0];
  }
  /** Back-compat: circuit centreline spline (XZ plane). */
  get curve() {
    return this.roads[0].curve;
  }
  get roadWidth() {
    return this.roads[0].width;
  }

  /** Large-scale terrain: gaussian hills. */
  macro(x: number, z: number) {
    let h = 0;
    for (const hl of this.data.terrain.hills) {
      const d2 = (x - hl.x) ** 2 + (z - hl.z) ** 2;
      if (d2 < 16 * hl.sigma * hl.sigma) h += hl.h * Math.exp(-d2 / (2 * hl.sigma * hl.sigma));
    }
    const c = this.data.terrain.coast;
    if (c) {
      // hills fade out towards the beach so the sand and the seabed stay smooth
      const s = coastS(c, x, z);
      return coastBase(c, s) + h * smoothstep(Math.min(1, Math.max(0, (-s - c.beach) / 90)));
    }
    return h;
  }

  /** Small grass bumps (up to ~13 cm). */
  bumps(x: number, z: number) {
    if (this.data.terrain.flat) return 0;
    const c = this.data.terrain.coast;
    if (c && coastS(c, x, z) > -c.beach) return 0.04 * noise(x / 4, z / 9); // sand ripples, smooth seabed
    return 0.075 * noise(x / 5.5, z / 5.5) + 0.04 * noise(x / 2.3 + 17, z / 2.3 - 9) + 0.015 * noise(x / 1.1, z / 1.1);
  }

  /** Open roads (the hill road) meet another road at their ends: match heights there, blended over 40 m. */
  private joinOpenEnds() {
    this.roads.forEach((road, ri) => {
      if (road.closed) return;
      const n = road.samples.length;
      for (const end of [0, n - 1]) {
        const p = road.samples[end];
        const near = this.nearestExcluding(p.x, p.z, ri);
        if (!near || near.dist > 4) continue;
        const target = this.roads[near.road].samples[near.index].y;
        const delta = target - p.y;
        for (let k = 0; k < 40 && k < n; k++) {
          const i = end === 0 ? k : n - 1 - k;
          road.samples[i].y += delta * (1 - smoothstep(k / 40));
        }
      }
    });
  }

  /** Kerbs on the inside of corners tighter than ~85 m radius (not near junctions or the grid). */
  private detectKerbs(road: Road, ri: number) {
    const n = road.samples.length;
    const w = 8;
    const raw = new Int8Array(n);
    for (let i = 0; i < n; i++) {
      const a = road.heading((i - w + n) % n);
      const b = road.heading((i + w) % n);
      let d = b - a;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      const k = d / (2 * w);
      if (Math.abs(k) > 1 / 85) raw[i] = k > 0 ? 1 : -1;
    }
    // dilate, then drop short runs and anything near other roads / the start line
    const out = new Int8Array(n);
    for (let i = 0; i < n; i++) {
      for (let k = -6; k <= 6; k++) {
        const v = raw[(i + k + n) % n];
        if (v) out[i] = v;
      }
    }
    for (let i = 0; i < n; i++) {
      const p = road.samples[i];
      const other = this.nearestExcluding(p.x, p.z, ri);
      if ((other && other.dist < road.half + 14) || i < 30 || i > n - 70) out[i] = 0;
    }
    let i = 0;
    while (i < n) {
      if (!out[i]) {
        i++;
        continue;
      }
      let j = i;
      while (j < n && out[j] === out[i]) j++;
      if (j - i < 12) {
        for (let k = i; k < j; k++) out[k] = 0;
      } else {
        // Guard the outside opposite each inside kerb. Merge nearby sections
        // with authored rails so the renderer and Rapier share one continuous run.
        const side = out[i] > 0 ? -1 : 1;
        const section: RailSection = { road: ri, side, from: road.tOf(i), to: road.tOf(j) };
        const gap = 10 / road.length;
        for (let k = this.rails.length - 1; k >= 0; k--) {
          const r = this.rails[k];
          if (r.road !== ri || r.side !== side || r.from > section.to + gap || r.to < section.from - gap) continue;
          section.from = Math.min(section.from, r.from);
          section.to = Math.max(section.to, r.to);
          this.rails.splice(k, 1);
        }
        this.rails.push(section);
      }
      i = j;
    }
    road.kerb = out;
    this.rails.sort((a, b) => a.road - b.road || a.from - b.from);
  }

  /** Packed sample ids around (x, z) within ≥36 m. */
  private candidates(x: number, z: number, out: number[] = []) {
    out.length = 0;
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    for (let dx = -REACH; dx <= REACH; dx++) {
      for (let dz = -REACH; dz <= REACH; dz++) {
        const list = this.grid.get(cellKey(cx + dx, cz + dz));
        if (list) for (const v of list) out.push(v);
      }
    }
    return out;
  }

  private nearestExcluding(x: number, z: number, skipRoad: number) {
    let best = -1;
    let bestD = Infinity;
    for (const v of this.candidates(x, z)) {
      if (v >>> 20 === skipRoad) continue;
      const p = this.roads[v >>> 20].samples[v & 0xfffff];
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = v;
      }
    }
    return best < 0 ? null : { road: best >>> 20, index: best & 0xfffff, dist: Math.sqrt(bestD) };
  }

  /** Nearest road centreline sample within ~36 m (null if further away). */
  nearest(x: number, z: number, onlyRoad?: number): { road: number; index: number; dist: number; t: number } | null {
    let best = -1;
    let bestD = Infinity;
    for (const v of this.candidates(x, z)) {
      if (onlyRoad !== undefined && (v >>> 20) !== onlyRoad) continue;
      const p = this.roads[v >>> 20].samples[v & 0xfffff];
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = v;
      }
    }
    if (best < 0) return null;
    const road = best >>> 20;
    const index = best & 0xfffff;
    return { road, index, dist: Math.sqrt(bestD), t: this.roads[road].tOf(index) };
  }

  /** Distance from the nearest road centreline (large if far away). */
  roadDistance(x: number, z: number) {
    return this.nearest(x, z)?.dist ?? 1e3;
  }

  /** Signed distance outside a pad's rectangle (<= 0 inside). */
  padDistance(p: Pad, x: number, z: number) {
    const dx = x - p.x;
    const dz = z - p.z;
    const lx = Math.abs(dx * p.cos - dz * p.sin) - p.hw;
    const lz = Math.abs(dx * p.sin + dz * p.cos) - p.hd;
    return lx > 0 || lz > 0 ? Math.hypot(Math.max(lx, 0), Math.max(lz, 0)) : Math.max(lx, lz);
  }

  /** The pad containing (x, z), if any (grow enlarges pads). */
  padAt(x: number, z: number, grow = 0) {
    for (const p of this.pads) if (this.padDistance(p, x, z) <= grow) return p;
    return null;
  }

  surfaceAt(x: number, z: number): Surface {
    if (this.pads.length && this.padAt(x, z, 0.3)) return SURFACES.asphalt;
    const blocks = this.data.blocks;
    if (blocks) {
      // city: streets are asphalt wall to wall, blocks are pavement
      for (const b of blocks) if (x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1) return SURFACES.sidewalk;
      return SURFACES.asphalt;
    }
    const n = this.nearest(x, z);
    if (!n || n.dist > this.roads[n.road].half + 0.6) return this.offRoad(x, z);
    const road = this.roads[n.road];
    const kerbSide = road.kerb[n.index];
    if (kerbSide && n.dist > road.half - 1.0) {
      const p = road.samples[n.index];
      const l = road.left(n.index);
      const side = (x - p.x) * l.x + (z - p.z) * l.z > 0 ? 1 : -1;
      if (side === kerbSide) return SURFACES.kerb;
    }
    return SURFACES.asphalt;
  }

  /** Surface beside the roads: grass, or sand / water on the coast. */
  private offRoad(x: number, z: number) {
    const c = this.data.terrain.coast;
    if (c) {
      const s = coastS(c, x, z);
      if (s > c.shelf * 0.3) return SURFACES.water; // where the seabed dips under the waterline
      if (s > -c.beach) return SURFACES.sand;
    }
    return SURFACES.grass;
  }

  /** Ground height using a precomputed candidate list (see sampleGrid). */
  private heightWith(x: number, z: number, cands: number[], bestPerRoad: Float64Array, idxPerRoad: Int32Array) {
    const h = this.groundWith(x, z, cands, bestPerRoad, idxPerRoad);
    for (const p of this.pads) {
      const d = this.padDistance(p, x, z);
      if (d <= 0) return p.h;
      if (d < PAD_BLEND) return p.h + (h - p.h) * smoothstep(d / PAD_BLEND);
    }
    return h;
  }

  private groundWith(x: number, z: number, cands: number[], bestPerRoad: Float64Array, idxPerRoad: Int32Array) {
    const blocks = this.data.blocks;
    if (blocks) {
      for (const b of blocks) if (x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1) return CITY_CURB;
      return 0;
    }
    const T = this.macro(x, z) + this.bumps(x, z);
    if (cands.length === 0) return T;
    bestPerRoad.fill(Infinity);
    for (const v of cands) {
      const r = v >>> 20;
      const p = this.roads[r].samples[v & 0xfffff];
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < bestPerRoad[r]) {
        bestPerRoad[r] = d;
        idxPerRoad[r] = v & 0xfffff;
      }
    }
    // each nearby road pulls the ground towards its surface height; weights blend junctions smoothly
    let sumW = 0;
    let acc = 0;
    let onRoad = -1;
    let onRoadH = 0;
    for (let r = 0; r < this.roads.length; r++) {
      if (bestPerRoad[r] === Infinity) continue;
      const road = this.roads[r];
      const d = Math.sqrt(bestPerRoad[r]);
      const hr = road.samples[idxPerRoad[r]].y;
      if (d <= road.half + SHOULDER) {
        if (onRoad < 0 || bestPerRoad[r] < bestPerRoad[onRoad]) {
          onRoad = r;
          // interpolate along the centreline (the nearest 1 m sample alone makes a staircase on slopes, up to
          // ~6 cm on the hill road) and match the rendered road's lift, so tyres sit on the visible asphalt
          onRoadH = road.surfaceY(idxPerRoad[r], x, z) + ROAD_LIFT[r === 0 ? 0 : 1];
        }
        continue;
      }
      const embank = Math.min(MAX_EMBANK, 4 + 1.6 * Math.abs(T - hr));
      const w = 1 - smoothstep((d - road.half - SHOULDER) / embank);
      if (w <= 0) continue;
      sumW += w;
      acc += w * (hr - T);
    }
    if (onRoad >= 0) return onRoadH;
    return T + acc / Math.max(1, sumW);
  }

  private scratch = { cands: [] as number[], best: new Float64Array(128), idx: new Int32Array(128) };

  /** Ground height: flat road + shoulder, embankments into the terrain, uneven grass. */
  heightAt(x: number, z: number) {
    const s = this.scratch;
    return this.heightWith(x, z, this.candidates(x, z, s.cands), s.best, s.idx);
  }

  /** Heights on a regular grid (row-major: z outer, x inner). Fast: candidates are gathered per 12 m block. */
  sampleGrid(minX: number, minZ: number, nx: number, nz: number, step: number) {
    const out = new Float32Array(nx * nz);
    const best = new Float64Array(Math.max(8, this.roads.length));
    const idx = new Int32Array(Math.max(8, this.roads.length));
    const blockCands = new Map<number, number[]>();
    for (let j = 0; j < nz; j++) {
      const z = minZ + j * step;
      const bz = Math.floor(z / CELL);
      for (let i = 0; i < nx; i++) {
        const x = minX + i * step;
        const key = cellKey(Math.floor(x / CELL), bz);
        let c = blockCands.get(key);
        if (!c) {
          c = this.candidates(x, z, []);
          blockCands.set(key, c);
        }
        out[j * nx + i] = this.heightWith(x, z, c, best, idx);
      }
      if (blockCands.size > 4000) blockCands.clear();
    }
    return out;
  }

  /** Heights for Rapier (column-major: rows along Z, columns along X). */
  buildHeights() {
    const hf = this.heightfield;
    const nrows = Math.round(hf.sizeZ / hf.cell);
    const ncols = Math.round(hf.sizeX / hf.cell);
    const g = this.sampleGrid(hf.minX, hf.minZ, ncols + 1, nrows + 1, hf.cell);
    const heights = new Float32Array((nrows + 1) * (ncols + 1));
    for (let c = 0; c <= ncols; c++) {
      for (let r = 0; r <= nrows; r++) heights[r + c * (nrows + 1)] = g[r * (ncols + 1) + c];
    }
    return { nrows, ncols, heights };
  }

  /** Distance from the road centreline at which a guardrail stands. */
  railOffset(rail: RailSection) {
    return this.roads[rail.road].half + 2.5;
  }

  /** Polyline for a guardrail (y = ground height), sampled every `step` metres. */
  railPath(rail: RailSection, offset = this.railOffset(rail), step = 2): THREE.Vector3[] {
    const road = this.roads[rail.road];
    const out: THREE.Vector3[] = [];
    const n = Math.max(2, Math.ceil(((rail.to - rail.from) * road.length) / step));
    for (let i = 0; i <= n; i++) {
      let t = rail.from + ((rail.to - rail.from) * i) / n;
      t = road.closed ? ((t % 1) + 1) % 1 : Math.min(1, Math.max(0, t));
      const p = road.curve.getPointAt(t);
      const tan = road.curve.getTangentAt(t);
      const left = new THREE.Vector3(tan.z, 0, -tan.x).normalize();
      p.addScaledVector(left, rail.side * offset);
      p.y = this.heightAt(p.x, p.z);
      out.push(p);
    }
    return out;
  }

  /** Point on the nearest road centreline, raised for spawning, with its travel heading. */
  resetPose(x: number, z: number) {
    const n = this.nearest(x, z);
    const road = this.roads[n ? n.road : 0];
    const i = n ? n.index : 0;
    const p = road.samples[i];
    return { pos: new THREE.Vector3(p.x, p.y + 0.6, p.z), yaw: road.heading(i) };
  }

  /** Starting grid: staggered two-by-two behind the start/finish line (circuit sample 0). */
  gridSlots() {
    const g = this.data.grid;
    const road = this.roads[Math.max(0, this.roads.findIndex((r) => r.id === g.road))];
    const n = road.samples.length;
    const out: { pos: THREE.Vector3; yaw: number; index: number }[] = [];
    for (let k = 0; k < g.slots; k++) {
      const i = (n - Math.round(g.firstGap + k * g.spacing)) % n;
      const p = road.samples[i];
      const side = k % 2 === 0 ? -1 : 1; // pole on the right
      const q = p.clone().addScaledVector(road.left(i), side * g.lateral);
      q.y = p.y + 0.6;
      out.push({ pos: q, yaw: road.heading(i), index: i });
    }
    return out;
  }
}
