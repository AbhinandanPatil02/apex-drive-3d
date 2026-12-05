import * as THREE from 'three';
import type RAPIER_NS from '@dimforge/rapier3d-compat';

type Rapier = typeof RAPIER_NS;

/**
 * M1 test track: textured grass ground, a closed asphalt circuit (~1.3 km) with edge lines,
 * concrete barriers and a couple of ramps to exercise the suspension.
 * Replaced by the full Blender-built environment in M3.
 */
export class TestTrack {
  readonly group = new THREE.Group();
  readonly spawn = { pos: new THREE.Vector3(), yaw: 0 };
  readonly curve: THREE.CatmullRomCurve3;
  private readonly tex = new THREE.TextureLoader();

  constructor(private R: Rapier, private world: RAPIER_NS.World, anisotropy: number) {
    this.group.name = 'TestTrack';
    const pts = [
      [0, 0], [0, 180], [40, 260], [140, 300], [240, 260], [260, 170], [200, 110], [190, 40],
      [250, -30], [240, -140], [150, -200], [40, -180], [0, -100],
    ].map(([x, z]) => new THREE.Vector3(x, 0, z));
    this.curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
    this.buildGround(anisotropy);
    this.buildRoad(anisotropy);
    this.buildObstacles();
    const p0 = this.curve.getPointAt(0.02);
    const t0 = this.curve.getTangentAt(0.02);
    this.spawn.pos.set(p0.x, 0.6, p0.z);
    this.spawn.yaw = Math.atan2(t0.x, t0.z);
  }

  get length() {
    return this.curve.getLength();
  }

  private loadPbr(dir: string, res: string, repeat: THREE.Vector2, anisotropy: number) {
    const base = `${import.meta.env.BASE_URL}assets/textures/${dir}/`;
    const set = (t: THREE.Texture, srgb = false) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.copy(repeat);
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
    const size = 2400;
    const mat = this.loadPbr('aerial_grass_rock', '1k', new THREE.Vector2(size / 9, size / 9), anisotropy);
    mat.color.setRGB(0.82, 0.88, 0.78);
    mat.normalScale.set(0.6, 0.6);
    const geo = new THREE.PlaneGeometry(size, size);
    geo.rotateX(-Math.PI / 2);
    const ground = new THREE.Mesh(geo, mat);
    ground.receiveShadow = true;
    ground.name = 'Ground';
    this.group.add(ground);
    this.world.createCollider(this.R.ColliderDesc.cuboid(size / 2, 1, size / 2).setTranslation(0, -1, 0).setFriction(0.9));
  }

  private ribbon(width: number, offset: number, y: number, segments: number, vScale: number) {
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const up = new THREE.Vector3(0, 1, 0);
    let dist = 0;
    let prev = this.curve.getPointAt(0);
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const p = this.curve.getPointAt(t % 1);
      const tan = this.curve.getTangentAt(t % 1);
      const left = new THREE.Vector3().crossVectors(up, tan).normalize();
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
    const width = 13;
    const segs = 1400;
    const asphalt = this.loadPbr('asphalt_track', '2k', new THREE.Vector2(1, 1), anisotropy);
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
    // start/finish line
    const p = this.curve.getPointAt(0);
    const t = this.curve.getTangentAt(0);
    const sf = new THREE.Mesh(new THREE.PlaneGeometry(width - 1, 0.6), lineMat);
    sf.rotation.set(-Math.PI / 2, 0, Math.atan2(t.x, t.z));
    sf.position.set(p.x, 0.035, p.z);
    this.group.add(road, sf);
  }

  private buildObstacles() {
    const concrete = new THREE.MeshStandardMaterial({ color: 0x9a9b96, roughness: 0.85 });
    const stripe = new THREE.MeshStandardMaterial({ color: 0xb8231d, roughness: 0.6 });
    const add = (w: number, h: number, d: number, pos: THREE.Vector3, yaw: number, pitch = 0, mat = concrete) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.copy(pos);
      m.rotation.set(pitch, yaw, 0, 'YXZ');
      m.castShadow = m.receiveShadow = true;
      this.group.add(m);
      this.world.createCollider(
        this.R.ColliderDesc.cuboid(w / 2, h / 2, d / 2)
          .setTranslation(pos.x, pos.y, pos.z)
          .setRotation(new THREE.Quaternion().setFromEuler(m.rotation))
          .setFriction(0.6),
      );
    };
    // barriers along the outside of the first straight
    for (let i = 0; i < 18; i++) {
      const t = 0.03 + i * 0.006;
      const p = this.curve.getPointAt(t);
      const tan = this.curve.getTangentAt(t);
      const right = new THREE.Vector3(-tan.z, 0, tan.x);
      const yaw = Math.atan2(tan.x, tan.z);
      add(0.6, 0.8, 3.8, p.clone().addScaledVector(right, 9.2).setY(0.4), yaw, 0, i % 2 ? concrete : stripe);
    }
    // two ramps in the open field next to the start
    add(6, 0.4, 9, new THREE.Vector3(-30, 0.55, 60), 0, -0.13);
    add(6, 0.4, 7, new THREE.Vector3(-45, 0.35, 90), 0, 0.09);
    // a few blocks to bump into
    for (const [x, z] of [[-28, 20], [-36, 28], [-24, 34]]) add(2, 1.2, 2, new THREE.Vector3(x, 0.6, z), 0.4);
  }
}
