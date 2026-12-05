import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import { ROAD_LIFT, TrackLayout, type Road } from './trackLayout.ts';
import { RAIL_HEIGHT, buildTrackPhysics } from './TrackPhysics.ts';
import { LAMP_OFFSET, buildScenery, type Placement } from './scenery.ts';
import { SceneryView } from './SceneryView.ts';

type Rapier = typeof RAPIER_NS;

/**
 * The drivable world built from src/config/world.json: chunked LOD terrain with hills, the circuit and the
 * hill road (with elevation), kerbs, markings, starting grid and guardrails. Props/buildings/trees come
 * from the Blender kits (M3 step 2).
 * (Class keeps its old name so Game.ts stays stable.)
 */
export class TestTrack {
  readonly group = new THREE.Group();
  readonly layout = new TrackLayout();
  readonly spawn = { pos: new THREE.Vector3(), yaw: 0 };
  readonly scenery: Placement[];
  /** resolves once the Blender kits are loaded and placed */
  readonly ready: Promise<void>;
  view?: SceneryView;
  private readonly tex = new THREE.TextureLoader();

  constructor(R: Rapier, world: RAPIER_NS.World, anisotropy: number) {
    this.group.name = 'World';
    this.scenery = buildScenery(this.layout);
    buildTrackPhysics(R, world, this.layout, this.scenery);
    this.buildTerrain(anisotropy);
    this.buildPads(anisotropy);
    this.buildRoads(anisotropy);
    this.buildGridAndStart();
    this.buildRails();
    const slot = this.layout.gridSlots()[0];
    this.spawn.pos.copy(slot.pos);
    this.spawn.yaw = slot.yaw;
    this.ready = SceneryView.create(this.scenery).then((v) => {
      this.view = v;
      v.low = this.low;
      this.group.add(v.group);
    });
  }

  /** Call every frame (tree LOD around the camera). */
  update(dt: number, camPos: THREE.Vector3) {
    this.view?.update(dt, camPos);
  }

  private pools?: THREE.Mesh;

  /** Night: street lamps glow and throw baked light pools onto the road; Day: lamps off. */
  setNight(on: boolean) {
    if (on && !this.pools) this.pools = this.buildLightPools();
    if (this.pools) this.pools.visible = on;
    for (const m of this.view?.lampMaterials ?? []) m.emissiveIntensity = on ? 6 : 0.15;
    for (const m of this.view?.gantryMaterials ?? []) m.emissiveIntensity = on ? 2.2 : 0.6;
  }

  /** One additive, radial-gradient decal under every street-lamp head, draped on the ground (single draw). */
  private buildLightPools() {
    const lamps = this.scenery.filter((p) => p.asset === 'SM_StreetLight');
    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    const g = cv.getContext('2d')!;
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.55)');
    grad.addColorStop(0.7, 'rgba(255,255,255,0.14)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({
      name: 'MAT_LampPool', map: tex, color: new THREE.Color(1.0, 0.78, 0.5).multiplyScalar(0.55),
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
      polygonOffset: true, polygonOffsetFactor: -4,
    });
    // Each pool is draped over the ground (road / terrain height per vertex, 1 cm up) instead of a flat sheet
    // floating 12 cm high: a flat sheet drew its glow over the bottom of any tyre standing in it (tyres looked
    // sunk into the road at night) and floated even higher on slopes. All pools merge into one draw.
    const N = 12;
    const SIZE = 20;
    const pools: THREE.BufferGeometry[] = [];
    for (const p of lamps) {
      const s = p.scale;
      const cx = p.x + Math.sin(p.yaw) * LAMP_OFFSET[2] * s;
      const cz = p.z + Math.cos(p.yaw) * LAMP_OFFSET[2] * s;
      const g = new THREE.PlaneGeometry(SIZE, SIZE, N, N).rotateX(-Math.PI / 2);
      const pos = g.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const x = cx + pos.getX(i);
        const z = cz + pos.getZ(i);
        pos.setXYZ(i, x, this.layout.heightAt(x, z) + 0.01, z);
      }
      g.deleteAttribute('normal');
      pools.push(g);
    }
    const im = new THREE.Mesh(mergeGeometries(pools), mat);
    im.name = 'LampPools';
    im.frustumCulled = false;
    im.renderOrder = 2;
    this.group.add(im);
    return im;
  }

  /** Concrete slabs for the flat pads (pit apron, building bases). */
  private buildPads(anisotropy: number) {
    const conc = this.loadPbr('asphalt_track', '2k', 1, anisotropy);
    conc.color.setRGB(1.45, 1.42, 1.36); // brighter, concrete-like
    conc.polygonOffset = true;
    conc.polygonOffsetFactor = -1;
    for (const p of this.layout.pads) {
      const g = new THREE.PlaneGeometry(p.hw * 2, p.hd * 2).rotateX(-Math.PI / 2);
      const uv = g.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * p.hw / 4, uv.getY(i) * p.hd / 4);
      const m = new THREE.Mesh(g, conc);
      m.position.set(p.x, p.h + 0.018, p.z);
      m.rotation.y = Math.atan2(p.sin, p.cos);
      m.receiveShadow = true;
      m.name = `Pad_${p.id}`;
      this.group.add(m);
    }
  }

  private loadPbr(dir: string, res: string, repeat: number, anisotropy: number) {
    const base = `${import.meta.env.BASE_URL}assets/textures/${dir}/`;
    const set = (t: THREE.Texture, srgb = false) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(repeat, repeat);
      t.anisotropy = anisotropy;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    const map = set(this.tex.load(`${base}diffuse_${res}.jpg`), true);
    const normalMap = set(this.tex.load(`${base}nor_gl_${res}.jpg`));
    const arm = set(this.tex.load(`${base}arm_${res}.jpg`));
    return new THREE.MeshStandardMaterial({ map, normalMap, aoMap: arm, roughnessMap: arm, metalnessMap: arm, roughness: 1, metalness: 1 });
  }

  // ---------------------------------------------------------------- terrain
  private terrain?: THREE.Group;
  private grass?: THREE.MeshStandardMaterial;
  private low = false;

  /** Low quality: coarser terrain near the car (4 m grid instead of 2 m) and an extra far level; nearer tree LODs. */
  setLowDetail(low: boolean) {
    if (low === this.low) return;
    this.low = low;
    if (this.view) {
      this.view.low = low;
      this.view.update(0, new THREE.Vector3(), true);
    }
    this.buildTerrain(0);
  }

  private buildTerrain(anisotropy: number) {
    if (this.terrain) {
      this.terrain.removeFromParent();
      this.terrain.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.geometry.dispose();
      });
    }
    const grass = (this.grass ??= this.loadPbr('aerial_grass_rock', '1k', 1 / 9, anisotropy));
    grass.color.setRGB(0.82, 0.88, 0.78);
    grass.normalScale.set(0.7, 0.7);
    const L = this.layout;
    const hf = L.heightfield;
    // Low: bigger chunks = fewer draw calls (each chunk is one draw)
    const CH = this.low ? 256 : 128;
    const nCx = Math.ceil(hf.sizeX / CH);
    const nCz = Math.ceil(hf.sizeZ / CH);
    const terrain = new THREE.Group();
    terrain.name = 'Terrain';
    for (let cz = 0; cz < nCz; cz++) {
      for (let cx = 0; cx < nCx; cx++) {
        const x0 = hf.minX + cx * CH;
        const z0 = hf.minZ + cz * CH;
        const w = Math.min(CH, hf.minX + hf.sizeX - x0);
        const d = Math.min(CH, hf.minZ + hf.sizeZ - z0);
        const lod = new THREE.LOD();
        lod.name = `TerrainChunk_${cx}_${cz}`;
        // geometry is built in world space, then re-centred so LOD distance is measured to the chunk itself
        const cxw = x0 + w / 2;
        const czw = z0 + d / 2;
        const levels: [number, number][] = this.low ? [[4, 0], [8, 140], [16, 200]] : [[2, 0], [8, 240]];
        for (const [step, dist] of levels) {
          const m = this.chunkMesh(x0, z0, w, d, step, grass, dist === 0);
          m.geometry.translate(-cxw, 0, -czw);
          m.geometry.computeBoundingSphere();
          lod.addLevel(m, dist);
        }
        lod.position.set(cxw, 0, czw);
        terrain.add(lod);
      }
    }
    terrain.add(this.outerTerrain(grass));
    this.group.add(terrain);
    this.terrain = terrain;
  }

  /** Terrain patch with world-space UVs and a skirt (hides cracks between LOD levels). */
  private chunkMesh(x0: number, z0: number, w: number, d: number, step: number, mat: THREE.Material, near: boolean) {
    const L = this.layout;
    const nx = Math.round(w / step) + 1;
    const nz = Math.round(d / step) + 1;
    const h = L.sampleGrid(x0, z0, nx, nz, step);
    const pos: number[] = [];
    const idx: number[] = [];
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const x = x0 + i * step;
        const z = z0 + j * step;
        let y = h[j * nx + i];
        // sit just under the road ribbons where the ground is road
        const n = L.nearest(x, z);
        if ((n && n.dist < L.roads[n.road].half + 1.2) || L.padAt(x, z, 1.2)) y -= near ? 0.06 : 0.12;
        pos.push(x, y - 0.01, z);
      }
    }
    for (let j = 0; j < nz - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const a = j * nx + i;
        idx.push(a, a + nx, a + 1, a + 1, a + nx, a + nx + 1);
      }
    }
    // skirt: duplicate border vertices 1.5 m lower
    const border: number[] = [];
    for (let i = 0; i < nx; i++) border.push(i);
    for (let j = 1; j < nz; j++) border.push(j * nx + nx - 1);
    for (let i = nx - 2; i >= 0; i--) border.push((nz - 1) * nx + i);
    for (let j = nz - 2; j >= 0; j--) border.push(j * nx);
    const base = pos.length / 3;
    for (const b of border) pos.push(pos[b * 3], pos[b * 3 + 1] - 1.5, pos[b * 3 + 2]);
    for (let k = 0; k < border.length; k++) {
      const a = border[k];
      const b = border[(k + 1) % border.length];
      const a2 = base + k;
      const b2 = base + ((k + 1) % border.length);
      idx.push(a, b, a2, b, b2, a2, a, a2, b, b, a2, b2); // both windings: skirt visible from either side
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const uv = new Float32Array((pos.length / 3) * 2);
    for (let k = 0; k < pos.length / 3; k++) {
      uv[k * 2] = pos[k * 3];
      uv[k * 2 + 1] = pos[k * 3 + 2];
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    return m;
  }

  /** Coarse scenic terrain around the drivable area (hills only, no physics). */
  private outerTerrain(mat: THREE.Material) {
    const L = this.layout;
    const hf = L.heightfield;
    const size = L.data.terrain.outerSize;
    const step = this.low ? 48 : 24; // Low: a quarter of the triangles (it is mostly in the fog)
    const n = Math.round(size / step) + 1;
    const x0 = -size / 2 + (hf.minX + hf.sizeX / 2);
    const z0 = -size / 2 + (hf.minZ + hf.sizeZ / 2);
    const pos: number[] = [];
    const idx: number[] = [];
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const x = x0 + i * step;
        const z = z0 + j * step;
        const inside = x > hf.minX + 4 && x < hf.minX + hf.sizeX - 4 && z > hf.minZ + 4 && z < hf.minZ + hf.sizeZ - 4;
        pos.push(x, inside ? L.macro(x, z) - 3 : L.macro(x, z) - 0.05, z);
      }
    }
    for (let j = 0; j < n - 1; j++) {
      for (let i = 0; i < n - 1; i++) {
        const x = x0 + i * step;
        const z = z0 + j * step;
        // skip quads fully inside the detailed area
        if (x >= hf.minX && x + step <= hf.minX + hf.sizeX && z >= hf.minZ && z + step <= hf.minZ + hf.sizeZ) continue;
        const a = j * n + i;
        idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const uv = new Float32Array((pos.length / 3) * 2);
    for (let k = 0; k < pos.length / 3; k++) {
      uv[k * 2] = pos[k * 3];
      uv[k * 2 + 1] = pos[k * 3 + 2];
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    m.name = 'TerrainOuter';
    return m;
  }

  // ---------------------------------------------------------------- roads
  /**
   * Strip along a road between lateral offsets a..b (metres, + = left), `lift` above the road surface.
   * `keep(i)` selects which samples the strip covers (gaps make dashes / breaks).
   */
  private strip(road: Road, a: number, b: number, lift: number, vScale: number, keep: (i: number) => boolean = () => true, stride = 1) {
    const n = road.samples.length;
    const last = road.closed ? n : n - 1;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    let run = -1; // vertex index of previous kept sample in the current run
    let dist = 0;
    // sample positions along the strip; always include the final one so closed loops join up exactly
    const steps: number[] = [];
    for (let s = 0; s < last; s += stride) steps.push(s);
    steps.push(last);
    let prevS = 0;
    for (const s of steps) {
      const i = s % n;
      if (s > 0) {
        const p = road.samples[i];
        const q = road.samples[prevS % n];
        dist += Math.hypot(p.x - q.x, p.z - q.z);
      }
      prevS = s;
      if (!keep(i)) {
        run = -1;
        continue;
      }
      const p = road.samples[i];
      const l = road.left(i);
      const v = pos.length / 3;
      pos.push(p.x + l.x * a, p.y + lift, p.z + l.z * a, p.x + l.x * b, p.y + lift, p.z + l.z * b);
      uv.push(0, dist / vScale, 1, dist / vScale);
      if (run >= 0) idx.push(run, v, run + 1, run + 1, v, v + 1);
      run = v;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  /** true if the point at lateral offset `off` of sample i lies on another road's asphalt */
  private onOtherRoad(road: Road, ri: number, i: number, off: number, pad = 0.3) {
    const p = road.samples[i];
    const l = road.left(i);
    const x = p.x + l.x * off;
    const z = p.z + l.z * off;
    const n = this.layout.nearest(x, z);
    if (!n || n.road === ri) {
      // nearest is this road — check the others explicitly near junctions
      for (let r = 0; r < this.layout.roads.length; r++) {
        if (r === ri) continue;
        const o = this.layout.roads[r];
        for (let k = 0; k < o.samples.length; k += 1) {
          const q = o.samples[k];
          if (Math.abs(q.x - x) > o.half + 2 || Math.abs(q.z - z) > o.half + 2) continue;
          if (Math.hypot(q.x - x, q.z - z) < o.half - pad) return true;
        }
      }
      return false;
    }
    return n.dist < this.layout.roads[n.road].half - pad;
  }

  private buildRoads(anisotropy: number) {
    const L = this.layout;
    const asphalt = this.loadPbr('asphalt_track', '2k', 1, anisotropy);
    asphalt.polygonOffset = true;
    asphalt.polygonOffsetFactor = -1;
    const asphaltMinor = asphalt.clone();
    asphaltMinor.polygonOffsetFactor = -0.5;
    const lineMat = new THREE.MeshStandardMaterial({ color: 0xe9e9e4, roughness: 0.55, polygonOffset: true, polygonOffsetFactor: -3 });
    const shoulderMat = new THREE.MeshStandardMaterial({ color: 0x5b5446, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1 });
    const kerbMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -2 });
    const lines: THREE.BufferGeometry[] = [];
    const shoulders: THREE.BufferGeometry[] = [];

    L.roads.forEach((road, ri) => {
      // near junctions (open road ends inside the circuit) skip the minor road's own markings
      const nearJunction = new Uint8Array(road.samples.length);
      if (!road.closed) {
        road.samples.forEach((_, i) => {
          if (this.onOtherRoad(road, ri, i, 0, -road.half - 1)) nearJunction[i] = 1;
        });
      }
      const surf = new THREE.Mesh(
        this.strip(road, -road.half, road.half, ROAD_LIFT[ri === 0 ? 0 : 1], road.width, () => true, 1),
        ri === 0 ? asphalt : asphaltMinor,
      );
      surf.receiveShadow = true;
      surf.name = `Road_${road.id}`;
      this.group.add(surf);

      for (const s of [-1, 1]) {
        const off = s * (road.half - 0.45);
        const keep = (i: number) => !nearJunction[i] && !this.onOtherRoad(road, ri, i, off);
        lines.push(this.strip(road, off - 0.09, off + 0.09, 0.03, 4, keep));
        const so = s * (road.half + 0.5);
        shoulders.push(this.strip(road, so - 0.5, so + 0.5, 0.008, 4, (i) => !this.onOtherRoad(road, ri, i, so, -0.6)));
      }
      if (road.centreLine) {
        lines.push(this.strip(road, -0.07, 0.07, 0.03, 4, (i) => !nearJunction[i] && i % 9 < 3));
      }
      if (road.kerb.some((k) => k !== 0)) this.group.add(this.kerbMesh(road, kerbMat));
    });

    const lineMesh = new THREE.Mesh(mergeGeometries(lines), lineMat);
    lineMesh.receiveShadow = true;
    lineMesh.name = 'RoadLines';
    const shoulderMesh = new THREE.Mesh(mergeGeometries(shoulders), shoulderMat);
    shoulderMesh.receiveShadow = true;
    shoulderMesh.name = 'Shoulders';
    this.group.add(lineMesh, shoulderMesh);
  }

  /** Red/white kerbs (2 m stripes) straddling the road edge on the inside of corners. */
  private kerbMesh(road: Road, mat: THREE.Material) {
    const pos: number[] = [];
    const col: number[] = [];
    const red = new THREE.Color(0xc8231e).convertSRGBToLinear();
    const white = new THREE.Color(0xeeeeea).convertSRGBToLinear();
    const n = road.samples.length;
    for (let i = 0; i < n; i++) {
      const side = road.kerb[i];
      const j = (i + 1) % n;
      if (!side || road.kerb[j] !== side || (!road.closed && j === 0)) continue;
      const inner = side * (road.half - 0.9);
      const outer = side * (road.half + 0.35);
      const c = Math.floor(i / 2) % 2 ? red : white;
      const quad: THREE.Vector3[] = [];
      for (const [k, off, lift] of [[i, inner, 0.035], [i, outer, 0.035], [j, inner, 0.035], [j, outer, 0.035]] as const) {
        const p = road.samples[k];
        const l = road.left(k);
        quad.push(new THREE.Vector3(p.x + l.x * off, p.y + lift, p.z + l.z * off));
      }
      const [a, b, c2, d] = quad;
      for (const v of side > 0 ? [a, b, c2, b, d, c2] : [a, c2, b, b, c2, d]) {
        pos.push(v.x, v.y, v.z);
        col.push(c.r, c.g, c.b);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    m.name = `Kerbs_${road.id}`;
    return m;
  }

  /** Painted grid boxes for 6 cars + chequered start/finish line. */
  private buildGridAndStart() {
    const L = this.layout;
    const road = L.circuit;
    const parts: THREE.BufferGeometry[] = [];
    const flat = (w: number, d: number, x: number, z: number) => new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(x, 0, z);
    for (const slot of L.gridSlots()) {
      const p = road.samples[slot.index];
      const box = [flat(2.6, 0.18, 0, 2.7), flat(0.14, 1.6, -1.23, 1.98), flat(0.14, 1.6, 1.23, 1.98)];
      const g = mergeGeometries(box);
      g.rotateY(slot.yaw);
      g.translate(slot.pos.x, p.y + 0.032, slot.pos.z);
      parts.push(g);
    }
    const mat = new THREE.MeshStandardMaterial({ color: 0xececE6, roughness: 0.55, polygonOffset: true, polygonOffsetFactor: -3 });
    const grid = new THREE.Mesh(mergeGeometries(parts), mat);
    grid.receiveShadow = true;
    grid.name = 'GridBoxes';

    // chequered start/finish line: 2 rows of real black/white squares (geometry, no texture)
    const p0 = road.samples[0];
    const sq = 0.5;
    const cols = Math.floor((road.width - 0.2) / sq);
    const blacks: THREE.BufferGeometry[] = [];
    const whites: THREE.BufferGeometry[] = [];
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < cols; x++) {
        const g = flat(sq, sq, (x - cols / 2 + 0.5) * sq, (y - 0.5) * sq);
        ((x + y) % 2 ? blacks : whites).push(g);
      }
    }
    const chequer = (geos: THREE.BufferGeometry[], color: number) =>
      new THREE.Mesh(mergeGeometries(geos), new THREE.MeshStandardMaterial({ color, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -3 }));
    const line = new THREE.Group();
    for (const m of [chequer(blacks, 0x141414), chequer(whites, 0xebebe6)]) {
      m.receiveShadow = true;
      line.add(m);
    }
    line.rotation.y = road.heading(0);
    line.position.set(p0.x, p0.y + 0.033, p0.z);
    line.name = 'StartFinishLine';
    this.group.add(grid, line);
  }

  // ---------------------------------------------------------------- guardrails
  /** W-beam guardrails (two-wave steel profile) on posts, matching the physics colliders. */
  private buildRails() {
    const steel = new THREE.MeshStandardMaterial({ color: 0xc4c8cc, metalness: 0.85, roughness: 0.38, side: THREE.DoubleSide });
    const postMat = new THREE.MeshStandardMaterial({ color: 0x8d9196, metalness: 0.7, roughness: 0.5 });
    const profile: [number, number][] = [
      [0.0, 0.5], [0.07, 0.54], [0.09, 0.58], [0.04, 0.63], [0.09, 0.68], [0.07, 0.72], [0.0, 0.76],
    ];
    const posts: THREE.Matrix4[] = [];
    const beams: THREE.BufferGeometry[] = [];
    for (const rail of this.layout.rails) {
      const path = this.layout.railPath(rail);
      const pos: number[] = [];
      const idx: number[] = [];
      for (let i = 0; i < path.length; i++) {
        const a = path[Math.max(0, i - 1)];
        const b = path[Math.min(path.length - 1, i + 1)];
        const dir = b.clone().sub(a).setY(0).normalize();
        const towardRoad = new THREE.Vector3(dir.z, 0, -dir.x).multiplyScalar(-rail.side);
        for (const [off, h] of profile) {
          const q = path[i].clone().addScaledVector(towardRoad, off - 0.04);
          pos.push(q.x, path[i].y + h, q.z);
        }
        if (i < path.length - 1) {
          const n = profile.length;
          for (let k = 0; k < n - 1; k++) {
            const a0 = i * n + k;
            const b0 = (i + 1) * n + k;
            idx.push(a0, b0, a0 + 1, a0 + 1, b0, b0 + 1);
          }
        }
        posts.push(new THREE.Matrix4().compose(
          path[i].clone().setY(path[i].y + 0.42 - 0.1),
          new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(dir.x, dir.z)),
          new THREE.Vector3(1, 1, 1),
        ));
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      beams.push(g);
    }
    const g = mergeGeometries(beams);
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, steel);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = 'Guardrails';
    this.group.add(mesh);
    const postGeo = new THREE.BoxGeometry(0.12, RAIL_HEIGHT + 0.26, 0.09);
    const inst = new THREE.InstancedMesh(postGeo, postMat, posts.length);
    posts.forEach((m, i) => inst.setMatrixAt(i, m));
    inst.castShadow = inst.receiveShadow = true;
    inst.name = 'GuardrailPosts';
    this.group.add(inst);
  }
}
