import * as THREE from 'three';
import { GFX } from '../config/gfx.ts';
import { initTextures } from '../assets/textures.ts';
import { PostFx } from '../render/PostFx.ts';
import RAPIER from '@dimforge/rapier3d-compat';
import { SPORTS, CAR_ORDER, type CarConfig } from '../config/cars.ts';
import { DEFAULT_BINDINGS, Keyboard, type Action } from '../controls/Keyboard.ts';
import { TouchControls } from '../controls/Touch.ts';
import { CameraRig, CAMERA_LABELS, type CameraMode } from '../camera/CameraRig.ts';
import { Car } from '../vehicles/Car.ts';
import type { DriveInput } from '../vehicles/VehiclePhysics.ts';
import type { LightState } from '../vehicles/CarModel.ts';
import { Lighting, type TimeOfDay } from './Lighting.ts';
import { createWorld, type DriveWorld } from './worlds.ts';
import { Traffic } from './Traffic.ts';
import { Wildlife } from './Wildlife.ts';
import { Cine } from './Cine.ts';
import { People } from './People.ts';
import { SWATCHES } from '../ui/CarSelect.ts';
import type { Route } from '../../shared/protocol.ts';
import { turnLights } from './turnLights.ts';
import type { TrackId } from '../config/tracks.ts';
import { Hud } from '../ui/Hud.ts';
import { PauseMenu } from '../ui/PauseMenu.ts';
import { SHADOW_MAP_SIZE, pixelRatioCap, VIEW_DISTANCE, loadSettings, saveSettings, type Settings } from '../config/settings.ts';
import { CarAudio } from '../audio/CarAudio.ts';
import { ReverseAlarm } from '../audio/ReverseAlarm.ts';
import { WorldAudio, type BirdInfo } from '../audio/WorldAudio.ts';
import { LapTracker, formatLap, type LapEvent } from '../../shared/checkpoints.ts';
import { TimeTrial } from '../racing/TimeTrial.ts';
import { CheckpointMarker } from '../racing/CheckpointMarker.ts';
import { TurnMarker } from '../racing/TurnMarker.ts';
import { circuitGates } from '../racing/trackCheckpoints.ts';
import type { NetClient } from '../net/NetClient.ts';
import { RemoteCars } from '../net/RemoteCars.ts';
import { RaceBoard } from '../ui/RaceBoard.ts';
import { Results, type ResultsHandle } from '../ui/Results.ts';
import {
  STATE_HZ, LIGHT_HEAD, LIGHT_HIGH, LIGHT_BRAKE, LIGHT_REVERSE, LIGHT_IND_L, LIGHT_IND_R, LIGHT_BOOST, type CarState, type RoomInfo,
} from '../../shared/protocol.ts';

const STEP = 1 / 60;

const WA_DIR = new THREE.Vector3();

export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.1, 3000);
  private post!: PostFx;
  private world!: RAPIER.World;
  private events!: RAPIER.EventQueue;
  private car!: Car;
  private track!: DriveWorld;
  private turnLights!: ReturnType<typeof turnLights>;
  private turnMarker!: TurnMarker;
  private traffic?: Traffic;
  /** birds + aircraft (C2) */
  private wildlife?: Wildlife;
  /** ?cine: scripted, deterministic frames for the promo reel (C2) */
  private cine?: Cine;
  private cineNow = 0;
  private people?: People;
  /** crowd / city / beach / birds / planes ambience (shares CarAudio's context) */
  private worldAudio = new WorldAudio();
  private worldBirds: BirdInfo[] = [];
  private birdPoll = 0;
  private lighting!: Lighting;
  private rig!: CameraRig;
  private keys: Keyboard;
  private touch: TouchControls;
  private hud: Hud;
  private menu!: PauseMenu;
  readonly settings: Settings = loadSettings();
  private paused = false;
  // multiplayer
  private net?: NetClient;
  private remote?: RemoteCars;
  private sendAcc = 0;
  private spawnPos = new THREE.Vector3();
  private spawnYaw = 0;
  private countdownEl = document.createElement('div');
  private board?: RaceBoard;
  private results?: ResultsHandle;
  private phase = '';
  private serverLap = 0;
  private lastCount = '';
  private crashFlash = document.createElement('div');
  private toast = document.createElement('div');
  private toastTimer = 0;
  private lastWrongWay = -1e9;
  private acc = 0;
  private last = 0;
  private input: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  private lights: LightState = { head: 0, tail: false, brake: false, reverse: false, indL: false, indR: false };
  private indicator: 'off' | 'left' | 'right' | 'hazard' = 'off';
  private blinkT = 0;
  private blinkOn = false;
  private prevSpeed = 0;
  private decel = 0; // smoothed braking deceleration, m/s^2
  readonly audio = new CarAudio();
  /** reverse-gear warning: the van plays its tune, other cars beep at their own pitch */
  private readonly reverseAlarm = new ReverseAlarm();
  private shake = 0;
  private laps!: LapTracker;
  private trial?: TimeTrial;
  private raceGate?: CheckpointMarker;
  private pauseStart = 0;
  private lapPrev = new THREE.Vector3();

  constructor(private container: HTMLElement, private carCfg: CarConfig = structuredClone(SPORTS), private opts: { time?: TimeOfDay; net?: NetClient; onLeave?: () => void; track?: TrackId; route?: Route; trial?: boolean } = {}) {
    this.renderer = new THREE.WebGLRenderer({ antialias: GFX.msaa, powerPreference: 'high-performance' });
    initTextures(this.renderer); // KTX2 transcoder; before the track loads its materials
    this.post = new PostFx(this.renderer, this.scene, this.camera);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.domElement.tabIndex = 0;
    this.renderer.domElement.style.touchAction = 'none';
    container.appendChild(this.renderer.domElement);
    this.keys = new Keyboard(this.renderer.domElement);
    // saved key bindings override the defaults per action
    for (const [a, codes] of Object.entries(this.settings.bindings)) {
      if (a in DEFAULT_BINDINGS && Array.isArray(codes)) this.keys.bindings[a as Action] = [...codes];
    }
    this.touch = new TouchControls(document.body);
    this.touch.show(TouchControls.wanted());
    this.hud = new Hud(container, () => this.setPaused(!this.paused));
    this.hud.setTouchLayout(TouchControls.wanted());
    this.buildOverlays();
    window.addEventListener('resize', this.resize);
    this.resize();
  }

  private buildOverlays() {
    Object.assign(this.crashFlash.style, {
      position: 'fixed', inset: '0', pointerEvents: 'none', opacity: '0',
      background: 'radial-gradient(ellipse at center, rgba(0,0,0,0) 45%, rgba(120,10,10,0.55) 100%)',
    } satisfies Partial<CSSStyleDeclaration>);
    Object.assign(this.toast.style, {
      // on phones the touch light/camera row is at the top centre: toasts go just below it
      position: 'fixed', top: TouchControls.wanted() ? '56px' : '18px', left: '50%', transform: 'translateX(-50%)', padding: '7px 14px',
      borderRadius: '8px', background: 'rgba(10,12,16,0.6)', color: '#e8ebef', font: '600 13px system-ui, sans-serif',
      letterSpacing: '0.04em', pointerEvents: 'none', opacity: '0', transition: 'opacity .25s',
    } satisfies Partial<CSSStyleDeclaration>);
    this.toast.dataset.testid = 'toast';
    Object.assign(this.countdownEl.style, {
      position: 'fixed', top: '30%', left: '50%', transform: 'translate(-50%,-50%)', pointerEvents: 'none',
      font: '800 120px system-ui, sans-serif', color: '#fff', textShadow: '0 6px 30px rgba(0,0,0,.6)', display: 'none',
      letterSpacing: '0.04em',
    } satisfies Partial<CSSStyleDeclaration>);
    this.countdownEl.dataset.testid = 'countdown';
    this.container.append(this.crashFlash, this.toast, this.countdownEl);
  }

  setTimeOfDay(t: TimeOfDay) {
    this.lighting.setPreset(t);
    this.track.setNight(t === 'night');
    this.turnLights.material.color.setRGB(.2, .59, .72).multiplyScalar(t === 'night' ? 1.6 : 1);
    this.traffic?.setNight(t === 'night');
    this.wildlife?.setNight(t === 'night');
    this.audio.setAmbience(t);
  }

  /** Apply (and save) settings: graphics, camera, audio, key bindings. */
  applySettings(s: Settings) {
    this.applyPixelRatio();
    this.post.setQuality(s.quality); // post-processing per preset (none / FXAA + bloom / AO + bloom + SMAA)
    // view distance + detail per preset (draw-call / triangle budgets, brief §10)
    this.camera.far = VIEW_DISTANCE[s.quality];
    this.camera.updateProjectionMatrix();
    this.lighting?.setViewScale(s.quality === 'low' ? 0.62 : 1);
    this.track?.setLowDetail(s.quality === 'low');
    this.wildlife?.setLowDetail(s.quality === 'low');
    this.lighting.setShadowMapSize(SHADOW_MAP_SIZE[s.shadows]);
    this.hud.showFps = s.showFps;
    if (this.rig) this.rig.settings = { distance: s.cameraDistance, height: s.cameraHeight, sensitivity: s.cameraSensitivity, mouseLook: s.mouseSensitivity };
    this.audio.setVolumes({ master: s.masterVolume, engine: s.engineVolume, sfx: s.sfxVolume, muted: s.muted });
    saveSettings(s);
  }

  setPaused(p: boolean) {
    if (p === this.paused) return;
    this.paused = p;
    if (p) this.menu.open();
    else {
      this.menu.close();
      this.renderer.domElement.focus();
    }
    if (!this.net) {
      if (p) this.pauseStart = performance.now();
      else if (this.laps.started) this.laps.lapStartMs += performance.now() - this.pauseStart;
      this.audio.setPaused(p);
    }
    this.touch.enabled = !p;
    this.keys.takePresses(); // drop anything pressed while the menu was open
    this.touch.takePresses();
  }

  /** Back to the grid, lap timing cleared. */
  private restart() {
    this.car.reset(this.spawnPos.clone(), this.spawnYaw);
    this.rig.snap();
    this.laps.reset();
    this.trial?.reset();
    this.lapPrev.copy(this.spawnPos);
    this.indicator = 'off';
    this.setPaused(false);
    this.showToast('Restarted');
  }

  /** Online: other players' cars, room updates, connection status. */
  private attachNet(net: NetClient) {
    this.remote = new RemoteCars(RAPIER, this.world, net.you);
    this.scene.add(this.remote.group);
    this.board = new RaceBoard(this.hud.root);
    this.board.el.classList.add('racebd');
    const onRoom = (room: RoomInfo) => {
      this.remote?.sync(room.players);
      this.onRoomRace(room);
    };
    if (net.room) onRoom(net.room);
    net.on('room', onRoom);
    net.on('state', (id, st) => this.remote?.push(id, st));
    net.on('status', (st) => {
      if (st === 'reconnecting') this.showToast('Connection lost: reconnecting…');
      else if (st === 'open') this.showToast('Reconnected');
    });
    net.on('error', (e, fatal) => {
      if (fatal) {
        this.showToast(e.message);
        this.toastTimer = 6;
      }
    });
  }

  /** race flow online: live board, lap toasts, results, race again, back to the lobby */
  private onRoomRace(room: RoomInfo) {
    const net = this.net!;
    const prev = this.phase;
    this.phase = room.phase;
    this.board?.update(room, net.you);
    const me = room.players.find((q) => q.id === net.you);
    if (room.phase === 'lobby' && prev && prev !== 'lobby') {
      // host sent everyone back to the lobby: rejoin it (the session token keeps this player's slot)
      location.assign(`${location.pathname}?room=${room.code}&rejoin=1`);
      return;
    }
    if (room.phase === 'countdown' && (prev === 'results' || prev === 'racing')) {
      // race again: back to (possibly new) grid box, timers cleared
      this.results?.close();
      this.results = undefined;
      const slots = this.track.layout.gridSlots();
      const slot = slots[(me?.slot ?? 0) % slots.length];
      this.spawnPos.copy(slot.pos);
      this.spawnYaw = slot.yaw;
      this.serverLap = 0;
      this.restart();
      net.loaded();
    }
    const r = me?.race;
    if (r && room.phase === 'racing' && r.lap !== this.serverLap) {
      this.serverLap = r.lap;
      if (!r.finished && r.lap === room.laps - 1) this.showToast('Final lap');
    }
    if ((r?.finished || room.phase === 'results') && !this.results) {
      if (r?.finished) this.showToast(`Finished ${r.position}${['st', 'nd', 'rd'][r.position - 1] ?? 'th'}`);
      this.results = Results.open(document.body, {
        room, you: net.you, isHost: net.isHost,
        onRestart: () => net.restart(),
        onLobby: () => net.toLobby(),
        onLeave: () => {
          net.leave();
          location.assign(location.pathname);
        },
      });
    } else this.results?.update(room, net.isHost);
  }

  private packState(): CarState {
    const p = this.car.physics;
    const t = p.body.translation();
    const q = p.body.rotation();
    const v = p.body.linvel();
    const L = this.lights;
    const ind = this.indicator;
    const bits = (L.head ? LIGHT_HEAD : 0) | (L.head === 2 ? LIGHT_HIGH : 0) | (L.brake ? LIGHT_BRAKE : 0) | (L.reverse ? LIGHT_REVERSE : 0)
      | (ind === 'left' || ind === 'hazard' ? LIGHT_IND_L : 0) | (ind === 'right' || ind === 'hazard' ? LIGHT_IND_R : 0)
      | (p.boosting ? LIGHT_BOOST : 0);
    const r = (x: number, k = 1000) => Math.round(x * k) / k; // ~mm / 0.001 precision keeps packets small
    return [Math.round(this.net!.serverNow()), r(t.x), r(t.y), r(t.z), r(q.x, 1e4), r(q.y, 1e4), r(q.z, 1e4), r(q.w, 1e4),
      r(v.x, 100), r(v.y, 100), r(v.z, 100), r(p.steerAngle), r(p.wheelSpin(0) % (Math.PI * 2), 100), bits, r(p.speedKmh, 10)];
  }

  /** online countdown: car held on the grid until the server's start time; returns true while held */
  private countdown(): boolean {
    const room = this.net?.room;
    let text = '';
    let held = false;
    if (room?.phase === 'countdown' && !room.startAt) {
      held = true;
      text = '';
      this.countdownEl.dataset.waiting = '1';
    } else if (room?.phase === 'countdown' && room.startAt) {
      const left = room.startAt - this.net!.serverNow();
      if (left > 0) {
        held = true;
        text = left > 3000 ? '' : String(Math.ceil(left / 1000));
      } else text = 'GO';
    } else if (room?.phase === 'racing' && room.startAt && this.net!.serverNow() - room.startAt < 900) text = 'GO';
    if (text !== this.lastCount) {
      this.lastCount = text;
      this.countdownEl.textContent = text;
      this.countdownEl.style.display = text ? 'block' : 'none';
      this.countdownEl.style.color = text === 'GO' ? '#4ade80' : '#fff';
      if (text) this.audio.uiClick();
    }
    return held;
  }

  private onLapEvents(events: LapEvent[]) {
    for (const e of events) {
      const improved = this.trial?.event(e);
      if (e.type === 'lap') {
        const label = improved ? (this.trial?.saved ? 'Personal best' : 'Best this session · storage unavailable') : `Lap ${e.lap}`;
        this.showToast(`${label}  ${formatLap(e.lapMs)}${!this.trial && e.best ? '  · best' : ''}`);
      }
      else if (e.type === 'missed') this.showToast('Checkpoint missed: lap not counted');
      else if (e.type === 'wrongWay') {
        // only when really driving backwards round the lap, and not every gate: it used to keep re-showing
        const now = performance.now();
        if (Math.abs(this.car.physics.speedKmh) > 15 && now - this.lastWrongWay > 4000) {
          this.lastWrongWay = now;
          this.showToast('Wrong way');
        }
      }
    }
  }

  private showToast(text: string) {
    this.toast.textContent = text;
    this.toast.style.opacity = '1';
    this.toastTimer = 1.4;
  }

  async init() {
    await RAPIER.init();
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = STEP;
    this.events = new RAPIER.EventQueue(true);
    this.lighting = new Lighting(this.scene, { shadowMapSize: SHADOW_MAP_SIZE[this.settings.shadows] });
    const aniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    const trackId = this.opts.track ?? 'valley';
    const route = this.opts.route ?? 0;
    this.track = createWorld(trackId, RAPIER, this.world, aniso, route);
    this.scene.add(this.track.group);
    const layout = this.track.layout;
    this.turnLights = turnLights(layout, this.track.scenery);
    this.turnMarker = new TurnMarker(layout);
    this.track.group.add(this.turnLights, this.turnMarker);
    // online: each player starts in their own grid box
    this.net = this.opts.net;
    const slots = layout.gridSlots();
    const slot = slots[(this.net?.me?.slot ?? 0) % slots.length];
    this.spawnPos.copy(this.net ? slot.pos : this.track.spawn.pos);
    this.spawnYaw = this.net ? slot.yaw : this.track.spawn.yaw;
    const [, , car] = await Promise.all([
      this.lighting.loadSky(this.renderer, 'assets/hdri/sky_day_2k.hdr'),
      this.track.ready,
      Car.create(RAPIER, this.world, this.carCfg, this.spawnPos, this.spawnYaw, (x, z) => layout.surfaceAt(x, z)),
    ]);
    this.car = car;
    this.scene.add(car.model.root);
    const plan = 'plan' in this.track ? this.track.plan : undefined;
    if (plan) {
      // city traffic: loops around the blocks; in races only the loops that never touch the circuit
      this.traffic = await Traffic.create(RAPIER, this.world, plan, {
        race: !!this.net || !!this.opts.trial,
        max: this.settings.quality === 'low' ? 20 : 40,
        detailed: this.settings.quality !== 'low',
      });
      this.scene.add(this.traffic.group);
    }
    this.wildlife = new Wildlife(trackId, layout, plan);
    this.wildlife.setLowDetail(this.settings.quality === 'low');
    this.scene.add(this.wildlife.group);
    // people: spectators, pedestrians, beachgoers (one instanced draw)
    this.people = await People.create(layout, this.track.scenery, plan, this.settings.quality);
    this.scene.add(this.people.group);
    this.laps = new LapTracker(circuitGates(layout));
    if (this.opts.trial && !this.net) {
      // Preserve existing personal bests on the original layouts.
      const course = route ? `${trackId}.route${route + 1}` : trackId;
      this.trial = new TimeTrial(`${course}.${this.carCfg.id}`, this.laps, car.model.root);
      this.scene.add(this.trial.group);
    }
    this.lighting.attachHeadlights(car.model.root);
    this.lapPrev.copy(this.spawnPos);
    if (this.net || this.trial) {
      this.raceGate = new CheckpointMarker(layout.roads[0].half);
      this.scene.add(this.raceGate);
    }
    if (this.net) this.attachNet(this.net);
    this.setTimeOfDay(this.opts.time ?? (new URLSearchParams(location.search).get('time') === 'night' ? 'night' : 'day'));
    if (this.lighting.preset === 'night') this.lights.head = 1; // at night the car starts with dipped beams on
    this.hud.setMap({
      roads: layout.roads.map((r, i) => ({ pts: r.samples.filter((_, k) => k % 4 === 0), closed: r.closed, main: i === 0 })),
      start: this.laps.gates[0],
    });

    const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
    this.rig = new CameraRig(this.camera, (o, d, max) => {
      ray.origin = { x: o.x, y: o.y, z: o.z };
      ray.dir = { x: d.x, y: d.y, z: d.z };
      const hit = this.world.castRay(ray, max, true, undefined, undefined, undefined, this.car.physics.body);
      return hit ? hit.timeOfImpact : null;
    }, this.renderer.domElement);
    this.menu = new PauseMenu(this.container, this.settings, this.keys.bindings, {
      resume: () => this.setPaused(false),
      restart: () => this.restart(),
      toMenu: () => {
        this.net?.leave();
        location.assign(location.pathname);
      },
      setCamera: (m: CameraMode) => this.rig.setMode(m),
      cameraMode: () => this.rig.mode,
      changed: (st) => this.applySettings(st),
      click: () => this.audio.uiClick(),
    });
    this.applySettings(this.settings);

    if (import.meta.env.DEV) {
      const { DebugPanel } = await import('../ui/DebugPanel.ts');
      const panel = new DebugPanel(this.carCfg, () => this.car.physics.applyConfig());
      window.addEventListener('keydown', (e) => {
        if (e.code === 'F1') {
          e.preventDefault();
          panel.toggle();
        }
      });
    }

    this.world.step(); // initialise scene queries
    // compile shaders with every car light on: lenses/glows that first appear later would otherwise stall a
    // frame for ~1 s the first time the player presses L, brakes or indicates
    this.car.model.setLights({ head: 2, tail: true, brake: true, reverse: true, indL: true, indR: true });
    this.lighting.setHeadlights(2);
    this.renderer.compile(this.scene, this.camera);
    this.car.model.setLights(this.lights);
    this.lighting.setHeadlights(this.lights.head);
    this.renderer.domElement.focus();
    if (new URLSearchParams(location.search).has('cine')) {
      this.cine = new Cine({
        R: RAPIER, world: this.world, scene: this.scene, camera: this.camera, layout: this.track.layout,
        hero: this.car, heroCfg: this.carCfg, heroInput: this.input,
        frame: (ms) => {
          this.cineNow += ms;
          this.frame(this.cineNow);
        },
        setTime: (t) => this.setTimeOfDay(t),
        beams: (k, spot = 1) => {
          this.lighting.beamScale = k;
          this.lighting.spotScale = spot;
          this.lighting.setHeadlights(this.lights.head);
        },
        heroLights: (head) => {
          this.lights.head = head;
        },
        container: this.container, canvas: this.renderer.domElement,
      });
    }
    this.exposeDebugHandle();
  }

  start() {
    if (this.cine) {
      // no real-time loop: frames come from __apex.cine.step(ms)
      this.last = this.cineNow = 0;
      return;
    }
    this.last = performance.now();
    this.renderer.setAnimationLoop(this.frame);
    this.net?.loaded();
    this.net?.on('status', (st) => {
      if (st === 'open' && this.net?.room?.phase === 'countdown') this.net.loaded(); // reconnected mid-countdown
    });
  }

  /** Adaptive resolution (phones): 1 = full, lowered in steps while the frame rate stays under ~45 fps. */
  private dynScale = 1;
  private fpsWindow = { t: 0, frames: 0 };

  private applyPixelRatio() {
    const s = this.settings;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, GFX.pixelCap ?? pixelRatioCap(s.quality)) * s.resolutionScale * this.dynScale);
    this.resize();
  }

  /**
   * Called every frame on phones: fps over 3 s windows. Below 40 fps drop resolution 15% (never under 1 CSS px
   * per pixel, which would look blurry); after three good windows (> 57 fps) raise it 10%. Each change resizes
   * the canvas (reallocates GPU buffers), so it changes rarely and in steps.
   */
  private goodWindows = 0;
  /** rendered frames (tests: frame-rate cap) */
  private frameCount = 0;
  private adaptResolution(dt: number) {
    const w = this.fpsWindow;
    w.t += dt;
    w.frames++;
    if (w.t < 3) return;
    const fps = w.frames / w.t;
    w.t = 0;
    w.frames = 0;
    const cap = Math.min(window.devicePixelRatio, GFX.pixelCap ?? pixelRatioCap(this.settings.quality)) * this.settings.resolutionScale;
    const floor = Math.min(1, 1 / cap);
    let next = this.dynScale;
    if (fps < 40) {
      next = Math.max(floor, this.dynScale - 0.15);
      this.goodWindows = 0;
    } else if (fps > 57 && ++this.goodWindows >= 3) {
      next = Math.min(1, this.dynScale + 0.1);
      this.goodWindows = 0;
    }
    if (next !== this.dynScale) {
      this.dynScale = next;
      this.applyPixelRatio();
    }
  }

  private resize = () => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    this.post?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  private resetCar() {
    if (this.trial) return this.restart();
    const t = this.car.physics.body.translation();
    const pose = this.track.layout.resetPose(t.x, t.z);
    this.car.reset(pose.pos, pose.yaw);
    this.rig.snap();
    this.showToast('Car reset to track');
  }

  private readInput(dt: number) {
    const k = { isDown: (a: Action) => this.keys.isDown(a) || this.touch.isDown(a) };
    const approach = (cur: number, target: number, up: number, down: number) =>
      target > cur ? Math.min(target, cur + up * dt) : Math.max(target, cur - down * dt);
    this.input.throttle = approach(this.input.throttle, k.isDown('accelerate') ? 1 : 0, 5, 10);
    this.input.brake = approach(this.input.brake, k.isDown('brake') ? 1 : 0, 7, 12);
    this.input.steer = ((k.isDown('left') ? 1 : 0) - (k.isDown('right') ? 1 : 0)) || this.touch.steering;
    this.input.handbrake = k.isDown('handbrake');
    this.input.boost = k.isDown('boost');
    for (const { action, shift } of [...this.keys.takePresses(), ...this.touch.takePresses()]) {
      if (action === 'pause') this.setPaused(true);
      else if (action === 'reset') this.resetCar();
      else if (action === 'camera') this.showToast(CAMERA_LABELS[this.rig.next()]);
      else if (action === 'nextCar' && this.net) this.showToast('Change car in the lobby');
      else if (action === 'nextCar') {
        // switch car: reload with the next one (keeps ?time= and other params)
        const next = CAR_ORDER[(CAR_ORDER.indexOf(this.carCfg.id) + 1) % CAR_ORDER.length];
        const url = new URL(location.href);
        url.searchParams.set('car', next);
        url.searchParams.set('time', this.lighting.preset);
        url.searchParams.set('track', this.opts.track ?? 'valley');
        if (this.opts.route) url.searchParams.set('route', String(this.opts.route + 1));
        if (this.trial) url.searchParams.set('trial', '1');
        location.assign(url.toString());
      }
      else if (action === 'timeOfDay') {
        this.setTimeOfDay(this.lighting.preset === 'day' ? 'night' : 'day');
        this.showToast(this.lighting.preset === 'day' ? 'Day' : 'Night');
      }
      else if (action === 'headlights') this.lights.head = shift ? (this.lights.head === 2 ? 1 : 2) : this.lights.head ? 0 : 1;
      else if (action === 'indicatorLeft') this.indicator = this.indicator === 'left' ? 'off' : 'left';
      else if (action === 'indicatorRight') this.indicator = this.indicator === 'right' ? 'off' : 'right';
      else if (action === 'hazards') this.indicator = this.indicator === 'hazard' ? 'off' : 'hazard';
      else if (action === 'roof' && this.car.model.hasRoof) {
        const open = this.car.model.toggleRoof();
        this.showToast(open ? 'Roof opening' : 'Roof closing');
      } else if (action === 'mute') {
        this.settings.muted = !this.settings.muted;
        this.applySettings(this.settings);
        this.showToast(this.settings.muted ? 'Sound off' : 'Sound on');
      }
    }
  }

  private updateLights(dt: number) {
    const p = this.car.physics;
    this.blinkT = this.indicator === 'off' ? 0 : this.blinkT + dt;
    const phase = this.indicator !== 'off' && (this.blinkT * 1.5) % 1 < 0.5;
    if (phase !== this.blinkOn) {
      this.blinkOn = phase;
      if (this.indicator !== 'off' || !phase) this.audio.tick(phase); // relay click
    }
    this.lights.tail = this.lights.head > 0;
    this.lights.brake = p.braking;
    this.lights.reverse = p.gear < 0;
    this.lights.indL = phase && (this.indicator === 'left' || this.indicator === 'hazard');
    this.lights.indR = phase && (this.indicator === 'right' || this.indicator === 'hazard');
    this.car.model.setLights(this.lights);
    this.lighting.setHeadlights(this.lights.head);
    this.touch.setLights({ head: this.lights.head, indL: this.indicator === 'left', indR: this.indicator === 'right', hazard: this.indicator === 'hazard' });
  }

  private frame = (now: number) => {
    // frame-rate cap: skip screen refreshes until the next frame is due (on a 120 Hz phone at 60: every other
    // refresh, evenly). 2 ms slack absorbs timestamp jitter. Skipped refreshes do no work at all.
    const cap = this.settings.frameCap;
    if (!this.cine && cap > 0 && now - this.last < 1000 / cap - 2) return;
    this.frameCount++;
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (GFX.adaptive && !this.paused) this.adaptResolution(dt);
    if (this.paused && !this.net) {
      // frozen world behind the menu (Esc in the menu resumes)
      for (const { action } of this.keys.takePresses()) if (action === 'pause') this.setPaused(false);
      this.post.render(dt);
      return;
    }
    if (this.paused) {
      // online: the race goes on behind the menu; the car just coasts to a stop
      for (const { action } of this.keys.takePresses()) if (action === 'pause') this.setPaused(false);
      Object.assign(this.input, { throttle: 0, brake: 0.6, steer: 0, handbrake: false, boost: false });
    } else if (!this.cine) this.readInput(dt);
    if (this.net?.me?.race?.finished || this.results) Object.assign(this.input, { throttle: 0, brake: 0.5, steer: 0, handbrake: false, boost: false });
    if (this.countdown()) Object.assign(this.input, { throttle: 0, brake: 1, steer: this.input.steer, handbrake: true, boost: false });
    if (this.traffic) {
      const clock = this.net ? this.net.serverNow() / 1000 : now / 1000;
      const b = this.car.physics.body;
      const lv = b.linvel();
      const r = b.rotation();
      const yaw = Math.atan2(2 * (r.w * r.y + r.x * r.z), 1 - 2 * (r.y * r.y + r.x * r.x));
      const pos = b.translation();
      this.traffic.update(clock, dt, { x: pos.x, z: pos.z, yaw, vx: lv.x, vz: lv.z }, !this.net);
    }
    this.wildlife?.update(this.net ? this.net.serverNow() / 1000 : now / 1000, dt, this.camera.position);
    this.people?.update(this.net ? this.net.serverNow() / 1000 : now / 1000, dt, this.camera.position, this.car.renderPos);
    this.acc += dt;
    const p = this.car.physics;
    while (this.acc >= STEP) {
      this.cine?.fixedStep(STEP);
      this.car.fixedStep(STEP, this.input);
      this.world.step(this.events);
      this.events.drainContactForceEvents((e) => {
        if (p.colliderHandles.has(e.collider1()) || p.colliderHandles.has(e.collider2())) {
          p.reportContactForce(e.totalForceMagnitude(), STEP);
        }
      });
      this.car.capture();
      this.cine?.capture();
      this.acc -= STEP;
    }
    this.car.render(this.acc / STEP);
    this.cine?.render(this.acc / STEP, dt);
    if (this.net) {
      this.sendAcc += dt;
      if (this.sendAcc >= 1 / STATE_HZ) {
        this.sendAcc %= 1 / STATE_HZ;
        this.net.sendState(this.packState());
      }
      this.remote?.update(this.net.serverNow(), (this.net.serverNow() / 1000 * 1.5) % 1 < 0.5);
    }
    // checkpoints / laps (a jump of more than 15 m in one frame is a reset or teleport, not driving)
    const cp = this.car.renderPos;
    if (cp.distanceTo(this.lapPrev) < 15) this.onLapEvents(this.laps.update(this.lapPrev.x, this.lapPrev.z, cp.x, cp.z, now));
    this.lapPrev.copy(cp);
    this.trial?.update(this.laps.current(now), cp, this.car.renderQuat);
    const race = this.net?.me?.race;
    const next = race && !race.finished && !this.results ? race.cp : undefined;
    const gate = next === undefined ? undefined : this.laps.gates[next % this.laps.gates.length];
    this.updateLights(dt);

    // camera shake: rough ground scales with speed, crashes spike it
    const roughShake = p.roughness * Math.min(1, Math.abs(p.speed) / 25) * 0.55;
    this.shake = Math.max(this.shake * Math.exp(-dt * 6), roughShake, p.crash);
    this.rig.shake = Math.max(this.shake, p.boosting ? 0.08 : 0);
    this.rig.boost = p.boosting ? 1 : 0;
    const rawDecel = dt > 0 ? (Math.abs(this.prevSpeed) - Math.abs(p.speed)) / dt : 0;
    this.prevSpeed = p.speed;
    this.decel += ((p.braking ? Math.max(0, rawDecel) : 0) - this.decel) * (1 - Math.exp(-dt * 12));
    this.rig.brake = Math.min(1, this.decel / 10) * Math.min(1, Math.abs(p.speed) / 3);
    this.car.model.setBoost(p.boosting, dt);
    this.car.model.updateRoof(dt);
    this.audio.update(dt, {
      rpm: p.rpm, idleRpm: this.carCfg.engine.idleRpm, redlineRpm: this.carCfg.engine.redlineRpm,
      throttle: p.throttleOut, speed: p.speed, slip: p.slip, boosting: p.boosting, crash: p.crash, gear: p.gear, braking: p.braking,
      roofMoving: this.car.model.roofMoving, brakeInput: this.input.brake, decel: this.decel,
    });
    this.reverseAlarm.update(this.audio.muted ? null : this.audio.output, this.carCfg.id, p.gear < 0 && !this.paused);
    this.updateWorldAudio(dt, now, Math.abs(p.speed));
    this.rig.update(dt, {
      pos: this.car.renderPos, quat: this.car.renderQuat, speed: p.speed,
      cockpit: this.carCfg.cameras.cockpit, hood: this.carCfg.cameras.hood,
    });
    this.cine?.applyCamera();
    this.camera.updateMatrixWorld();
    const progress = this.trial ? this.laps.next : next;
    const target = progress === undefined ? undefined : this.laps.gates[progress % this.laps.gates.length];
    const title = !progress ? 'START' : target === this.laps.gates[0] ? 'FINISH' : 'CHECKPOINT';
    this.raceGate?.update(this.track.layout, target, title, cp, this.camera);
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(this.car.renderQuat);
    if (!this.cine) this.turnMarker.update(cp, fwd);
    this.lighting.follow(this.car.renderPos);
    this.track.update(dt, this.camera.position);
    this.crashFlash.style.opacity = String(Math.min(1, p.crash * 1.2));
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toast.style.opacity = '0';
    }
    this.post.render(dt);
    const info = this.renderer.info.render;
    this.hud.update(dt, {
      speedKmh: p.speedKmh, gear: p.gear, rpm: p.rpm, redline: this.carCfg.engine.redlineRpm,
      boost: p.boost, boosting: p.boosting, offroad: p.offroadWheels >= 2,
      lights: this.lights, indicator: this.indicator,
      ...this.hudRace(now),
      raceTarget: gate && next !== undefined ? { gate, next, count: this.laps.gates.length - 1 } : undefined,
      map: { x: cp.x, z: cp.z, heading: Math.atan2(fwd.x, fwd.z), others: this.remote?.mapDots() },
      stats: { calls: info.calls, triangles: info.triangles },
    });
  };

  /** lap box: local timer offline; server-validated laps, best/last and position in an online race */
  private hudRace(now: number) {
    const L = this.laps;
    const room = this.net?.room;
    const me = this.net?.me;
    const r = me?.race;
    if (!room || !r) {
      return {
        lap: { started: L.started, lap: L.lap, total: null, currentMs: L.current(now), bestMs: this.trial?.bestMs ?? L.bestLapMs, lastMs: L.lastLapMs },
        trial: this.trial && {
          next: L.next, count: L.gates.length - 1, gate: L.gates[L.next % L.gates.length], delta: this.trial.delta,
          sector: this.trial.sector,
        },
        position: null,
      };
    }
    const racers = room.players.filter((q) => q.race).length;
    return {
      lap: {
        started: L.started || r.lap > 0, lap: Math.min(r.lap, room.laps - 1), total: room.laps,
        currentMs: r.finished ? 0 : L.current(now), bestMs: r.bestLapMs ?? 0, lastMs: r.lastLapMs ?? 0,
      },
      position: { pos: r.position, of: racers },
    };
  }

  /** Feed WorldAudio: listener = camera, crowd/walker density at the car, planes every frame, birds 4x a second. */
  private updateWorldAudio(dt: number, now: number, speed: number) {
    const wa = this.worldAudio;
    wa.attach(this.audio.output);
    // drain traffic events every frame (sounds are skipped until audio has started)
    const tr = this.traffic;
    if (tr) {
      if (!tr.onHit) tr.onHit = (x, z, kmh) => wa.hit(x, z, kmh);
      for (const h of tr.takeHonks()) wa.honk(h.x, h.z, h.kind);
    }
    if (!wa.attached) return;
    const c = this.car.renderPos;
    const cam = this.camera.position;
    const clock = this.net ? this.net.serverNow() / 1000 : now / 1000;
    if ((this.birdPoll -= dt) <= 0) {
      this.birdPoll = 0.25;
      this.worldBirds = this.wildlife?.flocks() ?? [];
    }
    const dir = this.camera.getWorldDirection(WA_DIR);
    wa.update(dt, {
      x: cam.x, y: cam.y, z: cam.z, yaw: Math.atan2(dir.x, dir.z), speed,
      track: this.opts.track ?? 'valley', night: this.lighting.preset === 'night',
      crowd: this.people?.nearCrowd(c.x, c.z) ?? 0,
      walkers: this.people?.nearWalkers(c.x, c.z, clock) ?? 0,
      planes: this.wildlife?.planes() ?? [],
      birds: this.worldBirds,
    });
  }

  /** Read-only state for automated tests (Playwright). */
  private exposeDebugHandle() {
    (window as unknown as { __apex: unknown }).__apex = {
      ready: true,
      /** ?cine only: scripted promo frames (see Cine.ts) */
      cine: this.cine?.api(),
      state: () => {
        const p = this.car.physics;
        const t = p.body.translation();
        return {
          speedKmh: p.speedKmh, gear: p.gear, rpm: p.rpm, pos: [t.x, t.y, t.z], steer: p.steerAngle,
          lights: { ...this.lights }, camera: this.rig.mode, boost: p.boost, boosting: p.boosting, offroad: p.offroadWheels, crash: p.crash,
          camPos: this.camera.position.toArray(),
          roof: this.car.model.roofOpen,
          audio: this.audio.running,
          audioLevel: this.audio.level(),
          decel: this.decel,
          brakeFx: this.audio.brakeLevel,
          reverseAlarm: { notes: this.reverseAlarm.played, pitches: [...this.reverseAlarm.pitches], level: this.reverseAlarm.level() },
          lap: { done: this.laps.lap, next: this.laps.next, gates: this.laps.gates.length, started: this.laps.started, best: this.laps.bestLapMs },
          time: this.lighting.preset,
          paused: this.paused,
          car: this.carCfg.id,
        };
      },
      stats: () => ({ calls: this.renderer.info.render.calls, triangles: this.renderer.info.render.triangles }),
      frames: () => this.frameCount,
      traffic: () => this.traffic?.snapshot() ?? [],
      wildlife: () => this.wildlife?.snapshot() ?? null,
      people: () => this.people?.snapshot() ?? null,
      gpu: () => ({ programs: this.renderer.info.programs?.length ?? 0, textures: this.renderer.info.memory.textures, geometries: this.renderer.info.memory.geometries, pixelRatio: this.renderer.getPixelRatio() }),
      scenery: () => this.track.view?.stats() ?? {},
      setTime: (t: TimeOfDay) => this.setTimeOfDay(t),
      /** online: who am I, room, remote car positions, connection */
      net: () => this.net && {
        you: this.net.you, status: this.net.status, room: this.net.room, rtt: this.net.rtt,
        remotes: this.remote?.positions() ?? {}, countdown: this.lastCount,
      },
      /** test helper: drop the network connection (the client reconnects with its token) */
      dropNet: () => this.net?.dropForTest(),
      /** test helper: place the car at a pose (used to set up crash/off-road scenarios) */
      /** cinematic: pose the convertible top (0 closed .. 1 open); returns false if this car has no roof */
      roof: (t: number) => {
        this.car.model.setRoof(t);
        return this.car.model.hasRoof;
      },
      /** cinematic: animate the top open (1) / closed (0) at the normal rate */
      roofTo: (target: 0 | 1) => this.car.model.roofTo(target),
      /** cinematic: the car-select paint swatches (index 0 = the car's own default paint) */
      paints: () => SWATCHES.map((w) => ({ name: w.name, color: w.paint ? '#' + w.paint.color.toString(16).padStart(6, '0') : null })),
      /** cinematic: repaint the player car with swatch `i` */
      paint: (i: number) => this.car.model.setPaint(SWATCHES[i]?.paint),
      /** cinematic: spectators' eye points facing the track (crowd-POV shots), nearest to (x, z) first */
      crowdSpots: (x = 0, z = 0, n = 20) => this.people?.eyeSpots(x, z, n) ?? [],
      teleport: (x: number, z: number, yaw: number) => {
        this.car.reset(new THREE.Vector3(x, this.track.layout.heightAt(x, z) + 0.6, z), yaw);
        this.rig.snap();
      },
      /** test helper: per wheel, tyre bottom minus the visible ground under it (m; negative = tyre sunk in) */
      tyreGaps: () => {
        const ray = new THREE.Raycaster();
        const targets = this.scene.children.filter((o) => o !== this.car.model.root);
        const r = this.carCfg.wheel.radius;
        return this.car.model.wheels.map((w) => {
          const c = w.getWorldPosition(new THREE.Vector3());
          ray.set(new THREE.Vector3(c.x, c.y + 3, c.z), new THREE.Vector3(0, -1, 0));
          const hit = ray.intersectObjects(targets, true).find((h) => h.object.visible && (h.object as THREE.Mesh).isMesh);
          return hit ? { gap: +(c.y - r - hit.point.y).toFixed(3), on: hit.object.name } : { gap: null, on: '' };
        });
      },
      /** dev: what is drawn (scene part -> meshes / shadow casters / triangles) */
      breakdown: () => this.track.view?.drawBreakdown(),
      scene: () => (import.meta.env.DEV ? this.scene : null),
      /** test helper: place the car on road `road` at fraction t (0..1), facing the travel direction */
      toRoad: (road: number, t: number) => {
        const r = this.track.layout.roads[road];
        const i = r.sampleAtT(t);
        const p = r.samples[i];
        this.car.reset(new THREE.Vector3(p.x, p.y + 0.6, p.z), r.heading(i));
        this.rig.snap();
      },
      /** test helper: put the car on the road aimed at a guardrail ~35 m ahead at ~25 degrees */
      aimAtRail: () => {
        const L = this.track.layout;
        const rail = L.rails[0];
        const t = (rail.from + rail.to) / 2;
        const p = L.curve.getPointAt(t);
        const tan = L.curve.getTangentAt(t);
        const left = new THREE.Vector3(tan.z, 0, -tan.x).normalize();
        const target = p.clone().addScaledVector(left, rail.side * 9);
        const start = p.clone().addScaledVector(tan, -30).addScaledVector(left, -rail.side * 3);
        const dir = target.clone().sub(start);
        this.car.reset(new THREE.Vector3(start.x, L.heightAt(start.x, start.z) + 0.6, start.z), Math.atan2(dir.x, dir.z));
        this.rig.snap();
      },
    };
  }
}
