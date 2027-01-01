import * as THREE from 'three';

const view = new THREE.Vector3();
/** Convert a fraction of screen height to metres at the marker's camera-space
 * depth. Off-axis bends and boost FOV changes must not magnify distant cues. */
export function markerWidth(camera: THREE.PerspectiveCamera, point: THREE.Vector3, metres: number, far: number, near: number) {
  const depth = -view.copy(point).applyMatrix4(camera.matrixWorldInverse).z;
  const fraction = far + (near - far) / (1 + (metres / 55) ** 1.6);
  return 2 * Math.max(0, depth) * fraction / camera.projectionMatrix.elements[5];
}

export function markerTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}
