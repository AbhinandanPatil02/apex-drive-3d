// Track geometry + ground/surface model shared by rendering, physics and Node tests (no DOM use here).
import * as THREE from 'three';

export type SurfaceId = 'asphalt' | 'grass';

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
  grass: { id: 'grass', grip: 0.62, rolling: 0.12, rough: 1 },
};

export interface RailSection {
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

/** Cheap deterministic value noise. */
function hash(ix: number, iz: number) {
  let h = (ix * 374761393 + iz * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function noise(x: number, z: number) {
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

export class TrackLayout {
  readonly curve: THREE.CatmullRomCurve3;
  readonly roadWidth = 13;
  readonly length: number;
  readonly samples: THREE.Vector3[] = [];
  readonly tangents: THREE.Vector3[] = [];
  readonly rails: RailSection[];
  readonly heightfield: HeightfieldSpec = { minX: -160, minZ: -360, sizeX: 600, sizeZ: 800, cell: 1 };
  private grid = new Map<string, number[]>();
  private readonly cellSize = 12;
  private readonly sampleStep = 1.0;

  constructor() {
    const pts = [
      [0, 0], [0, 180], [40, 260], [140, 300], [240, 260], [260, 170], [200, 110], [190, 40],
      [250, -30], [240, -140], [150, -200], [40, -180], [0, -100],
    ].map(([x, z]) => new THREE.Vector3(x, 0, z));
    this.curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
    this.length = this.curve.getLength();
    const n = Math.ceil(this.length / this.sampleStep);
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const p = this.curve.getPointAt(t);
      this.samples.push(p);
      this.tangents.push(this.curve.getTangentAt(t));
      const key = this.key(p.x, p.z);
      const list = this.grid.get(key);
      if (list) list.push(i);
      else this.grid.set(key, [i]);
    }
    // steel guardrails on the outside of the faster corners (left side = +1 relative to travel)
    this.rails = [
      { from: 0.085, to: 0.2, side: -1 },
      { from: 0.24, to: 0.36, side: -1 },
      { from: 0.43, to: 0.5, side: 1 },
      { from: 0.56, to: 0.7, side: -1 },
      { from: 0.74, to: 0.86, side: -1 },
    ];
  }

  private key(x: number, z: number) {
    return `${Math.floor(x / this.cellSize)},${Math.floor(z / this.cellSize)}`;
  }

  /** Nearest centreline sample within ~36 m (null if further away). */
  nearest(x: number, z: number): { index: number; dist: number; t: number } | null {
    const cx = Math.floor(x / this.cellSize);
    const cz = Math.floor(z / this.cellSize);
    let best = -1;
    let bestD = Infinity;
    for (let dx = -3; dx <= 3; dx++) {
      for (let dz = -3; dz <= 3; dz++) {
        const list = this.grid.get(`${cx + dx},${cz + dz}`);
        if (!list) continue;
        for (const i of list) {
          const p = this.samples[i];
          const d = (p.x - x) ** 2 + (p.z - z) ** 2;
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        }
      }
    }
    if (best < 0) return null;
    return { index: best, dist: Math.sqrt(bestD), t: best / this.samples.length };
  }

  /** Distance from the road centreline (large if far away). */
  roadDistance(x: number, z: number) {
    return this.nearest(x, z)?.dist ?? 1e3;
  }

  surfaceAt(x: number, z: number): Surface {
    return this.roadDistance(x, z) <= this.roadWidth / 2 + 0.6 ? SURFACES.asphalt : SURFACES.grass;
  }

  /** Ground height: flat road + shoulder, uneven grass (bumps up to ~9 cm, 2-6 m wavelengths). */
  heightAt(x: number, z: number) {
    const d = this.roadDistance(x, z);
    const blend = Math.min(1, Math.max(0, (d - (this.roadWidth / 2 + 1.0)) / 2.5));
    if (blend === 0) return 0;
    const bumps = 0.075 * noise(x / 5.5, z / 5.5) + 0.04 * noise(x / 2.3 + 17, z / 2.3 - 9) + 0.015 * noise(x / 1.1, z / 1.1);
    return bumps * blend;
  }

  /** Heights for Rapier (column-major: rows along Z, columns along X). */
  buildHeights() {
    const hf = this.heightfield;
    const nrows = Math.round(hf.sizeZ / hf.cell);
    const ncols = Math.round(hf.sizeX / hf.cell);
    const heights = new Float32Array((nrows + 1) * (ncols + 1));
    for (let c = 0; c <= ncols; c++) {
      const x = hf.minX + c * hf.cell;
      for (let r = 0; r <= nrows; r++) {
        const z = hf.minZ + r * hf.cell;
        heights[r + c * (nrows + 1)] = this.heightAt(x, z);
      }
    }
    return { nrows, ncols, heights };
  }

  /** Polyline for a guardrail: offset from centreline, sampled every `step` metres. */
  railPath(rail: RailSection, offset: number, step = 2): THREE.Vector3[] {
    const out: THREE.Vector3[] = [];
    const n = Math.max(2, Math.ceil(((rail.to - rail.from) * this.length) / step));
    for (let i = 0; i <= n; i++) {
      const t = rail.from + ((rail.to - rail.from) * i) / n;
      const p = this.curve.getPointAt(t % 1);
      const tan = this.curve.getTangentAt(t % 1);
      const left = new THREE.Vector3(tan.z, 0, -tan.x).normalize();
      out.push(p.addScaledVector(left, rail.side * offset));
    }
    return out;
  }

  /** Point on the road centreline nearest to (x, z), with its travel heading. */
  resetPose(x: number, z: number) {
    const n = this.nearest(x, z);
    const i = n ? n.index : 0;
    const p = this.samples[i];
    const t = this.tangents[i];
    return { pos: new THREE.Vector3(p.x, 0.6, p.z), yaw: Math.atan2(t.x, t.z) };
  }
}
