import type { Action } from './Keyboard.ts';
import { goLandscape } from '../ui/landscape.ts';

/** Light state the touch toggles mirror (so their on/off look always matches the car). */
export interface TouchLightState {
  head: number; // 0 off, 1 low, 2 high
  indL: boolean;
  indR: boolean;
  hazard: boolean;
}

type Hold = 'accelerate' | 'brake' | 'left' | 'right' | 'handbrake' | 'boost';

const css = `
.tc{position:fixed;inset:0;z-index:15;pointer-events:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;display:none}
.tc.on{display:block}
/* menus open (pause / settings): the driving buttons would sit on top of them */
body:has(.pm.open) .tc.on{display:none}
/* phones: no backdrop blur anywhere in game (re-blurred every frame over the moving 3D view, at full screen density) */
html.touchui .tc button,html.touchui .hud .panel,html.touchui .pm,html.touchui .rb{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}
html.touchui .hud .panel{background:rgba(9,11,15,.6)}
.tc button{pointer-events:auto;touch-action:none;-webkit-tap-highlight-color:transparent;border:1px solid rgba(255,255,255,.16);background:rgba(16,19,25,.38);color:#eef1f5;font:inherit;border-radius:16px;backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);display:grid;place-items:center;padding:0;margin:0}
.tc button.down{background:rgba(90,169,255,.45);border-color:#9cc9ff}
.tc .top{position:absolute;top:max(6px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);display:flex;gap:6px}
.tc .top button{width:44px;height:38px;font-size:11px;font-weight:600;letter-spacing:.02em;border-radius:11px}
.tc .top button.lit{background:rgba(255,196,80,.42);border-color:#ffd27a;color:#fff}
.tc .top button.blink{background:rgba(255,160,40,.5);border-color:#ffb347}
.tc .steer{position:absolute;left:max(14px,env(safe-area-inset-left));bottom:max(14px,env(safe-area-inset-bottom));display:grid;grid-template-columns:auto auto;gap:10px}
.tc .steer button{width:74px;height:74px;font-size:26px}
/* nitro sits above the steer buttons: left thumb boosts while the right thumb holds the gas */
.tc .steer button.nitro{grid-column:1/3;width:auto;height:42px;font-size:12px;font-weight:700;letter-spacing:.06em}
.tc .pedals{position:absolute;right:max(14px,env(safe-area-inset-right));bottom:max(14px,env(safe-area-inset-bottom));display:grid;grid-template-columns:auto auto;grid-template-rows:auto auto;gap:10px;align-items:end}
.tc .pedals .gas{width:74px;height:116px;font-size:13px;font-weight:700;grid-row:1/3;grid-column:2}
.tc .pedals .brk{width:74px;height:74px;font-size:13px;font-weight:700;grid-row:2;grid-column:1}
.tc .pedals .aux{display:flex;gap:10px;grid-row:1;grid-column:1;justify-content:flex-end}
.tc .pedals .aux button{width:74px;height:42px;font-size:11px;font-weight:600}
.tc .rotate{position:fixed;inset:0;display:none;place-items:center;text-align:center;background:#0b0d10;color:#eef1f5;font-size:18px;line-height:1.5;pointer-events:auto;padding:24px}
.tc .rotate b{display:block;font-size:44px;margin-bottom:10px}
.tc .rotate button.land{margin:22px auto 0;padding:14px 26px;font-size:17px;font-weight:700;background:#2f7de1;border-color:#5aa9ff;border-radius:14px;touch-action:manipulation}
.tc .rotate small{display:block;margin-top:14px;font-size:13px;opacity:.6}
@media (orientation:portrait){.tc.on .rotate{display:grid}}
`;

/**
 * Mobile touch controls (brief §5): steering on the left thumb, pedals on the right, light and camera toggles
 * in a compact top row, 56 px+ targets, true multi-touch (each finger tracked by pointerId), and a landscape
 * prompt in portrait. Same interface as Keyboard (isDown / takePresses); empty screen space is left alone so
 * touch-drag still orbits the camera.
 */
export class TouchControls {
  /** touch input is wanted on coarse-pointer devices, or forced with ?touch=1 (testing on desktop) */
  static wanted() {
    const q = new URLSearchParams(location.search).get('touch');
    if (q === '1') return true;
    if (q === '0') return false;
    return matchMedia('(pointer: coarse)').matches;
  }

  readonly el = document.createElement('div');
  enabled = true;
  /** pointerId -> held action (one finger holds one control; a finger can slide between the steer buttons) */
  private fingers = new Map<number, Hold>();
  private pressed: { action: Action; shift: boolean }[] = [];
  private holdEls = new Map<Hold, HTMLButtonElement>();
  private toggleEls: Record<'head' | 'high' | 'indL' | 'indR' | 'hazard', HTMLButtonElement>;

  constructor(root: HTMLElement) {
    if (!document.getElementById('tc-style')) {
      const st = document.createElement('style');
      st.id = 'tc-style';
      st.textContent = css;
      document.head.appendChild(st);
    }
    this.el.className = 'tc';
    if (TouchControls.wanted()) document.documentElement.classList.add('touchui');
    this.el.dataset.ui = 'touch';
    const top = document.createElement('div');
    top.className = 'top';
    const tap = (label: string, aria: string, action: Action, shift = false) => {
      const b = this.button(label, aria);
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (this.enabled) this.pressed.push({ action, shift });
        b.classList.add('down');
      });
      const up = () => b.classList.remove('down');
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      b.addEventListener('pointerleave', up);
      top.appendChild(b);
      return b;
    };
    this.toggleEls = {
      indL: tap('◀', 'Left indicator', 'indicatorLeft'),
      head: tap('LOW', 'Headlights', 'headlights'),
      high: tap('HIGH', 'High beams', 'headlights', true),
      hazard: tap('⚠', 'Hazards', 'hazards'),
      indR: tap('▶', 'Right indicator', 'indicatorRight'),
    };
    tap('CAM', 'Change camera', 'camera');
    tap('❚❚', 'Pause', 'pause');

    const steer = document.createElement('div');
    steer.className = 'steer';
    const nitro = this.hold('boost', 'NITRO', 'Nitro');
    nitro.classList.add('nitro');
    steer.append(nitro, this.hold('left', '◀', 'Steer left'), this.hold('right', '▶', 'Steer right'));
    const pedals = document.createElement('div');
    pedals.className = 'pedals';
    const aux = document.createElement('div');
    aux.className = 'aux';
    aux.append(this.hold('handbrake', 'HAND', 'Handbrake'));
    const gas = this.hold('accelerate', 'GAS', 'Accelerate');
    gas.classList.add('gas');
    const brk = this.hold('brake', 'BRAKE', 'Brake / reverse');
    brk.classList.add('brk');
    pedals.append(aux, brk, gas);

    const rotate = document.createElement('div');
    rotate.className = 'rotate';
    rotate.innerHTML =
      '<div><b>⟳</b>Turn your device sideways<br>Apex Drive plays in landscape' +
      '<button type="button" class="land">Play in landscape</button>' +
      '<small>If nothing happens, turn on auto-rotate and turn your phone</small></div>';
    rotate.querySelector('button.land')!.addEventListener('click', () => void goLandscape());
    this.el.append(top, steer, pedals, rotate);
    root.appendChild(this.el);
    // a finger sliding between the two steer buttons switches direction without lifting
    addEventListener('pointermove', this.onMove, { passive: false });
    addEventListener('blur', this.releaseAll);
  }

  private button(label: string, aria: string) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.setAttribute('aria-label', aria);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    return b;
  }

  private hold(action: Hold, label: string, aria: string) {
    const b = this.button(label, aria);
    b.dataset.hold = action;
    this.holdEls.set(action, b);
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      b.setPointerCapture?.(e.pointerId);
      this.fingers.set(e.pointerId, action);
      this.refreshHolds();
    });
    const end = (e: PointerEvent) => {
      if (this.fingers.delete(e.pointerId)) this.refreshHolds();
    };
    b.addEventListener('pointerup', end);
    b.addEventListener('pointercancel', end);
    b.addEventListener('lostpointercapture', end);
    return b;
  }

  private onMove = (e: PointerEvent) => {
    const held = this.fingers.get(e.pointerId);
    if (held !== 'left' && held !== 'right') return;
    const other = held === 'left' ? 'right' : 'left';
    const r = this.holdEls.get(other)!.getBoundingClientRect();
    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top - 20 && e.clientY <= r.bottom + 20) {
      this.fingers.set(e.pointerId, other);
      this.refreshHolds();
    }
  };

  private releaseAll = () => {
    this.fingers.clear();
    this.refreshHolds();
  };

  private refreshHolds() {
    const held = new Set(this.fingers.values());
    for (const [a, b] of this.holdEls) b.classList.toggle('down', held.has(a));
  }

  show(on: boolean) {
    this.el.classList.toggle('on', on);
    if (!on) this.releaseAll();
  }

  isDown(action: Action) {
    if (!this.enabled) return false;
    for (const a of this.fingers.values()) if (a === action) return true;
    return false;
  }

  /** Drain one-shot presses since the last call (same shape as Keyboard.takePresses). */
  takePresses() {
    const p = this.pressed;
    this.pressed = [];
    return p;
  }

  /** Mirror the car's light state on the toggles (call each frame or on change). */
  setLights(s: TouchLightState) {
    const t = this.toggleEls;
    t.head.classList.toggle('lit', s.head === 1);
    t.high.classList.toggle('lit', s.head === 2);
    t.indL.classList.toggle('blink', s.indL && !s.hazard);
    t.indR.classList.toggle('blink', s.indR && !s.hazard);
    t.hazard.classList.toggle('lit', s.hazard);
  }

  dispose() {
    removeEventListener('pointermove', this.onMove);
    removeEventListener('blur', this.releaseAll);
    this.el.remove();
  }
}
