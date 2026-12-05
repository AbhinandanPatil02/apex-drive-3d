import * as THREE from 'three';
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import { CARS, SPORTS, type CarConfig } from '../config/cars.ts';
import { CarModel } from '../vehicles/CarModel.ts';
import { paintFromColor } from '../ui/CarSelect.ts';
import {
  LIGHT_HEAD, LIGHT_HIGH, LIGHT_BRAKE, LIGHT_REVERSE, LIGHT_IND_L, LIGHT_IND_R, LIGHT_BOOST,
  type CarState, type PlayerInfo,
} from '../../shared/protocol.ts';

/** render other players this far in the past, so there is (almost) always a snapshot on each side */
export const INTERP_DELAY_MS = 100;
/** if packets are late, keep extrapolating along the last velocity for at most this long */
const MAX_EXTRAPOLATE_MS = 250;
const BUFFER = 30;

interface Snap {
  t: number; // server-clock time of the sample
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  vel: THREE.Vector3;
  steer: number;
  spin: number;
  lights: number;
}

interface Remote {
  info: PlayerInfo;
  cfg: CarConfig;
  model?: CarModel;
  loading: boolean;
  snaps: Snap[];
  body: RAPIER_NS.RigidBody;
  tag: THREE.Sprite;
  tagText: string;
  spin: number;
  seen: boolean;
}

/**
 * Other players' cars: snapshot interpolation of their streamed state, wheels / steering / lights,
 * a name tag, and a kinematic collider so you can bump into them.
 */
export class RemoteCars {
  readonly group = new THREE.Group();
  private cars = new Map<string, Remote>();
  private tmpQ = new THREE.Quaternion();
  private tmpV = new THREE.Vector3();

  constructor(private R: typeof RAPIER_NS, private world: RAPIER_NS.World, private you: string) {
    this.group.name = 'RemoteCars';
  }

  /** Add / update / remove cars to match the room's player list. */
  sync(players: PlayerInfo[]) {
    const ids = new Set<string>();
    for (const p of players) {
      if (p.id === this.you) continue;
      ids.add(p.id);
      const r = this.cars.get(p.id);
      if (!r) this.add(p);
      else {
        const carChanged = r.info.car !== p.car || r.info.paint !== p.paint;
        r.info = p;
        if (carChanged) {
          this.remove(p.id);
          this.add(p);
        } else this.updateTag(r);
      }
    }
    for (const id of [...this.cars.keys()]) if (!ids.has(id)) this.remove(id);
  }

  private add(p: PlayerInfo) {
    const cfg = structuredClone(CARS[p.car] ?? SPORTS);
    if (p.paint !== null) cfg.paint = paintFromColor(p.paint);
    const body = this.world.createRigidBody(this.R.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -500, 0));
    for (const c of cfg.colliders) {
      this.world.createCollider(
        this.R.ColliderDesc.cuboid(...c.half).setTranslation(...c.offset).setFriction(0.4).setRestitution(0.1),
        body,
      );
    }
    const tag = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, depthTest: true }));
    tag.renderOrder = 5;
    tag.visible = false;
    this.group.add(tag);
    const r: Remote = { info: p, cfg, loading: true, snaps: [], body, tag, tagText: '', spin: 0, seen: false };
    this.cars.set(p.id, r);
    this.updateTag(r);
    // remote cars use the lighter LOD1 model
    void CarModel.create(cfg.modelLod1 ?? cfg.model, cfg.paint).then((m) => {
      if (this.cars.get(p.id) !== r) return;
      r.model = m;
      r.loading = false;
      m.root.name = `Remote_${p.id}`;
      m.root.visible = false;
      this.group.add(m.root);
    });
  }

  private remove(id: string) {
    const r = this.cars.get(id);
    if (!r) return;
    this.cars.delete(id);
    if (r.model) this.group.remove(r.model.root);
    this.group.remove(r.tag);
    r.tag.material.map?.dispose();
    r.tag.material.dispose();
    this.world.removeRigidBody(r.body);
  }

  private updateTag(r: Remote) {
    const text = r.info.connected ? r.info.name : `${r.info.name} (reconnecting…)`;
    if (text === r.tagText) return;
    r.tagText = text;
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 96;
    const g = c.getContext('2d')!;
    g.font = '600 44px system-ui, sans-serif';
    const w = Math.min(500, g.measureText(text).width + 44);
    g.fillStyle = 'rgba(10,12,16,0.62)';
    g.beginPath();
    g.roundRect((512 - w) / 2, 14, w, 68, 34);
    g.fill();
    g.fillStyle = r.info.connected ? '#eef1f5' : '#e3b341';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 256, 49);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    r.tag.material.map?.dispose();
    r.tag.material.map = tex;
    r.tag.material.needsUpdate = true;
    r.tag.scale.set(2.6, 0.49, 1);
  }

  /** A state packet from player `id` (s[0] is the sender's server-clock time). */
  push(id: string, s: CarState) {
    const r = this.cars.get(id);
    if (!r) return;
    const snap: Snap = {
      t: s[0],
      pos: new THREE.Vector3(s[1], s[2], s[3]),
      quat: new THREE.Quaternion(s[4], s[5], s[6], s[7]).normalize(),
      vel: new THREE.Vector3(s[8], s[9], s[10]),
      steer: s[11],
      spin: s[12],
      lights: s[13],
    };
    // keep the buffer time-ordered (packets can arrive out of order)
    let i = r.snaps.length;
    while (i > 0 && r.snaps[i - 1].t > snap.t) i--;
    if (i > 0 && r.snaps[i - 1].t === snap.t) return;
    r.snaps.splice(i, 0, snap);
    if (r.snaps.length > BUFFER) r.snaps.shift();
  }

  /** Place every remote car at server time `now - delay`; blinkOn = shared indicator phase. */
  update(serverNow: number, blinkOn: boolean) {
    const rt = serverNow - INTERP_DELAY_MS;
    for (const r of this.cars.values()) {
      const m = r.model;
      const snaps = r.snaps;
      if (!m || !snaps.length) {
        if (m) m.root.visible = false;
        r.tag.visible = false;
        continue;
      }
      let pos: THREE.Vector3, quat: THREE.Quaternion, cur: Snap;
      let k = snaps.length - 1;
      while (k > 0 && snaps[k].t > rt) k--;
      const a = snaps[k];
      const b = snaps[k + 1];
      if (b && a.t <= rt) {
        // interpolate between the two snapshots around the render time
        const f = (rt - a.t) / Math.max(1, b.t - a.t);
        pos = this.tmpV.lerpVectors(a.pos, b.pos, f);
        quat = this.tmpQ.slerpQuaternions(a.quat, b.quat, f);
        cur = f < 0.5 ? a : b;
      } else {
        // late or first packets: extrapolate briefly along the last velocity, then hold
        cur = snaps[snaps.length - 1];
        const dt = Math.min(MAX_EXTRAPOLATE_MS, Math.max(0, rt - cur.t)) / 1000;
        pos = this.tmpV.copy(cur.pos).addScaledVector(cur.vel, dt);
        quat = this.tmpQ.copy(cur.quat);
        if (rt < snaps[0].t) {
          pos.copy(snaps[0].pos);
          quat.copy(snaps[0].quat);
        }
      }
      m.root.visible = true;
      m.root.position.copy(pos);
      m.root.quaternion.copy(quat);
      r.body.setNextKinematicTranslation(pos);
      r.body.setNextKinematicRotation(quat);
      for (let i = 0; i < 4; i++) m.setWheel(i, m.wheelRest[i].y, cur.steer, cur.spin);
      m.setSteeringWheel(cur.steer / 0.6);
      const L = cur.lights;
      m.setLights({
        head: L & LIGHT_HIGH ? 2 : L & LIGHT_HEAD ? 1 : 0,
        tail: !!(L & LIGHT_HEAD),
        brake: !!(L & LIGHT_BRAKE),
        reverse: !!(L & LIGHT_REVERSE),
        indL: blinkOn && !!(L & LIGHT_IND_L),
        indR: blinkOn && !!(L & LIGHT_IND_R),
      });
      m.setBoost(!!(L & LIGHT_BOOST), 1 / 60);
      r.tag.visible = true;
      r.tag.position.set(pos.x, pos.y + 2.1, pos.z);
    }
  }

  /** for tests / HUD: remote car world positions */
  positions(): Record<string, [number, number, number]> {
    const out: Record<string, [number, number, number]> = {};
    for (const [id, r] of this.cars) {
      if (r.model?.root.visible) out[id] = r.model.root.position.toArray() as [number, number, number];
    }
    return out;
  }

  /** for the minimap: other cars' x/z */
  mapDots(): { x: number; z: number }[] {
    const out: { x: number; z: number }[] = [];
    for (const r of this.cars.values()) if (r.model?.root.visible) out.push({ x: r.model.root.position.x, z: r.model.root.position.z });
    return out;
  }

  dispose() {
    for (const id of [...this.cars.keys()]) this.remove(id);
  }
}
