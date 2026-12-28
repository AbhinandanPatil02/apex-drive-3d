import type { LightState } from '../vehicles/CarModel.ts';
import type { SectorResult } from '../racing/TimeTrial.ts';
import { formatLap } from '../../shared/checkpoints.ts';

type Target = { next: number; count: number; gate: { x: number; z: number } };

/** Everything the HUD shows, gathered by Game each frame. */
export interface HudData {
  speedKmh: number;
  gear: number; // <0 reverse, 0 neutral, >0 forward gear
  rpm: number;
  redline: number;
  boost: number; // 0..1
  boosting: boolean;
  offroad: boolean;
  lights: LightState;
  indicator: 'off' | 'left' | 'right' | 'hazard';
  lap: { started: boolean; lap: number; total: number | null; currentMs: number; bestMs: number; lastMs: number };
  position: { pos: number; of: number } | null;
  trial?: Target & { delta: number | null; sector: SectorResult | null };
  raceTarget?: Target;
  map: { x: number; z: number; heading: number; others?: { x: number; z: number }[] };
  stats: { calls: number; triangles: number };
}

/** Minimap input: road polylines (x/z) and checkpoint gates. */
export interface MinimapData {
  roads: { pts: { x: number; z: number }[]; closed: boolean; main: boolean }[];
  start: { x: number; z: number; dx: number; dz: number };
}

const css = `
.hud{position:fixed;inset:0;pointer-events:none;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#eef1f5;user-select:none}
.hud .panel{background:rgba(9,11,15,.52);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);border:1px solid rgba(255,255,255,.07);border-radius:14px}
.hud .speedo{position:absolute;right:18px;bottom:18px;width:210px;height:210px}
.hud.touch .pause,.hud.touch .icons{display:none}
/* phones: the touch light/camera row owns the top centre, so lap box, minimap and race board sit below it, smaller */
.hud.touch .lapbox{top:max(6px,env(safe-area-inset-top));left:max(10px,env(safe-area-inset-left));transform:scale(.6);transform-origin:0 0}
.hud.touch .map{top:max(6px,env(safe-area-inset-top));right:max(10px,env(safe-area-inset-right));transform:scale(.5);transform-origin:100% 0}
.hud .racebd{position:absolute;left:18px;top:142px}
.hud.touch .racebd{left:max(10px,env(safe-area-inset-left));top:calc(max(6px,env(safe-area-inset-top)) + 72px);transform:scale(.6);transform-origin:0 0}
.hud.touch .speedo{right:auto;left:50%;bottom:4px;transform:translateX(-50%) scale(.48);transform-origin:50% 100%}
.hud .speedo svg{position:absolute;inset:0}
.hud .speed{position:absolute;left:0;right:0;top:66px;text-align:center;font-size:56px;font-weight:650;letter-spacing:-2px;font-variant-numeric:tabular-nums;line-height:1}
.hud .unit{position:absolute;left:0;right:0;top:124px;text-align:center;font-size:11px;letter-spacing:.18em;color:#9aa4b1}
.hud .gear{position:absolute;left:0;right:0;top:146px;text-align:center;font-size:22px;font-weight:700;letter-spacing:.04em}
.hud .gear small{font-size:13px;color:#9aa4b1;margin-left:2px}
.hud .nitro{position:absolute;right:30px;bottom:20px;left:30px;height:4px;border-radius:2px;background:rgba(255,255,255,.12)}
.hud .nitro i{display:block;height:4px;border-radius:2px;background:#3d8fd1;transition:background .2s}
.hud .lapbox{position:absolute;left:18px;top:18px;padding:10px 14px;min-width:170px}
.hud .lapbox .row{display:flex;justify-content:space-between;gap:16px;font-size:12px;color:#9aa4b1;letter-spacing:.06em}
.hud .lapbox .big{font-size:26px;font-weight:650;font-variant-numeric:tabular-nums;color:#eef1f5;letter-spacing:-.5px;margin:2px 0 4px}
.hud .lapbox b{color:#eef1f5;font-weight:600;font-variant-numeric:tabular-nums}
.hud .lapbox.trial{background:rgba(7,15,23,.82);min-width:194px}
.hud .trial .mode{color:#69e8dd;font-weight:750;letter-spacing:.12em}
.hud .trial .route{border-top:1px solid #ffffff26;margin-top:8px;padding-top:7px;font-weight:650;color:#69e8dd}
.hud .trial .progress{height:3px;margin:7px 0 3px;background:#ffffff26;border-radius:3px;overflow:hidden}
.hud .trial .progress i{display:block;background:#69e8dd;height:100%;transition:width .25s}
.hud .trial .split{margin-top:5px}
.hud .trial .sector{gap:6px;letter-spacing:0;margin-top:2px}
.hud .trial .sector b:first-of-type{margin-left:auto}
.hud .map{position:absolute;right:18px;top:18px;width:176px;height:176px;padding:0;overflow:hidden;border-radius:50%}
.hud .map svg{width:100%;height:100%;display:block}
.hud .race-target{position:absolute;right:18px;top:204px;display:flex;gap:9px;align-items:center;background:#08141ce0;padding:7px 12px;border-radius:12px;font-size:13px;font-weight:700;font-variant-numeric:tabular-nums}
.hud .race-target[hidden]{display:none}
.hud .race-target i{font:normal 18px/1 system-ui}
.hud .race-target b{color:white}
.hud.touch .race-target{right:max(8px,env(safe-area-inset-right));top:calc(max(6px,env(safe-area-inset-top)) + 94px);font-size:11px;padding:4px 7px;gap:5px}
.hud .icons{position:absolute;left:18px;bottom:18px;display:flex;gap:6px;padding:8px 10px}
.hud .icon{width:30px;height:30px;display:grid;place-items:center;border-radius:8px;opacity:.28;transition:opacity .12s}
.hud .icon.on{opacity:1}
.hud .icon svg{width:22px;height:22px}
.hud .pause{position:absolute;left:50%;top:14px;transform:translateX(-50%);width:44px;height:44px;border-radius:50%;pointer-events:auto;cursor:pointer;display:grid;place-items:center;border:1px solid rgba(255,255,255,.12);color:#eef1f5}
.hud .pause:hover{background:rgba(30,34,42,.7)}
.hud .fps{position:absolute;left:50%;bottom:10px;transform:translateX(-50%);font:12px ui-monospace,Consolas,monospace;color:#9aa4b1;padding:3px 8px;border-radius:6px}
.hud .offroad{position:absolute;right:240px;bottom:28px;font-size:11px;letter-spacing:.14em;color:#e3b341;font-weight:700;opacity:0;transition:opacity .2s}
`;

const ICONS = {
  low: '<svg viewBox="0 0 24 24" fill="none" stroke="#7ee08a" stroke-width="2" stroke-linecap="round"><path d="M11 6c-4 0-6 2.7-6 6s2 6 6 6c1 0 2-2.7 2-6s-1-6-2-6z"/><path d="M16 9l5 1.5M16 12.5l5 1.5M16 16l5 1.5"/></svg>',
  high: '<svg viewBox="0 0 24 24" fill="none" stroke="#5aa9ff" stroke-width="2" stroke-linecap="round"><path d="M11 6c-4 0-6 2.7-6 6s2 6 6 6c1 0 2-2.7 2-6s-1-6-2-6z"/><path d="M15.5 8h6M15.5 12h6M15.5 16h6"/></svg>',
  left: '<svg viewBox="0 0 24 24" fill="#7ee08a"><path d="M3 12l8-7v4.5h10v5H11V19z"/></svg>',
  right: '<svg viewBox="0 0 24 24" fill="#7ee08a"><path d="M21 12l-8-7v4.5H3v5h10V19z"/></svg>',
  hazard: '<svg viewBox="0 0 24 24" fill="none" stroke="#ff5a4f" stroke-width="2.2" stroke-linejoin="round"><path d="M12 3.5L21.5 20h-19z"/><path d="M12 9.5L16.4 17H7.6z"/></svg>',
  brake: '<svg viewBox="0 0 24 24" fill="none" stroke="#ff5a4f" stroke-width="2"><circle cx="12" cy="12" r="6"/><path d="M5 6.5a9 9 0 000 11M19 6.5a9 9 0 010 11" stroke-linecap="round"/><path d="M12 9v3.5" stroke-linecap="round"/><circle cx="12" cy="15" r=".6" fill="#ff5a4f"/></svg>',
};

const PAUSE_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';

function showDelta(el: HTMLElement, ms: number | null) {
  const delta = ms === null ? null : Math.round(ms);
  const sign = !delta ? '' : delta < 0 ? '−' : '+';
  el.textContent = delta === null ? '—' : sign + (Math.abs(delta) / 1000).toFixed(3) + ' s';
  el.style.color = !delta ? '' : delta < 0 ? '#69e8a4' : '#ff927c';
}

/** Automotive-style HUD: speedometer with rpm arc, gear, nitro, lap timing, minimap, light status, pause. */
export class Hud {
  readonly root = document.createElement('div');
  private speedEl!: HTMLElement;
  private gearEl!: HTMLElement;
  private rpmArc!: SVGPathElement;
  private nitroEl!: HTMLElement;
  private lapEl!: HTMLElement;
  private lapTimeEl!: HTMLElement;
  private bestEl!: HTMLElement;
  private lastEl!: HTMLElement;
  private posEl!: HTMLElement;
  private marker?: SVGCircleElement;
  private raceTarget?: HTMLElement;
  private markedGate?: Target['gate'];
  private targetEl!: HTMLElement;
  private distanceEl!: HTMLElement;
  private progressEl!: HTMLElement;
  private splitEl!: HTMLElement;
  private sectorLabel!: HTMLElement;
  private sectorTime!: HTMLElement;
  private sectorDelta!: HTMLElement;
  private lastSector?: SectorResult | null;
  private fpsEl!: HTMLElement;
  private offroadEl!: HTMLElement;
  private icons: Record<keyof typeof ICONS, HTMLElement> = {} as never;
  // minimap is SVG (a second <canvas> on the page would confuse tooling that looks for the game canvas)
  private mapSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  private mapCar?: SVGPolygonElement;
  private mapDots: SVGCircleElement[] = [];
  private mapXf = { cx: 0, cz: 0, scale: 1 };
  private readonly mapSize = 200;
  private frames = 0;
  private fpsTime = 0;
  private fps = 0;
  private last = { speed: -1, gear: '', rpm: -1 };
  showFps = false;

  /** Phone layout: the touch overlay has its own pause + light buttons, the speedometer moves between the thumbs. */
  setTouchLayout(on: boolean) {
    this.root.classList.toggle('touch', on);
  }

  constructor(parent: HTMLElement, onPause: () => void) {
    if (!document.getElementById('hud-css')) {
      const st = document.createElement('style');
      st.id = 'hud-css';
      st.textContent = css;
      document.head.appendChild(st);
    }
    this.root.className = 'hud';
    this.root.dataset.testid = 'hud';
    // speedometer: 270 degree rpm arc around speed + gear
    const R = 92;
    const arc = (a0: number, a1: number) => {
      const p = (a: number) => [105 + R * Math.cos(a), 105 + R * Math.sin(a)];
      const [x0, y0] = p(a0);
      const [x1, y1] = p(a1);
      return `M${x0.toFixed(1)} ${y0.toFixed(1)} A${R} ${R} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
    };
    const A0 = Math.PI * 0.75;
    const A1 = Math.PI * 2.25;
    const redA = A0 + (A1 - A0) * 0.88;
    const ticks = Array.from({ length: 9 }, (_, i) => {
      const a = A0 + ((A1 - A0) * i) / 8;
      return `<line x1="${105 + 80 * Math.cos(a)}" y1="${105 + 80 * Math.sin(a)}" x2="${105 + 86 * Math.cos(a)}" y2="${105 + 86 * Math.sin(a)}" stroke="rgba(255,255,255,.35)" stroke-width="2"/>`;
    }).join('');
    this.root.innerHTML = `
      <div class="speedo panel" style="border-radius:50%">
        <svg viewBox="0 0 210 210">
          <path d="${arc(A0, A1)}" stroke="rgba(255,255,255,.1)" stroke-width="7" fill="none" stroke-linecap="round"/>
          <path d="${arc(redA, A1)}" stroke="rgba(229,72,77,.55)" stroke-width="7" fill="none" stroke-linecap="round"/>
          ${ticks}
          <path class="rpm" d="${arc(A0, A1)}" stroke="#eef1f5" stroke-width="7" fill="none" stroke-linecap="round" pathLength="1000" stroke-dasharray="0 1000"/>
        </svg>
        <div class="speed" data-testid="hud-speed">0</div>
        <div class="unit">KM/H</div>
        <div class="gear" data-testid="hud-gear">N</div>
        <div class="nitro"><i></i></div>
      </div>
      <div class="lapbox panel" data-testid="hud-lap">
        <div class="row"><span>LAP <b class="lapn">–</b></span><span>POS <b class="pos">–</b></span></div>
        <div class="big laptime">0:00.000</div>
        <div class="row"><span>BEST</span><b class="best">–</b></div>
        <div class="row"><span>LAST</span><b class="lastlap">–</b></div>
      </div>
      <div class="map panel"></div>
      <div class="icons panel"></div>
      <button class="pause panel" data-testid="pause-button" aria-label="Pause">${PAUSE_ICON}</button>
      <div class="offroad">OFF-ROAD</div>
      <div class="fps panel" data-testid="hud-fps" style="display:none"></div>`;
    const q = <T extends Element = HTMLElement>(s: string) => this.root.querySelector(s) as unknown as T;
    this.speedEl = q('.speed');
    this.gearEl = q('.gear');
    this.rpmArc = q<SVGPathElement>('.rpm');
    this.nitroEl = q('.nitro i');
    this.lapEl = q('.lapn');
    this.lapTimeEl = q('.laptime');
    this.bestEl = q('.best');
    this.lastEl = q('.lastlap');
    this.posEl = q('.pos');
    this.fpsEl = q('.fps');
    this.offroadEl = q('.offroad');
    const iconBox = q('.icons');
    for (const k of Object.keys(ICONS) as (keyof typeof ICONS)[]) {
      const el = document.createElement('div');
      el.className = 'icon';
      el.dataset.testid = `icon-${k}`;
      el.innerHTML = ICONS[k];
      iconBox.appendChild(el);
      this.icons[k] = el;
    }
    this.mapSvg.setAttribute('viewBox', `0 0 ${this.mapSize} ${this.mapSize}`);
    this.mapSvg.dataset.testid = 'minimap';
    q('.map').appendChild(this.mapSvg);
    q('.pause').addEventListener('click', (e) => {
      e.stopPropagation();
      onPause();
    });
    parent.appendChild(this.root);
  }

  /** Draw the road network once; the car marker moves each frame. */
  setMap(m: MinimapData) {
    const size = this.mapSize;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const r of m.roads) for (const p of r.pts) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
    }
    const span = Math.max(maxX - minX, maxZ - minZ) || 1;
    this.mapXf = { cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, scale: (size * 0.78) / span };
    const path = (r: MinimapData['roads'][number]) =>
      r.pts.map((p, i) => {
        const [u, v] = this.toMap(p.x, p.z);
        return `${i ? 'L' : 'M'}${u.toFixed(1)} ${v.toFixed(1)}`;
      }).join('') + (r.closed ? 'Z' : '');
    const casing = m.roads.map((r) => `<path d="${path(r)}" stroke="rgba(0,0,0,.55)" stroke-width="6.5" fill="none" stroke-linejoin="round" stroke-linecap="round"/>`).join('');
    const roads = m.roads.map((r) => `<path d="${path(r)}" stroke="${r.main ? 'rgba(238,241,245,.85)' : 'rgba(238,241,245,.45)'}" stroke-width="${r.main ? 3.4 : 2.3}" fill="none" stroke-linejoin="round" stroke-linecap="round"/>`).join('');
    const [su, sv] = this.toMap(m.start.x, m.start.z);
    // across the road on screen: world (dz, -dx) mapped with x mirrored
    const nx = m.start.dz, ny = m.start.dx;
    const start = `<line x1="${su - nx * 7}" y1="${sv - ny * 7}" x2="${su + nx * 7}" y2="${sv + ny * 7}" stroke="#e5484d" stroke-width="2.4"/>`;
    this.mapSvg.innerHTML = casing + roads + start +
      '<polygon points="0,7.5 5,-5 0,-2.2 -5,-5" fill="#ffcf3f" stroke="rgba(0,0,0,.7)" stroke-width="1.5" stroke-linejoin="round"/>';
    this.mapCar = this.mapSvg.querySelector('polygon')!;
  }

  private toMap(x: number, z: number): [number, number] {
    const s = this.mapXf.scale;
    const size = this.mapSize;
    // world +Z (forward on the main straight) points up on the map, world +X to the left (seen from above)
    return [size / 2 - (x - this.mapXf.cx) * s, size / 2 - (z - this.mapXf.cz) * s];
  }

  private updateTrial(t: NonNullable<HudData['trial']>, car: HudData['map']) {
    if (!this.targetEl) {
      const box = this.root.querySelector<HTMLElement>('.lapbox')!;
      box.classList.add('trial');
      const mode = this.posEl.parentElement!;
      mode.className = 'mode';
      mode.textContent = 'TIME TRIAL';
      box.insertAdjacentHTML('beforeend', `
        <div class="row split"><span>VS BEST</span><b></b></div>
        <div class="row sector"><span></span><b></b><b></b></div>
        <div class="row route"><span></span><b></b></div>
        <div class="progress"><i></i></div>`);
      this.targetEl = box.querySelector('.route span')!;
      this.distanceEl = box.querySelector('.route b')!;
      this.progressEl = box.querySelector('.progress i')!;
      this.splitEl = box.querySelector('.split b')!;
      this.sectorLabel = box.querySelector('.sector span')!;
      this.sectorTime = box.querySelector('.sector b')!;
      this.sectorDelta = box.querySelector('.sector b:last-child')!;
    }
    const line = !t.next || t.next > t.count;
    const label = !t.next ? 'CROSS START' : line ? 'FINISH' : `GATE ${t.next} / ${t.count}`;
    if (this.targetEl.textContent !== label) {
      this.targetEl.textContent = label;
      this.targetEl.style.color = line ? '#ffcf3f' : '';
      this.progressEl.style.width = Math.max(0, t.next - 1) / t.count * 100 + '%';
    }
    // Missing the first gate can restart a lap without changing the route label.
    if (this.lastSector !== t.sector) {
      this.lastSector = t.sector;
      showDelta(this.splitEl, t.delta);
      this.sectorLabel.textContent = t.sector ? `SECTOR ${t.sector.index}` : 'SECTOR';
      this.sectorTime.textContent = t.sector ? (t.sector.time / 1000).toFixed(3) + ' s' : '';
      showDelta(this.sectorDelta, t.sector?.delta ?? null);
    }
    const distance = Math.round(Math.hypot(car.x - t.gate.x, car.z - t.gate.z)) + ' m';
    if (this.distanceEl.textContent !== distance) this.distanceEl.textContent = distance;
  }

  private updateTarget(d: HudData) {
    const t = d.trial ?? d.raceTarget;
    if (!t) {
      if (this.raceTarget) this.raceTarget.hidden = true;
      if (this.marker) this.marker.style.display = 'none';
      this.markedGate = undefined;
      return;
    }
    const line = !t.next || t.next > t.count;
    if (this.markedGate !== t.gate) {
      this.markedGate = t.gate;
      if (!this.marker) {
        this.marker = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        this.marker.setAttribute('r', '7');
        this.marker.setAttribute('stroke-width', '3');
        this.marker.setAttribute('fill', '#08141c');
        this.mapSvg.insertBefore(this.marker, this.mapCar ?? null);
      }
      this.marker.style.display = '';
      const [u, v] = this.toMap(t.gate.x, t.gate.z);
      this.marker.setAttribute('cx', String(u));
      this.marker.setAttribute('cy', String(v));
      this.marker.setAttribute('stroke', line ? '#ffcf3f' : '#49ffdf');
    }
    if (!d.raceTarget) return;
    if (!this.raceTarget) {
      this.raceTarget = document.createElement('div');
      this.raceTarget.className = 'race-target';
      this.raceTarget.innerHTML = '<i>↑</i><span></span><b></b>';
      this.root.appendChild(this.raceTarget);
    }
    const box = this.raceTarget;
    box.hidden = false;
    const label = !t.next ? 'START' : line ? 'FINISH' : `GATE ${t.next} / ${t.count}`;
    const dx = t.gate.x - d.map.x, dz = t.gate.z - d.map.z;
    const distance = Math.round(Math.hypot(dx, dz)) + ' m';
    if (box.children[1].textContent !== label) {
      box.style.color = line ? '#ffcf3f' : '#49ffdf';
      box.children[1].textContent = label;
    }
    if (box.children[2].textContent !== distance) box.children[2].textContent = distance;
    box.querySelector('i')!.style.transform = `rotate(${d.map.heading - Math.atan2(dx, dz)}rad)`;
  }

  update(dt: number, d: HudData) {
    // fps (smoothed over half a second)
    this.frames++;
    this.fpsTime += dt;
    if (this.fpsTime >= 0.5) {
      this.fps = Math.round(this.frames / this.fpsTime);
      this.frames = 0;
      this.fpsTime = 0;
      if (this.showFps) this.fpsEl.textContent = `${this.fps} fps · ${d.stats.calls} draws · ${(d.stats.triangles / 1000).toFixed(0)}k tris`;
    }
    this.fpsEl.style.display = this.showFps ? '' : 'none';

    const speed = Math.round(d.speedKmh);
    if (speed !== this.last.speed) {
      this.speedEl.textContent = String(speed);
      this.last.speed = speed;
    }
    const gear = d.gear < 0 ? 'R' : d.gear === 0 ? 'N' : `D<small>${d.gear}</small>`;
    if (gear !== this.last.gear) {
      this.gearEl.innerHTML = gear;
      this.gearEl.style.color = d.gear < 0 ? '#ffb347' : '#eef1f5';
      this.last.gear = gear;
    }
    const rpm = Math.min(1, d.rpm / d.redline);
    if (Math.abs(rpm - this.last.rpm) > 0.004) {
      this.rpmArc.setAttribute('stroke-dasharray', `${(rpm * 1000).toFixed(0)} 1000`);
      this.rpmArc.setAttribute('stroke', rpm > 0.9 ? '#e5484d' : '#eef1f5');
      this.last.rpm = rpm;
    }
    this.nitroEl.style.width = `${(d.boost * 100).toFixed(0)}%`;
    this.nitroEl.style.background = d.boosting ? '#7fd3ff' : '#3d8fd1';
    this.offroadEl.style.opacity = d.offroad ? '1' : '0';

    // lap / timing
    const L = d.lap;
    if (d.trial) this.updateTrial(d.trial, d.map);
    this.updateTarget(d);
    this.lapEl.textContent = L.started ? `${L.lap + 1}${L.total ? `/${L.total}` : ''}` : '–';
    this.lapTimeEl.textContent = formatLap(L.started ? L.currentMs : 0);
    this.bestEl.textContent = L.bestMs ? formatLap(L.bestMs) : '–:––.–––';
    this.lastEl.textContent = L.lastMs ? formatLap(L.lastMs) : '–:––.–––';
    if (!d.trial) this.posEl.textContent = d.position ? `${d.position.pos}/${d.position.of}` : '–';

    // light icons
    const ind = d.lights;
    this.icons.low.classList.toggle('on', d.lights.head === 1);
    this.icons.high.classList.toggle('on', d.lights.head === 2);
    this.icons.left.classList.toggle('on', ind.indL && d.indicator !== 'hazard');
    this.icons.right.classList.toggle('on', ind.indR && d.indicator !== 'hazard');
    this.icons.hazard.classList.toggle('on', d.indicator === 'hazard' && ind.indL);
    this.icons.brake.classList.toggle('on', d.lights.brake);

    // other players: dots under the own marker
    const others = d.map.others ?? [];
    while (this.mapDots.length < others.length) {
      const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c.setAttribute('r', '4.2');
      c.setAttribute('fill', '#5aa9ff');
      c.setAttribute('stroke', 'rgba(0,0,0,.7)');
      c.setAttribute('stroke-width', '1.4');
      c.dataset.testid = 'map-dot';
      if (this.mapCar) this.mapSvg.insertBefore(c, this.mapCar);
      else this.mapSvg.appendChild(c);
      this.mapDots.push(c);
    }
    this.mapDots.forEach((c, i) => {
      const o = others[i];
      c.style.display = o ? '' : 'none';
      if (!o) return;
      const [u, v] = this.toMap(o.x, o.z);
      c.setAttribute('cx', u.toFixed(1));
      c.setAttribute('cy', v.toFixed(1));
    });
    // minimap car marker (world yaw 0 = +Z = up; +X is drawn to the left)
    if (this.mapCar) {
      const [u, v] = this.toMap(d.map.x, d.map.z);
      const deg = ((-d.map.heading + Math.PI) * 180) / Math.PI;
      this.mapCar.setAttribute('transform', `translate(${u.toFixed(1)} ${v.toFixed(1)}) rotate(${deg.toFixed(1)})`);
    }
  }
}
