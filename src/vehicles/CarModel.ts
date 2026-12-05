import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';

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

  static async create(url: string, paint?: THREE.ColorRepresentation) {
    const src = await loadGltfScene(url);
    return new CarModel(src.clone(true), paint);
  }

  private constructor(scene: THREE.Group, paint?: THREE.ColorRepresentation) {
    this.root.name = 'Car';
    this.root.add(scene);
    const byName = new Map<string, THREE.Object3D>();
    scene.traverse((o) => {
      byName.set(o.name.replace(/_LOD1$/, ''), o);
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = !o.name.startsWith('Light_') && o.name !== 'Glass';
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
    this.steeringWheel = byName.get('SteeringWheel');
    if (this.steeringWheel) this.steeringBase.copy(this.steeringWheel.quaternion);
  }

  private prepareMaterial(m: THREE.MeshStandardMaterial, objName: string, paint?: THREE.ColorRepresentation) {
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
      if (paint) mat.color.set(paint);
      mat.envMapIntensity = 1.15;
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
