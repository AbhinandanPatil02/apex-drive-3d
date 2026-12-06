import * as THREE from 'three';
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loadPbrSet } from '../assets/textures.ts';
import { getCityPlan } from '../config/tracks.ts';
import { CITY_CURB, TrackLayout } from './trackLayout.ts';
import { buildTrackPhysics } from './TrackPhysics.ts';
import { cityColliders, cityScenery } from './cityScenery.ts';
import { buildingGeometry, facadeMaterial } from './cityBuildings.ts';
import { buildLampPools } from './lampPools.ts';
import { SceneryView } from './SceneryView.ts';
import type { Placement } from './scenery.ts';
import type { Building, CityPlan } from './cityGen.ts';

type Rapier = typeof RAPIER_NS;

const WHITE = new THREE.Color(0.9, 0.9, 0.87);
const YELLOW = new THREE.Color(0.95, 0.72, 0.12);

/**
 * Meridian City: a street-grid downtown generated from src/config/city.json (see cityGen.ts). Streets are one
 * asphalt plane; blocks are raised sidewalks (10 cm curbs) carrying procedural buildings with shader-drawn
 * windows. Same interface as TestTrack so Game.ts can load either.
 */
export class CityTrack {
  readonly group = new THREE.Group();
  readonly plan: CityPlan;
  readonly layout: TrackLayout;
  readonly spawn = { pos: new THREE.Vector3(), yaw: 0 };
  readonly scenery: Placement[];
  readonly ready: Promise<void>;
  view?: SceneryView;
  private facade = facadeMaterial();
  private pools?: THREE.Mesh;
  private low = false;
  private night = false;
  private blinkT = 0;
  private beaconMat = new THREE.MeshBasicMaterial({ name: 'MAT_Beacon', color: 0xff2a1a });
  private shopGlow?: THREE.Mesh;

  constructor(R: Rapier, world: RAPIER_NS.World, anisotropy: number) {
    this.group.name = 'City';
    this.plan = getCityPlan();
    this.layout = new TrackLayout(this.plan.world);
    this.scenery = cityScenery(this.plan);
    buildTrackPhysics(R, world, this.layout, this.scenery, cityColliders(this.plan));
    this.buildGround(anisotropy);
    this.buildBlocks(anisotropy);
    this.buildMarkings();
    this.buildGridAndStart();
    this.buildBuildings();
    this.buildBeacons();
    this.shopGlow = this.buildShopGlow();
    const slot = this.layout.gridSlots()[0];
    this.spawn.pos.copy(slot.pos);
    this.spawn.yaw = slot.yaw;
    this.ready = SceneryView.create(this.scenery).then((v) => {
      this.view = v;
      v.low = this.low;
      this.group.add(v.group);
    });
  }

  update(dt: number, camPos: THREE.Vector3) {
    this.view?.update(dt, camPos);
    // aviation beacons: short red flash every 1.5 s (brighter at night)
    this.blinkT = (this.blinkT + dt) % 1.5;
    const k = this.blinkT < 0.28 ? (this.night ? 7 : 3) : this.night ? 0.25 : 0.08;
    this.beaconMat.color.setRGB(1 * k, 0.16 * k, 0.1 * k);
  }

  setLowDetail(low: boolean) {
    if (low === this.low) return;
    this.low = low;
    if (this.view) {
      this.view.low = low;
      this.view.update(0, new THREE.Vector3(), true);
    }
  }

  /** Night: windows light up, street lamps glow and pool light on the road. */
  setNight(on: boolean) {
    this.facade.uniforms.uNight.value = on ? 1 : 0;
    this.night = on;
    if (this.shopGlow) this.shopGlow.visible = on;
    if (on && !this.pools) {
      this.pools = buildLampPools(this.scenery, (x, z) => this.layout.heightAt(x, z));
      this.group.add(this.pools);
    }
    if (this.pools) this.pools.visible = on;
    for (const m of this.view?.lampMaterials ?? []) m.emissiveIntensity = on ? 6 : 0.15;
    for (const m of this.view?.gantryMaterials ?? []) m.emissiveIntensity = on ? 2.2 : 0.6;
  }

  private pbr(dir: string, res: string, anisotropy: number) {
    const t = loadPbrSet(dir, res, { anisotropy });
    return new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normalMap, aoMap: t.arm, roughnessMap: t.arm, metalnessMap: t.arm, roughness: 1, metalness: 1 });
  }

  /** Flat quad on the XZ plane with world-scaled UVs (1 UV unit = `tile` metres). */
  private quad(x0: number, z0: number, x1: number, z1: number, y: number, tile: number) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([x0, y, z0, x0, y, z1, x1, y, z1, x1, y, z0], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([x0 / tile, z0 / tile, x0 / tile, z1 / tile, x1 / tile, z1 / tile, x1 / tile, z0 / tile], 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    return g;
  }

  /** Streets: one big asphalt plane (blocks sit on top of it). */
  private buildGround(anisotropy: number) {
    const asphalt = this.pbr('asphalt_track', '2k', anisotropy);
    asphalt.color.setRGB(0.86, 0.86, 0.88);
    const S = this.plan.world.terrain.outerSize / 2;
    const m = new THREE.Mesh(this.quad(-S, -S, S, S, 0, 7), asphalt);
    m.receiveShadow = true;
    m.name = 'Streets';
    this.group.add(m);
  }

  /** Raised sidewalks with curbs; the park block gets grass inside its sidewalk. */
  private buildBlocks(anisotropy: number) {
    const conc = this.pbr('concrete_floor_worn_001', '1k', anisotropy);
    conc.color.setRGB(1.12, 1.1, 1.06);
    const curbMat = new THREE.MeshStandardMaterial({ name: 'MAT_Curb', color: 0x9b9890, roughness: 0.8 });
    const grass = this.pbr('leafy_grass', '1k', anisotropy);
    grass.color.setRGB(0.85, 0.92, 0.8);
    const tops: THREE.BufferGeometry[] = [];
    const curbs: THREE.BufferGeometry[] = [];
    const lawns: THREE.BufferGeometry[] = [];
    const H = CITY_CURB;
    const c = 0.3; // curb stone width
    for (const b of this.plan.blocks) {
      tops.push(this.quad(b.x0 + c, b.z0 + c, b.x1 - c, b.z1 - c, H, 3));
      // curb stones: top band + vertical face, all four sides
      const band = (x0: number, z0: number, x1: number, z1: number) => curbs.push(this.quad(x0, z0, x1, z1, H + 0.004, 1));
      band(b.x0, b.z0, b.x1, b.z0 + c);
      band(b.x0, b.z1 - c, b.x1, b.z1);
      band(b.x0, b.z0 + c, b.x0 + c, b.z1 - c);
      band(b.x1 - c, b.z0 + c, b.x1, b.z1 - c);
      const face = (ax: number, az: number, bx: number, bz: number, nx: number, nz: number) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute([ax, 0, az, bx, 0, bz, bx, H, bz, ax, H, az], 3));
        g.setAttribute('normal', new THREE.Float32BufferAttribute([nx, 0, nz, nx, 0, nz, nx, 0, nz, nx, 0, nz], 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
        g.setIndex([0, 1, 2, 0, 2, 3]);
        curbs.push(g);
      };
      face(b.x1, b.z0, b.x0, b.z0, 0, -1);
      face(b.x0, b.z1, b.x1, b.z1, 0, 1);
      face(b.x0, b.z0, b.x0, b.z1, -1, 0);
      face(b.x1, b.z1, b.x1, b.z0, 1, 0);
      if (b.kind === 'park') {
        const s = this.plan.spec.sidewalk;
        lawns.push(this.quad(b.x0 + s, b.z0 + s, b.x1 - s, b.z1 - s, H + 0.006, 6));
      }
    }
    const add = (geos: THREE.BufferGeometry[], mat: THREE.Material, name: string) => {
      if (!geos.length) return;
      const m = new THREE.Mesh(mergeGeometries(geos), mat);
      m.receiveShadow = true;
      m.name = name;
      this.group.add(m);
    };
    add(tops, conc, 'Sidewalks');
    add(curbs, curbMat, 'Curbs');
    grass.polygonOffset = true;
    grass.polygonOffsetFactor = -1;
    add(lawns, grass, 'Park');
  }

  /** Lane lines (white dashes, yellow centre on avenues) and zebra crossings, one draw. */
  private buildMarkings() {
    const pos: number[] = [];
    const col: number[] = [];
    // rectangle in street-local coordinates: along = position on the street axis, across = offset from centre
    const rect = (axis: 'x' | 'z', at: number, a0: number, a1: number, c0: number, c1: number, color: THREE.Color) => {
      const y = 0.012;
      const P = (along: number, across: number) => (axis === 'x' ? [at + across, y, along] : [along, y, at + across]);
      const p = [P(a0, c0), P(a0, c1), P(a1, c1), P(a1, c0)];
      // wind so the face points up (+Y)
      const ux = p[1][0] - p[0][0], uz = p[1][2] - p[0][2], vx = p[2][0] - p[0][0], vz = p[2][2] - p[0][2];
      const up = uz * vx - ux * vz > 0;
      const order = up ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
      for (const k of order) {
        pos.push(...p[k]);
        col.push(color.r, color.g, color.b);
      }
    };
    for (const s of this.plan.segments) {
      const half = s.width / 2;
      const avenue = s.width >= 18;
      // zebra crossings at both ends
      for (const [edge, dir] of [[s.from, 1], [s.to, -1]] as const) {
        const a0 = edge + dir * 0.8;
        const a1 = edge + dir * 3.8;
        for (let c = -half + 1.0; c + 0.5 <= half - 1.0; c += 1.0) rect(s.axis, s.at, Math.min(a0, a1), Math.max(a0, a1), c, c + 0.5, WHITE);
        // stop line across the approaching lanes (traffic drives on the right)
        const st = edge + dir * 4.6;
        rect(s.axis, s.at, Math.min(st, st + dir * 0.4), Math.max(st, st + dir * 0.4), dir > 0 ? 0 : -half + 0.6, dir > 0 ? half - 0.6 : 0, WHITE);
      }
      const from = s.from + 6;
      const to = s.to - 6;
      if (avenue) {
        rect(s.axis, s.at, from, to, -0.28, -0.12, YELLOW);
        rect(s.axis, s.at, from, to, 0.12, 0.28, YELLOW);
        for (const lane of [-half / 2, half / 2]) {
          for (let a = from; a + 3 <= to; a += 9) rect(s.axis, s.at, a, a + 3, lane - 0.07, lane + 0.07, WHITE);
        }
      } else {
        for (let a = from; a + 3 <= to; a += 9) rect(s.axis, s.at, a, a + 3, -0.07, 0.07, WHITE);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -3 }));
    m.receiveShadow = true;
    m.name = 'RoadMarkings';
    this.group.add(m);
  }

  /** Painted grid boxes + chequered start/finish line across the avenue. */
  private buildGridAndStart() {
    const L = this.layout;
    const road = L.circuit;
    const flat = (w: number, d: number, x: number, z: number) => new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(x, 0, z);
    const parts: THREE.BufferGeometry[] = [];
    for (const slot of L.gridSlots()) {
      const g = mergeGeometries([flat(2.6, 0.18, 0, 2.7), flat(0.14, 1.6, -1.23, 1.98), flat(0.14, 1.6, 1.23, 1.98)]);
      g.rotateY(slot.yaw);
      g.translate(slot.pos.x, 0.02, slot.pos.z);
      parts.push(g);
    }
    const mat = new THREE.MeshStandardMaterial({ color: 0xececE6, roughness: 0.55, polygonOffset: true, polygonOffsetFactor: -4 });
    const grid = new THREE.Mesh(mergeGeometries(parts), mat);
    grid.receiveShadow = true;
    grid.name = 'GridBoxes';
    const s = this.plan.spec;
    const width = s.avenues.x.includes(s.circuit[0][0]) ? s.avenues.width : s.street;
    const sq = 0.5;
    const cols = Math.floor((width - 0.4) / sq);
    const blacks: THREE.BufferGeometry[] = [];
    const whites: THREE.BufferGeometry[] = [];
    for (let y = 0; y < 2; y++) for (let x = 0; x < cols; x++) ((x + y) % 2 ? blacks : whites).push(flat(sq, sq, (x - cols / 2 + 0.5) * sq, (y - 0.5) * sq));
    const line = new THREE.Group();
    for (const [geos, color] of [[blacks, 0x141414], [whites, 0xebebe6]] as const) {
      const m = new THREE.Mesh(mergeGeometries(geos), new THREE.MeshStandardMaterial({ color, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -4 }));
      m.receiveShadow = true;
      line.add(m);
    }
    const p0 = road.samples[0];
    line.rotation.y = road.heading(0);
    line.position.set(p0.x, 0.022, p0.z);
    line.name = 'StartFinishLine';
    this.group.add(grid, line);
  }

  /** Red aviation lights on the roof corners of tall buildings (one draw, blinking in update()). */
  private buildBeacons() {
    const geos: THREE.BufferGeometry[] = [];
    for (const b of [...this.plan.buildings, ...this.plan.skyline]) {
      if (b.h < 55) continue;
      const main = b.tiers.filter((t) => t.style !== 0);
      if (!main.length) continue;
      const top = main.reduce((a, t) => (t.y1 > a.y1 ? t : a));
      const corners = b.h > 110 ? [[top.x0, top.z0], [top.x1, top.z0], [top.x0, top.z1], [top.x1, top.z1]] : [[(top.x0 + top.x1) / 2, (top.z0 + top.z1) / 2]];
      for (const [x, z] of corners) geos.push(new THREE.BoxGeometry(0.7, 0.7, 0.7).translate(x, top.y1 + 0.9, z));
    }
    if (!geos.length) return;
    const m = new THREE.Mesh(mergeGeometries(geos), this.beaconMat);
    m.name = 'Beacons';
    this.group.add(m);
  }

  /** Night: warm light from shop windows spilling onto the sidewalk in front of them (additive, one draw). */
  private buildShopGlow() {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 64;
    const g = cv.getContext('2d')!;
    const img = g.createImageData(64, 64);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const along = Math.min(1, Math.min(x, 63 - x) / 10); // soft ends
        const away = Math.pow(1 - y / 63, 1.6); // bright at the wall, fading to the curb
        const a = Math.round(255 * along * away);
        img.data.set([a, a, a, 255], (y * 64 + x) * 4);
      }
    }
    g.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(cv);
    const mat = new THREE.MeshBasicMaterial({
      name: 'MAT_ShopGlow', map: tex, color: new THREE.Color(1.0, 0.72, 0.42).multiplyScalar(0.6),
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4,
    });
    const pos: number[] = [];
    const uv: number[] = [];
    const y = CITY_CURB + 0.012;
    const reach = this.plan.spec.sidewalk + 0.6;
    for (const b of this.plan.buildings) {
      if (!b.shop) continue;
      const bl = this.plan.blocks.find((k) => b.x0 >= k.x0 - 0.1 && b.x1 <= k.x1 + 0.1 && b.z0 >= k.z0 - 0.1 && b.z1 <= k.z1 + 0.1);
      if (!bl) continue;
      // [wall line, outward direction]: only walls facing a street across a sidewalk
      const sides: [number, number, number, number, number, number][] = []; // x0,z0,x1,z1 along the wall + out dir
      if (b.z0 - bl.z0 <= reach) sides.push([b.x0, b.z0, b.x1, b.z0, 0, -(b.z0 - bl.z0 - 0.3)]);
      if (bl.z1 - b.z1 <= reach) sides.push([b.x0, b.z1, b.x1, b.z1, 0, bl.z1 - b.z1 - 0.3]);
      if (b.x0 - bl.x0 <= reach) sides.push([b.x0, b.z0, b.x0, b.z1, -(b.x0 - bl.x0 - 0.3), 0]);
      if (bl.x1 - b.x1 <= reach) sides.push([b.x1, b.z0, b.x1, b.z1, bl.x1 - b.x1 - 0.3, 0]);
      for (const [ax, az, bx, bz, ox, oz] of sides) {
        const q = [[ax, az, 0, 0], [bx, bz, 1, 0], [bx + ox, bz + oz, 1, 1], [ax + ox, az + oz, 0, 1]];
        for (const k of [0, 1, 2, 0, 2, 3]) {
          pos.push(q[k][0], y, q[k][1]);
          uv.push(q[k][2], q[k][3]);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    const m = new THREE.Mesh(geo, mat);
    m.material.side = THREE.DoubleSide;
    m.name = 'ShopGlow';
    m.renderOrder = 2;
    m.visible = false;
    this.group.add(m);
    return m;
  }

  /** Buildings merged per city quadrant (frustum-culled as 4 pieces) + the outer ring + the distant skyline. */
  private buildBuildings() {
    const groups = new Map<string, Building[]>();
    const ring = this.plan.blocks.filter((b) => b.ring);
    const inRing = (b: Building) => ring.some((r) => b.x0 >= r.x0 - 1 && b.x1 <= r.x1 + 1 && b.z0 >= r.z0 - 1 && b.z1 <= r.z1 + 1);
    for (const b of this.plan.buildings) {
      const cx = (b.x0 + b.x1) / 2;
      const cz = (b.z0 + b.z1) / 2;
      const key = inRing(b) ? `ring${cx < 0 ? 'W' : 'E'}${cz < 0 ? 'S' : 'N'}` : `q${cx < 0 ? 'W' : 'E'}${cz < 0 ? 'S' : 'N'}`;
      const list = groups.get(key);
      if (list) list.push(b);
      else groups.set(key, [b]);
    }
    for (const [key, list] of groups) {
      const m = new THREE.Mesh(buildingGeometry(list), this.facade.material);
      m.castShadow = m.receiveShadow = true;
      m.name = `Buildings_${key}`;
      this.group.add(m);
    }
    const sky = new THREE.Mesh(buildingGeometry(this.plan.skyline), this.facade.material);
    sky.name = 'Skyline';
    this.group.add(sky);
  }
}
