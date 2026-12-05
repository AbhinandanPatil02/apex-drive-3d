import type { VehiclePhysics } from '../vehicles/VehiclePhysics.ts';

/** Minimal M1 readout (speed, gear, rpm, fps). Replaced by the full automotive HUD in M4. */
export class DebugHud {
  private el = document.createElement('div');
  private frames = 0;
  private fpsTime = 0;
  private fps = 0;

  constructor(parent: HTMLElement) {
    Object.assign(this.el.style, {
      position: 'fixed', left: '16px', bottom: '16px', padding: '10px 14px', borderRadius: '10px',
      background: 'rgba(10,12,16,0.55)', backdropFilter: 'blur(6px)', font: '13px/1.45 ui-monospace, Consolas, monospace',
      color: '#e8ebef', pointerEvents: 'none', minWidth: '170px',
    } satisfies Partial<CSSStyleDeclaration>);
    this.el.dataset.testid = 'hud';
    parent.appendChild(this.el);
  }

  update(dt: number, p: VehiclePhysics, extra: string) {
    this.frames++;
    this.fpsTime += dt;
    if (this.fpsTime >= 0.5) {
      this.fps = Math.round(this.frames / this.fpsTime);
      this.frames = 0;
      this.fpsTime = 0;
    }
    const rpmPct = Math.min(100, (p.rpm / p.cfg.engine.redlineRpm) * 100);
    this.el.innerHTML =
      `<div style="font-size:30px;font-weight:600;letter-spacing:-0.5px">${p.speedKmh.toFixed(0)}<span style="font-size:13px;color:#9aa4b1"> km/h</span></div>` +
      `<div>GEAR <b>${p.gearLabel}</b> &nbsp; ${Math.round(p.rpm)} rpm</div>` +
      `<div style="height:4px;background:#2a2f36;border-radius:2px;margin:4px 0"><div style="height:4px;width:${rpmPct}%;background:${rpmPct > 92 ? '#e5484d' : '#d9dde3'};border-radius:2px"></div></div>` +
      `<div style="display:flex;align-items:center;gap:6px;margin:2px 0 4px"><span style="font-size:10px;letter-spacing:.08em;color:${p.boosting ? '#7fd3ff' : '#9aa4b1'}">NITRO</span><div style="flex:1;height:5px;background:#2a2f36;border-radius:3px"><div style="height:5px;width:${(p.boost * 100).toFixed(0)}%;background:${p.boosting ? '#7fd3ff' : '#3d8fd1'};border-radius:3px"></div></div></div>` +
      `<div style="color:#9aa4b1">${this.fps} fps · ${extra}</div>`;
  }
}
