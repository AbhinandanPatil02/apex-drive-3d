import * as THREE from 'three';
import { GFX } from '../config/gfx.ts';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';

export interface LightingOptions {
  shadowMapSize: number; // 0 = no shadows
}

export type TimeOfDay = 'day' | 'night';

interface PresetValues {
  sunColor: number; sunIntensity: number; dir: THREE.Vector3;
  hemiSky: number; hemiGround: number; hemiIntensity: number;
  fog: number; fogNear: number; fogFar: number;
  envIntensity: number; bgIntensity: number;
  /** 1 = black shadows; lower = softer (moonlit night: tyres must stay readable in the car's own shadow) */
  shadowIntensity: number;
}

const PRESETS: Record<TimeOfDay, PresetValues> = {
  day: {
    sunColor: 0xfff1dc, sunIntensity: 3.2, dir: new THREE.Vector3(-0.45, 0.62, -0.64).normalize(),
    hemiSky: 0xbfd6ff, hemiGround: 0x4a5236, hemiIntensity: 0.35,
    fog: 0xb9c7d6, fogNear: 220, fogFar: 1400, envIntensity: 0.9, bgIntensity: 1.0, shadowIntensity: 1,
  },
  // moonlight: cool, dim, still casting soft shadows; the dark makes headlights and street lamps matter
  night: {
    sunColor: 0xa8bdff, sunIntensity: 1.15, dir: new THREE.Vector3(0.5, 0.55, 0.67).normalize(),
    hemiSky: 0x5a75b0, hemiGround: 0x1a2030, hemiIntensity: 0.6,
    fog: 0x1a2840, fogNear: 90, fogFar: 1000, envIntensity: 1.0, bgIntensity: 1.25, shadowIntensity: 0.5,
  },
};

/**
 * Day / Night presets. Day: HDRI sky for background + reflections, one shadow-casting sun that follows the
 * player. Night: generated starry sky with a moon, moonlight as the shadow light, dark fog; street lamps and
 * headlights carry the scene.
 */
export class Lighting {
  readonly sun = new THREE.DirectionalLight(0xfff1dc, 3.2);
  readonly hemi = new THREE.HemisphereLight(0xbfd6ff, 0x4a5236, 0.35);
  /** car headlight beams (intensity 0 when off, so toggling never recompiles shaders) */
  readonly headlights: THREE.SpotLight[] = [];
  /** soft additive beam cones in front of the lenses (cheap "volumetric" look; the brief's fake for all cars) */
  private coneMat?: THREE.ShaderMaterial;
  private cones: THREE.Mesh[] = [];
  private headLevel = 0;
  preset: TimeOfDay = 'day';
  private readonly sunDir = PRESETS.day.dir.clone();
  private readonly shadowExtent = 38;
  private daySky?: { bg: THREE.Texture; env: THREE.Texture };
  private nightSky?: { bg: THREE.Texture; env: THREE.Texture };
  private renderer?: THREE.WebGLRenderer;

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

  /** Shadow quality at runtime: map size in texels, 0 = no shadows. */
  setShadowMapSize(size: number) {
    const on = size > 0;
    if (on && this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    if (on && !this.sun.castShadow) {
      const s = this.sun.shadow;
      const c = s.camera;
      c.left = c.bottom = -this.shadowExtent;
      c.right = c.top = this.shadowExtent;
      c.near = 1;
      c.far = 220;
      c.updateProjectionMatrix();
      s.bias = -0.0004;
      s.normalBias = 0.03;
      s.radius = 3;
    }
    this.sun.castShadow = on;
  }

  async loadSky(renderer: THREE.WebGLRenderer, url: string) {
    const hdr = await new HDRLoader().loadAsync(`${import.meta.env.BASE_URL}${url}`);
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromEquirectangular(hdr).texture;
    pmrem.dispose();
    this.renderer = renderer;
    this.daySky = { bg: hdr, env };
    this.apply();
  }

  setPreset(p: TimeOfDay) {
    this.preset = p;
    this.apply();
  }

  /** fog distance multiplier (Low quality pulls the fog in to match its shorter view distance) */
  private viewScale = 1;
  setViewScale(s: number) {
    this.viewScale = s;
    this.apply();
  }

  private apply() {
    const v = PRESETS[this.preset];
    this.sun.color.setHex(v.sunColor);
    this.sun.intensity = v.sunIntensity;
    this.sun.shadow.intensity = v.shadowIntensity;
    this.sunDir.copy(v.dir);
    this.hemi.color.setHex(v.hemiSky);
    this.hemi.groundColor.setHex(v.hemiGround);
    this.hemi.intensity = v.hemiIntensity;
    const fog = this.scene.fog as THREE.Fog;
    fog.color.setHex(v.fog);
    fog.near = v.fogNear * this.viewScale;
    fog.far = v.fogFar * this.viewScale;
    if (this.preset === 'night' && !this.nightSky && this.renderer) this.nightSky = buildNightSky(this.renderer, v.dir);
    const sky = this.preset === 'night' ? this.nightSky : this.daySky;
    if (sky) {
      this.scene.background = sky.bg;
      this.scene.environment = sky.env;
    }
    this.scene.environmentIntensity = v.envIntensity;
    this.scene.backgroundIntensity = v.bgIntensity;
    this.setHeadlights(this.headLevel);
  }

  /**
   * Two headlight spots on the car (at its Light_Head_* lenses). Real lights, no shadows (cheap).
   * level: 0 off, 1 dipped, 2 main beam.
   */
  attachHeadlights(root: THREE.Object3D) {
    root.updateMatrixWorld(true);
    const inv = root.matrixWorld.clone().invert();
    const lenses: THREE.Vector3[] = [];
    root.traverse((o) => {
      if (o.name.startsWith('Light_Head')) {
        const b = new THREE.Box3().setFromObject(o);
        if (!b.isEmpty()) lenses.push(b.getCenter(new THREE.Vector3()).applyMatrix4(inv));
      }
    });
    if (lenses.length === 0) {
      const b = new THREE.Box3().setFromObject(root);
      const c = b.getCenter(new THREE.Vector3()).applyMatrix4(inv);
      lenses.push(new THREE.Vector3(-0.6, 0.65, c.z + b.getSize(new THREE.Vector3()).z / 2), new THREE.Vector3(0.6, 0.65, c.z + b.getSize(new THREE.Vector3()).z / 2));
    }
    // left / right pair (merge lenses by side)
    const sides = [lenses.filter((l) => l.x < 0), lenses.filter((l) => l.x >= 0)].filter((s) => s.length);
    for (const side of sides) {
      const pos = side.reduce((a, l) => a.add(l), new THREE.Vector3()).divideScalar(side.length);
      const spot = new THREE.SpotLight(0xfff3e0, 0, 110, 0.5, 0.55, 1.3);
      spot.position.copy(pos);
      spot.target.position.set(pos.x * 1.4, -0.3, pos.z + 24);
      spot.castShadow = false;
      spot.name = 'HeadlightBeam';
      root.add(spot, spot.target);
      this.headlights.push(spot);
      const cone = new THREE.Mesh(beamGeometry(), this.beamMaterial());
      cone.name = 'HeadlightCone';
      cone.position.copy(pos);
      cone.rotation.x = 0.06; // aimed slightly down, like the beam
      cone.renderOrder = 3;
      cone.frustumCulled = false;
      cone.visible = false; // drawn only while it shows (night, lights on): two big additive cones cost fill rate
      root.add(cone);
      this.cones.push(cone);
    }
  }

  private beamMaterial() {
    if (this.coneMat) return this.coneMat;
    this.coneMat = new THREE.ShaderMaterial({
      uniforms: { uIntensity: { value: 0 }, uColor: { value: new THREE.Color(1.0, 0.93, 0.8) } },
      vertexShader: `
        varying float vAlong; varying vec3 vN; varying vec3 vView;
        void main() {
          vAlong = uv.y;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * normal);
          vView = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform float uIntensity; uniform vec3 uColor;
        varying float vAlong; varying vec3 vN; varying vec3 vView;
        void main() {
          // fade out along the beam and towards the silhouette edges (soft, no hard cone outline)
          float along = pow(1.0 - vAlong, 1.6) * smoothstep(0.0, 0.06, vAlong);
          float edge = pow(abs(dot(normalize(vN), normalize(vView))), 1.4);
          gl_FragColor = vec4(uColor * uIntensity * along * edge, 1.0);
        }`,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    return this.coneMat;
  }

  /** cinematic: scales the soft beam cones (0 hides them; the real spot lights stay) */
  beamScale = 1;
  /** cinematic: scales the headlight spot lights */
  spotScale = 1;

  setHeadlights(level: number) {
    this.headLevel = level;
    if (this.coneMat) {
      // beams read at night; in daylight they would only wash the view out
      const night = this.preset === 'night' ? 1 : 0;
      this.coneMat.uniforms.uIntensity.value = (level === 0 ? 0 : level === 1 ? 0.09 : 0.13) * night * this.beamScale;
      for (const c of this.cones) c.visible = this.coneMat.uniforms.uIntensity.value > 0;
    }
    for (const s of this.headlights) {
      // phones by day: no real spot lights at all (every lit pixel of every material would evaluate two spots);
      // toggling visibility changes the shader light count, so this only flips with day / night
      if (!GFX.daySpotlights) s.visible = this.preset === 'night';
      s.intensity = (level === 0 ? 0 : level === 1 ? 260 : 520) * this.spotScale;
      s.angle = level === 2 ? 0.38 : 0.5;
      s.distance = level === 2 ? 190 : 110;
      s.target.position.y = level === 2 ? 0.4 : -0.3;
    }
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

/** Open cone along +Z (lens at the origin), 14 m long, uv.y = 0 at the lens .. 1 at the far end. */
function beamGeometry() {
  const len = 14;
  const g = new THREE.CylinderGeometry(2.6, 0.12, len, 20, 6, true); // radiusTop (far end), radiusBottom (lens)
  g.translate(0, len / 2, 0);
  g.rotateX(Math.PI / 2); // +Y -> +Z
  return g;
}

/** Night sky: deep blue gradient, horizon glow, a few thousand stars and a moon (equirectangular canvas). */
function buildNightSky(renderer: THREE.WebGLRenderer, moonDir: THREE.Vector3) {
  const W = 2048;
  const H = 1024;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#040a1c');
  grad.addColorStop(0.3, '#0c1a36');
  grad.addColorStop(0.47, '#27406a');
  grad.addColorStop(0.5, '#34507c');
  grad.addColorStop(0.53, '#141c2a');
  grad.addColorStop(1, '#080a0e');
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
  // stars (upper half), denser and brighter towards the zenith
  let seed = 1234567;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 4200; i++) {
    const y = Math.pow(rnd(), 1.4) * H * 0.48;
    const x = rnd() * W;
    const b = rnd();
    const a = (0.25 + 0.75 * b * b) * (1 - y / (H * 0.5)) ** 0.5;
    g.fillStyle = `rgba(${200 + rnd() * 55 | 0},${210 + rnd() * 45 | 0},255,${a.toFixed(3)})`;
    const r = b > 0.985 ? 1.6 : b > 0.9 ? 1.1 : 0.7;
    g.fillRect(x, y, r, r);
  }
  // moon: equirect position of moonDir (three.js equirect convention)
  const u = Math.atan2(moonDir.z, moonDir.x) / (2 * Math.PI) + 0.5;
  const v = Math.asin(THREE.MathUtils.clamp(moonDir.y, -1, 1)) / Math.PI + 0.5;
  const mx = u * W;
  const my = (1 - v) * H;
  const glow = g.createRadialGradient(mx, my, 0, mx, my, 140);
  glow.addColorStop(0, 'rgba(190,205,255,0.35)');
  glow.addColorStop(1, 'rgba(190,205,255,0)');
  g.fillStyle = glow;
  g.fillRect(mx - 140, my - 140, 280, 280);
  g.fillStyle = '#eef2ff';
  g.beginPath();
  g.arc(mx, my, 16, 0, Math.PI * 2);
  g.fill();
  const bg = new THREE.CanvasTexture(cv);
  bg.mapping = THREE.EquirectangularReflectionMapping;
  bg.colorSpace = THREE.SRGBColorSpace;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromEquirectangular(bg).texture;
  pmrem.dispose();
  return { bg, env };
}
