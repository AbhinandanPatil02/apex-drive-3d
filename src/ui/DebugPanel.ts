import type { CarConfig } from '../config/cars.ts';

interface Param {
  label: string;
  get: (c: CarConfig) => number;
  set: (c: CarConfig, v: number) => void;
  min: number;
  max: number;
  step: number;
}

const p = (label: string, path: string, min: number, max: number, step: number): Param => {
  const keys = path.split('.');
  return {
    label, min, max, step,
    get: (c) => keys.reduce<any>((o, k) => o[k], c) as number,
    set: (c, v) => {
      const last = keys[keys.length - 1];
      const obj = keys.slice(0, -1).reduce<any>((o, k) => o[k], c);
      obj[last] = v;
    },
  };
};

const PARAMS: Param[] = [
  p('Grip front', 'tyres.gripFront', 0.5, 2.5, 0.01),
  p('Grip rear', 'tyres.gripRear', 0.5, 2.5, 0.01),
  p('Handbrake rear grip', 'tyres.handbrakeGripRear', 0.1, 1.5, 0.01),
  p('Side stiffness', 'tyres.sideStiffness', 0.2, 2, 0.01),
  p('Corner scrub', 'tyres.scrub', 0, 0.5, 0.005),
  p('Steer drag', 'tyres.steerDrag', 0, 0.3, 0.005),
  p('Spring stiffness', 'suspension.stiffness', 10, 80, 0.5),
  p('Damping (bump)', 'suspension.compression', 0.5, 10, 0.1),
  p('Damping (rebound)', 'suspension.relaxation', 0.5, 12, 0.1),
  p('Rest length', 'suspension.restLength', 0.15, 0.45, 0.005),
  p('Anti-roll front', 'suspension.antiRollFront', 0, 80000, 500),
  p('Anti-roll rear', 'suspension.antiRollRear', 0, 80000, 500),
  p('Brake force', 'brakes.maxForce', 5000, 40000, 250),
  p('Brake bias front', 'brakes.frontBias', 0.4, 0.8, 0.01),
  p('Handbrake force', 'brakes.handbrakeForce', 0, 15000, 100),
  p('Max steer (rad)', 'steering.maxAngle', 0.2, 0.8, 0.01),
  p('Steer fade speed', 'steering.fadeSpeed', 3, 30, 0.5),
  p('Steer rate (locks/s)', 'steering.rate', 0.5, 8, 0.1),
  p('Steer return rate', 'steering.returnRate', 0.5, 8, 0.1),
  p('Yaw damping', 'steering.yawDamping', 0, 2, 0.05),
  p('Turn assist (rad/s)', 'assist.yawMax', 0, 2.5, 0.05),
  p('Turn assist fade (m/s)', 'assist.fadeSpeed', 10, 80, 1),
  p('Grip assist', 'assist.align', 0, 5, 0.1),
  p('Nitro push (m/s²)', 'nitro.accel', 0, 12, 0.1),
  p('Drag area', 'aero.dragArea', 0.1, 1, 0.01),
  p('Downforce', 'aero.downforce', 0, 3, 0.05),
  p('Final drive', 'gearbox.finalDrive', 2.5, 5, 0.05),
  p('Mass (kg)', 'mass', 900, 2500, 10),
];

/** F1 live physics tuning (dev builds only). Values apply immediately; "Copy" puts JSON on the clipboard. */
export class DebugPanel {
  private el = document.createElement('div');
  visible = false;

  constructor(private cfg: CarConfig, private onChange: () => void) {
    Object.assign(this.el.style, {
      position: 'fixed', top: '12px', right: '12px', width: '300px', maxHeight: 'calc(100vh - 24px)', overflowY: 'auto',
      padding: '12px 14px', borderRadius: '10px', background: 'rgba(12,14,18,0.86)', color: '#e8ebef',
      font: '12px/1.4 system-ui, sans-serif', display: 'none', zIndex: '50',
    } satisfies Partial<CSSStyleDeclaration>);
    this.el.dataset.testid = 'debug-panel';
    const title = document.createElement('div');
    title.innerHTML = `<b>Physics tuning</b> <span style="color:#8b95a3">(F1 to close)</span>`;
    title.style.marginBottom = '8px';
    this.el.appendChild(title);
    for (const prm of PARAMS) this.el.appendChild(this.row(prm));
    const copy = document.createElement('button');
    copy.textContent = 'Copy values as JSON';
    Object.assign(copy.style, { marginTop: '10px', width: '100%', padding: '6px', borderRadius: '6px', border: '0', cursor: 'pointer' });
    copy.onclick = () => {
      const out = Object.fromEntries(PARAMS.map((q) => [q.label, q.get(this.cfg)]));
      void navigator.clipboard?.writeText(JSON.stringify(out, null, 2));
      copy.textContent = 'Copied ✓';
      setTimeout(() => (copy.textContent = 'Copy values as JSON'), 1200);
    };
    this.el.appendChild(copy);
    document.body.appendChild(this.el);
  }

  private row(prm: Param) {
    const wrap = document.createElement('label');
    wrap.style.display = 'block';
    wrap.style.margin = '6px 0';
    const head = document.createElement('div');
    head.style.display = 'flex';
    head.style.justifyContent = 'space-between';
    const name = document.createElement('span');
    name.textContent = prm.label;
    const val = document.createElement('span');
    val.style.color = '#9fc3ff';
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(prm.min);
    input.max = String(prm.max);
    input.step = String(prm.step);
    input.style.width = '100%';
    const sync = () => {
      const v = prm.get(this.cfg);
      input.value = String(v);
      val.textContent = String(+v.toFixed(3));
    };
    input.addEventListener('input', () => {
      prm.set(this.cfg, Number(input.value));
      val.textContent = input.value;
      this.onChange();
    });
    // keep arrow keys etc. from driving the car while a slider is focused
    input.addEventListener('keydown', (e) => {
      if (e.code !== 'F1') e.stopPropagation();
    });
    sync();
    head.append(name, val);
    wrap.append(head, input);
    return wrap;
  }

  toggle() {
    this.visible = !this.visible;
    this.el.style.display = this.visible ? 'block' : 'none';
  }
}
