import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loadGltfScene } from '../vehicles/CarModel.ts';
import type { Placement } from './scenery.ts';

const KITS = ['assets/models/env/props.glb', 'assets/models/env/buildings.glb', 'assets/models/env/vegetation.glb'];
/** Few, large, unique objects: plain meshes. Everything else is instanced. */
const UNIQUE = new Set(['SM_PitGarage', 'SM_Grandstand', 'SM_ControlTower', 'SM_House', 'SM_Shed', 'SM_Gantry_Start']);
/** assets with a far version named <asset>_LOD1 */
const LOD_DIST = 120;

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
    m.alphaToCoverage = true;
    m.depthWrite = true;
    m.side = THREE.DoubleSide;
    m.roughness = 0.9;
    m.metalness = 0;
    if (m.map) {
      m.map.colorSpace = THREE.SRGBColorSpace;
      m.map.anisotropy = 4;
    }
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
  private lodSets: { near: THREE.InstancedMesh[]; far: THREE.InstancedMesh[]; items: Placement[] }[] = [];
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
    for (const list of parts.values()) {
      for (const p of list) {
        const mat = p.material as THREE.MeshStandardMaterial;
        if (mat.name === 'MAT_Lamp' && !this.lampMaterials.includes(mat)) {
          mat.emissiveIntensity = 0.15;
          this.lampMaterials.push(mat);
        }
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
      const far = parts.get(`${asset}_LOD1`);
      const tinted = asset.startsWith('SM_Tree') || asset === 'SM_Bush' || asset === 'SM_Rock';
      const nearMeshes = near.map((part) => this.instanced(asset, part, items.length, true, tinted));
      if (!far) {
        nearMeshes.forEach((im) => items.forEach((it, i) => this.place(im, i, it, tinted)));
        nearMeshes.forEach((im) => this.finish(im, items.length));
        continue;
      }
      const farMeshes = far.map((part) => this.instanced(`${asset}_LOD1`, part, items.length, false, tinted));
      this.lodSets.push({ near: nearMeshes, far: farMeshes, items });
    }
  }

  private instanced(name: string, part: Part, count: number, shadows: boolean, tinted: boolean) {
    const im = new THREE.InstancedMesh(part.geometry, part.material, count);
    im.name = name;
    im.castShadow = shadows;
    im.receiveShadow = true;
    im.frustumCulled = false; // instances span the whole map
    if (tinted) im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    this.group.add(im);
    return im;
  }

  private place(im: THREE.InstancedMesh, i: number, it: Placement, tinted: boolean) {
    this.q.setFromAxisAngle(this.up, it.yaw);
    this.m.compose(new THREE.Vector3(it.x, it.y, it.z), this.q, new THREE.Vector3(it.scale, it.scale, it.scale));
    im.setMatrixAt(i, this.m);
    if (tinted) {
      // natural variation: brightness ±14%, slight yellow/blue-green shift
      const t = it.tint;
      this.col.setRGB(0.86 + t * 0.28 + (t > 0.7 ? 0.06 : 0), 0.88 + t * 0.24, 0.9 + (1 - t) * 0.16);
      im.setColorAt(i, this.col);
    }
  }

  private finish(im: THREE.InstancedMesh, count: number) {
    im.count = count;
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
  }

  /** Swap trees between detailed (near) and simple (far) versions around the camera, a few times a second. */
  update(dt: number, camPos: THREE.Vector3, force = false) {
    this.lodTimer -= dt;
    if (this.lodTimer > 0 && !force) return;
    this.lodTimer = 0.25;
    const d2 = LOD_DIST * LOD_DIST;
    for (const set of this.lodSets) {
      let n = 0;
      let f = 0;
      for (const it of set.items) {
        const near = (it.x - camPos.x) ** 2 + (it.z - camPos.z) ** 2 < d2;
        if (near) {
          for (const im of set.near) this.place(im, n, it, !!im.instanceColor);
          n++;
        } else {
          for (const im of set.far) this.place(im, f, it, !!im.instanceColor);
          f++;
        }
      }
      for (const im of set.near) this.finish(im, n);
      for (const im of set.far) this.finish(im, f);
    }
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
