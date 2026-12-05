import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { SPORTS, type CarConfig } from '../config/cars.ts';
import { Keyboard } from '../controls/Keyboard.ts';
import { ChaseCamera } from '../camera/ChaseCamera.ts';
import { Car } from '../vehicles/Car.ts';
import type { DriveInput } from '../vehicles/VehiclePhysics.ts';
import type { LightState } from '../vehicles/CarModel.ts';
import { Lighting } from './Lighting.ts';
import { TestTrack } from './TestTrack.ts';
import { DebugHud } from '../ui/DebugHud.ts';

const STEP = 1 / 60;

export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.1, 3000);
  private world!: RAPIER.World;
  private car!: Car;
  private track!: TestTrack;
  private lighting!: Lighting;
  private chase = new ChaseCamera(this.camera);
  private keys: Keyboard;
  private hud: DebugHud;
  private acc = 0;
  private last = 0;
  private input: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  private lights: LightState = { head: 0, tail: false, brake: false, reverse: false, indL: false, indR: false };
  private indicator: 'off' | 'left' | 'right' | 'hazard' = 'off';
  private blinkT = 0;

  constructor(private container: HTMLElement, private carCfg: CarConfig = SPORTS) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.domElement.tabIndex = 0;
    container.appendChild(this.renderer.domElement);
    this.keys = new Keyboard(this.renderer.domElement);
    this.hud = new DebugHud(container);
    window.addEventListener('resize', this.resize);
    this.resize();
  }

  async init() {
    await RAPIER.init();
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = STEP;
    this.lighting = new Lighting(this.scene, { shadowMapSize: 2048 });
    const aniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.track = new TestTrack(RAPIER, this.world, aniso);
    this.scene.add(this.track.group);
    const [, car] = await Promise.all([
      this.lighting.loadSky(this.renderer, 'assets/hdri/sky_day_2k.hdr'),
      Car.create(RAPIER, this.world, this.carCfg, this.track.spawn.pos, this.track.spawn.yaw),
    ]);
    this.car = car;
    this.scene.add(car.model.root);
    this.renderer.compile(this.scene, this.camera);
    this.renderer.domElement.focus();
    this.exposeDebugHandle();
  }

  start() {
    this.last = performance.now();
    this.renderer.setAnimationLoop(this.frame);
  }

  private resize = () => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  private readInput(dt: number) {
    const k = this.keys;
    const approach = (cur: number, target: number, up: number, down: number) =>
      target > cur ? Math.min(target, cur + up * dt) : Math.max(target, cur - down * dt);
    this.input.throttle = approach(this.input.throttle, k.isDown('accelerate') ? 1 : 0, 5, 10);
    this.input.brake = approach(this.input.brake, k.isDown('brake') ? 1 : 0, 7, 12);
    this.input.steer = (k.isDown('left') ? 1 : 0) - (k.isDown('right') ? 1 : 0);
    this.input.handbrake = k.isDown('handbrake');
    for (const { action, shift } of k.takePresses()) {
      if (action === 'reset') this.car.reset();
      else if (action === 'headlights') this.lights.head = shift ? (this.lights.head === 2 ? 1 : 2) : this.lights.head ? 0 : 1;
      else if (action === 'indicatorLeft') this.indicator = this.indicator === 'left' ? 'off' : 'left';
      else if (action === 'indicatorRight') this.indicator = this.indicator === 'right' ? 'off' : 'right';
      else if (action === 'hazards') this.indicator = this.indicator === 'hazard' ? 'off' : 'hazard';
    }
  }

  private updateLights(dt: number) {
    const p = this.car.physics;
    this.blinkT = this.indicator === 'off' ? 0 : this.blinkT + dt;
    const phase = (this.blinkT * 1.5) % 1 < 0.5;
    this.lights.tail = this.lights.head > 0;
    this.lights.brake = p.braking;
    this.lights.reverse = p.gear < 0;
    this.lights.indL = phase && (this.indicator === 'left' || this.indicator === 'hazard');
    this.lights.indR = phase && (this.indicator === 'right' || this.indicator === 'hazard');
    this.car.model.setLights(this.lights);
  }

  private frame = (now: number) => {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.readInput(dt);
    this.acc += dt;
    while (this.acc >= STEP) {
      this.car.fixedStep(STEP, this.input);
      this.world.step();
      this.car.capture();
      this.acc -= STEP;
    }
    this.car.render(this.acc / STEP);
    this.updateLights(dt);
    this.chase.update(dt, this.car.renderPos, this.car.renderQuat, this.car.physics.speed);
    this.lighting.follow(this.car.renderPos);
    this.renderer.render(this.scene, this.camera);
    const info = this.renderer.info.render;
    this.hud.update(dt, this.car.physics, `${info.calls} draws · ${(info.triangles / 1000).toFixed(0)}k tris`);
  };

  /** Read-only state for automated tests (Playwright). */
  private exposeDebugHandle() {
    (window as unknown as { __apex: unknown }).__apex = {
      ready: true,
      state: () => {
        const p = this.car.physics;
        const t = p.body.translation();
        return { speedKmh: p.speedKmh, gear: p.gear, rpm: p.rpm, pos: [t.x, t.y, t.z], steer: p.steerAngle, lights: { ...this.lights } };
      },
      stats: () => ({ calls: this.renderer.info.render.calls, triangles: this.renderer.info.render.triangles }),
    };
  }
}
