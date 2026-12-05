// Convert the game's JPG/PNG textures to KTX2 (Basis Universal) next to the originals.
//   node tools/ktx2-textures.ts            convert what is missing or older than its source
//   node tools/ktx2-textures.ts --force    re-encode everything
// Colour maps -> ETC1S sRGB; ARM/data maps -> ETC1S linear; 1K normal maps -> ETC1S normal-map mode;
// the road's 2K normal map -> UASTC + RDO + Zstd. Files are about the size of the JPGs, VRAM drops ~4-6x.
// Pure WASM encoder (ktx2-encoder) + pure-JS decoders: nothing is installed outside node_modules.
import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { join, extname, basename, relative } from 'node:path';
import { encodeToKTX2 } from 'ktx2-encoder';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

const ROOT = 'public/assets/textures';
const force = process.argv.includes('--force');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

async function decode(buf: Uint8Array, ext: string) {
  if (ext === '.png') {
    const png = PNG.sync.read(Buffer.from(buf));
    return { width: png.width, height: png.height, data: new Uint8Array(png.data) };
  }
  const img = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 });
  return { width: img.width, height: img.height, data: new Uint8Array(img.data) };
}

function kind(file: string): 'normal' | 'data' | 'color' {
  const n = basename(file).toLowerCase();
  if (/nor(_gl)?_|normal/.test(n)) return 'normal';
  if (/arm_|rough|metal|_ao|disp/.test(n)) return 'data';
  return 'color';
}

// foliage/ is baked into the scenery GLBs (embedded PNGs), so only the PBR sets loaded at runtime are converted
const files = walk(ROOT).filter((f) => ['.jpg', '.jpeg', '.png'].includes(extname(f).toLowerCase()) && !/[\\/]foliage[\\/]/.test(f));
let inBytes = 0;
let outBytes = 0;
for (const f of files) {
  const out = f.replace(/\.(jpe?g|png)$/i, '.ktx2');
  if (!force && existsSync(out) && statSync(out).mtimeMs >= statSync(f).mtimeMs) {
    inBytes += statSync(f).size;
    outBytes += statSync(out).size;
    continue;
  }
  const k = kind(f);
  const src = new Uint8Array(readFileSync(f));
  const ext = extname(f).toLowerCase();
  const t0 = Date.now();
  const ktx = await encodeToKTX2(src, {
    imageDecoder: (b: Uint8Array) => decode(b, ext),
    generateMipmap: true,
    isKTX2File: true,
    isYFlip: true, // match TextureLoader (flipY) so UVs and normal-map Y agree with the JPG path
    ...(k === 'normal' && /_2k\./.test(f)
      ? // the road's 2K normal map: UASTC keeps the asphalt grain; RDO + Zstd keep the file size down
        { isUASTC: true, isNormalMap: true, isPerceptual: false, isSetKTX2SRGBTransferFunc: false, enableRDO: true, rdoQualityLevel: 3, needSupercompression: true }
      : k === 'normal'
        ? { isUASTC: false, isNormalMap: true, isPerceptual: false, isSetKTX2SRGBTransferFunc: false, qualityLevel: 255, compressionLevel: 3 }
        : k === 'data'
          ? { isUASTC: false, isPerceptual: false, isSetKTX2SRGBTransferFunc: false, qualityLevel: 128, compressionLevel: 3 }
          : { isUASTC: false, isPerceptual: true, isSetKTX2SRGBTransferFunc: true, qualityLevel: 128, compressionLevel: 3 }),
  });
  writeFileSync(out, ktx);
  inBytes += src.length;
  outBytes += ktx.length;
  console.log(`${relative(ROOT, out).padEnd(44)} ${k.padEnd(6)} ${(src.length / 1024).toFixed(0).padStart(5)} KB -> ${(ktx.length / 1024).toFixed(0).padStart(5)} KB  (${Date.now() - t0} ms)`);
}
console.log(`${files.length} textures: ${(inBytes / 1048576).toFixed(2)} MB source -> ${(outBytes / 1048576).toFixed(2)} MB KTX2`);
