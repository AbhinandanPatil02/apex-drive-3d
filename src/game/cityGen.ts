// City map generator: street grid -> circuit + open streets (WorldData for TrackLayout), city blocks and
// building lots. Deterministic (seeded) and Node-safe, so physics tests and the server build the same city.
import type { WorldData } from './trackLayout.ts';

export interface CitySpec {
  name: string;
  xs: number[];
  zs: number[];
  street: number;
  avenues: { x: number[]; z: number[]; width: number };
  sidewalk: number;
  ring: number;
  circuit: number[][];
  cornerRadius: number;
  parks: number[][];
  seed: number;
  grid: WorldData['grid'];
  skyline: { inner: number; outer: number; count: number };
}

export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export interface Block extends Rect {
  kind: 'build' | 'park';
  ring: boolean;
}

/** Facade styles understood by the building shader. */
export const STYLE = { plain: 0, punched: 1, curtain: 2, ribbon: 3 } as const;

/** One axis-aligned box of a building (a building is a stack of tiers + roof units). */
export interface Tier extends Rect {
  y0: number;
  y1: number;
  style: number;
}

export interface Building extends Rect {
  h: number;
  tiers: Tier[];
  /** wall / frame colour (linear-ish sRGB 0..1) */
  color: [number, number, number];
  floorH: number;
  bay: number;
  /** 0..1 per building (window lighting pattern at night) */
  seed: number;
  /** ground floor is a shopfront */
  shop: boolean;
}

/** A street piece between two intersections (for markings). */
export interface StreetSeg {
  axis: 'x' | 'z';
  /** the fixed coordinate (x for a north-south street) */
  at: number;
  from: number;
  to: number;
  width: number;
}

export interface CityPlan {
  spec: CitySpec;
  world: WorldData;
  blocks: Block[];
  buildings: Building[];
  skyline: Building[];
  segments: StreetSeg[];
  intersections: { x: number; z: number; wx: number; wz: number }[];
  /** circuit legs (axis-aligned) for street lights / signs */
  legs: { a: number[]; b: number[] }[];
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PALETTE: Record<string, number[][]> = {
  brick: [[0.42, 0.2, 0.15], [0.5, 0.26, 0.19], [0.36, 0.18, 0.14], [0.55, 0.33, 0.24]],
  stone: [[0.72, 0.65, 0.52], [0.66, 0.6, 0.5], [0.8, 0.76, 0.66], [0.6, 0.58, 0.55]],
  plaster: [[0.84, 0.79, 0.68], [0.78, 0.72, 0.62], [0.86, 0.84, 0.8], [0.7, 0.74, 0.72], [0.8, 0.66, 0.55]],
  concrete: [[0.62, 0.62, 0.6], [0.7, 0.7, 0.68], [0.52, 0.53, 0.54], [0.78, 0.78, 0.76]],
  frame: [[0.14, 0.16, 0.19], [0.55, 0.58, 0.62], [0.22, 0.24, 0.22], [0.32, 0.36, 0.42]],
};

export function generateCity(spec: CitySpec): CityPlan {
  const R = rng(spec.seed);
  const pick = <T>(a: T[]) => a[Math.floor(R() * a.length)];
  const range = (a: number, b: number) => a + (b - a) * R();
  const wX = (x: number) => (spec.avenues.x.includes(x) ? spec.avenues.width : spec.street);
  const wZ = (z: number) => (spec.avenues.z.includes(z) ? spec.avenues.width : spec.street);
  const { xs, zs } = spec;
  const nx = xs.length;
  const nz = zs.length;

  // ---------------------------------------------------------------- circuit (filleted corners)
  const nodes = spec.circuit;
  const pts: number[][] = [];
  const n = nodes.length;
  const legs: CityPlan['legs'] = [];
  for (let k = 0; k < n; k++) {
    const P = nodes[k];
    const A = nodes[(k - 1 + n) % n];
    const C = nodes[(k + 1) % n];
    legs.push({ a: P, b: C });
    const din = norm(P[0] - A[0], P[1] - A[1]);
    const dout = norm(C[0] - P[0], C[1] - P[1]);
    const cross = din[0] * dout[1] - din[1] * dout[0];
    if (Math.abs(cross) < 1e-6) pts.push([P[0], P[1]]);
    else {
      const r = spec.cornerRadius;
      const s = [P[0] - din[0] * r, P[1] - din[1] * r];
      const e = [P[0] + dout[0] * r, P[1] + dout[1] * r];
      for (const t of [0, 0.25, 0.5, 0.75, 1]) {
        const u = 1 - t;
        pts.push([u * u * s[0] + 2 * u * t * P[0] + t * t * e[0], u * u * s[1] + 2 * u * t * P[1] + t * t * e[1]]);
      }
    }
    // straight filler points so the spline stays straight between corners
    const startOff = Math.abs(cross) < 1e-6 ? 0 : spec.cornerRadius;
    const nextIsCorner = isCorner(nodes, (k + 1) % n);
    const len = Math.hypot(C[0] - P[0], C[1] - P[1]);
    const endOff = nextIsCorner ? spec.cornerRadius : 0;
    const usable = len - startOff - endOff;
    const steps = Math.floor(usable / 40);
    for (let i = 1; i < steps; i++) {
      const d = startOff + (usable * i) / steps;
      pts.push([P[0] + dout[0] * d, P[1] + dout[1] * d]);
    }
  }

  // ---------------------------------------------------------------- streets not on the circuit (open roads)
  const onCircuit = (x: number, z: number) =>
    legs.some(({ a, b }) => {
      if (a[0] === b[0] && Math.abs(x - a[0]) < 0.5) return z >= Math.min(a[1], b[1]) - 0.5 && z <= Math.max(a[1], b[1]) + 0.5;
      if (a[1] === b[1] && Math.abs(z - a[1]) < 0.5) return x >= Math.min(a[0], b[0]) - 0.5 && x <= Math.max(a[0], b[0]) + 0.5;
      return false;
    });
  const roads: WorldData['roads'] = [
    { id: 'circuit', closed: true, width: spec.street, points: pts, rails: [], kerbs: false, centreLine: false },
  ];
  const addRuns = (axis: 'x' | 'z', at: number, stops: number[], width: number) => {
    let run: number[] = [];
    const flush = () => {
      if (run.length >= 2) {
        const p: number[][] = [];
        for (let i = 0; i < run.length - 1; i++) {
          const a = run[i];
          const b = run[i + 1];
          const k = Math.max(1, Math.round(Math.abs(b - a) / 30));
          for (let j = 0; j < k; j++) {
            const v = a + ((b - a) * j) / k;
            p.push(axis === 'x' ? [at, v] : [v, at]);
          }
        }
        const last = run[run.length - 1];
        p.push(axis === 'x' ? [at, last] : [last, at]);
        roads.push({ id: `st_${axis}${at}_${run[0]}`, closed: false, width, points: p, rails: [], kerbs: false, centreLine: false });
      }
      run = [];
    };
    for (let i = 0; i < stops.length - 1; i++) {
      const mid = (stops[i] + stops[i + 1]) / 2;
      const circ = axis === 'x' ? onCircuit(at, mid) : onCircuit(mid, at);
      if (circ) {
        flush();
        continue;
      }
      if (!run.length) run.push(stops[i]);
      run.push(stops[i + 1]);
    }
    flush();
  };
  for (const x of xs) addRuns('x', x, zs, wX(x));
  for (const z of zs) addRuns('z', z, xs, wZ(z));

  // ---------------------------------------------------------------- street segments + intersections (markings)
  const segments: StreetSeg[] = [];
  const intersections: CityPlan['intersections'] = [];
  for (const x of xs) for (const z of zs) intersections.push({ x, z, wx: wX(x), wz: wZ(z) });
  for (const x of xs) {
    for (let j = 0; j < nz - 1; j++) segments.push({ axis: 'x', at: x, from: zs[j] + wZ(zs[j]) / 2, to: zs[j + 1] - wZ(zs[j + 1]) / 2, width: wX(x) });
  }
  for (const z of zs) {
    for (let i = 0; i < nx - 1; i++) segments.push({ axis: 'z', at: z, from: xs[i] + wX(xs[i]) / 2, to: xs[i + 1] - wX(xs[i + 1]) / 2, width: wZ(z) });
  }

  // ---------------------------------------------------------------- blocks
  const blocks: Block[] = [];
  const parks = new Set(spec.parks.map(([i, j]) => `${i},${j}`));
  for (let i = 0; i < nx - 1; i++) {
    for (let j = 0; j < nz - 1; j++) {
      blocks.push({
        x0: xs[i] + wX(xs[i]) / 2, x1: xs[i + 1] - wX(xs[i + 1]) / 2,
        z0: zs[j] + wZ(zs[j]) / 2, z1: zs[j + 1] - wZ(zs[j + 1]) / 2,
        kind: parks.has(`${i},${j}`) ? 'park' : 'build', ring: false,
      });
    }
  }
  // outer ring: four strips enclosing the grid (the city's edge; streets end in T-junctions against it)
  const X0 = xs[0] - wX(xs[0]) / 2;
  const X1 = xs[nx - 1] + wX(xs[nx - 1]) / 2;
  const Z0 = zs[0] - wZ(zs[0]) / 2;
  const Z1 = zs[nz - 1] + wZ(zs[nz - 1]) / 2;
  const r = spec.ring;
  blocks.push(
    { x0: X0 - r, x1: X0, z0: Z0, z1: Z1, kind: 'build', ring: true },
    { x0: X1, x1: X1 + r, z0: Z0, z1: Z1, kind: 'build', ring: true },
    { x0: X0 - r, x1: X1 + r, z0: Z0 - r, z1: Z0, kind: 'build', ring: true },
    { x0: X0 - r, x1: X1 + r, z0: Z1, z1: Z1 + r, kind: 'build', ring: true },
  );

  // ---------------------------------------------------------------- buildings
  const buildings: Building[] = [];
  const cityR = Math.hypot((X1 - X0) / 2, (Z1 - Z0) / 2);
  const make = (lot: Rect, district: number, tall = false) => {
    // district: 0 downtown .. 1 outskirts
    const inset = 0.3;
    const b: Rect = { x0: lot.x0 + inset, z0: lot.z0 + inset, x1: lot.x1 - inset, z1: lot.z1 - inset };
    const w = b.x1 - b.x0;
    const d = b.z1 - b.z0;
    if (w < 6 || d < 6) return;
    let h: number;
    let style: number;
    if (district < 0.38) {
      h = tall ? range(95, 165) : range(28, 85);
      style = R() < 0.55 ? STYLE.curtain : R() < 0.6 ? STYLE.ribbon : STYLE.punched;
    } else if (district < 0.7) {
      h = range(14, 42);
      style = R() < 0.4 ? STYLE.ribbon : R() < 0.7 ? STYLE.punched : STYLE.curtain;
    } else {
      h = R() < 0.3 ? range(6.5, 10) : range(10, 24);
      style = R() < 0.85 ? STYLE.punched : STYLE.ribbon;
    }
    const color = (style === STYLE.curtain ? pick(PALETTE.frame)
      : style === STYLE.ribbon ? pick(PALETTE.concrete)
        : pick(R() < 0.4 ? PALETTE.brick : R() < 0.5 ? PALETTE.stone : PALETTE.plaster)) as [number, number, number];
    const floorH = style === STYLE.punched ? range(3.0, 3.4) : range(3.6, 4.1);
    const bay = style === STYLE.curtain ? range(1.5, 2.1) : style === STYLE.ribbon ? range(3.6, 4.4) : range(2.7, 3.4);
    // snap height to whole floors (+ parapet)
    h = Math.max(1, Math.round(h / floorH)) * floorH + 0.9;
    const tiers: Tier[] = [{ ...b, y0: 0, y1: h, style }];
    // setbacks on tall buildings
    if (h > 45 && Math.min(w, d) > 18) {
      const y = Math.round((h * range(0.55, 0.72)) / floorH) * floorH;
      const k = range(2.5, 4.5);
      tiers[0].y1 = y + 0.6;
      tiers.push({ x0: b.x0 + k, z0: b.z0 + k, x1: b.x1 - k, z1: b.z1 - k, y0: y + 0.6, y1: h, style });
      if (h > 95 && Math.min(w, d) - 2 * k > 16) {
        const y2 = Math.round((h * range(0.82, 0.9)) / floorH) * floorH;
        const k2 = k + range(2.5, 4);
        tiers[1].y1 = y2 + 0.6;
        tiers.push({ x0: b.x0 + k2, z0: b.z0 + k2, x1: b.x1 - k2, z1: b.z1 - k2, y0: y2 + 0.6, y1: h + 4, style });
      }
    }
    // cornice / parapet cap on every main tier: a slightly wider band at the top (reads as a roof edge)
    for (const t of [...tiers]) {
      const o = t.style === STYLE.curtain ? 0.12 : 0.35;
      tiers.push({ x0: t.x0 - o, z0: t.z0 - o, x1: t.x1 + o, z1: t.z1 + o, y0: t.y1 - 0.55, y1: t.y1 + 0.08, style: STYLE.plain });
    }
    // rooftop plant / water tank boxes
    const top = tiers[tiers.length - 1]; // the top tier's cornice
    const units = Math.floor(range(0, 3));
    for (let u = 0; u < units; u++) {
      const sw = Math.min(range(2.5, 6), (top.x1 - top.x0) * 0.4);
      const sd = Math.min(range(2.5, 6), (top.z1 - top.z0) * 0.4);
      const cx = range(top.x0 + sw / 2 + 1, top.x1 - sw / 2 - 1);
      const cz = range(top.z0 + sd / 2 + 1, top.z1 - sd / 2 - 1);
      tiers.push({ x0: cx - sw / 2, x1: cx + sw / 2, z0: cz - sd / 2, z1: cz + sd / 2, y0: top.y1, y1: top.y1 + range(1.8, 3.2), style: STYLE.plain });
    }
    buildings.push({
      ...b, h: tiers.reduce((m, t) => Math.max(m, t.y1), 0), tiers, color, floorH, bay, seed: R(),
      shop: district > 0.3 && style !== STYLE.curtain && R() < 0.7,
    });
  };
  const districtOf = (x: number, z: number, ring: boolean) => (ring ? 1 : Math.min(1, Math.hypot(x, z) / cityR));
  const splitRow = (from: number, to: number) => {
    const out: number[] = [from];
    let p = from;
    while (to - p > 34) {
      p += range(16, 30);
      out.push(p);
    }
    out.push(to);
    return out;
  };
  for (const bl of blocks) {
    if (bl.kind !== 'build') continue;
    const sw = spec.sidewalk;
    const z: Rect = { x0: bl.x0 + sw, z0: bl.z0 + sw, x1: bl.x1 - sw, z1: bl.z1 - sw };
    if (bl.ring) {
      // one row facing the city (inner side only)
      const depth = Math.min(range(24, 36), (z.x1 - z.x0), (z.z1 - z.z0));
      const horiz = bl.x1 - bl.x0 > bl.z1 - bl.z0; // top / bottom strip
      if (horiz) {
        const inner = bl.z0 < 0 ? z.z1 - depth : z.z0; // strip south of the city faces north
        const xsRow = splitRow(z.x0, z.x1);
        for (let k = 0; k < xsRow.length - 1; k++) make({ x0: xsRow[k], x1: xsRow[k + 1], z0: inner, z1: inner + depth }, 1);
      } else {
        const inner = bl.x0 < 0 ? z.x1 - depth : z.x0;
        const zsRow = splitRow(z.z0, z.z1);
        for (let k = 0; k < zsRow.length - 1; k++) make({ x0: inner, x1: inner + depth, z0: zsRow[k], z1: zsRow[k + 1] }, 1);
      }
      continue;
    }
    const W = z.x1 - z.x0;
    const D = z.z1 - z.z0;
    const cx = (z.x0 + z.x1) / 2;
    const cz = (z.z0 + z.z1) / 2;
    const dist = districtOf(cx, cz, false);
    const dd = Math.min(range(20, 30), W / 2.6, D / 2.6);
    // corners
    make({ x0: z.x0, z0: z.z0, x1: z.x0 + dd, z1: z.z0 + dd }, dist);
    make({ x0: z.x1 - dd, z0: z.z0, x1: z.x1, z1: z.z0 + dd }, dist);
    make({ x0: z.x0, z0: z.z1 - dd, x1: z.x0 + dd, z1: z.z1 }, dist);
    make({ x0: z.x1 - dd, z0: z.z1 - dd, x1: z.x1, z1: z.z1 }, dist);
    // sides
    const xr = splitRow(z.x0 + dd, z.x1 - dd);
    for (let k = 0; k < xr.length - 1; k++) {
      make({ x0: xr[k], x1: xr[k + 1], z0: z.z0, z1: z.z0 + dd }, dist);
      make({ x0: xr[k], x1: xr[k + 1], z0: z.z1 - dd, z1: z.z1 }, dist);
    }
    const zr = splitRow(z.z0 + dd, z.z1 - dd);
    for (let k = 0; k < zr.length - 1; k++) {
      make({ x0: z.x0, x1: z.x0 + dd, z0: zr[k], z1: zr[k + 1] }, dist);
      make({ x0: z.x1 - dd, x1: z.x1, z0: zr[k], z1: zr[k + 1] }, dist);
    }
    // courtyard: a landmark tower downtown, otherwise a low podium so the block reads solid from above
    const c: Rect = { x0: z.x0 + dd + 3, z0: z.z0 + dd + 3, x1: z.x1 - dd - 3, z1: z.z1 - dd - 3 };
    if (c.x1 - c.x0 > 14 && c.z1 - c.z0 > 14) make(c, dist, dist < 0.38);
  }

  // ---------------------------------------------------------------- distant skyline (no collision, simple boxes)
  const skyline: Building[] = [];
  const sk = spec.skyline;
  for (let i = 0; i < sk.count; i++) {
    const a = R() * Math.PI * 2;
    const rr = Math.max(X1 + r, Z1 + r) + sk.inner + R() * (sk.outer - sk.inner);
    const x = Math.cos(a) * rr;
    const zc = Math.sin(a) * rr;
    const w = range(20, 45);
    const d = range(20, 45);
    const near = 1 - (rr - sk.inner) / sk.outer;
    const h = range(20, 60) + (R() < 0.25 ? range(40, 110) : 0) * (0.5 + near);
    const style = R() < 0.5 ? STYLE.curtain : R() < 0.5 ? STYLE.ribbon : STYLE.punched;
    const color = (style === STYLE.curtain ? pick(PALETTE.frame) : pick(PALETTE.concrete)) as [number, number, number];
    const floorH = 3.6;
    skyline.push({
      x0: x - w / 2, x1: x + w / 2, z0: zc - d / 2, z1: zc + d / 2, h, color, floorH, bay: style === STYLE.curtain ? 1.8 : 3.2,
      seed: R(), shop: false, tiers: [{ x0: x - w / 2, x1: x + w / 2, z0: zc - d / 2, z1: zc + d / 2, y0: 0, y1: h, style }],
    });
  }

  const world: WorldData = {
    name: spec.name,
    terrain: { margin: spec.ring + 8, cell: 1, hills: [], outerSize: 3200, flat: true },
    roads,
    grid: spec.grid,
    pads: [],
    blocks: blocks.map(({ x0, z0, x1, z1 }) => ({ x0, z0, x1, z1 })),
  };
  return { spec, world, blocks, buildings, skyline, segments, intersections, legs };
}

function norm(x: number, z: number) {
  const l = Math.hypot(x, z) || 1;
  return [x / l, z / l];
}

function isCorner(nodes: number[][], k: number) {
  const n = nodes.length;
  const P = nodes[k];
  const A = nodes[(k - 1 + n) % n];
  const C = nodes[(k + 1) % n];
  const din = norm(P[0] - A[0], P[1] - A[1]);
  const dout = norm(C[0] - P[0], C[1] - P[1]);
  return Math.abs(din[0] * dout[1] - din[1] * dout[0]) > 1e-6;
}
