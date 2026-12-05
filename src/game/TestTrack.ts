import * as THREE from 'three';
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import { TrackLayout } from './trackLayout.ts';
import { BLOCKS, RAIL_HEIGHT, RAIL_OFFSET, buildTrackPhysics } from './TrackPhysics.ts';

type Rapier = typeof RAPIER_NS;

/**
 * Test track (until the Blender-built environment in M3): ~1.3 km asphalt circuit with edge lines,
 * bumpy grass that matches the physics heightfield, steel guardrails on the corners, ramps and blocks.
 */
export class TestTrack {
  readonly group = new THREE.Group();
  readonly layout = new TrackLayout();
  readonly spawn = { pos: new THREE.Vector3(), yaw: 0 };
  private readonly tex = new THREE.TextureLoader();

  constructor(R: Rapier, world: RAPIER_NS.World, anisotropy: number) {
    this.group.name = 'TestTrack';
    buildTrackPhysics(R, world, this.layout);
    this.buildGround(anisotropy);
    this.buildRoad(anisotropy);
    this.buildRails();
    this.buildBlocks();
    const pose = this.layout.resetPose(0, 8);
    this.spawn.pos.copy(pose.pos);
    this.spawn.yaw = pose.yaw;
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

  private buildGround(anisotropy: number) {
    // world-space UVs so the bumpy patch and the flat outer ground tile seamlessly
    const tile = 9;
    const grass = this.loadPbr('aerial_grass_rock', '1k', 1 / tile, anisotropy);
    grass.color.setRGB(0.82, 0.88, 0.78);
    grass.normalScale.set(0.7, 0.7);

    const hf = this.layout.heightfield;
    const cell = 3;
    const nx = Math.round(hf.sizeX / cell);
    const nz = Math.round(hf.sizeZ / cell);
    const g = new THREE.PlaneGeometry(hf.sizeX, hf.sizeZ, nx, nz);
    g.rotateX(-Math.PI / 2);
    g.translate(hf.minX + hf.sizeX / 2, 0, hf.minZ + hf.sizeZ / 2);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, this.layout.heightAt(x, z) - 0.01);
      uv.setXY(i, x, z);
    }
    g.computeVertexNormals();
    const patch = new THREE.Mesh(g, grass);
    patch.receiveShadow = true;
    patch.name = 'GroundBumpy';

    // flat outer ring (four quads around the bumpy patch)
    const outer = 3000;
    const ring = new THREE.Group();
    const x0 = hf.minX, x1 = hf.minX + hf.sizeX, z0 = hf.minZ, z1 = hf.minZ + hf.sizeZ;
    for (const [ax, az, bx, bz] of [
      [-outer, -outer, outer, z0], [-outer, z1, outer, outer], [-outer, z0, x0, z1], [x1, z0, outer, z1],
    ]) {
      const q = new THREE.PlaneGeometry(bx - ax, bz - az);
      q.rotateX(-Math.PI / 2);
      q.translate((ax + bx) / 2, -0.01, (az + bz) / 2);
      const quv = q.attributes.uv as THREE.BufferAttribute;
      const qp = q.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < qp.count; i++) quv.setXY(i, qp.getX(i), qp.getZ(i));
      const m = new THREE.Mesh(q, grass);
      m.receiveShadow = true;
      ring.add(m);
    }
    this.group.add(patch, ring);
  }

  private ribbon(width: number, offset: number, y: number, segments: number, vScale: number) {
    const curve = this.layout.curve;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    let dist = 0;
    let prev = curve.getPointAt(0);
    for (let i = 0; i <= segments; i++) {
      const t = (i / segments) % 1;
      const p = curve.getPointAt(t);
      const tan = curve.getTangentAt(t);
      const left = new THREE.Vector3(tan.z, 0, -tan.x).normalize();
      dist += p.distanceTo(prev);
      prev = p;
      for (const s of [-1, 1]) {
        const q = p.clone().addScaledVector(left, offset + (s * width) / 2);
        pos.push(q.x, y, q.z);
        uv.push(s < 0 ? 0 : 1, dist / vScale);
      }
      if (i < segments) {
        const a = i * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  private buildRoad(anisotropy: number) {
    const width = this.layout.roadWidth;
    const segs = 1400;
    const asphalt = this.loadPbr('asphalt_track', '2k', 1, anisotropy);
    asphalt.polygonOffset = true;
    asphalt.polygonOffsetFactor = -1;
    const road = new THREE.Mesh(this.ribbon(width, 0, 0.02, segs, width), asphalt);
    road.receiveShadow = true;
    road.name = 'Road';
    const lineMat = new THREE.MeshStandardMaterial({ color: 0xe9e9e4, roughness: 0.55, polygonOffset: true, polygonOffsetFactor: -2 });
    for (const s of [-1, 1]) {
      const line = new THREE.Mesh(this.ribbon(0.18, s * (width / 2 - 0.45), 0.03, segs, 4), lineMat);
      line.receiveShadow = true;
      this.group.add(line);
    }
    // gravel-free dirt shoulder strip so the road edge reads clearly
    const shoulderMat = new THREE.MeshStandardMaterial({ color: 0x5b5446, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1 });
    for (const s of [-1, 1]) {
      const sh = new THREE.Mesh(this.ribbon(1.0, s * (width / 2 + 0.5), 0.012, segs, 4), shoulderMat);
      sh.receiveShadow = true;
      this.group.add(sh);
    }
    const p = this.layout.curve.getPointAt(0);
    const t = this.layout.curve.getTangentAt(0);
    const sf = new THREE.Mesh(new THREE.PlaneGeometry(width - 1, 0.6), lineMat);
    sf.rotation.set(-Math.PI / 2, 0, Math.atan2(t.x, t.z));
    sf.position.set(p.x, 0.035, p.z);
    this.group.add(road, sf);
  }

  /** W-beam guardrails (two-wave steel profile) on posts, matching the physics colliders. */
  private buildRails() {
    const steel = new THREE.MeshStandardMaterial({ color: 0xc4c8cc, metalness: 0.85, roughness: 0.38, side: THREE.DoubleSide });
    const postMat = new THREE.MeshStandardMaterial({ color: 0x8d9196, metalness: 0.7, roughness: 0.5 });
    // profile: (outward offset from the post line towards the road, height)
    const profile: [number, number][] = [
      [0.0, 0.5], [0.07, 0.54], [0.09, 0.58], [0.04, 0.63], [0.09, 0.68], [0.07, 0.72], [0.0, 0.76],
    ];
    const posts: THREE.Matrix4[] = [];
    for (const rail of this.layout.rails) {
      const path = this.layout.railPath(rail, RAIL_OFFSET);
      const pos: number[] = [];
      const idx: number[] = [];
      for (let i = 0; i < path.length; i++) {
        const a = path[Math.max(0, i - 1)];
        const b = path[Math.min(path.length - 1, i + 1)];
        const dir = b.clone().sub(a).normalize();
        // towards the road = opposite of the rail's side offset
        const left = new THREE.Vector3(dir.z, 0, -dir.x);
        const towardRoad = left.multiplyScalar(-rail.side);
        for (const [off, h] of profile) {
          const q = path[i].clone().addScaledVector(towardRoad, off - 0.04);
          pos.push(q.x, h, q.z);
        }
        if (i < path.length - 1) {
          const n = profile.length;
          for (let k = 0; k < n - 1; k++) {
            const a0 = i * n + k;
            const b0 = (i + 1) * n + k;
            idx.push(a0, b0, a0 + 1, a0 + 1, b0, b0 + 1);
          }
        }
        const yaw = Math.atan2(dir.x, dir.z);
        posts.push(new THREE.Matrix4().compose(
          path[i].clone().setY(0.42),
          new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
          new THREE.Vector3(1, 1, 1),
        ));
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, steel);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.name = 'Guardrail';
      this.group.add(mesh);
    }
    const postGeo = new THREE.BoxGeometry(0.12, RAIL_HEIGHT + 0.06, 0.09);
    const inst = new THREE.InstancedMesh(postGeo, postMat, posts.length);
    posts.forEach((m, i) => inst.setMatrixAt(i, m));
    inst.castShadow = inst.receiveShadow = true;
    inst.name = 'GuardrailPosts';
    this.group.add(inst);
  }

  private buildBlocks() {
    const concrete = new THREE.MeshStandardMaterial({ color: 0x9a9b96, roughness: 0.85 });
    const stripe = new THREE.MeshStandardMaterial({ color: 0xb8231d, roughness: 0.6 });
    BLOCKS.forEach((b, i) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(...b.size), b.kind === 'block' && i % 2 ? stripe : concrete);
      m.position.set(...b.pos);
      m.rotation.set(b.pitch, b.yaw, 0, 'YXZ');
      m.castShadow = m.receiveShadow = true;
      this.group.add(m);
    });
  }
}
