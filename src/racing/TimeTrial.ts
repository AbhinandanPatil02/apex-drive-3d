import * as THREE from 'three';
import type { LapEvent, LapTracker } from '../../shared/checkpoints.ts';
import type { TrackLayout } from '../game/trackLayout.ts';
import { CheckpointMarker } from './CheckpointMarker.ts';

// Milliseconds, centimetres and quaternion components scaled by 10000.
type Pose = [number, number, number, number, number, number, number, number];
interface RecordLap {
  time: number;
  splits: number[];
  poses: Pose[];
}

const MAX_POSES = 6000;

export interface SectorResult {
  index: number;
  time: number;
  delta: number | null;
}

function load(key: string, checkpoints: number): RecordLap | undefined {
  try {
    const r: RecordLap = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (!r || !Number.isFinite(r.time) || r.time < 20000 ||
        !Array.isArray(r.splits) || r.splits.length !== checkpoints ||
        !r.splits.every((ms, i) => Number.isFinite(ms) && ms > (r.splits[i - 1] ?? 0) && ms < r.time) ||
        !Array.isArray(r.poses) || r.poses.length < 2 || r.poses.length > MAX_POSES ||
        !r.poses.every((p, i) => Array.isArray(p) && p.length === 8 && p.every(Number.isSafeInteger) &&
          p[0] > (r.poses[i - 1]?.[0] ?? -1) && p[0] <= Math.round(r.time))) return;
    return r;
  } catch {
    return;
  }
}

/** Visual replay only. No extra physics body, lights or shadow passes. */
export class TimeTrial {
  readonly group = new THREE.Group();
  private ghost: THREE.Group;
  private tint = new THREE.MeshBasicMaterial({
    color: 0x66deff, transparent: true, depthWrite: false, toneMapped: false,
  });
  private gate: CheckpointMarker;
  private best?: RecordLap;
  private poses: Pose[] = [];
  private splits: number[] = [];
  private cursor = 0;
  private target = new THREE.Vector3();
  private rotation = new THREE.Quaternion();
  private key: string;
  private layout: TrackLayout;
  private laps: LapTracker;
  delta: number | null = null;
  sector: SectorResult | null = null;
  saved = true;

  constructor(key: string, layout: TrackLayout, laps: LapTracker, model: THREE.Group) {
    this.key = 'apex-drive-3d.trial.v1.' + key;
    this.layout = layout;
    this.laps = laps;
    this.best = load(this.key, laps.gates.length - 1);
    this.ghost = model.clone();
    this.ghost.name = 'PersonalBest';
    this.ghost.traverse(o => {
      if (o instanceof THREE.Mesh) {
        o.material = this.tint;
        o.castShadow = o.receiveShadow = false;
      }
    });
    this.ghost.visible = false;
    this.gate = new CheckpointMarker(layout.roads[0].half);
    this.group.add(this.ghost, this.gate);
  }

  get bestMs() { return this.best?.time ?? 0; }

  reset() {
    this.cursor = 0;
    this.poses = [];
    this.splits = [];
    this.delta = null;
    this.sector = null;
    this.ghost.visible = false;
  }

  // Compare just the section since the previous gate, even on the finish straight.
  private sectorResult(elapsed: number, reference: number | undefined): SectorResult {
    const n = this.splits.length;
    const time = elapsed - (this.splits[n - 1] ?? 0);
    const previous = this.best?.splits[n - 1] ?? 0;
    return { index: n + 1, time, delta: reference === undefined ? null : time - (reference - previous) };
  }

  event(e: LapEvent) {
    if (e.type === 'checkpoint') {
      this.sector = this.sectorResult(e.splitMs, this.best?.splits[e.index - 1]);
      this.splits.push(e.splitMs);
      this.delta = this.best ? e.splitMs - this.best.splits[e.index - 1] : null;
    } else if (e.type === 'lap') {
      const sector = this.sectorResult(e.lapMs, this.best?.time);
      const delta = this.best ? e.lapMs - this.best.time : null;
      const improved = delta === null || delta < 0;
      if (improved) {
        this.best = { time: e.lapMs, splits: this.splits, poses: this.poses };
        try {
          localStorage.setItem(this.key, JSON.stringify(this.best));
          this.saved = true;
        } catch {
          this.saved = false;
        }
      }
      this.reset();
      this.delta = delta;
      this.sector = sector;
      return improved;
    } else if (e.type === 'missed' || e.type === 'start') this.reset();
  }

  update(ms: number, pos: THREE.Vector3, q: THREE.Quaternion) {
    const index = this.laps.next % this.laps.gates.length;
    this.gate.pointTo(this.layout, this.laps.gates[index], index === 0);
    this.gate.faceDriver(pos);
    if (!this.laps.started) return;

    // Bound memory even if the player parks. Sample long laps more sparsely.
    const t = Math.round(ms);
    if (this.poses.length === MAX_POSES) this.poses = this.poses.filter((_, i) => i % 2 === 0);
    const interval = Math.max(100, t / (MAX_POSES / 2));
    if (!this.poses.length || t - this.poses.at(-1)![0] >= interval) {
      this.poses.push([t, Math.round(pos.x * 100), Math.round(pos.y * 100), Math.round(pos.z * 100),
        Math.round(q.x * 10000), Math.round(q.y * 10000), Math.round(q.z * 10000), Math.round(q.w * 10000)]);
    }

    const samples = this.best?.poses;
    if (!samples || samples.length < 2) return;
    while (this.cursor + 1 < samples.length && samples[this.cursor + 1][0] <= ms) this.cursor++;
    const a = samples[this.cursor], b = samples[this.cursor + 1];
    this.ghost.visible = false;
    if (!b || b[0] - a[0] > Math.max(500, this.bestMs / 1000)) return;
    const f = (ms - a[0]) / (b[0] - a[0]);
    this.target.set(b[1], b[2], b[3]);
    this.ghost.position.set(a[1], a[2], a[3]).lerp(this.target, f).multiplyScalar(.01);
    this.rotation.set(b[4], b[5], b[6], b[7]).normalize();
    this.ghost.quaternion.set(a[4], a[5], a[6], a[7]).normalize().slerp(this.rotation, f);
    const distance = this.ghost.position.distanceTo(pos);
    this.tint.opacity = .32 * THREE.MathUtils.smoothstep(distance, 2, 7);
    this.ghost.visible = distance > 2 && distance < 250;
  }
}
