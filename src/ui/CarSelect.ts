import * as THREE from 'three';
import { isTrackId, ROUTE_NAMES, TRACKS, TRACK_IDS, worldData, type TrackId } from '../config/tracks.ts';
import { ROUTES, nextRoute, type Route } from '../../shared/protocol.ts';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CARS, CAR_ORDER, type CarConfig } from '../config/cars.ts';
import { CarModel, type PaintSpec } from '../vehicles/CarModel.ts';

export type TimeChoice = 'day' | 'night';
export interface CarPick {
  carId: string;
  /** undefined = the car's own default paint */
  paint?: PaintSpec;
  time: TimeChoice;
  /** map (Free Drive); undefined = Kestrel Valley */
  track?: TrackId;
  route?: Route;
}

// Match the HUD orientation and spline without building terrain in the showroom.
function routePreview(track: TrackId, route: Route) {
  const nodes = worldData(track, route).roads[0].points;
  const curve = new THREE.CatmullRomCurve3(nodes.map(([x,z]) => new THREE.Vector3(-x, -z, 0)), true);
  const points = curve.getPoints(240);
  const bounds = new THREE.Box3().setFromPoints(points);
  const { x, y } = bounds.getCenter(new THREE.Vector3());
  const scale = 50 / Math.max(bounds.max.x - bounds.min.x, bounds.max.y - bounds.min.y);
  const path = points.map(p => `${(30 + (p.x-x)*scale).toFixed(1)},${(30 + (p.y-y)*scale).toFixed(1)}`);
  const [cx, cy] = path[0].split(',');
  return `<svg viewBox="0 0 60 60" aria-hidden="true">
    <path d="M${path.join(' ')}Z" fill="none" stroke="#70baff" stroke-width="2.5" stroke-linejoin="round"/>
    <circle cx="${cx}" cy="${cy}" r="3" fill="#ffbc50"/></svg>
    <div><small>ROUTE ${route + 1} / ${ROUTES.length} · ${(curve.getLength()/1000).toFixed(2)} KM</small>
    <strong>${ROUTE_NAMES[track][route]}</strong>Tap the selected map to change</div>`;
}

interface Swatch {
  name: string;
  css: string;
  /** undefined = the car's default (for the sports car: satin black) */
  paint?: PaintSpec;
}

export const SWATCHES: Swatch[] = [
  { name: 'Default', css: 'conic-gradient(#222 0 25%, #a2280a 0 50%, #0a1a3c 0 75%, #444 0)' },
  { name: 'Satin black', css: '#141416', paint: { color: 0x0d0d0e, metalness: 0, roughness: 0.5, clearcoat: 0.25 } },
  { name: 'Lava orange', css: '#b8340e', paint: { color: 0xa2280a, metalness: 0.45, roughness: 0.3, clearcoat: 1 } },
  { name: 'Racing red', css: '#a10d12', paint: { color: 0x8a0a0e, metalness: 0.3, roughness: 0.28, clearcoat: 1 } },
  { name: 'Midnight blue', css: '#0f2452', paint: { color: 0x0a1a3c, metalness: 0.6, roughness: 0.3, clearcoat: 1 } },
  { name: 'Graphite', css: '#3c4046', paint: { color: 0x2a2d32, metalness: 0.7, roughness: 0.35, clearcoat: 1 } },
  { name: 'Pearl white', css: '#e9e9e6', paint: { color: 0xd8d8d4, metalness: 0.15, roughness: 0.25, clearcoat: 1 } },
  { name: 'Racing green', css: '#0f3a24', paint: { color: 0x0b2e1c, metalness: 0.5, roughness: 0.3, clearcoat: 1 } },
];

/** Headline numbers for a car card, derived from its physics config (so they never drift from how it drives). */
/** Paint <-> wire colour (multiplayer sends 0xRRGGBB or null for the car's default). */
export function paintToColor(p?: PaintSpec): number | null {
  return p ? p.color : null;
}
export function paintFromColor(c: number | null | undefined): PaintSpec | undefined {
  if (c == null) return undefined;
  return SWATCHES.find((s) => s.paint?.color === c)?.paint ?? { color: c, metalness: 0.4, roughness: 0.3, clearcoat: 1 };
}

export interface CarSelectOptions {
  /** show Back (Escape also goes back); resolves null */
  back?: boolean;
  /** label of the confirm button (default "Drive") */
  confirm?: string;
  /** hide the Day/Night choice (e.g. picking a car for a multiplayer room) */
  noTime?: boolean;
}

export function carStats(c: CarConfig) {
  const kw = Math.max(...c.engine.torqueCurve.map(([rpm, nm]) => (nm * rpm) / 9549));
  return { hp: Math.round(kw * 1.341), top: c.maxSpeedKmh, drive: c.drive, mass: c.mass };
}

const BLURB: Record<string, string> = {
  sports: 'Front-engine GT. Balanced, playful rear-drive handling and a convertible roof.',
  muscle: 'Big-block muscle coupe. Huge torque, rear-wheel drive, loves to slide.',
  supercar: 'Mid-engine, all-wheel drive. The most power, grip and downforce.',
  sedan: 'Performance four-door. Low fastback, wide stance, front-wheel drive, forgiving.',
  van: 'Boxy microvan with sliding doors. Light, rear-drive, small eager engine; leans in the corners.',
};

const css = `
.cs{position:fixed;inset:0;z-index:30;display:grid;grid-template-rows:auto 1fr auto;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#eef1f5;background:#0b0d10}
.cs canvas.stage{position:absolute;inset:0;width:100%;height:100%;display:block}
.cs header{position:relative;padding:22px 28px 0;display:flex;align-items:baseline;gap:14px;pointer-events:none}
.cs h1{margin:0;font-size:22px;font-weight:650;letter-spacing:.04em}
.cs header span{color:#9aa4b1;font-size:14px}
.cs .side{position:relative;align-self:center;justify-self:end;margin-right:28px;width:min(340px,calc(100vw - 56px));display:grid;gap:10px}
.cs .card{background:rgba(14,17,22,.82);border:1px solid rgba(255,255,255,.08);border-radius:14px;padding:14px 16px;cursor:pointer;backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);transition:border-color .15s,background .15s}
.cs .card:hover{background:rgba(24,29,37,.9)}
.cs .card.on{border-color:#5aa9ff;background:rgba(22,34,52,.9)}
.cs .card h3{margin:0 0 4px;font-size:16px;font-weight:650;display:flex;justify-content:space-between}
.cs .card h3 small{color:#9aa4b1;font-weight:500;font-size:12px;letter-spacing:.06em}
.cs .card p{margin:0 0 10px;color:#aab3bf;font-size:13px;line-height:1.35}
.cs .stats{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;font-size:12px;color:#9aa4b1}
.cs .stats b{display:block;color:#eef1f5;font-size:15px;font-weight:600}
.cs footer{position:relative;display:flex;flex-wrap:wrap;align-items:center;gap:18px;padding:16px 28px 24px;background:linear-gradient(transparent,rgba(5,7,10,.85) 40%)}
.cs .group{display:flex;align-items:center;gap:8px}
.cs .label{color:#9aa4b1;font-size:13px;margin-right:4px}
.cs .sw{width:30px;height:30px;border-radius:50%;border:2px solid rgba(255,255,255,.18);cursor:pointer;padding:0}
.cs .sw.on{border-color:#fff;box-shadow:0 0 0 2px #5aa9ff}
.cs .seg{display:flex;background:#1a1f27;border-radius:10px;padding:3px}
.cs .seg button{background:none;border:0;color:#9aa4b1;font:inherit;font-size:14px;padding:8px 14px;border-radius:8px;cursor:pointer;min-height:36px}
.cs .seg button.on{background:#2b3442;color:#eef1f5}
.cs .preview{position:absolute;bottom:100%;left:28px;display:flex;align-items:center;gap:10px;padding:10px 14px;border:1px solid #ffffff20;border-radius:12px;background:#0e1116e6;color:#b9c3d0;font-size:12px;pointer-events:none}
.cs .preview svg{width:60px}
.cs .preview small{color:#70baff;font-weight:650;letter-spacing:.08em}
.cs .preview strong{display:block;color:white;font-size:17px;margin:2px 0}
.cs .go{margin-left:auto;background:#2f6fd6;border:0;color:#fff;font:inherit;font-size:16px;font-weight:600;padding:14px 34px;border-radius:12px;cursor:pointer;min-height:52px}
.cs .go:hover{background:#3b7be3}
.cs .back{background:none;border:1px solid rgba(255,255,255,.15);color:#cfd5dd;font:inherit;font-size:14px;padding:12px 18px;border-radius:12px;cursor:pointer;min-height:48px}
@media (max-width:760px),(max-height:520px){
  .cs{grid-template-rows:auto 1fr auto}
  .cs .side{justify-self:stretch;margin:0 16px;width:auto;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));align-self:end;gap:8px}
  .cs .card{padding:10px}
  .cs .card p,.cs .stats{display:none}
  .cs footer{padding:12px 16px 16px;gap:12px}
  .cs .preview{left:12px;padding:5px 8px;gap:6px;font-size:10px}
  .cs .preview svg{width:44px}
  .cs .preview strong{font-size:13px}
}
@media (max-width:760px) and (orientation:portrait){
  .cs .preview{position:static}
}
/* phones in landscape: one thin row of cards on top, one control row at the bottom, the car in between */
@media (max-height:520px) and (orientation:landscape){
  .cs header{display:none}
  .cs{grid-template-rows:auto 1fr auto}
  .cs .side{grid-row:1}
  .cs footer{grid-row:3}
  .cs .side{display:flex;align-self:start;margin:max(8px,env(safe-area-inset-top)) max(12px,env(safe-area-inset-right)) 0 max(12px,env(safe-area-inset-left));gap:8px;overflow-x:auto;scrollbar-width:none}
  .cs .side::-webkit-scrollbar{display:none}
  .cs .card{flex:1 0 140px;padding:8px 10px;border-radius:10px}
  .cs .card h3{margin:0;font-size:14px;align-items:baseline;gap:6px}
  .cs .card h3 small{font-size:10px}
  .cs footer{flex-wrap:nowrap;gap:10px;padding:6px max(12px,env(safe-area-inset-right)) max(10px,env(safe-area-inset-bottom)) max(12px,env(safe-area-inset-left))}
  .cs .group{gap:5px}
  .cs .label{display:none}
  .cs .sw{width:28px;height:28px;flex:none}
  .cs .seg button{padding:6px 10px;min-height:34px}
  .cs .go{padding:10px 14px;min-height:44px;font-size:15px;white-space:nowrap}
  .cs .back{padding:10px 14px;min-height:44px}
}
@media (max-height:520px) and (max-width:755px) and (orientation:landscape){
  .cs footer{gap:6px;overflow-x:auto}
  .cs .preview{position:fixed;bottom:64px}
  .cs .sw{width:23px;height:23px}
  .cs .seg button{padding:6px}
  .cs .back,.cs .go{padding:8px}
}
`;

/**
 * Car select screen: a lit turntable studio with the chosen car slowly rotating, car cards with stats,
 * paint swatches and a Day / Night choice. Resolves with the pick (or null if the player goes back).
 * Owns its own small WebGL renderer, disposed when the screen closes.
 */
export class CarSelect {
  static open(container: HTMLElement, initial: Partial<CarPick> = {}, opts: CarSelectOptions = {}): Promise<CarPick | null> {
    return new Promise((resolve) => {
      const cs = new CarSelect(container, initial, opts, (p) => {
        cs.dispose();
        resolve(p);
      });
    });
  }

  private root = document.createElement('div');
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
  private turntable = new THREE.Group();
  private model?: CarModel;
  private loadId = 0;
  private raf = 0;
  private last = performance.now();
  private angle = 0.6;
  private carId: string;
  private swatch = 0;
  private time: TimeChoice;
  private track: TrackId;
  private route: Route;
  private preview = document.createElement('div');
  private trackEls = new Map<TrackId, HTMLButtonElement>();
  private cards = new Map<string, HTMLElement>();
  private swatchEls: HTMLButtonElement[] = [];
  private timeEls = new Map<TimeChoice, HTMLButtonElement>();
  private drag?: { x: number; a: number };
  private canGoBack = false;

  private constructor(
    container: HTMLElement,
    initial: Partial<CarPick>,
    private opts: CarSelectOptions,
    private done: (p: CarPick | null) => void,
  ) {
    const back = opts.back ?? false;
    this.canGoBack = back;
    this.carId = initial.carId && CARS[initial.carId] ? initial.carId : CAR_ORDER[0];
    this.time = initial.time ?? 'day';
    this.track = isTrackId(initial.track) ? initial.track : 'valley';
    this.route = ROUTES.find(r => r === initial.route) ?? 0;
    if (initial.paint) {
      const i = SWATCHES.findIndex((s) => s.paint?.color === initial.paint!.color);
      this.swatch = i >= 0 ? i : 0;
    }
    if (!document.getElementById('cs-style')) {
      const st = document.createElement('style');
      st.id = 'cs-style';
      st.textContent = css;
      document.head.appendChild(st);
    }
    this.root.className = 'cs';
    this.root.dataset.screen = 'car-select';
    const canvas = document.createElement('canvas');
    canvas.className = 'stage';
    this.root.appendChild(canvas);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.buildStudio();
    this.buildUi(back);
    container.appendChild(this.root);
    this.resize();
    addEventListener('resize', this.resize);
    addEventListener('keydown', this.onKey);
    canvas.addEventListener('pointerdown', this.onDown);
    addEventListener('pointermove', this.onMove);
    addEventListener('pointerup', this.onUp);
    void this.loadCar();
    this.raf = requestAnimationFrame(this.frame);
  }

  /** current pick (tests / debugging) */
  get pick(): CarPick {
    return { carId: this.carId, paint: SWATCHES[this.swatch].paint, time: this.time, track: this.track, route: this.route };
  }

  private buildStudio() {
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    pm.dispose();
    this.scene.background = new THREE.Color(0x0b0d10);
    this.scene.fog = new THREE.Fog(0x0b0d10, 12, 26);
    // soft floor with a radial falloff into the background
    const cv = document.createElement('canvas');
    cv.width = cv.height = 256;
    const g = cv.getContext('2d')!;
    const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    grad.addColorStop(0, '#2a2f37');
    grad.addColorStop(0.55, '#171a20');
    grad.addColorStop(1, '#0b0d10');
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const floor = new THREE.Mesh(new THREE.CircleGeometry(14, 64).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, metalness: 0 }));
    floor.receiveShadow = true;
    this.scene.add(floor);
    const ring = new THREE.Mesh(new THREE.RingGeometry(3.05, 3.12, 96).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x5aa9ff, transparent: true, opacity: 0.35 }));
    ring.position.y = 0.002;
    this.scene.add(ring);
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.position.set(4, 7, 3);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 1, far: 20 });
    key.shadow.bias = -0.0004;
    this.scene.add(key, new THREE.HemisphereLight(0xbcd2ff, 0x1a1c20, 0.5));
    const rim = new THREE.DirectionalLight(0x9fc4ff, 1.4);
    rim.position.set(-5, 3, -4);
    this.scene.add(rim);
    this.scene.add(this.turntable);
    this.camera.position.set(0, 1.7, 8.6);
    this.camera.lookAt(0, 0.55, 0);
  }

  private buildUi(back: boolean) {
    const header = document.createElement('header');
    const verb = (this.opts.confirm ?? 'Drive').toLowerCase();
    header.innerHTML = `<h1>Choose your car</h1><span>← → to switch · drag to rotate · Enter to ${verb}</span>`;
    const side = document.createElement('div');
    side.className = 'side';
    for (const id of CAR_ORDER) {
      const c = CARS[id];
      const s = carStats(c);
      const card = document.createElement('div');
      card.className = 'card';
      card.dataset.car = id;
      card.tabIndex = 0;
      card.innerHTML = `<h3>${c.name}<small>${id.toUpperCase()}</small></h3><p>${BLURB[id] ?? ''}</p>
        <div class="stats"><span><b>${s.hp}</b>hp</span><span><b>${s.top}</b>km/h</span><span><b>${s.drive}</b>${s.mass} kg</span></div>`;
      card.addEventListener('click', () => this.selectCar(id));
      side.appendChild(card);
      this.cards.set(id, card);
    }
    const footer = document.createElement('footer');
    if (back) {
      const b = document.createElement('button');
      b.className = 'back';
      b.textContent = 'Back';
      b.addEventListener('click', () => this.done(null));
      footer.appendChild(b);
    }
    const paint = document.createElement('div');
    paint.className = 'group';
    paint.innerHTML = '<span class="label">Paint</span>';
    SWATCHES.forEach((sw, i) => {
      const b = document.createElement('button');
      b.className = 'sw';
      b.title = sw.name;
      b.setAttribute('aria-label', `Paint: ${sw.name}`);
      b.style.background = sw.css;
      b.addEventListener('click', () => this.selectPaint(i));
      paint.appendChild(b);
      this.swatchEls.push(b);
    });
    const time = document.createElement('div');
    time.className = 'group';
    time.innerHTML = '<span class="label">Time</span>';
    const seg = document.createElement('div');
    seg.className = 'seg';
    for (const t of ['day', 'night'] as const) {
      const b = document.createElement('button');
      b.textContent = t === 'day' ? 'Day' : 'Night';
      b.dataset.time = t;
      b.addEventListener('click', () => this.selectTime(t));
      seg.appendChild(b);
      this.timeEls.set(t, b);
    }
    time.appendChild(seg);
    const map = document.createElement('div');
    map.className = 'group';
    map.innerHTML = '<span class="label">Map</span>';
    const mseg = document.createElement('div');
    mseg.className = 'seg';
    for (const id of TRACK_IDS) {
      const b = document.createElement('button');
      b.textContent = id === 'city' ? 'City' : id === 'beach' ? 'Beach' : 'Hills';
      b.title = `${TRACKS[id].name}: ${TRACKS[id].blurb}`;
      b.dataset.track = id;
      b.addEventListener('click', () => {
        this.route = id === this.track ? nextRoute(this.route) : 0;
        this.track = id;
        this.preview.innerHTML = routePreview(id, this.route);
        this.refreshUi();
      });
      mseg.appendChild(b);
      this.trackEls.set(id, b);
    }
    map.appendChild(mseg);
    const go = document.createElement('button');
    go.className = 'go';
    go.textContent = this.opts.confirm ?? 'Drive';
    go.addEventListener('click', () => this.done(this.pick));
    footer.append(paint);
    if (!this.opts.noTime) {
      this.preview.className = 'preview';
      this.preview.setAttribute('aria-live', 'polite');
      this.preview.innerHTML = routePreview(this.track, this.route);
      footer.append(map, time, this.preview);
    }
    footer.append(go);
    this.root.append(header, side, footer);
    this.refreshUi();
  }

  private refreshUi() {
    for (const [id, el] of this.cards) el.classList.toggle('on', id === this.carId);
    this.swatchEls.forEach((el, i) => el.classList.toggle('on', i === this.swatch));
    for (const [t, el] of this.timeEls) el.classList.toggle('on', t === this.time);
    for (const [t, el] of this.trackEls) {
      el.classList.toggle('on', t === this.track);
      el.setAttribute('aria-pressed', String(t === this.track));
    }
  }

  private selectCar(id: string) {
    if (id === this.carId) return;
    this.carId = id;
    this.refreshUi();
    void this.loadCar();
  }

  private selectPaint(i: number) {
    if (i === this.swatch) return;
    this.swatch = i;
    this.refreshUi();
    void this.loadCar();
  }

  private selectTime(t: TimeChoice) {
    this.time = t;
    this.refreshUi();
  }

  /** (re)build the turntable car; a newer request supersedes an older one still loading */
  private async loadCar() {
    const id = ++this.loadId;
    const cfg = CARS[this.carId];
    const model = await CarModel.create(cfg.model, SWATCHES[this.swatch].paint ?? cfg.paint);
    if (id !== this.loadId || !this.raf) return;
    if (this.model) this.turntable.remove(this.model.root);
    this.model = model;
    model.setLights({ head: 1, tail: true, brake: false, reverse: false, indL: false, indR: false });
    model.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.castShadow = true;
    });
    this.turntable.add(model.root);
    this.root.dataset.loaded = this.carId;
  }

  private frame = (now: number) => {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (!this.drag) this.angle += dt * 0.35;
    this.turntable.rotation.y = this.angle;
    this.renderer.render(this.scene, this.camera);
    this.raf = requestAnimationFrame(this.frame);
  };

  private resize = () => {
    const w = this.root.clientWidth || innerWidth;
    const h = this.root.clientHeight || innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // narrow screens: pull back so the whole car fits, and frame it a bit left of the cards on wide ones
    this.camera.position.set(w > 900 ? 1.2 : 0, 1.7, w / h < 1.2 ? 11 : 8.6);
    this.camera.lookAt(w > 900 ? 1.2 : 0, 0.55, 0);
    this.camera.updateProjectionMatrix();
  };

  private onKey = (e: KeyboardEvent) => {
    const i = CAR_ORDER.indexOf(this.carId);
    if (e.code === 'ArrowRight' || e.code === 'ArrowDown') this.selectCar(CAR_ORDER[(i + 1) % CAR_ORDER.length]);
    else if (e.code === 'ArrowLeft' || e.code === 'ArrowUp') this.selectCar(CAR_ORDER[(i + CAR_ORDER.length - 1) % CAR_ORDER.length]);
    else if (e.code === 'Enter') this.done(this.pick);
    else if (e.code === 'Escape' && this.canGoBack) this.done(null);
    else return;
    e.preventDefault();
  };

  private onDown = (e: PointerEvent) => {
    this.drag = { x: e.clientX, a: this.angle };
  };
  private onMove = (e: PointerEvent) => {
    if (this.drag) this.angle = this.drag.a + (e.clientX - this.drag.x) * 0.01;
  };
  private onUp = () => {
    this.drag = undefined;
  };

  private dispose() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    removeEventListener('resize', this.resize);
    removeEventListener('keydown', this.onKey);
    removeEventListener('pointermove', this.onMove);
    removeEventListener('pointerup', this.onUp);
    this.scene.environment?.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !this.turntable.getObjectById(m.id)) {
        m.geometry.dispose();
        (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
      }
    });
    this.renderer.dispose();
    this.root.remove();
  }
}
