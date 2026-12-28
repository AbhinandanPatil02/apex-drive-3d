// Positions are fractions of the available travel, excluding button size and safe areas.
export type Point = { x: number; y: number };
export type TouchLayout = { wheel: boolean; positions: Record<string, Point> };
const KEY = 'apex-drive-3d.touch.v1';
let session: TouchLayout | undefined;

export function readLayout(): TouchLayout {
  if (session) return structuredClone(session);
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (typeof value?.wheel === 'boolean' && value.positions && typeof value.positions === 'object') {
      const positions: Record<string, Point> = {};
      for (const [id, point] of Object.entries(value.positions) as [string, Point][]) {
        if (Number.isFinite(point?.x) && Number.isFinite(point?.y)) positions[id] = point;
      }
      return { wheel: value.wheel, positions };
    }
  } catch { /* defaults */ }
  return { wheel: false, positions: {} };
}

export function saveLayout(layout: TouchLayout) {
  session = structuredClone(layout);
  dispatchEvent(new CustomEvent('apex-touch-layout', { detail: session }));
  try {
    localStorage.setItem(KEY, JSON.stringify(session));
    return true;
  } catch {
    return false;
  }
}

export const clamp = (v: number) => Math.max(0, Math.min(1, v));

export function place(button: HTMLElement, point?: Point) {
  // Percentage translations refer to the control itself, offsets to the pad.
  const x = clamp(point?.x ?? 0) * 100;
  const y = clamp(point?.y ?? 0) * 100;
  button.style.inset = point ? `${y}% auto auto ${x}%` : '';
  button.style.transform = point ? `translate(-${x}%, -${y}%)` : '';
}

export function applyLayout(pad: HTMLElement, layout: TouchLayout) {
  for (const button of pad.querySelectorAll<HTMLButtonElement>('[data-control]')) {
    const id = button.dataset.control!;
    button.hidden = id === 'wheel' ? !layout.wheel : (id === 'left' || id === 'right') && layout.wheel;
    place(button, layout.positions[id]);
  }
}
