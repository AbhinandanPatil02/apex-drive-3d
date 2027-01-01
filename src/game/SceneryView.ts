import * as THREE from 'three';
import { GFX } from '../config/gfx.ts';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loadGltfScene } from '../vehicles/CarModel.ts';
import type { Placement } from './scenery.ts';

const KITS = ['assets/models/env/props.glb', 'assets/models/env/buildings.glb', 'assets/models/env/vegetation.glb', 'assets/models/env/city_props.glb', 'assets/models/env/beach.glb'];
/** Few, large, unique objects: plain meshes. Everything else is instanced. */
const UNIQUE = new Set(['SM_PitGarage', 'SM_Grandstand', 'SM_ControlTower', 'SM_House', 'SM_Shed', 'SM_Gantry_Start']);
/** assets with simpler versions named <asset>_LOD1 (mid) and <asset>_LOD2 (far billboard), switched at these
 *  camera distances (m). Only the near level casts shadows. */
const LOD_DIST = [75, 160];
/** Low quality: trees drop to the simpler versions sooner */
const LOD_DIST_LOW = [45, 110];
/** phones (Low): leaf-card trees are mostly overdraw + alpha test, the costliest pixels on a mobile GPU */
const LOD_DIST_PHONE = [32, 85];

type Part = { geometry: THREE.BufferGeometry; material: THREE.Material };

const cutouts = new Map<string, THREE.MeshStandardMaterial>();
/** Alpha-tested (not blended) material for leaf cards: depth-correct, sorts for free, casts cut-out shadows. */
function cutout(src: THREE.MeshStandardMaterial) {
  let m = cutouts.get(src.uuid);
  if (!m) {
    m = src.clone();
    m.transparent = false;
    m.opacity = 1;
    m.alphaTest = 0.5;
    m.alphaToCoverage = GFX.alphaToCoverage && GFX.msaa;
    m.depthWrite = true;
    m.side = THREE.DoubleSide;
    m.roughness = 0.9;
    m.metalness = 0;
    if (m.map) {
      m.map.colorSpace = THREE.SRGBColorSpace;
      m.map.anisotropy = 4;
    }
    // cards carry bent (crown-centre) normals: keep them on both faces instead of flipping for the back face,
    // otherwise half of every crown turns dark
    m.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        THREE.ShaderChunk.normal_fragment_begin.replaceAll('* faceDirection', '').replaceAll('*= faceDirection', '*= 1.0'),
      );
    };
    m.customProgramCacheKey = () => 'foliage-bent-normals';
    cutouts.set(src.uuid, m);
  }
  return m;
}

/** Renders scenery placements from the Blender kits (props / buildings / vegetation GLBs). */
export class SceneryView {
  readonly group = new THREE.Group();
  /** street-lamp lens materials (night preset turns their emission up) */
  readonly lampMaterials: THREE.MeshStandardMaterial[] = [];
  readonly gantryMaterials: THREE.MeshStandardMaterial[] = [];
  private lodSets: { levels: THREE.InstancedMesh[][]; items: Placement[]; levelOf: Int8Array; tyreStacks: boolean }[] = [];
  private lodTimer = 0;
  private readonly uniqueCounts: Record<string, number> = {};
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly col = new THREE.Color();

  static async create(placements: Placement[]) {
    const scenes = await Promise.all(KITS.map((k) => loadGltfScene(k)));
    const parts = new Map<string, Part[]>();
    // shared vertex-coloured materials: each asset becomes <= 2 draws (+ emissive parts kept separate)
    const shared = {
      matte: new THREE.MeshStandardMaterial({ name: 'MAT_KitMatte', vertexColors: true, roughness: 0.82, metalness: 0 }),
      metal: new THREE.MeshStandardMaterial({ name: 'MAT_KitMetal', vertexColors: true, roughness: 0.42, metalness: 0.65 }),
    };
    for (const scene of scenes) {
      for (const node of scene.children) {
        const raw: Part[] = [];
        node.updateMatrixWorld(true);
        node.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          // bake any child transform relative to the asset node
          const g = mesh.geometry.clone();
          if (mesh !== node) g.applyMatrix4(new THREE.Matrix4().copy(node.matrixWorld).invert().multiply(mesh.matrixWorld));
          raw.push({ geometry: g, material: mesh.material as THREE.Material });
        });
        if (!raw.length) continue;
        const list: Part[] = [];
        const buckets: Record<'matte' | 'metal', THREE.BufferGeometry[]> = { matte: [], metal: [] };
        for (const p of raw) {
          const m = p.material as THREE.MeshStandardMaterial;
          if (m.emissive && m.emissive.getHex() !== 0) {
            list.push(p);
            continue;
          }
          if (m.map) {
            // textured cut-out cards (foliage): keep UVs + texture; merging into the flat vertex-colour
            // material would drop both and draw every leaf card as a plain white square
            list.push({ geometry: p.geometry, material: cutout(m) });
            continue;
          }
          const g = p.geometry.index ? p.geometry.toNonIndexed() : p.geometry;
          for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
          const n = g.attributes.position.count;
          const col = new Float32Array(n * 3);
          for (let i = 0; i < n; i++) col.set([m.color.r, m.color.g, m.color.b], i * 3);
          g.setAttribute('color', new THREE.BufferAttribute(col, 3));
          buckets[(m.metalness ?? 0) >= 0.5 ? 'metal' : 'matte'].push(g);
        }
        for (const k of ['matte', 'metal'] as const) {
          if (!buckets[k].length) continue;
          const merged = mergeGeometries(buckets[k], false);
          if (merged) {
            merged.computeBoundingSphere();
            list.push({ geometry: merged, material: shared[k] });
          }
        }
        parts.set(node.name, list);
      }
    }
    return new SceneryView(placements, parts);
  }

  private constructor(placements: Placement[], parts: Map<string, Part[]>) {
    this.group.name = 'Scenery';
    if (import.meta.env.DEV) (window as unknown as { __scenery: SceneryView }).__scenery = this;
    for (const list of parts.values()) {
      for (const p of list) {
        const mat = p.material as THREE.MeshStandardMaterial;
        if (mat.name === 'MAT_Lamp' && !this.lampMaterials.includes(mat)) {
          mat.emissiveIntensity = 0.15;
          this.lampMaterials.push(mat);
        }
        // city kit lit panels (bus-shelter ads, kiosk signs, rooftop billboards): night-boosted with the lamps
        // (x6), so their emission colour is scaled down to read as a soft glow, not a bloom blob
        if (mat.name.startsWith('MAT_Lamp') && mat.name !== 'MAT_Lamp' && !this.lampMaterials.includes(mat)) {
          mat.emissive.multiplyScalar(0.32);
          mat.emissiveIntensity = 0.15;
          this.lampMaterials.push(mat);
        }
        // traffic-light lenses: always lit
        if (mat.name.startsWith('MAT_Signal')) mat.emissiveIntensity = 2.2;
        if (mat.name === 'MAT_GantryLights' && !this.gantryMaterials.includes(mat)) {
          mat.emissiveIntensity = 0.6;
          this.gantryMaterials.push(mat);
        }
      }
    }
    const byAsset = new Map<string, Placement[]>();
    for (const p of placements) {
      const list = byAsset.get(p.asset);
      if (list) list.push(p);
      else byAsset.set(p.asset, [p]);
    }
    for (const [asset, items] of byAsset) {
      const near = parts.get(asset);
      if (!near) {
        console.warn(`scenery: asset ${asset} missing from kits`);
        continue;
      }
      if (UNIQUE.has(asset)) {
        this.uniqueCounts[asset] = items.length;
        for (const it of items) {
          for (const part of near) {
            const mesh = new THREE.Mesh(part.geometry, part.material);
            mesh.position.set(it.x, it.y, it.z);
            mesh.rotation.y = it.yaw;
            mesh.scale.setScalar(it.scale);
            mesh.castShadow = mesh.receiveShadow = true;
            mesh.name = asset;
            mesh.matrixAutoUpdate = false;
            mesh.updateMatrix();
            this.group.add(mesh);
          }
        }
        continue;
      }
      const tinted = asset.startsWith('SM_Tree') || asset === 'SM_Bush' || asset === 'SM_Rock';
      const nearMeshes = near.map((part) => this.instanced(asset, part, items.length, true, tinted));
      const levels = [nearMeshes];
      for (const suffix of ['_LOD1', '_LOD2']) {
        const lod = parts.get(asset + suffix);
        if (lod) levels.push(lod.map((part) => this.instanced(asset + suffix, part, items.length, false, tinted)));
      }
      // Each rail end has two 672-triangle crash cushions. Cull distant
      // stacks while keeping the rails, light strips and collision shapes.
      const tyreStacks = asset === 'SM_TyreStack';
      if (tyreStacks) levels.push([]);
      if (levels.length === 1) {
        nearMeshes.forEach((im) => items.forEach((it, i) => this.place(im, i, it, tinted)));
        nearMeshes.forEach((im) => this.finish(im, items.length));
        continue;
      }
      this.lodSets.push({ levels, items, levelOf: new Int8Array(items.length).fill(-1), tyreStacks });
    }
  }

  private instanced(name: string, part: Part, count: number, shadows: boolean, tinted: boolean) {
    const im = new THREE.InstancedMesh(part.geometry, part.material, count);
    im.name = name;
    im.castShadow = shadows;
    im.receiveShadow = true;
    im.frustumCulled = false; // instances span the whole map
    if (tinted) im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    // LOD swaps rewrite these buffers several times a second: as STATIC buffers ANGLE/D3D11 stalls ~1 s per update
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.instanceColor?.setUsage(THREE.DynamicDrawUsage);
    this.group.add(im);
    return im;
  }

  private place(im: THREE.InstancedMesh, i: number, it: Placement, tinted: boolean) {
    this.q.setFromAxisAngle(this.up, it.yaw);
    this.m.compose(new THREE.Vector3(it.x, it.y, it.z), this.q, new THREE.Vector3(it.scale, it.scale, it.scale));
    im.setMatrixAt(i, this.m);
    if (tinted) {
      // natural variation: darker overall, brightness ±12%, slight yellow / blue-green shift
      const t = it.tint;
      this.col.setRGB(0.68 + t * 0.24 + (t > 0.7 ? 0.05 : 0), 0.74 + t * 0.2, 0.72 + (1 - t) * 0.14);
      im.setColorAt(i, this.col);
    }
  }

  private finish(im: THREE.InstancedMesh, count: number) {
    im.count = count;
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
  }

  /** Low quality: nearer LOD switches */
  low = false;

  /** Swap trees between detailed / mid / billboard versions around the camera, a few times a second. */
  update(dt: number, camPos: THREE.Vector3, force = false) {
    this.lodTimer -= dt;
    if (this.lodTimer > 0 && !force) return;
    this.lodTimer = 0.25;
    const d2 = (this.low ? (GFX.phoneTrees ? LOD_DIST_PHONE : LOD_DIST_LOW) : LOD_DIST).map((d) => d * d);
    for (const set of this.lodSets) {
      // only rebuild (and re-upload) a set when some tree actually changed level: buffer uploads are what
      // costs on integrated GPUs, not this loop
      const last = set.levels.length - 1;
      let changed = force;
      const lv = new Int8Array(set.items.length);
      set.items.forEach((it, i) => {
        const dd = (it.x - camPos.x) ** 2 + (it.z - camPos.z) ** 2;
        let l = 0;
        if (set.tyreStacks) l = dd > (this.low ? 110 : 250) ** 2 ? 1 : 0;
        else while (l < last && dd >= d2[l]) l++;
        lv[i] = l;
        if (l !== set.levelOf[i]) changed = true;
      });
      if (!changed) continue;
      set.levelOf = lv;
      const counts = set.levels.map(() => 0);
      set.items.forEach((it, i) => {
        const l = lv[i];
        for (const im of set.levels[l]) this.place(im, counts[l], it, !!im.instanceColor);
        counts[l]++;
      });
      set.levels.forEach((ims, l) => ims.forEach((im) => this.finish(im, counts[l])));
    }
  }

  /** Dev: which scene objects issue draws (top-level name → meshes, of which shadow casters, triangles). */
  drawBreakdown() {
    let root: THREE.Object3D = this.group;
    while (root.parent) root = root.parent;
    const out: Record<string, { meshes: number; shadow: number; tris: number }> = {};
    root.traverseVisible((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      if ((o.parent as THREE.LOD | null)?.isLOD) {
        const lod = o.parent as THREE.LOD;
        if (lod.levels[lod.getCurrentLevel()]?.object !== o) return;
      }
      if ((mesh as THREE.InstancedMesh).isInstancedMesh && (mesh as THREE.InstancedMesh).count === 0) return;
      // group by the second level under the scene root (World/<part>, Car/<part>); scenery by asset name
      const path: THREE.Object3D[] = [];
      for (let p: THREE.Object3D | null = o; p && p !== root; p = p.parent) path.unshift(p);
      const key = path.includes(this.group) ? `scenery:${o.name}` : path.slice(0, 2).map((p) => p.name || p.type).join('/');
      const e = (out[key] ??= { meshes: 0, shadow: 0, tris: 0 });
      const g = mesh.geometry;
      const tri = (g.index ? g.index.count : g.attributes.position.count) / 3;
      e.meshes++;
      if (mesh.castShadow) e.shadow++;
      e.tris += tri * ((mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1);
    });
    return out;
  }

  /** Visible instance count per asset name (near and _LOD1 listed separately). */
  stats() {
    const counts: Record<string, number> = { ...this.uniqueCounts };
    this.group.children.forEach((o) => {
      const im = o as THREE.InstancedMesh;
      if (im.isInstancedMesh) counts[o.name] = Math.max(counts[o.name] ?? 0, im.count);
    });
    return counts;
  }
}
