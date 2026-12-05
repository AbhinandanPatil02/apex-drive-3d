import * as THREE from 'three';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';

/**
 * Texture loading with KTX2 (Basis Universal) GPU-compressed textures and a JPG/PNG fallback.
 * `tools/ktx2-textures.ts` writes a .ktx2 next to every runtime texture; on the GPU they stay compressed
 * (BC7/BC1 on desktop, ASTC/ETC2 on phones), so a 1K map takes ~1 MB of VRAM instead of ~5 MB.
 *
 *   initTextures(renderer);                       // once, after the WebGLRenderer exists
 *   const t = loadTexture('assets/textures/x/diffuse_1k.jpg', { srgb: true, repeat: 8 });   // returns at once
 *
 * The returned texture is a placeholder that is filled in when the file arrives (works with materials created
 * immediately). Both loaders go through THREE.DefaultLoadingManager, so the loading screen tracks them.
 */
let ktx2: KTX2Loader | null = null;
const fallback = new THREE.TextureLoader();
let useKtx2 = true;

export function initTextures(renderer: THREE.WebGLRenderer) {
  if (ktx2) return;
  ktx2 = new KTX2Loader().setTranscoderPath(`${import.meta.env.BASE_URL}basis/`).detectSupport(renderer);
  if (new URLSearchParams(location.search).get('ktx2') === '0') useKtx2 = false; // debug / comparison switch
}

export interface TextureOptions {
  srgb?: boolean;
  repeat?: number;
  anisotropy?: number;
  wrap?: THREE.Wrapping;
}

/** stats for the budget overlay / tests */
export const textureStats = { ktx2: 0, fallback: 0, failed: 0 };

function apply(t: THREE.Texture, o: TextureOptions) {
  const wrap = o.wrap ?? THREE.RepeatWrapping;
  t.wrapS = t.wrapT = wrap;
  if (o.repeat) t.repeat.set(o.repeat, o.repeat);
  if (o.anisotropy) t.anisotropy = o.anisotropy;
  t.colorSpace = o.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return t;
}

/**
 * url: the JPG/PNG path relative to BASE_URL. Uses the .ktx2 twin when KTX2 is set up, else (or on error) the
 * original file. Returns a texture right away; its image data is swapped in when loaded.
 */
export function loadTexture(url: string, o: TextureOptions = {}): THREE.Texture {
  const full = `${import.meta.env.BASE_URL}${url}`;
  const out = apply(new THREE.Texture(), o);
  out.name = url;
  const fromImage = () =>
    fallback.load(
      full,
      (t) => {
        out.image = t.image;
        out.needsUpdate = true;
        textureStats.fallback++;
      },
      undefined,
      () => textureStats.failed++,
    );
  if (!ktx2 || !useKtx2) {
    fromImage();
    return out;
  }
  ktx2.load(
    full.replace(/\.(jpe?g|png)$/i, '.ktx2'),
    (ct) => {
      // turn the placeholder into a compressed texture (three.js keys off the instance flag, which is exactly
      // what the CompressedTexture constructor sets) and carry the transcoded mip chain across by reference
      const c = ct as THREE.CompressedTexture;
      const o2 = out as unknown as THREE.CompressedTexture;
      (o2 as { isCompressedTexture: boolean }).isCompressedTexture = true;
      o2.image = c.image;
      o2.mipmaps = c.mipmaps;
      o2.format = c.format;
      o2.type = c.type;
      o2.minFilter = c.minFilter;
      o2.magFilter = c.magFilter;
      o2.generateMipmaps = false;
      o2.flipY = false;
      o2.needsUpdate = true;
      textureStats.ktx2++;
    },
    undefined,
    () => fromImage(),
  );
  return out;
}

/** PBR set as exported by Poly Haven: diffuse (sRGB), OpenGL normal, ARM (AO / roughness / metalness). */
export function loadPbrSet(dir: string, res: string, o: Omit<TextureOptions, 'srgb'> = {}) {
  const base = `assets/textures/${dir}/`;
  return {
    map: loadTexture(`${base}diffuse_${res}.jpg`, { ...o, srgb: true }),
    normalMap: loadTexture(`${base}nor_gl_${res}.jpg`, o),
    arm: loadTexture(`${base}arm_${res}.jpg`, o),
  };
}
