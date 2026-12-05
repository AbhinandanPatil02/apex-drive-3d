import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

/**
 * Clamps the HDR frame before bloom: tiny specular hot spots (sun on chrome / glass) can exceed half-float range
 * (Inf), and the bloom blur spreads Inf/NaN across the whole screen (black frame). 32 is far above anything
 * that should glow, so the look is unchanged.
 */
const ClampShader = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      c.rgb = clamp(c.rgb, 0.0, 32.0); // also maps NaN to 0 on the GPUs we target
      gl_FragColor = vec4(c.rgb, 1.0);
    }`,
};
import type { Quality } from '../config/settings.ts';

/**
 * Post-processing per graphics preset (brief §10):
 *  - Low: none (straight to the screen, the renderer's MSAA)
 *  - Medium: light bloom (lamps, brake lights, nitro) + SMAA
 *  - High: ambient occlusion (GTAO, half resolution) + light bloom + SMAA
 * The HDR scene is rendered into a half-float target; OutputPass applies the renderer's ACES tone mapping
 * and sRGB conversion. Draw-call stats cover all passes (info.autoReset is off; reset once per frame).
 */
export class PostFx {
  private composer?: EffectComposer;
  private quality: Quality = 'low';
  private w = 1;
  private h = 1;

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private camera: THREE.PerspectiveCamera) {
    renderer.info.autoReset = false;
  }

  get enabled() {
    return !!this.composer;
  }

  setQuality(q: Quality) {
    if (q === this.quality && (q === 'low') === !this.composer) return;
    this.quality = q;
    this.composer?.dispose();
    this.composer = undefined;
    if (q === 'low') return;
    const r = this.renderer;
    // the main pass keeps its depth so AO can reuse it (no second scene render = no extra draw calls)
    const depth = new THREE.DepthTexture(this.w, this.h);
    depth.type = THREE.UnsignedIntType;
    const target = new THREE.WebGLRenderTarget(this.w, this.h, { type: THREE.HalfFloatType, depthTexture: depth });
    const c = new EffectComposer(r, target);
    c.setPixelRatio(r.getPixelRatio());
    c.setSize(this.w, this.h);
    c.addPass(new RenderPass(this.scene, this.camera));
    if (q === 'high') {
      // RenderPass draws into the composer's read buffer (renderTarget2); normals are reconstructed from depth
      const ao = new GTAOPass(this.scene, this.camera, this.w, this.h, { depthTexture: c.renderTarget2.depthTexture! });
      ao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 1, scale: 1 });
      ao.blendIntensity = 0.7;
      c.addPass(ao);
    }
    c.addPass(new ShaderPass(ClampShader));
    // threshold above 1 (HDR): only real light sources bloom, not the bright sky or white paint
    const bloom = new UnrealBloomPass(new THREE.Vector2(this.w / 2, this.h / 2), 0.35, 0.4, 2.6);
    c.addPass(bloom);
    c.addPass(new OutputPass());
    // SMAA on both (three's FXAA shader trips D3D compiler warnings under ANGLE; SMAA is as cheap and sharper)
    c.addPass(new SMAAPass());
    this.composer = c;
  }

  setSize(w: number, h: number) {
    this.w = w;
    this.h = h;
    if (this.composer) {
      this.composer.setPixelRatio(this.renderer.getPixelRatio());
      this.composer.setSize(w, h);
    }
  }

  render(dt: number) {
    this.renderer.info.reset();
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.composer?.dispose();
    this.composer = undefined;
  }
}
