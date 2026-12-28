import type { Action } from './Keyboard.ts';
import { goLandscape } from '../ui/landscape.ts';
import { readLayout, applyLayout, type TouchLayout } from './TouchLayout.ts';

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
body:has(.pm.open) .tc.on:not(.editing){display:none}
/* phones: no backdrop blur anywhere in game (re-blurred every frame over the moving 3D view, at full screen density) */
html.touchui .tc button,html.touchui .hud .panel,html.touchui .pm,html.touchui .rb{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}
html.touchui .hud .panel{background:rgba(9,11,15,.6)}
.tc button{pointer-events:auto;touch-action:none;-webkit-tap-highlight-color:transparent;border:1px solid rgba(255,255,255,.16);background:rgba(16,19,25,.38);color:#eef1f5;font:inherit;border-radius:16px;backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);display:grid;place-items:center;padding:0;margin:0}
.tc button.down{background:rgba(90,169,255,.45);border-color:#9cc9ff}
.tc .pad{position:absolute;inset:max(6px,env(safe-area-inset-top)) max(8px,env(safe-area-inset-right)) max(8px,env(safe-area-inset-bottom)) max(8px,env(safe-area-inset-left))}
.tc .pad button{position:absolute}
.tc .pad button[hidden]{display:none}
.tc .top button{top:0;left:calc(50% + var(--offset) * 50px - 22px)}
.tc .top button{width:44px;height:38px;font-size:11px;font-weight:600;letter-spacing:.02em;border-radius:11px}
@media (max-width:640px) and (orientation:landscape){
  .tc .top button{width:36px;left:calc(50% + var(--offset) * 39px + 6px);font-size:10px}
}
.tc .top button.lit{background:rgba(255,196,80,.42);border-color:#ffd27a;color:#fff}
.tc .top button.blink{background:rgba(255,160,40,.5);border-color:#ffb347}
.tc .steer button{width:74px;height:74px;font-size:26px;bottom:6px;left:6px}
.tc .steer [data-hold=right]{left:90px}
.tc .steer .wheel{width:136px;height:136px;border-radius:50%;left:12px;background:#10172088}
.tc .wheel svg{width:100%;height:100%;pointer-events:none;transition:transform .16s}
.tc .wheel.down svg{transition:none}
.tc .pedals button{right:6px;bottom:6px;width:78px;height:78px;font-size:12px;font-weight:700;letter-spacing:.04em}
.tc .pedals .brk,.tc .pedals [data-hold=handbrake]{right:94px}
.tc .pedals .nitro,.tc .pedals [data-hold=handbrake]{height:46px;bottom:92px}
.tc .pedals .nitro{background:#124b89a8;border-color:#7bc6ff;color:#e3f5ff}
.tc .pedals .nitro.down{background:#238cff}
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
  private active = true;
  set enabled(value: boolean) {
    this.active = value;
    if (!value) this.releaseAll();
  }
  get enabled() { return this.active; }
  readonly pad = document.createElement('div');
  private wheel!: HTMLButtonElement;
  private wheelPointer?: number;
  private wheelValue = 0;
  get steering() { return this.enabled ? this.wheelValue : 0; }
  /** pointerId -> held action (one finger holds one control; a finger can slide between the steer buttons) */
  private fingers = new Map<number, Hold>();
  private pressed: { action: Action; shift: boolean }[] = [];
  private holdEls = new Map<Hold, HTMLButtonElement>();
  private toggleEls: Record<'head' | 'high' | 'indL' | 'indR' | 'hazard', HTMLButtonElement>;

  constructor(root: HTMLElement, editing = false) {
    if (!document.getElementById('tc-style')) {
      const st = document.createElement('style');
      st.id = 'tc-style';
      st.textContent = css;
      document.head.appendChild(st);
    }
    this.el.className = 'tc';
    this.pad.className = 'pad';
    if (TouchControls.wanted()) document.documentElement.classList.add('touchui');
    this.el.dataset.ui = 'touch';
    const top = document.createElement('div');
    top.className = 'top';
    const tap = (label: string, aria: string, action: Action, shift = false) => {
      const b = this.button(label, aria);
      b.dataset.control = shift ? 'high' : action;
      b.style.setProperty('--offset', String(top.childElementCount - 3));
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
    this.wheel = this.button('', 'Steering wheel');
    this.wheel.className = 'wheel';
    this.wheel.dataset.control = 'wheel';
    this.wheel.innerHTML = `<svg viewBox="0 0 120 120" fill="none" stroke="#e2eaf4" stroke-width="8">
      <circle cx="60" cy="60" r="51"/><path d="M10 53L60 60L110 53M60 60V110"/>
      <circle cx="60" cy="60" r="15" fill="#203247" stroke-width="4"/>
      <path d="M60 4V16" stroke="#56bcff" stroke-width="10"/></svg>`;
    steer.append(this.hold('left', '◀', 'Steer left'), this.hold('right', '▶', 'Steer right'), this.wheel);
    const pedals = document.createElement('div');
    pedals.className = 'pedals';
    const gas = this.hold('accelerate', 'GAS', 'Accelerate');
    gas.classList.add('gas');
    const brk = this.hold('brake', 'BRAKE', 'Brake / reverse');
    brk.classList.add('brk');
    pedals.append(this.hold('handbrake', 'HAND', 'Handbrake'), nitro, brk, gas);

    const rotate = document.createElement('div');
    rotate.className = 'rotate';
    rotate.innerHTML =
      '<div><b>⟳</b>Turn your device sideways<br>Apex Drive plays in landscape' +
      '<button type="button" class="land">Play in landscape</button>' +
      '<small>If nothing happens, turn on auto-rotate and turn your phone</small></div>';
    rotate.querySelector('button.land')!.addEventListener('click', () => void goLandscape());
    this.pad.append(top, steer, pedals);
    this.el.append(this.pad, rotate);
    root.appendChild(this.el);
    applyLayout(this.pad, readLayout());
    if (editing) {
      this.el.classList.add('editing');
      return;
    }
    this.wheel.addEventListener('pointerdown', e => {
      if (!this.enabled || this.wheelPointer !== undefined) return;
      e.preventDefault();
      this.wheel.setPointerCapture(e.pointerId);
      this.wheelPointer = e.pointerId;
      this.wheel.classList.add('down');
      this.turn(e.clientX);
    });
    this.wheel.addEventListener('lostpointercapture', e => {
      if (e.pointerId === this.wheelPointer) this.centerWheel();
    });
    addEventListener('apex-touch-layout', this.onLayout);
    // a finger sliding between the two steer buttons switches direction without lifting
    addEventListener('pointermove', this.onMove, { passive: false });
    addEventListener('blur', this.releaseAll);
  }

  private onLayout = (event: Event) => {
    this.releaseAll();
    applyLayout(this.pad, (event as CustomEvent<TouchLayout>).detail);
  };

  private turn(x: number) {
    const box = this.wheel.getBoundingClientRect();
    const offset = (box.left + box.width / 2 - x) / (box.width * .42);
    this.wheelValue = Math.sign(offset) * Math.min(1, Math.max(0, (Math.abs(offset) - .06) / .94));
    this.wheel.querySelector('svg')!.style.transform = `rotate(${-110 * this.wheelValue}deg)`;
  }

  private centerWheel() {
    this.wheelPointer = undefined;
    this.wheelValue = 0;
    this.wheel.classList.remove('down');
    this.wheel.querySelector('svg')!.style.transform = '';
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
    b.dataset.control = action;
    this.holdEls.set(action, b);
    b.addEventListener('pointerdown', (e) => {
      if (!this.enabled) return;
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
    if (this.wheelPointer === e.pointerId) return this.turn(e.clientX);
    const held = this.fingers.get(e.pointerId);
    if (held !== 'left' && held !== 'right' && held !== 'accelerate' && held !== 'boost') return;
    const other: Hold = held === 'left' ? 'right' : held === 'right' ? 'left' : held === 'boost' ? 'accelerate' : 'boost';
    const r = this.holdEls.get(other)!.getBoundingClientRect();
    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
      this.fingers.set(e.pointerId, other);
      this.refreshHolds();
    }
  };

  private releaseAll = () => {
    this.fingers.clear();
    this.centerWheel();
    this.pressed = [];
    this.refreshHolds();
  };

  private refreshHolds() {
    const held = new Set(this.fingers.values());
    if (held.has('boost')) held.add('accelerate');
    for (const [a, b] of this.holdEls) b.classList.toggle('down', held.has(a));
  }

  show(on: boolean) {
    this.el.classList.toggle('on', on);
    if (!on) this.releaseAll();
  }

  isDown(action: Action) {
    if (!this.enabled) return false;
    for (const a of this.fingers.values()) if (a === action || (a === 'boost' && action === 'accelerate')) return true;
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
    removeEventListener('apex-touch-layout', this.onLayout);
    removeEventListener('pointermove', this.onMove);
    removeEventListener('blur', this.releaseAll);
    this.el.remove();
  }
}
