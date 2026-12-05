import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';

export interface LightingOptions {
  shadowMapSize: number; // 0 = no shadows
}

/** Day preset: HDRI sky for background + reflections, one shadow-casting sun that follows the player. */
export class Lighting {
  readonly sun = new THREE.DirectionalLight(0xfff1dc, 3.2);
  readonly hemi = new THREE.HemisphereLight(0xbfd6ff, 0x4a5236, 0.35);
  private readonly sunDir = new THREE.Vector3(-0.45, 0.62, -0.64).normalize();
  private readonly shadowExtent = 38;

  constructor(private scene: THREE.Scene, opts: LightingOptions) {
    this.sun.castShadow = opts.shadowMapSize > 0;
    if (this.sun.castShadow) {
      const s = this.sun.shadow;
      s.mapSize.set(opts.shadowMapSize, opts.shadowMapSize);
      const c = s.camera;
      c.left = c.bottom = -this.shadowExtent;
      c.right = c.top = this.shadowExtent;
      c.near = 1;
      c.far = 220;
      s.bias = -0.0004;
      s.normalBias = 0.03;
      s.radius = 3;
    }
    scene.add(this.sun, this.sun.target, this.hemi);
    scene.fog = new THREE.Fog(0xb9c7d6, 220, 1400);
  }

  async loadSky(renderer: THREE.WebGLRenderer, url: string) {
    const hdr = await new HDRLoader().loadAsync(`${import.meta.env.BASE_URL}${url}`);
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromEquirectangular(hdr).texture;
    pmrem.dispose();
    this.scene.environment = env;
    this.scene.environmentIntensity = 0.9;
    this.scene.background = hdr;
    this.scene.backgroundIntensity = 1.0;
  }

  /** Keep a tight shadow frustum centred on the player, snapped to texels to avoid shimmering. */
  follow(target: THREE.Vector3) {
    const size = this.sun.shadow.mapSize.x || 1024;
    const texel = (this.shadowExtent * 2) / size;
    const snapped = new THREE.Vector3(
      Math.round(target.x / texel) * texel,
      Math.round(target.y / texel) * texel,
      Math.round(target.z / texel) * texel,
    );
    this.sun.target.position.copy(snapped);
    this.sun.position.copy(snapped).addScaledVector(this.sunDir, 120);
    this.sun.target.updateMatrixWorld();
  }
}
