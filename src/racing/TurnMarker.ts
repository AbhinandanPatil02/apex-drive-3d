import * as THREE from 'three';
import type { Road, TrackLayout } from '../game/trackLayout.ts';
import { markerTexture } from './markerGraphics.ts';

interface Bend {
  start: number;
  end: number;
  left: boolean;
}

// Road samples are about a metre apart. Average over a car's approach to
// ignore small spline wiggles and group consecutive arcs of a sweeping bend.
function bends(road: Road) {
  const n = road.samples.length;
  const heading = (i: number) => road.heading(road.closed ? (i + n) % n : THREE.MathUtils.clamp(i, 0, n - 1));
  const runs: Bend[] = [];
  for (let i = 0; i < n; i++) {
    const d = heading(i + 14) - heading(i - 14);
    const turn = Math.atan2(Math.sin(d), Math.cos(d));
    if (Math.abs(turn) < .22) continue;
    const prev = runs.at(-1);
    if (prev && prev.left === (turn > 0) && i - prev.end < 26) prev.end = i;
    else runs.push({ start: i, end: i, left: turn > 0 });
  }
  return runs.filter(b => b.end - b.start >= 10);
}

// One cool outer blade and a warm, inset blade. Bake the halos into the
// alpha texture so the light reads equally well on phones without bloom.
function turnTexture() {
  return markerTexture(384, 512, ctx => {
    function blade(x: number, reach: number, rise: number, stroke: number, core: string, halo: string) {
      ctx.beginPath();
      ctx.moveTo(x, 256 - rise);
      ctx.lineTo(x + reach, 256);
      ctx.lineTo(x, 256 + rise);
      ctx.lineJoin = 'miter';
      // A translucent keyline holds the glow against sand and bright sky.
      ctx.shadowColor = '#0a2439';
      ctx.shadowBlur = 16;
      ctx.strokeStyle = '#072c4866';
      ctx.lineWidth = stroke + 14;
      ctx.stroke();
      ctx.shadowColor = halo;
      ctx.strokeStyle = halo;
      ctx.lineWidth = stroke + 6;
      ctx.shadowBlur = 48;
      ctx.stroke();
      ctx.shadowBlur = 21;
      ctx.lineWidth = stroke;
      ctx.strokeStyle = core;
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.lineWidth = stroke * .5;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }
    blade(122, 148, 176, 39, '#c1f5ff', '#47cfff');
    blade(79, 79, 91, 31, '#fff1b0', '#ffaf43');
  });
}

/** The chevrons are anchored to the outside edge in metres, like the rails.
 * Only the next bend is lit, including when driving a road in reverse. */
export class TurnMarker extends THREE.InstancedMesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
  private readonly turns: Bend[][];
  private readonly layout: TrackLayout;
  private active?: Bend;
  private direction = 0;

  constructor(layout: TrackLayout) {
    const turns = layout.roads.map(bends);
    // The outer arcs on the current circuits are less than 3 m per sample.
    const capacity = Math.max(1, ...turns.flat().map(b => b.end - b.start + 1));
    super(new THREE.PlaneGeometry(2.28, 3.04), new THREE.MeshBasicMaterial({
      map: turnTexture(), transparent: true, depthWrite: false, toneMapped: false, fog: false,
    }), capacity);
    this.name = 'TurnChevrons';
    this.visible = false;
    this.layout = layout;
    this.turns = turns;
  }

  private place(road: Road, bend: Bend, direction: number) {
    const side = bend.left ? 1 : -1;
    const left = side === direction;
    const marker = new THREE.Object3D();
    const edge = (i: number) => road.samples[i].clone().addScaledVector(road.left(i), -side * (road.half + 1.55));
    let last = edge(bend.start);
    let remaining = 0;
    this.count = 0;
    for (let i = bend.start + 1; i <= bend.end; i++) {
      const point = edge(i);
      const length = point.distanceTo(last);
      // Space the signs along the outside arc, which is longer than the
      // centreline. Interpolate so the gaps stay uniform on tight corners.
      while (remaining < length) {
        marker.position.lerpVectors(last, point, remaining / length);
        marker.position.y += 2.11;
        const yaw = road.heading(i) + side * Math.PI / 2 + side * direction * .38;
        marker.rotation.set(0, yaw, left ? Math.PI : 0, 'YXZ');
        marker.updateMatrix();
        this.setMatrixAt(this.count++, marker.matrix);
        remaining += 3;
      }
      remaining -= length;
      last = point;
    }
    this.instanceMatrix.needsUpdate = true;
    this.computeBoundingSphere();
    this.active = bend;
    this.direction = direction;
  }

  update(car: THREE.Vector3, forward: THREE.Vector3) {
    this.visible = false;
    const near = this.layout.nearest(car.x, car.z, this.layout.data.blocks ? 0 : undefined);
    if (!near) return;
    const road = this.layout.roads[near.road];
    if (near.dist > road.half + 6) return;
    const alignment = forward.dot(road.tangents[near.index]);
    if (Math.abs(alignment) < .35) return;
    const direction = Math.sign(alignment);
    let next: Bend | undefined;
    let closest = 165;
    for (const bend of this.turns[near.road]) {
      const entrance = direction > 0 ? bend.start : bend.end;
      const exit = direction > 0 ? bend.end : bend.start;
      let ahead = direction * (entrance - near.index);
      if (direction * (exit - near.index) < 0) {
        if (!road.closed) continue;
        ahead += road.samples.length;
      }
      if (ahead < closest) {
        closest = ahead;
        next = bend;
      }
    }
    if (!next) return;
    if (this.active !== next || this.direction !== direction) this.place(road, next, direction);
    this.material.opacity = 1 - THREE.MathUtils.smoothstep(closest, 125, 165);
    this.visible = true;
  }
}
