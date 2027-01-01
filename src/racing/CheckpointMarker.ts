import * as THREE from 'three';
import type { TrackLayout } from '../game/trackLayout.ts';
import type { Gate } from '../../shared/checkpoints.ts';
import { markerTexture, markerWidth } from './markerGraphics.ts';

const AQUA = '#37ffdc';
const GOLD = '#ffca43';

// Slender luminous pillars with a translucent race pennant, mirrored across
// the road. Light spill lives in the texture, including on low graphics.
function gateEdge(color: string) {
  return markerTexture(256, 768, ctx => {
    const glow = ctx.createLinearGradient(0, 0, 256, 0);
    glow.addColorStop(0, color + '00');
    glow.addColorStop(.45, color + '38');
    glow.addColorStop(.56, color + 'a0');
    glow.addColorStop(.73, color + '20');
    glow.addColorStop(1, color + '00');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 64, 256, 704);
    ctx.beginPath();
    ctx.moveTo(52, 28);
    ctx.lineTo(140, 64);
    ctx.lineTo(140, 768);
    ctx.lineTo(70, 768);
    ctx.closePath();
    const fabric = ctx.createLinearGradient(0, 28, 0, 768);
    fabric.addColorStop(0, color);
    fabric.addColorStop(.36, color + 'c0');
    fabric.addColorStop(.93, color + '25');
    fabric.addColorStop(1, color + 'aa');
    ctx.fillStyle = fabric;
    ctx.fill();
    ctx.fillStyle = '#061724b0';
    for (let row = 0; row < 6; row++) {
      for (let col = 0; col < 4; col++) {
        if ((row + col) % 2) ctx.fillRect(55 + col * 21, 80 + row * 21, 21, 21);
      }
    }
    ctx.shadowColor = color;
    ctx.shadowBlur = 30;
    ctx.fillStyle = color;
    ctx.fillRect(133, 60, 22, 708);
    ctx.fillStyle = '#f8ffff';
    ctx.fillRect(138, 60, 10, 708);
  });
}

const pointerWorld = new THREE.Vector3();

/** Virtual gate. LapTracker and the server still handle the crossing. */
export class CheckpointMarker extends THREE.Group {
  private current?: Gate;
  private lastLabel = '';
  private edges = new THREE.Group();
  private aqua = gateEdge(AQUA);
  private gold = gateEdge(GOLD);
  private edge = new THREE.MeshBasicMaterial({
    map: this.aqua, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
  });
  private label = markerTexture(512, 224, () => {});
  private pointer = new THREE.Mesh(new THREE.PlaneGeometry(1, 224 / 512), new THREE.MeshBasicMaterial({
    map: this.label, transparent: true, depthWrite: false, toneMapped: false, fog: false,
  }));

  constructor(halfWidth: number) {
    super();
    this.name = 'NextCheckpoint';
    this.pointer.name = 'CheckpointLabel';
    this.visible = false;
    this.add(this.edges, this.pointer);
    const geometry = new THREE.PlaneGeometry(2.05, 6.15);
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(geometry, this.edge);
      post.position.set(side * (halfWidth + .47), 2.97, 0);
      post.scale.x = -side;
      this.edges.add(post);
    }
  }

  private drawLabel(title: string, metres: number, color: string) {
    const key = title + metres;
    if (key === this.lastLabel) return;
    this.lastLabel = key;
    const ctx = (this.label.image as HTMLCanvasElement).getContext('2d')!;
    ctx.clearRect(0, 0, 512, 224);
    ctx.save();
    ctx.textAlign = 'center';
    ctx.shadowBlur = 7;
    ctx.shadowOffsetY = 4;
    ctx.shadowColor = '#030c19';
    ctx.fillStyle = '#fff';
    ctx.font = 'italic 900 102px Arial, sans-serif';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 12;
    ctx.strokeStyle = '#0a1929';
    ctx.strokeText(metres + ' M', 256, 100, 425);
    ctx.shadowColor = 'transparent';
    ctx.fillText(metres + ' M', 256, 100, 425);
    ctx.font = 'italic 800 51px Arial, sans-serif';
    ctx.letterSpacing = '4px';
    const width = ctx.measureText(title).width + 50;
    ctx.translate(256, 146);
    ctx.transform(1, 0, -.2, 1, 0, 0);
    ctx.fillStyle = '#061221ee';
    ctx.fillRect(-width / 2, -33, width, 65);
    ctx.fillStyle = color;
    ctx.fillRect(-width / 2, -33, 11, 65);
    ctx.fillRect(width / 2 - 11, -33, 11, 65);
    ctx.transform(1, 0, .2, 1, 0, 0);
    ctx.fillStyle = '#fff';
    ctx.fillText(title, 0, 17);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(-25, 43);
    ctx.lineTo(25, 43);
    ctx.lineTo(0, 66);
    ctx.fill();
    ctx.restore();
    this.label.needsUpdate = true;
  }

  update(layout: TrackLayout, gate: Gate | undefined, title: 'START' | 'CHECKPOINT' | 'FINISH', car: THREE.Vector3, camera: THREE.PerspectiveCamera) {
    this.visible = !!gate;
    if (!gate) return;
    const line = title !== 'CHECKPOINT';
    if (gate !== this.current) {
      this.current = gate;
      this.position.set(gate.x, layout.heightAt(gate.x, gate.z), gate.z);
      this.edges.rotation.y = Math.atan2(gate.dx, gate.dz);
      this.edge.map = line ? this.gold : this.aqua;
    }
    const distance = Math.hypot(car.x - gate.x, car.z - gate.z);
    this.pointer.position.y = (line ? 3.2 : 4.15) + Math.min(distance * .078, 14);
    this.pointer.quaternion.copy(camera.quaternion);
    const world = this.pointer.getWorldPosition(pointerWorld);
    const size = markerWidth(camera, world, distance, .192, .29);
    this.pointer.visible = size > 0 && distance > 3;
    if (!this.pointer.visible) return;
    this.pointer.scale.setScalar(size);
    this.pointer.material.opacity = THREE.MathUtils.smoothstep(distance, 3, 8);
    this.drawLabel(title, Math.round(distance), line ? GOLD : AQUA);
  }
}
