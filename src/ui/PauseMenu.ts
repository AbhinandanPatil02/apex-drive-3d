import { DEFAULT_BINDINGS, type Action } from '../controls/Keyboard.ts';
import { editTouchLayout } from './TouchEditor.ts';
import { presetValues, type Quality, type Settings, type ShadowQuality } from '../config/settings.ts';
import { CAMERA_LABELS, CAMERA_MODES, type CameraMode } from '../camera/CameraRig.ts';

export interface PauseMenuHooks {
  resume(): void;
  restart(): void;
  toMenu(): void;
  setCamera(mode: CameraMode): void;
  cameraMode(): CameraMode;
  /** settings changed (already mutated in place): apply + save */
  changed(s: Settings, what: 'graphics' | 'camera' | 'audio' | 'controls'): void;
  click(): void;
}

const ACTION_LABELS: Record<Action, string> = {
  accelerate: 'Accelerate', brake: 'Brake / Reverse', left: 'Steer left', right: 'Steer right', handbrake: 'Handbrake',
  boost: 'Nitro', headlights: 'Headlights (Shift = high beam)', roof: 'Roof (convertible)', mute: 'Mute',
  indicatorLeft: 'Left indicator', indicatorRight: 'Right indicator', hazards: 'Hazards', camera: 'Change camera',
  reset: 'Reset car', pause: 'Pause', timeOfDay: 'Day / Night', nextCar: 'Next car',
};

const css = `
.pm{position:fixed;inset:0;display:none;place-items:center;background:rgba(4,6,10,.55);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);z-index:20;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#eef1f5}
.pm.open{display:grid}
.pm .card{width:min(720px,calc(100vw - 32px));max-height:calc(100vh - 32px);overflow:auto;background:rgba(14,17,22,.94);border:1px solid rgba(255,255,255,.08);border-radius:16px;box-shadow:0 20px 60px rgba(0,0,0,.5)}
.pm header{display:flex;align-items:center;justify-content:space-between;padding:18px 22px 6px;position:sticky;top:0;z-index:1;background:rgba(14,17,22,.98)}
.pm h2{margin:0;font-size:20px;font-weight:650;letter-spacing:.02em}
.pm nav{display:flex;gap:4px;padding:8px 18px 0;flex-wrap:wrap;border-bottom:1px solid rgba(255,255,255,.07)}
.pm nav button{background:none;border:0;color:#9aa4b1;font:inherit;font-size:14px;padding:10px 12px;border-bottom:2px solid transparent;cursor:pointer}
.pm nav button.on{color:#eef1f5;border-color:#5aa9ff}
.pm section{display:none;padding:16px 22px 22px}
.pm section.on{display:block}
.pm .btns{display:grid;gap:10px}
.pm .btn{background:#1f242d;border:1px solid rgba(255,255,255,.08);color:#eef1f5;font:inherit;font-size:15px;padding:12px 16px;border-radius:10px;cursor:pointer;text-align:left;min-height:48px}
.pm .btn:hover,.pm .btn:focus-visible{background:#283040;outline:none}
.pm .btn.primary{background:#2f6fd6;border-color:#2f6fd6}
.pm .btn.primary:hover{background:#3b7be3}
.pm .row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:9px 0;border-bottom:1px solid rgba(255,255,255,.05);font-size:14px}
.pm .row:last-child{border-bottom:0}
.pm .row label{color:#c9d0d9}
.pm .seg{display:inline-flex;background:#1a1f27;border-radius:9px;padding:3px;gap:2px}
.pm .seg button{background:none;border:0;color:#9aa4b1;font:inherit;font-size:13px;padding:7px 12px;border-radius:7px;cursor:pointer}
.pm .seg button.on{background:#2f6fd6;color:#fff}
.pm input[type=range]{width:200px;accent-color:#5aa9ff}
.pm .val{width:44px;text-align:right;color:#9aa4b1;font-variant-numeric:tabular-nums;font-size:13px}
.pm .key{min-width:96px;background:#1f242d;border:1px solid rgba(255,255,255,.1);color:#eef1f5;font:13px ui-monospace,Consolas,monospace;padding:7px 10px;border-radius:8px;cursor:pointer}
.pm .key.wait{border-color:#5aa9ff;color:#5aa9ff}
.pm .hint{color:#9aa4b1;font-size:12px;margin-top:10px}
.pm .toggle{width:44px;height:26px;border-radius:13px;background:#2a303a;border:0;position:relative;cursor:pointer}
.pm .toggle::after{content:"";position:absolute;left:3px;top:3px;width:20px;height:20px;border-radius:50%;background:#c9d0d9;transition:left .15s}
.pm .toggle.on{background:#2f6fd6}
.pm .toggle.on::after{left:21px;background:#fff}
`;

const keyName = (code: string) =>
  code.replace(/^Key/, '').replace(/^Digit/, '').replace('Arrow', '↑ ').replace('↑ Up', '↑').replace('↑ Down', '↓')
    .replace('↑ Left', '←').replace('↑ Right', '→').replace('ShiftLeft', 'L Shift').replace('ShiftRight', 'R Shift')
    .replace('ControlLeft', 'L Ctrl').replace('ControlRight', 'R Ctrl');

/** Pause menu: Resume / Restart / Camera / Graphics / Audio / Controls (rebinding) / Return to menu. */
export class PauseMenu {
  readonly root = document.createElement('div');
  private waiting: { action: Action; slot: number; el: HTMLElement } | null = null;
  isOpen = false;
  /** standalone = the main menu's Settings screen: no Game tab, no in-game camera view, a Close button */
  private standalone: boolean;

  constructor(parent: HTMLElement, private settings: Settings, private bindings: Record<Action, string[]>, private hooks: PauseMenuHooks,
    opts: { standalone?: boolean } = {}) {
    this.standalone = opts.standalone ?? false;
    if (!document.getElementById('pm-css')) {
      const st = document.createElement('style');
      st.id = 'pm-css';
      st.textContent = css;
      document.head.appendChild(st);
    }
    this.root.className = 'pm';
    this.root.dataset.testid = 'pause-menu';
    this.root.innerHTML = `<div class="card" role="dialog" aria-modal="true" aria-label="Paused">
      <header><h2>${this.standalone ? 'Settings' : 'Paused'}</h2><button class="btn" data-act="close" data-testid="pm-close" style="min-height:0;padding:8px 14px">${this.standalone ? 'Close' : '◀ Back to game'}</button></header>
      <nav>${['Game', 'Camera', 'Graphics', 'Audio', 'Controls'].map((t, i) => `<button data-tab="${i}" class="${i ? '' : 'on'}">${t}</button>`).join('')}</nav>
      <section class="on" data-sec="0"><div class="btns">
        <button class="btn primary" data-act="resume" data-testid="pm-resume">Resume</button>
        <button class="btn" data-act="restart" data-testid="pm-restart">Restart (back to the grid)</button>
        <button class="btn" data-act="menu" data-testid="pm-menu">Return to menu</button>
      </div><div class="hint">Esc or the pause button toggles this menu. Settings are saved automatically.</div></section>
      <section data-sec="1"></section>
      <section data-sec="2"></section>
      <section data-sec="3"></section>
      <section data-sec="4"></section>
    </div>`;
    parent.appendChild(this.root);
    this.root.querySelectorAll<HTMLButtonElement>('nav button').forEach((b) =>
      b.addEventListener('click', () => this.tab(Number(b.dataset.tab))),
    );
    this.root.querySelector('[data-act=resume]')!.addEventListener('click', () => this.hooks.resume());
    this.root.querySelector('[data-act=close]')?.addEventListener('click', () => this.hooks.resume());
    if (this.standalone) (this.root.querySelector('nav button[data-tab="0"]') as HTMLElement).style.display = 'none';
    this.root.querySelector('[data-act=restart]')!.addEventListener('click', () => this.hooks.restart());
    this.root.querySelector('[data-act=menu]')!.addEventListener('click', () => this.hooks.toMenu());
    this.root.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button')) this.hooks.click();
    });
    window.addEventListener('keydown', this.onKey, true);
    this.render();
  }

  /** In game: always opens on Resume / Restart. Standalone: Camera, or the tab asked for (4 = Controls). */
  open(tab = this.standalone ? 1 : 0) {
    this.isOpen = true;
    this.render();
    this.tab(tab);
    this.root.classList.add('open');
    (this.root.querySelector(this.standalone ? '[data-act=close]' : '[data-act=resume]') as HTMLElement).focus();
  }

  dispose() {
    window.removeEventListener('keydown', this.onKey, true);
    this.root.remove();
  }

  close() {
    this.isOpen = false;
    this.waiting = null;
    this.root.classList.remove('open');
  }

  private tab(i: number) {
    this.root.querySelectorAll('nav button').forEach((b, k) => b.classList.toggle('on', k === i));
    this.root.querySelectorAll('section').forEach((s, k) => s.classList.toggle('on', k === i));
  }

  /** key capture while rebinding (captures before the game sees the key) */
  private onKey = (e: KeyboardEvent) => {
    if (!this.isOpen) return;
    if (document.querySelector('.touch-editor[open]')) return;
    if (!this.waiting) {
      if (this.bindings.pause.includes(e.code) && !e.repeat) {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.hooks.resume();
      }
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    const w = this.waiting;
    this.waiting = null;
    if (e.code !== 'Escape' || w.action === 'pause') {
      // a key can only do one thing: remove it from any other action
      for (const a of Object.keys(this.bindings) as Action[]) {
        this.bindings[a] = this.bindings[a].filter((c) => c !== e.code);
      }
      const list = this.bindings[w.action];
      list[w.slot] = e.code;
      this.bindings[w.action] = list.filter(Boolean);
      this.saveBindings();
    }
    this.renderControls();
  };

  private saveBindings() {
    const out: Record<string, string[]> = {};
    for (const a of Object.keys(this.bindings) as Action[]) {
      if (JSON.stringify(this.bindings[a]) !== JSON.stringify(DEFAULT_BINDINGS[a])) out[a] = [...this.bindings[a]];
    }
    this.settings.bindings = out;
    this.hooks.changed(this.settings, 'controls');
  }

  private render() {
    this.renderCamera();
    this.renderGraphics();
    this.renderAudio();
    this.renderControls();
  }

  private seg<T extends string>(sec: HTMLElement, label: string, opts: [T, string][], cur: T, set: (v: T) => void, testid: string) {
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = `<label>${label}</label><div class="seg" data-testid="${testid}">${opts.map(([v, t]) => `<button data-v="${v}" class="${v === cur ? 'on' : ''}">${t}</button>`).join('')}</div>`;
    row.querySelectorAll<HTMLButtonElement>('button').forEach((b) =>
      b.addEventListener('click', () => {
        set(b.dataset.v as T);
        row.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      }),
    );
    sec.appendChild(row);
  }

  private slider(sec: HTMLElement, label: string, min: number, max: number, step: number, cur: number, fmt: (v: number) => string, set: (v: number) => void, testid: string) {
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = `<label>${label}</label><span style="display:flex;align-items:center;gap:10px"><input type="range" min="${min}" max="${max}" step="${step}" value="${cur}" data-testid="${testid}"><span class="val">${fmt(cur)}</span></span>`;
    const input = row.querySelector('input')!;
    const val = row.querySelector('.val')!;
    input.addEventListener('input', () => {
      const v = Number(input.value);
      val.textContent = fmt(v);
      set(v);
    });
    // arrow keys etc. adjust the slider, they must not drive the car
    input.addEventListener('keydown', (e) => e.stopPropagation());
    sec.appendChild(row);
  }

  private toggle(sec: HTMLElement, label: string, cur: boolean, set: (v: boolean) => void, testid: string) {
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = `<label>${label}</label><button class="toggle ${cur ? 'on' : ''}" role="switch" aria-checked="${cur}" data-testid="${testid}"></button>`;
    const b = row.querySelector('button')!;
    b.addEventListener('click', () => {
      const v = !b.classList.contains('on');
      b.classList.toggle('on', v);
      b.setAttribute('aria-checked', String(v));
      set(v);
    });
    sec.appendChild(row);
  }

  private section(i: number) {
    const s = this.root.querySelector(`section[data-sec="${i}"]`) as HTMLElement;
    s.innerHTML = '';
    return s;
  }

  private renderCamera() {
    const s = this.section(1);
    const S = this.settings;
    if (!this.standalone) this.seg(s, 'View', CAMERA_MODES.map((m) => [m, CAMERA_LABELS[m]] as [CameraMode, string]), this.hooks.cameraMode(), (m) => this.hooks.setCamera(m), 'pm-camera');
    const pct = (v: number) => `${Math.round(v * 100)}%`;
    this.slider(s, 'Chase distance', 0.6, 1.8, 0.05, S.cameraDistance, pct, (v) => { S.cameraDistance = v; this.hooks.changed(S, 'camera'); }, 'pm-cam-dist');
    this.slider(s, 'Chase height', 0.6, 1.8, 0.05, S.cameraHeight, pct, (v) => { S.cameraHeight = v; this.hooks.changed(S, 'camera'); }, 'pm-cam-height');
    this.slider(s, 'Camera orbit sensitivity', 0.2, 3, 0.1, S.cameraSensitivity, (v) => v.toFixed(1), (v) => { S.cameraSensitivity = v; this.hooks.changed(S, 'camera'); }, 'pm-cam-sens');
    this.slider(s, 'Mouse look sensitivity', 0.2, 3, 0.1, S.mouseSensitivity, (v) => v.toFixed(1), (v) => { S.mouseSensitivity = v; this.hooks.changed(S, 'camera'); }, 'pm-mouse-sens');
  }

  private renderGraphics() {
    const s = this.section(2);
    const S = this.settings;
    this.seg<Quality>(s, 'Quality preset', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']], S.quality, (q) => {
      S.quality = q;
      Object.assign(S, presetValues(q));
      this.hooks.changed(S, 'graphics');
      this.renderGraphics(); // preset updates the other rows
    }, 'pm-quality');
    this.seg<ShadowQuality>(s, 'Shadows', [['off', 'Off'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']], S.shadows, (v) => {
      S.shadows = v;
      this.hooks.changed(S, 'graphics');
    }, 'pm-shadows');
    this.slider(s, 'Resolution scale', 0.5, 1, 0.05, S.resolutionScale, (v) => `${Math.round(v * 100)}%`, (v) => {
      S.resolutionScale = v;
      this.hooks.changed(S, 'graphics');
    }, 'pm-res');
    this.seg<string>(s, 'Frame rate', [['30', '30'], ['60', '60'], ['0', 'Unlimited']], String(S.frameCap), (v) => {
      S.frameCap = Number(v);
      this.hooks.changed(S, 'graphics');
    }, 'pm-framecap');
    this.toggle(s, 'FPS counter', S.showFps, (v) => { S.showFps = v; this.hooks.changed(S, 'graphics'); }, 'pm-fps');
  }

  private renderAudio() {
    const s = this.section(3);
    const S = this.settings;
    const pct = (v: number) => `${Math.round(v * 100)}%`;
    this.slider(s, 'Master volume', 0, 1, 0.05, S.masterVolume, pct, (v) => { S.masterVolume = v; this.hooks.changed(S, 'audio'); }, 'pm-vol-master');
    this.slider(s, 'Engine volume', 0, 1, 0.05, S.engineVolume, pct, (v) => { S.engineVolume = v; this.hooks.changed(S, 'audio'); }, 'pm-vol-engine');
    this.slider(s, 'Effects volume', 0, 1, 0.05, S.sfxVolume, pct, (v) => { S.sfxVolume = v; this.hooks.changed(S, 'audio'); }, 'pm-vol-sfx');
    this.toggle(s, 'Mute', S.muted, (v) => { S.muted = v; this.hooks.changed(S, 'audio'); }, 'pm-mute');
  }

  private renderControls() {
    const s = this.section(4);
    const mobile = document.createElement('div');
    mobile.className = 'row';
    mobile.innerHTML = '<label>Touch steering &amp; buttons</label><button class="btn primary" data-testid="edit-layout">Edit mobile layout</button>';
    mobile.querySelector('button')!.onclick = () => {
      if (this.waiting) {
        this.waiting = null;
        this.renderControls();
      }
      editTouchLayout();
    };
    s.appendChild(mobile);
    for (const a of Object.keys(ACTION_LABELS) as Action[]) {
      if (!this.bindings[a]) continue;
      const row = document.createElement('div');
      row.className = 'row';
      const keys = this.bindings[a];
      const slots = a === 'pause' ? 1 : 2;
      row.innerHTML = `<label>${ACTION_LABELS[a]}</label><span style="display:flex;gap:6px">${Array.from({ length: slots }, (_, i) =>
        `<button class="key" data-slot="${i}" data-testid="bind-${a}-${i}">${keys[i] ? keyName(keys[i]) : '—'}</button>`).join('')}</span>`;
      row.querySelectorAll<HTMLButtonElement>('.key').forEach((b) =>
        b.addEventListener('click', () => {
          this.root.querySelectorAll('.key.wait').forEach((x) => x.classList.remove('wait'));
          b.classList.add('wait');
          b.textContent = 'press a key…';
          this.waiting = { action: a, slot: Number(b.dataset.slot), el: b };
        }),
      );
      s.appendChild(row);
    }
    const reset = document.createElement('button');
    reset.className = 'btn';
    reset.style.marginTop = '14px';
    reset.textContent = 'Reset all keys to defaults';
    reset.dataset.testid = 'bind-reset';
    reset.addEventListener('click', () => {
      for (const a of Object.keys(DEFAULT_BINDINGS) as Action[]) this.bindings[a] = [...DEFAULT_BINDINGS[a]];
      this.saveBindings();
      this.renderControls();
    });
    s.appendChild(reset);
    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.textContent = 'Click a key box, then press the new key (Esc cancels). A key used elsewhere is moved to this action.';
    s.appendChild(hint);
  }
}
