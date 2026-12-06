// Night light pools under street lamps: one additive decal per lamp, draped on the ground, merged into one draw.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LAMP_OFFSET, type Placement } from './scenery.ts';

/** One additive, radial-gradient decal under every street-lamp head, draped on the ground (single draw). */
export function buildLampPools(scenery: Placement[], heightAt: (x: number, z: number) => number) {
  const lamps = scenery.filter((p) => p.asset === 'SM_StreetLight');
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  grad.addColorStop(0.7, 'rgba(255,255,255,0.14)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshBasicMaterial({
    name: 'MAT_LampPool', map: tex, color: new THREE.Color(1.0, 0.78, 0.5).multiplyScalar(0.55),
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    polygonOffset: true, polygonOffsetFactor: -4,
  });
  // Each pool is draped over the ground (road / terrain height per vertex, 1 cm up) instead of a flat sheet
  // floating 12 cm high: a flat sheet drew its glow over the bottom of any tyre standing in it (tyres looked
  // sunk into the road at night) and floated even higher on slopes. All pools merge into one draw.
  const N = 12;
  const SIZE = 20;
  const pools: THREE.BufferGeometry[] = [];
  for (const p of lamps) {
    const s = p.scale;
    const cx = p.x + Math.sin(p.yaw) * LAMP_OFFSET[2] * s;
    const cz = p.z + Math.cos(p.yaw) * LAMP_OFFSET[2] * s;
    // flat ground (city streets + 10 cm curbs): 4x4 cells are enough and keep hundreds of city lamps cheap
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
      const h = heightAt(cx + (i / 4 - 0.5) * SIZE, cz + (j / 4 - 0.5) * SIZE);
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
    const cells = hi - lo < 0.2 ? 4 : N;
    const g = new THREE.PlaneGeometry(SIZE, SIZE, cells, cells).rotateX(-Math.PI / 2);
    const pos = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = cx + pos.getX(i);
      const z = cz + pos.getZ(i);
      pos.setXYZ(i, x, heightAt(x, z) + 0.01, z);
    }
    g.deleteAttribute('normal');
    pools.push(g);
  }
  const im = new THREE.Mesh(mergeGeometries(pools), mat);
  im.name = 'LampPools';
  im.frustumCulled = false;
  im.renderOrder = 2;
  return im;
}

