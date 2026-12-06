import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const draco = new DRACOLoader().setDecoderPath(`${import.meta.env.BASE_URL}draco/`);
const loader = new GLTFLoader().setDRACOLoader(draco);
const cache = new Map<string, Promise<THREE.Group>>();

export function loadGltfScene(url: string): Promise<THREE.Group> {
  let p = cache.get(url);
  if (!p) {
    p = loader.loadAsync(`${import.meta.env.BASE_URL}${url}`).then((g) => g.scene);
    cache.set(url, p);
  }
  return p;
}

export type LightPart = 'head' | 'tail' | 'brake' | 'reverse' | 'indL' | 'indR';

export interface LightState {
  head: number; // 0 off, 1 low, 2 high
  tail: boolean;
  brake: boolean;
  reverse: boolean;
  indL: boolean; // current blink phase on
  indR: boolean;
}

const ROOF_TIME = 2.6; // s, full open or close
const ROOF_FOLD_ANGLE = THREE.MathUtils.degToRad(168);
const SIDE_GLASS_DROP = 0.34; // m, into the doors
const ease = (a: number, b: number, t: number) => {
  const x = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return x * x * (3 - 2 * x);
};

export type PaintSpec = { color: number; metalness: number; roughness: number; clearcoat: number };

/** Car paint: whole-car matte black by default, or a glossy clear-coated colour from the car config. */
function mattePaint(src: THREE.MeshStandardMaterial, paint?: PaintSpec) {
  const m = paint
    ? new THREE.MeshPhysicalMaterial({
        name: src.name, color: paint.color, metalness: paint.metalness, roughness: paint.roughness,
        clearcoat: paint.clearcoat, clearcoatRoughness: 0.05, envMapIntensity: 1.1,
      })
    : new THREE.MeshPhysicalMaterial({
        name: src.name, color: 0x0d0d0e, metalness: 0, roughness: 0.5, specularIntensity: 0.7, envMapIntensity: 1.0,
        clearcoat: 0.25, clearcoatRoughness: 0.35, // satin: still black, but the body curves catch light
      });
  m.side = src.side;
  return m;
}

const LIGHT_ON: Record<LightPart, number> = { head: 3.2, tail: 1.6, brake: 5.0, reverse: 2.5, indL: 4.0, indR: 4.0 };

/** A visual car instance: cloned GLB with named parts the game drives (wheels, steering wheel, light lenses). */
export class CarModel {
  readonly root = new THREE.Group();
  readonly wheels: THREE.Object3D[] = []; // FL FR RL RR, spin about local X
  readonly pivots: THREE.Group[] = []; // steer about Y, suspension travel on Y
  steeringWheel?: THREE.Object3D;
  private steeringBase = new THREE.Quaternion();
  private lights: { part: LightPart; mat: THREE.MeshStandardMaterial }[] = [];
  readonly wheelRest: THREE.Vector3[] = [];
  private flames: THREE.Mesh[] = [];
  private flameT = 0;
  /** Convertible soft top (hinged at the rear deck) and the side windows that drop before it folds. */
  roof?: THREE.Object3D;
  sideGlass?: THREE.Object3D;
  private roofBase = new THREE.Quaternion();
  private sideGlassY = 0;
  roofTarget = 0; // 0 closed, 1 open
  roofOpen = 0; // animated 0..1
  private readonly paintMats: THREE.MeshPhysicalMaterial[] = [];
  private defaultPaint?: PaintSpec;

  static async create(url: string, paint?: PaintSpec) {
    const src = await loadGltfScene(url);
    return new CarModel(src.clone(true), paint);
  }

  private constructor(scene: THREE.Group, paint?: PaintSpec) {
    this.defaultPaint = paint;
    this.root.name = 'Car';
    this.root.add(scene);
    const byName = new Map<string, THREE.Object3D>();
    scene.traverse((o) => {
      byName.set(o.name.replace(/_LOD1$/, ''), o);
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = !o.name.startsWith('Light_') && !o.name.includes('Glass');
      mesh.receiveShadow = true;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const cloned = mats.map((m) => this.prepareMaterial(m as THREE.MeshStandardMaterial, o.name, paint));
      mesh.material = Array.isArray(mesh.material) ? cloned : cloned[0];
    });

    for (const id of ['FL', 'FR', 'RL', 'RR']) {
      const wheel = byName.get(`Wheel_${id}`);
      if (!wheel) throw new Error(`car model missing Wheel_${id}`);
      const pivot = new THREE.Group();
      pivot.name = `Pivot_${id}`;
      pivot.position.copy(wheel.position);
      this.wheelRest.push(wheel.position.clone());
      scene.add(pivot);
      pivot.add(wheel);
      wheel.position.set(0, 0, 0);
      const caliper = byName.get(`Caliper_${id}`);
      if (caliper) {
        pivot.add(caliper);
        caliper.position.set(0, 0, 0);
      }
      this.wheels.push(wheel);
      this.pivots.push(pivot);
    }
    this.buildFlames(scene, byName.get('Exhaust'));
    this.steeringWheel = byName.get('SteeringWheel');
    this.roof = byName.get('Roof');
    if (this.roof) this.roofBase.copy(this.roof.quaternion);
    this.sideGlass = byName.get('SideGlass');
    if (this.sideGlass) this.sideGlassY = this.sideGlass.position.y;
    if (this.steeringWheel) this.steeringBase.copy(this.steeringWheel.quaternion);
    this.mergeStatic(scene);
  }

  /**
   * Draw-call budget: the GLB has ~75 meshes. Everything that never moves on its own is merged into one mesh
   * per material; animated parts (wheels + calipers, steering wheel, roof, side glass), light lenses (their
   * materials are driven) and flames stay separate. Only the body paint and the tyres cast shadows.
   */
  private mergeStatic(scene: THREE.Object3D) {
    const keep = (o: THREE.Object3D) => /^(Pivot_|Wheel_|Caliper_|SteeringWheel|Roof|SideGlass|Light_)/.test(o.name);
    scene.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(scene.matrixWorld).invert();
    const groups = new Map<string, { mat: THREE.Material; meshes: THREE.Mesh[] }>();
    const walk = (o: THREE.Object3D) => {
      if (keep(o) || this.flames.includes(o as THREE.Mesh)) return;
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && !Array.isArray(mesh.material)) {
        const mat = mesh.material as THREE.Material;
        const g = groups.get(mat.name) ?? { mat, meshes: [] };
        g.meshes.push(mesh);
        groups.set(mat.name, g);
      }
      o.children.forEach(walk);
    };
    scene.children.forEach(walk);
    for (const [name, { mat, meshes }] of groups) {
      if (meshes.length < 2) {
        meshes[0].castShadow = name === 'MAT_Paint';
        continue;
      }
      const hasUv = meshes.every((m) => m.geometry.attributes.uv);
      const geos = meshes.map((m) => {
        let g = m.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
        for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && !(k === 'uv' && hasUv)) g.deleteAttribute(k);
        if (!g.index) g = g.toNonIndexed();
        return g;
      });
      const anyIndexed = geos.some((g) => g.index);
      const merged = mergeGeometries(anyIndexed ? geos.map((g) => (g.index ? g.toNonIndexed() : g)) : geos, false);
      if (!merged) continue;
      const out = new THREE.Mesh(merged, mat);
      out.name = `Merged_${name}`;
      out.castShadow = name === 'MAT_Paint';
      out.receiveShadow = true;
      scene.add(out);
      for (const m of meshes) m.removeFromParent();
    }
    // wheels: only the tyre casts a shadow
    for (const w of this.wheels) w.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.castShadow = !Array.isArray(m.material) && m.material.name === 'MAT_Tyre';
    });
  }

  private prepareMaterial(m: THREE.MeshStandardMaterial, objName: string, paint?: PaintSpec) {
    const mat = m.clone() as THREE.MeshStandardMaterial;
    const name = m.name;
    if (name === 'MAT_Glass') {
      mat.transparent = true;
      mat.opacity = 0.32;
      mat.depthWrite = false;
      mat.side = THREE.DoubleSide;
      mat.roughness = 0.04;
      mat.metalness = 0;
      mat.envMapIntensity = 1.4;
    } else if (name === 'MAT_Paint') {
      const pm = mattePaint(mat, paint);
      this.paintMats.push(pm);
      return pm;
    } else if (name.startsWith('MAT_Light_')) {
      mat.emissiveIntensity = 0;
      mat.toneMapped = true;
      const part: LightPart | null = objName.startsWith('Light_Head') ? 'head'
        : objName.startsWith('Light_Tail') ? 'tail'
        : objName === 'Light_Brake' ? 'brake'
        : objName === 'Light_Reverse' ? 'reverse'
        : /^Light_Ind_(FL|RL)/.test(objName) ? 'indL'
        : /^Light_Ind_(FR|RR)/.test(objName) ? 'indR' : null;
      if (part) this.lights.push({ part, mat });
    }
    return mat;
  }

  /** Nitro exhaust flames: additive cones at the tailpipe tips (hidden until boosting). */
  private buildFlames(scene: THREE.Object3D, exhaust?: THREE.Object3D) {
    scene.updateMatrixWorld(true);
    const box = exhaust ? new THREE.Box3().setFromObject(exhaust) : new THREE.Box3(new THREE.Vector3(-0.3, 0.3, -2.2), new THREE.Vector3(0.3, 0.4, -2.1));
    const inv = new THREE.Matrix4().copy(scene.matrixWorld).invert();
    box.applyMatrix4(inv);
    const y = (box.min.y + box.max.y) / 2;
    const z = box.min.z - 0.02;
    const xs = box.max.x - box.min.x > 0.35 ? [box.min.x + 0.06, box.max.x - 0.06] : [(box.min.x + box.max.x) / 2];
    const outer = new THREE.ConeGeometry(0.1, 0.95, 12, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.47);
    const inner = new THREE.ConeGeometry(0.055, 0.5, 10, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.25);
    const mk = (color: number, opacity: number) => new THREE.MeshBasicMaterial({
      color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    });
    for (const x of xs) {
      const o = new THREE.Mesh(outer, mk(0x3d7bff, 0.75));
      const i = new THREE.Mesh(inner, mk(0xfff0c8, 0.95));
      for (const m of [o, i]) {
        m.position.set(x, y, z);
        m.visible = false;
        m.renderOrder = 5;
        scene.add(m);
        this.flames.push(m);
      }
    }
  }

  setBoost(on: boolean, dt: number) {
    this.flameT += dt;
    for (let k = 0; k < this.flames.length; k++) {
      const f = this.flames[k];
      f.visible = on;
      if (on) {
        const flick = 0.75 + 0.25 * Math.sin(this.flameT * 55 + k * 1.7) + 0.15 * Math.sin(this.flameT * 23 + k);
        f.scale.set(1, 1, flick);
      }
    }
  }

  /** Repaint in place (cinematic colour cycles); undefined = this car's own default paint. */
  setPaint(paint?: PaintSpec) {
    const ref = mattePaint(new THREE.MeshStandardMaterial(), paint ?? this.defaultPaint);
    for (const m of this.paintMats) {
      m.color.copy(ref.color);
      m.metalness = ref.metalness;
      m.roughness = ref.roughness;
      m.clearcoat = ref.clearcoat;
      m.clearcoatRoughness = ref.clearcoatRoughness;
      m.specularIntensity = ref.specularIntensity;
      m.envMapIntensity = ref.envMapIntensity;
    }
    ref.dispose();
  }

  /** Animate the top towards open (1) or closed (0) at the normal rate. */
  roofTo(target: 0 | 1) {
    this.roofTarget = target;
  }

  get hasRoof() {
    return !!this.roof;
  }

  get roofMoving() {
    return this.roofOpen !== this.roofTarget;
  }

  /** Toggle the convertible top; returns true if it is now opening. */
  toggleRoof() {
    this.roofTarget = this.roofTarget > 0.5 ? 0 : 1;
    return this.roofTarget === 1;
  }

  /** Windows drop first (0-30%), then the top lifts, folds back over the deck and stacks flat (20-100%). */
  updateRoof(dt: number) {
    if (!this.roof) return;
    const d = this.roofTarget - this.roofOpen;
    if (d === 0) return;
    const stepT = dt / ROOF_TIME;
    this.roofOpen = Math.abs(d) <= stepT ? this.roofTarget : this.roofOpen + Math.sign(d) * stepT;
    this.poseRoof(this.roofOpen);
  }

  /** Pose the top directly (0 closed .. 1 open), e.g. frame by frame in cinematic renders. */
  setRoof(t: number) {
    if (!this.roof) return;
    this.roofOpen = this.roofTarget = Math.min(1, Math.max(0, t));
    this.poseRoof(this.roofOpen);
  }

  private poseRoof(t: number) {
    if (!this.roof) return;
    if (this.sideGlass) this.sideGlass.position.y = this.sideGlassY - SIDE_GLASS_DROP * ease(0, 0.3, t);
    const r = ease(0.2, 1, t);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -ROOF_FOLD_ANGLE * r);
    this.roof.quaternion.copy(this.roofBase).multiply(q);
    this.roof.scale.set(1, 1 - 0.45 * r, 1 - 0.58 * r); // fabric folds into a flat stack
  }

  /** Update wheel pose: suspension offset (local Y), steering and spin. */
  setWheel(i: number, localY: number, steer: number, spin: number) {
    const p = this.pivots[i];
    p.position.y = localY;
    p.rotation.y = i < 2 ? steer : 0;
    this.wheels[i].rotation.x = spin;
  }

  /** @param position steering-wheel position -1..1 (about ±140° of wheel rotation) */
  setSteeringWheel(position: number) {
    if (!this.steeringWheel) return;
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -position * 2.45);
    this.steeringWheel.quaternion.copy(this.steeringBase).multiply(q);
  }

  setLights(s: LightState) {
    for (const { part, mat } of this.lights) {
      let on = 0;
      if (part === 'head') on = s.head === 0 ? 0.25 : s.head === 1 ? 1 : 1.5; // DRL glow when off
      else if (part === 'tail') on = s.tail ? 1 : 0;
      else if (part === 'brake') on = s.brake ? 1 : 0;
      else if (part === 'reverse') on = s.reverse ? 1 : 0;
      else if (part === 'indL') on = s.indL ? 1 : 0;
      else if (part === 'indR') on = s.indR ? 1 : 0;
      // tail lenses also act as brake lights
      if (part === 'tail' && s.brake) on = 3;
      mat.emissiveIntensity = on * LIGHT_ON[part];
    }
  }
}
