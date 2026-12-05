// Download CC0 Poly Haven textures (diffuse / nor_gl / arm JPGs) into public/assets/textures/<id>/.
// Usage: node tools/fetch-polyhaven.ts <res> <id> [<id> ...]     e.g. node tools/fetch-polyhaven.ts 1k pine_bark
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const [res, ...ids] = process.argv.slice(2);
const MAPS: Record<string, string> = { Diffuse: 'diffuse', nor_gl: 'nor_gl', arm: 'arm' };

for (const id of ids) {
  const files = (await (await fetch(`https://api.polyhaven.com/files/${id}`)).json()) as Record<string, any>;
  const dir = join('public', 'assets', 'textures', id);
  mkdirSync(dir, { recursive: true });
  for (const [key, name] of Object.entries(MAPS)) {
    const url = files?.[key]?.[res]?.jpg?.url as string | undefined;
    const out = join(dir, `${name}_${res}.jpg`);
    if (!url) {
      console.log(`${id}: no ${key} ${res}`);
      continue;
    }
    if (existsSync(out)) continue;
    const buf = Buffer.from(await (await fetch(url)).arrayBuffer());
    writeFileSync(out, buf);
    console.log(`${id}/${name}_${res}.jpg ${(buf.length / 1024).toFixed(0)} KB`);
  }
}
