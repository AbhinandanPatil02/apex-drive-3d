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

const HOOD_OPEN_ANGLE = THREE.MathUtils.degToRad(52);

/** Black-cherry pearl paint: gloss black base under a clear coat, with a deep-red glow in the curves and
 *  edges that turn away from the viewer, the way a red-pearl black flips. */
function pearlPaint(src: THREE.MeshStandardMaterial, paint?: THREE.ColorRepresentation) {
  const m = new THREE.MeshPhysicalMaterial({
    name: src.name,
    color: paint ?? 0x070708,
    metalness: 0,
    roughness: 0.32,
    specularIntensity: 0.5,
    specularColor: new THREE.Color(0xffd8d8),
    clearcoat: 1,
    clearcoatRoughness: 0.03,
    envMapIntensity: 1.3,
  });
  m.side = src.side;
  // Red pearl flip: panels turning away from the camera (curves, edges, shaded flanks) glow deep red.
  // A view-angle rim in the shader, not MeshPhysical sheen, because sheen is lit by the blue sky and reads purple.
  m.onBeforeCompile = (shader) => {
    shader.uniforms.pearlColor = { value: new THREE.Color(0xe0141a) };
    shader.uniforms.pearlStrength = { value: 0.12 };
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform vec3 pearlColor;\nuniform float pearlStrength;\nvoid main() {')
      .replace('#include <opaque_fragment>', `
        float pearlFacing = saturate(dot(normalize(normal), normalize(vViewPosition)));
        // turned-away panels: recolour the (sky-blue) reflection to red at the same brightness, then add a faint glow
        float pearlTint = pow(1.0 - pearlFacing, 2.6) * 0.75;
        float pearlLum = dot(outgoingLight, vec3(0.2126, 0.7152, 0.0722));
        outgoingLight = mix(outgoingLight, pearlColor * pearlLum * 1.6, pearlTint);
        float pearlRim = pow(1.0 - pearlFacing, 3.5) * smoothstep(0.0, 0.25, pearlFacing);
        outgoingLight += pearlColor * pearlRim * pearlStrength;
        #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'pearl-red-v4';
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
  /** Bonnet panel, hinged at the windshield end (local X axis). */
  hood?: THREE.Object3D;
  private hoodBase = new THREE.Quaternion();
  hoodTarget = 0; // 0 closed, 1 open
  hoodOpen = 0; // animated 0..1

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
    this.buildFlames(scene, byName.get('Exhaust'));
    this.steeringWheel = byName.get('SteeringWheel');
    this.hood = byName.get('Hood');
    if (this.hood) this.hoodBase.copy(this.hood.quaternion);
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
      return pearlPaint(mat, paint);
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

  /** Toggle the bonnet; returns true if it is now opening. */
  toggleHood() {
    this.hoodTarget = this.hoodTarget > 0.5 ? 0 : 1;
    return this.hoodTarget === 1;
  }

  /** Animate the bonnet: eased over ~0.7 s, settles exactly at the stop. */
  updateHood(dt: number) {
    if (!this.hood) return;
    const d = this.hoodTarget - this.hoodOpen;
    if (d === 0) return;
    const stepT = dt / 0.7;
    this.hoodOpen = Math.abs(d) <= stepT ? this.hoodTarget : this.hoodOpen + Math.sign(d) * stepT;
    const t = this.hoodOpen;
    const eased = t * t * (3 - 2 * t);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -HOOD_OPEN_ANGLE * eased);
    this.hood.quaternion.copy(this.hoodBase).multiply(q);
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
