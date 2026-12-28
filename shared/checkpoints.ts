// Checkpoint gates + lap tracking. Plain TypeScript with no three.js, so the multiplayer server (M7) can run
// the same validation as the client.

/** A vertical gate across the road: centre (x, z), unit travel direction (dx, dz), half width in metres. */
export interface Gate {
  x: number;
  z: number;
  dx: number;
  dz: number;
  half: number;
}

/**
 * Did the segment a -> b pass through the gate? +1 = crossed in the travel direction, -1 = crossed backwards,
 * 0 = no crossing (or crossed beside the gate).
 */
export function crossGate(g: Gate, ax: number, az: number, bx: number, bz: number): -1 | 0 | 1 {
  const sa = (ax - g.x) * g.dx + (az - g.z) * g.dz;
  const sb = (bx - g.x) * g.dx + (bz - g.z) * g.dz;
  const fwd = sa < 0 && sb >= 0;
  const back = sa >= 0 && sb < 0;
  if (!fwd && !back) return 0;
  const t = sa / (sa - sb);
  const px = ax + (bx - ax) * t - g.x;
  const pz = az + (bz - az) * t - g.z;
  const lateral = Math.abs(px * -g.dz + pz * g.dx);
  if (lateral > g.half) return 0;
  return fwd ? 1 : -1;
}

export type LapEvent =
  | { type: 'start' } // crossed the start/finish line for the first time: lap 1 timing begins
  | { type: 'checkpoint'; index: number; splitMs: number }
  | { type: 'lap'; lap: number; lapMs: number; best: boolean }
  | { type: 'missed'; expected: number } // crossed the line without passing every checkpoint: lap not counted
  | { type: 'wrongWay'; index: number };

export interface LapOptions {
  /** laps faster than this are rejected as cheats/glitches */
  minLapMs: number;
}

/**
 * Tracks progress through gates[0..n-1] in order; gates[0] is the start/finish line.
 * Feed it the car's movement each step (previous and current position).
 */
export class LapTracker {
  /** completed, valid laps */
  lap = 0;
  /** index of the gate expected next; 0 = waiting for the start/finish line */
  next = 0;
  started = false;
  lapStartMs = 0;
  lastLapMs = 0;
  bestLapMs = 0;

  readonly gates: Gate[];
  readonly opts: LapOptions;

  // (no parameter properties: this file must also run under Node's type stripping)
  constructor(gates: Gate[], opts: LapOptions = { minLapMs: 20_000 }) {
    this.gates = gates;
    this.opts = opts;
  }

  /** current lap time (0 before the first crossing of the line) */
  current(nowMs: number) {
    return this.started ? nowMs - this.lapStartMs : 0;
  }

  update(ax: number, az: number, bx: number, bz: number, nowMs: number): LapEvent[] {
    const ev: LapEvent[] = [];
    for (let i = 0; i < this.gates.length; i++) {
      const c = crossGate(this.gates[i], ax, az, bx, bz);
      if (c < 0) {
        ev.push({ type: 'wrongWay', index: i });
        continue;
      }
      if (c === 0) continue;
      if (i === 0) {
        if (!this.started) {
          this.started = true;
          this.lapStartMs = nowMs;
          this.next = 1;
          ev.push({ type: 'start' });
        } else if (this.next === this.gates.length) {
          const lapMs = nowMs - this.lapStartMs;
          if (lapMs >= this.opts.minLapMs) {
            this.lap++;
            this.lastLapMs = lapMs;
            const best = !this.bestLapMs || lapMs < this.bestLapMs;
            if (best) this.bestLapMs = lapMs;
            ev.push({ type: 'lap', lap: this.lap, lapMs, best });
          } else {
            ev.push({ type: 'missed', expected: this.next });
          }
          this.lapStartMs = nowMs;
          this.next = 1;
        } else {
          // cut the track or skipped part of it: start a fresh attempt
          ev.push({ type: 'missed', expected: this.next });
          this.lapStartMs = nowMs;
          this.next = 1;
        }
      } else if (this.started && i === this.next) {
        this.next++;
        ev.push({ type: 'checkpoint', index: i, splitMs: nowMs - this.lapStartMs });
      }
    }
    return ev;
  }

  reset() {
    this.lap = 0;
    this.next = 0;
    this.started = false;
    this.lapStartMs = this.lastLapMs = this.bestLapMs = 0;
  }
}

/** m:ss.mmm */
export function formatLap(ms: number) {
  ms = Math.max(0, Math.round(ms));
  const m = Math.floor(ms / 60000);
  const s = (ms % 60000) / 1000;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}
