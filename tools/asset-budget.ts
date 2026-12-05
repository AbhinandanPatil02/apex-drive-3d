// Asset budget check (brief §0 performance targets / M8): first-download size, GLB triangle counts per LOD,
// texture resolutions. Prints a table and writes reports/asset-budget.md; exits 1 if a hard budget is broken.
//   npm run budget            (runs `vite build` first so the code size is current)
//   node tools/asset-budget.ts --no-build
import { readdirSync, readFileSync, statSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, relative, extname, basename } from 'node:path';

const PUB = 'public';
const DIST = 'dist';
const MB = 1048576;

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const size = (f: string) => statSync(f).size;
const sum = (fs: string[]) => fs.reduce((a, f) => a + size(f), 0);
const mb = (b: number) => (b / MB).toFixed(2);

// ------------------------------------------------------------------ GLB parsing (JSON chunk only)
interface Gltf {
  meshes?: { name?: string; primitives: { indices?: number; attributes: Record<string, number>; mode?: number }[] }[];
  accessors?: { count: number }[];
  nodes?: { mesh?: number; children?: number[]; name?: string }[];
  scenes?: { nodes: number[] }[];
  images?: { uri?: string; mimeType?: string; bufferView?: number; name?: string }[];
  extensionsUsed?: string[];
}
function readGltf(file: string): Gltf {
  const b = readFileSync(file);
  if (b.readUInt32LE(0) !== 0x46546c67) throw new Error(`${file}: not a GLB`);
  const len = b.readUInt32LE(12);
  return JSON.parse(b.subarray(20, 20 + len).toString('utf8')) as Gltf;
}
/** triangles drawn for the whole scene (meshes counted once per node that uses them) */
function triangles(g: Gltf) {
  const perMesh = (g.meshes ?? []).map((m) =>
    m.primitives.reduce((t, p) => {
      if (p.mode !== undefined && p.mode !== 4) return t;
      const n = p.indices !== undefined ? g.accessors![p.indices].count : g.accessors![p.attributes.POSITION].count;
      return t + n / 3;
    }, 0),
  );
  let total = 0;
  const seen = new Set<number>();
  const visit = (i: number) => {
    if (seen.has(i)) return;
    seen.add(i);
    const n = g.nodes![i];
    if (n.mesh !== undefined) total += perMesh[n.mesh];
    n.children?.forEach(visit);
  };
  for (const s of g.scenes ?? []) s.nodes.forEach(visit);
  return Math.round(total);
}

// ------------------------------------------------------------------ texture resolution (KTX2 / JPG / PNG headers)
function imageSize(file: string): [number, number] | null {
  const b = readFileSync(file);
  const ext = extname(file).toLowerCase();
  if (ext === '.ktx2') return [b.readUInt32LE(20), b.readUInt32LE(24)];
  if (ext === '.png') return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (ext === '.jpg' || ext === '.jpeg') {
    let i = 2;
    while (i < b.length) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      const l = b.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
      i += 2 + l;
    }
  }
  return null;
}

// ------------------------------------------------------------------ run
if (!process.argv.includes('--no-build')) {
  const { execSync } = await import('node:child_process');
  execSync('npm run build', { stdio: 'ignore' });
}

type Row = { item: string; value: string; budget: string; ok: boolean | null };
const rows: Row[] = [];
const fail: string[] = [];
const check = (item: string, value: number, limit: number, fmt: (n: number) => string, budget: string, hard = true) => {
  const ok = value <= limit;
  rows.push({ item, value: fmt(value), budget, ok });
  if (!ok && hard) fail.push(`${item}: ${fmt(value)} > ${budget}`);
};

// first download: what a player fetches to drive one race (every car's GLBs counted, as multiplayer can show all)
const code = walk(join(DIST, 'assets')).filter((f) => /\.(js|css|wasm)$/.test(f) && !/draco/.test(f));
const decoders = [...walk(join(PUB, 'draco')), ...walk(join(PUB, 'basis'))];
const hdr = walk(join(PUB, 'assets/hdri'));
const allTex = walk(join(PUB, 'assets/textures'));
const runtimeTex = allTex.filter((f) => {
  const e = extname(f).toLowerCase();
  if (e === '.ktx2') return true;
  if (/[\\/]foliage[\\/]/.test(f)) return false; // embedded in vegetation.glb
  return (e === '.jpg' || e === '.png') && !existsSync(f.replace(/\.(jpe?g|png)$/i, '.ktx2'));
});
const models = walk(join(PUB, 'assets/models')).filter((f) => f.endsWith('.glb'));
const audio = walk(join(PUB, 'assets/audio'));
const cats: [string, string[]][] = [
  ['Code (JS/CSS/WASM bundles)', code],
  ['Decoders (Draco, Basis)', decoders],
  ['HDRI sky', hdr],
  ['Textures (KTX2, fallbacks excluded)', runtimeTex],
  ['Models (all GLBs, every car + LOD1)', models],
  ['Audio files', audio],
];
const total = cats.reduce((a, [, fs]) => a + sum(fs), 0);
check('First download, worst case', total, 40 * MB, (n) => `${mb(n)} MB`, '≤ 40 MB');

// per GLB triangles
const tris: { file: string; tris: number; budget: string; ok: boolean }[] = [];
for (const f of models) {
  const n = basename(f, '.glb');
  const t = triangles(readGltf(f));
  const isCar = /[\\/]cars[\\/]/.test(f);
  const lod1 = n.endsWith('_lod1');
  // brief: player car LOD0 about 40–70k, remote/distant LOD1 about 10–15k; scenery kits are instanced sets
  const [lo, hi, label] = isCar ? (lod1 ? [0, 15000, '≤ 15k'] : [0, 70000, '≤ 70k']) : [0, Infinity, 'kit (instanced)'];
  const ok = t >= lo && t <= hi;
  tris.push({ file: relative(PUB, f).replace(/\\/g, '/'), tris: t, budget: label, ok });
  if (!ok) fail.push(`${n}: ${t} triangles > ${label}`);
}

// texture resolution: 1K by default, 2K only for the road (and car details)
const texRes: { file: string; res: string; ok: boolean }[] = [];
for (const f of allTex.filter((x) => extname(x).toLowerCase() === '.ktx2' || /[\\/]foliage[\\/]/.test(x))) {
  const s = imageSize(f);
  if (!s) continue;
  const big = Math.max(...s);
  const ok = big <= 1024 || (big <= 2048 && /asphalt|road/.test(f));
  texRes.push({ file: relative(PUB, f).replace(/\\/g, '/'), res: `${s[0]}×${s[1]}`, ok });
  if (!ok) fail.push(`${f}: ${s[0]}×${s[1]} (1K default, 2K only for the road)`);
}
const hdrRes = hdr.map((f) => basename(f)).join(', ');

// ------------------------------------------------------------------ report
const lines: string[] = [];
lines.push('# Asset budget report', '', `Generated by \`npm run budget\` (tools/asset-budget.ts). Budgets from the brief §0.`, '');
lines.push('## First download', '', '| Category | Files | Size |', '|---|---:|---:|');
for (const [name, fs] of cats) lines.push(`| ${name} | ${fs.length} | ${mb(sum(fs))} MB |`);
lines.push(`| **Total (worst case)** | | **${mb(total)} MB** of 40 MB ${total <= 40 * MB ? '✅' : '❌'} |`, '');
const oneCar = total - sum(models.filter((f) => /[\\/]cars[\\/]/.test(f))) + Math.max(...models.filter((f) => /cars[\\/][a-z]+\.glb$/.test(f)).map(size));
lines.push(`Single-player, one car (no other cars' models): about ${mb(oneCar)} MB.`, '');
lines.push('## Models (triangles)', '', '| GLB | Triangles | Budget |', '|---|---:|---|');
for (const t of tris) lines.push(`| ${t.file} | ${t.tris.toLocaleString('en-US')} | ${t.budget} ${t.ok ? '✅' : '❌'} |`);
lines.push('', 'Scenery kits are instanced or merged at runtime; the live scene totals (draw calls / visible triangles per quality preset) are checked in-game by tests/m8-budget.spec.ts.', '');
lines.push('## Textures', '', '| Texture | Resolution | |', '|---|---|---|');
for (const t of texRes) lines.push(`| ${t.file} | ${t.res} | ${t.ok ? '✅' : '❌'} |`);
lines.push('', `HDRI: ${hdrRes}.`, '');
lines.push(fail.length ? `## ❌ Over budget\n\n${fail.map((f) => `- ${f}`).join('\n')}` : '## ✅ Everything is within budget');
mkdirSync('reports', { recursive: true });
writeFileSync('reports/asset-budget.md', lines.join('\n') + '\n');

console.log(`First download (worst case): ${mb(total)} MB / 40 MB   single car: ${mb(oneCar)} MB`);
for (const [name, fs] of cats) console.log(`  ${name.padEnd(40)} ${mb(sum(fs)).padStart(7)} MB  (${fs.length} files)`);
console.log('Models:');
for (const t of tris) console.log(`  ${t.file.padEnd(40)} ${String(t.tris).padStart(8)} tris  ${t.budget} ${t.ok ? 'ok' : 'OVER'}`);
console.log(`Textures: ${texRes.length} checked, ${texRes.filter((t) => !t.ok).length} over`);
console.log(fail.length ? `OVER BUDGET:\n  ${fail.join('\n  ')}` : 'All within budget. Report: reports/asset-budget.md');
process.exit(fail.length ? 1 : 0);
