import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CARS, CAR_ORDER } from '../config/cars.ts';
import { CarModel, type PaintSpec } from '../vehicles/CarModel.ts';
import { DEFAULT_BINDINGS, type Action } from '../controls/Keyboard.ts';
import { loadSettings, saveSettings } from '../config/settings.ts';
import { PauseMenu } from './PauseMenu.ts';

export type MenuChoice = 'free' | 'multi' | 'trial';

const css = `
.mm{position:fixed;inset:0;z-index:25;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#eef1f5;background:#07090c;overflow:hidden}
.mm canvas.stage{position:absolute;inset:0;width:100%;height:100%;display:block}
.mm .shade{position:absolute;inset:0;background:linear-gradient(90deg,rgba(5,7,10,.88) 0,rgba(5,7,10,.55) 34%,rgba(5,7,10,0) 62%);pointer-events:none}
.mm .col{position:absolute;left:clamp(20px,6vw,84px);top:50%;transform:translateY(-50%);width:min(340px,calc(100vw - 40px));display:grid;gap:10px}
.mm h1{margin:0;white-space:nowrap;font-size:clamp(28px,3.6vw,46px);font-weight:800;letter-spacing:.02em;line-height:1}
.mm h1 span{color:#5aa9ff}
.mm .tag{margin:6px 0 22px;color:#9aa4b1;font-size:14px;letter-spacing:.06em}
.mm .item{display:flex;align-items:center;justify-content:space-between;background:rgba(18,22,29,.78);border:1px solid rgba(255,255,255,.08);color:#eef1f5;font:inherit;font-size:16px;font-weight:600;padding:14px 18px;border-radius:12px;cursor:pointer;text-align:left;min-height:52px;backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);transition:background .15s,border-color .15s,transform .15s}
.mm .item:hover,.mm .item:focus-visible{background:rgba(30,38,50,.9);border-color:#5aa9ff;outline:none;transform:translateX(4px)}
.mm .item.primary{background:#2f6fd6;border-color:#2f6fd6}
.mm .item.primary:hover,.mm .item.primary:focus-visible{background:#3b7be3;border-color:#9cc8ff}
.mm .item[disabled]{opacity:.5;cursor:default;transform:none}
.mm .item small{font-size:11px;font-weight:600;letter-spacing:.08em;color:#9aa4b1;text-transform:uppercase}
.mm .item.primary small{color:#fff}
.mm [data-act=trial] small{color:#69e8dd}
.mm .foot{position:absolute;right:20px;bottom:14px;color:#6c7682;font-size:12px}
.mm .about{position:absolute;inset:0;display:none;place-items:center;background:rgba(4,6,10,.6);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}
.mm .about.open{display:grid}
.mm .about .card{width:min(520px,calc(100vw - 32px));background:rgba(14,17,22,.95);border:1px solid rgba(255,255,255,.08);border-radius:16px;padding:22px 24px;line-height:1.5;font-size:14px;color:#c9d0d9}
.mm .about h2{margin:0 0 10px;color:#eef1f5;font-size:20px}
.mm .about button{margin-top:14px}
@media (max-height:520px){.mm .tag{margin:4px 0 10px}.mm .item{min-height:44px;padding:10px 16px;font-size:15px}.mm .col{gap:7px}}
@media (max-height:412px){.mm .col{gap:5px;max-height:96vh;overflow:auto}.mm .tag,.mm .foot{display:none}.mm .item{min-height:40px;padding:7px 14px}}
`;

/**
 * Main menu: "Apex Drive 3D" over a dark studio with the player's car slowly turning.
 * Settings / Controls / About open in place; resolves when the player picks a mode.
 */
export class MainMenu {
  static open(container: HTMLElement, car: { carId?: string; paint?: PaintSpec } = {}): Promise<MenuChoice> {
    return new Promise((resolve) => {
      const m = new MainMenu(container, car, (c) => {
        m.dispose();
        resolve(c);
      });
    });
  }

  private root = document.createElement('div');
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  private turntable = new THREE.Group();
  private raf = 0;
  private t0 = performance.now();
  private settingsMenu: PauseMenu;
  private about: HTMLElement;

  private constructor(container: HTMLElement, car: { carId?: string; paint?: PaintSpec }, private done: (c: MenuChoice) => void) {
    if (!document.getElementById('mm-style')) {
      const st = document.createElement('style');
      st.id = 'mm-style';
      st.textContent = css;
      document.head.appendChild(st);
    }
    this.root.className = 'mm';
    this.root.dataset.screen = 'main-menu';
    const canvas = document.createElement('canvas');
    canvas.className = 'stage';
    this.root.appendChild(canvas);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.buildStudio();
    this.root.insertAdjacentHTML('beforeend', `<div class="shade"></div>
      <div class="col" role="menu" aria-label="Main menu">
        <h1>APEX <span>DRIVE</span> 3D</h1>
        <div class="tag">Day &amp; night driving · races with friends</div>
        <button class="item primary" data-act="free" data-testid="mm-free">Free Drive <small>Offline</small></button>
        <button class="item" data-act="multi" data-testid="mm-multi">Multiplayer <small>Up to 6</small></button>
        <button class="item" data-act="trial" data-testid="mm-trial">Time Trial <small>Race your ghost</small></button>
        <button class="item" data-act="settings" data-testid="mm-settings">Settings</button>
        <button class="item" data-act="controls" data-testid="mm-controls">Controls</button>
        <button class="item" data-act="about" data-testid="mm-about">About</button>
      </div>
      <div class="foot">↑ ↓ to choose · Enter to select</div>
      <div class="about" data-testid="mm-about-panel"><div class="card" role="dialog" aria-label="About">
        <h2>Apex Drive 3D</h2>
        Explore three circuits in four cars, by day or night. Race online with up to six drivers.<br><br>
        In Time Trial, cross the line and follow the turquoise gates in order.
        Your fastest lap for each car and track becomes the ghost to beat on this device.<br><br>
        Cars and scenery are modelled procedurally in Blender. Built with Three.js, Rapier physics and the Web Audio API.
        <div><button class="item" data-act="about-close" data-testid="mm-about-close">Close</button></div>
      </div></div>`);
    this.about = this.root.querySelector('.about')!;
    container.appendChild(this.root);

    // Settings / Controls: the pause menu's settings tabs, standalone
    const settings = loadSettings();
    const bindings = { ...DEFAULT_BINDINGS } as Record<Action, string[]>;
    for (const [a, codes] of Object.entries(settings.bindings)) if (a in bindings) bindings[a as Action] = [...codes];
    this.settingsMenu = new PauseMenu(this.root, settings, bindings, {
      resume: () => this.closeSettings(),
      restart: () => {},
      toMenu: () => {},
      setCamera: () => {},
      cameraMode: () => 'chaseFar',
      changed: (s) => saveSettings(s),
      click: () => {},
    }, { standalone: true });

    this.root.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
      if (act === 'free') this.done('free');
      else if (act === 'trial') this.done('trial');
      else if (act === 'multi') this.done('multi');
      else if (act === 'settings') this.settingsMenu.open(1);
      else if (act === 'controls') this.settingsMenu.open(4);
      else if (act === 'about') this.openAbout(true);
      else if (act === 'about-close') this.openAbout(false);
    });
    addEventListener('keydown', this.onKey);
    addEventListener('resize', this.resize);
    this.resize();
    void this.loadCar(car.carId && CARS[car.carId] ? car.carId : CAR_ORDER[0], car.paint);
    this.raf = requestAnimationFrame(this.frame);
    (this.root.querySelector('[data-act=free]') as HTMLElement).focus();
  }

  private closeSettings() {
    this.settingsMenu.close();
    (this.root.querySelector('[data-act=free]') as HTMLElement).focus();
  }

  private openAbout(on: boolean) {
    this.about.classList.toggle('open', on);
    (this.root.querySelector(on ? '[data-act=about-close]' : '[data-act=about]') as HTMLElement).focus();
  }

  private buildStudio() {
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    pm.dispose();
    this.scene.background = new THREE.Color(0x07090c);
    this.scene.fog = new THREE.Fog(0x07090c, 10, 22);
    // glossy dark floor fading into the background
    const floor = new THREE.Mesh(new THREE.CircleGeometry(16, 64).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x15181d, roughness: 0.35, metalness: 0.2 }));
    floor.receiveShadow = true;
    this.scene.add(floor);
    // light strip ring on the floor around the car
    const ring = new THREE.Mesh(new THREE.RingGeometry(3.3, 3.36, 128).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x5aa9ff, transparent: true, opacity: 0.5 }));
    ring.position.y = 0.003;
    this.scene.add(ring);
    // overhead soft-box key, cool rim from behind, warm fill: a classic car-reveal studio
    const key = new THREE.SpotLight(0xffffff, 140, 18, 0.62, 0.7, 1.6);
    key.position.set(0.5, 7.5, 1.5);
    key.target.position.set(0, 0, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.bias = -0.0005;
    const rim = new THREE.DirectionalLight(0x8fb8ff, 1.6);
    rim.position.set(-4, 3, -6);
    const fill = new THREE.DirectionalLight(0xffd9b0, 0.5);
    fill.position.set(6, 2, 4);
    this.scene.add(key, key.target, rim, fill, new THREE.HemisphereLight(0x9fb4d8, 0x0a0b0d, 0.25));
    this.scene.add(this.turntable);
  }

  private async loadCar(carId: string, paint?: PaintSpec) {
    const cfg = CARS[carId];
    const model = await CarModel.create(cfg.model, paint ?? cfg.paint);
    if (!this.raf) return;
    model.setLights({ head: 1, tail: true, brake: false, reverse: false, indL: false, indR: false });
    model.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.castShadow = true;
    });
    this.turntable.add(model.root);
    this.root.dataset.loaded = carId;
  }

  private frame = (now: number) => {
    const t = (now - this.t0) / 1000;
    this.turntable.rotation.y = 0.9 + t * 0.22;
    this.renderer.render(this.scene, this.camera);
    this.raf = requestAnimationFrame(this.frame);
  };

  private resize = () => {
    const w = this.root.clientWidth || innerWidth;
    const h = this.root.clientHeight || innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // wide screens: car sits right of the menu column; narrow: pull back and centre
    const wide = w / h > 1.25;
    const x = wide ? -1.9 : 0;
    this.camera.position.set(x, 1.6, wide ? 11.5 : 14);
    this.camera.lookAt(x, 0.55, 0);
    this.camera.updateProjectionMatrix();
  };

  private onKey = (e: KeyboardEvent) => {
    if (this.settingsMenu.isOpen) return;
    if (e.code === 'Escape' && this.about.classList.contains('open')) {
      this.openAbout(false);
      return;
    }
    if (e.code !== 'ArrowDown' && e.code !== 'ArrowUp') return;
    const items = [...this.root.querySelectorAll<HTMLButtonElement>('.col .item:not([disabled])')];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const n = e.code === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
    items[n].focus();
    e.preventDefault();
  };

  private dispose() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    removeEventListener('keydown', this.onKey);
    removeEventListener('resize', this.resize);
    this.settingsMenu.dispose();
    this.scene.environment?.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      // car meshes share geometry with the GLB cache (car select and the game reuse it): leave those alone
      if (m.isMesh && !this.turntable.getObjectById(m.id)) {
        m.geometry.dispose();
        (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
      }
    });
    this.renderer.dispose();
    this.root.remove();
  }
}
