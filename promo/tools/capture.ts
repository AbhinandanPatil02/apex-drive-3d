// Promo capture: drives the game with an autopilot and records the canvas (+ game audio) as WebM.
// Run: node promo/tools/capture.ts [shotName ...]   (no names = all shots)
// Output: promo/clips/<shot>.webm  (1080x1920, 60 fps target)
import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const FPS = Number(process.env.PROMO_FPS ?? 60);
const BASE = process.env.PROMO_URL ?? 'https://apex-drive-3d.mrsinchan002.workers.dev/';
const ROADS = JSON.parse(readFileSync('promo/tools/roads.json', 'utf8')) as Record<string, { pts: number[][]; closed: boolean }[]>;

interface Shot {
  name: string; track: 'valley' | 'city'; time: 'day' | 'night'; car: string;
  cam: 'chaseFar' | 'chaseClose' | 'hood' | 'cockpit';
  road?: number; t: number; secs: number; maxKmh?: number; boost?: boolean; hud?: boolean; lights?: boolean;
  /** seconds of driving before recording starts (get up to speed) */
  warm?: number;
}

export const SHOTS: Shot[] = [
  { name: 'valley_day_chase', track: 'valley', time: 'day', car: 'sports', cam: 'chaseFar', t: 0.05, secs: 14, boost: true, warm: 4 },
  { name: 'valley_day_close', track: 'valley', time: 'day', car: 'supercar', cam: 'chaseClose', t: 0.35, secs: 12, boost: true, warm: 4 },
  { name: 'valley_day_cockpit', track: 'valley', time: 'day', car: 'supercar', cam: 'cockpit', t: 0.6, secs: 10, boost: true, warm: 4, hud: true },
  { name: 'valley_night_chase', track: 'valley', time: 'night', car: 'muscle', cam: 'chaseClose', t: 0.2, secs: 12, boost: true, warm: 4, lights: true },
  { name: 'valley_night_hood', track: 'valley', time: 'night', car: 'sports', cam: 'hood', t: 0.75, secs: 10, boost: true, warm: 4, lights: true },
  { name: 'city_night_chase', track: 'city', time: 'night', car: 'supercar', cam: 'chaseFar', t: 0.1, secs: 14, boost: true, warm: 4, lights: true, maxKmh: 170 },
  { name: 'city_night_close', track: 'city', time: 'night', car: 'sports', cam: 'chaseClose', t: 0.45, secs: 12, boost: true, warm: 4, lights: true, maxKmh: 170 },
  { name: 'city_day_chase', track: 'city', time: 'day', car: 'muscle', cam: 'chaseFar', t: 0.7, secs: 12, boost: true, warm: 4, maxKmh: 170 },
  { name: 'city_day_cockpit', track: 'city', time: 'day', car: 'sedan', cam: 'cockpit', t: 0.3, secs: 10, warm: 4, maxKmh: 150, hud: true },
];

// ---- runs inside the page ------------------------------------------------------------------------------
function pageAutopilot(cfg: { pts: number[][]; closed: boolean; maxKmh: number; boost: boolean; startIdx: number }) {
  const w = window as unknown as Record<string, any>;
  const { pts, closed } = cfg;
  const n = pts.length; // samples every ~2 m
  const keys = new Set<string>();
  const set = (code: string, on: boolean) => {
    if (on === keys.has(code)) return;
    if (on) keys.add(code); else keys.delete(code);
    window.dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code, bubbles: true }));
  };
  let idx = cfg.startIdx;
  let acc = 0;
  let prev: number[] | null = null;
  let yaw = 0;
  const wrap = (i: number) => (closed ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i)));
  const headingAt = (i: number) => {
    const a = pts[wrap(i)], b = pts[wrap(i + 1)];
    return Math.atan2(b[0] - a[0], b[1] - a[1]);
  };
  const angDiff = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
  yaw = headingAt(idx);
  w.__promo = { running: true, log: [] as string[] };
  const tick = () => {
    if (!w.__promo.running) { ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ShiftLeft'].forEach((k) => set(k, false)); return; }
    requestAnimationFrame(tick);
    const s = w.__apex?.state?.();
    if (!s) return;
    const [x, , z] = s.pos;
    if (prev) {
      const dx = x - prev[0], dz = z - prev[1];
      if (dx * dx + dz * dz > 0.0025) yaw = Math.atan2(dx, dz);
    }
    prev = [x, z];
    // advance the nearest-sample index (search a window ahead/behind)
    let best = idx, bd = Infinity;
    for (let k = -5; k < 40; k++) {
      const p = pts[wrap(idx + k)];
      const d = (p[0] - x) ** 2 + (p[1] - z) ** 2;
      if (d < bd) { bd = d; best = wrap(idx + k); }
    }
    idx = best;
    const v = Math.max(0, s.speedKmh) / 3.6;
    const look = Math.max(5, Math.min(14, 3 + v * 0.35)); // samples (2 m each)
    const tp = pts[wrap(idx + Math.round(look))];
    const want = Math.atan2(tp[0] - x, tp[1] - z);
    const err = angDiff(want, yaw);
    const steer = Math.max(-1, Math.min(1, err * (2.2 - Math.min(1.2, v / 40))));
    // sigma-delta PWM of the digital steering keys
    acc += Math.abs(steer);
    const press = acc >= 1;
    if (press) acc -= 1;
    set('KeyA', press && steer > 0);
    set('KeyD', press && steer < 0);
    // speed: slow for the sharpest bend in the next ~(braking distance)
    let maxTurn = 0;
    const horizon = Math.round(Math.max(20, v * v / 12) / 2);
    for (let k = 4; k < horizon; k += 3) {
      maxTurn = Math.max(maxTurn, Math.abs(angDiff(headingAt(idx + k + 8), headingAt(idx + k))) / 16); // rad per m
    }
    const vCurve = maxTurn > 1e-4 ? Math.sqrt(8.5 / maxTurn) : 999; // lateral ~8.5 m/s^2
    const target = Math.min(cfg.maxKmh / 3.6, vCurve);
    set('KeyW', v < target - 0.5);
    set('KeyS', v > target + 3);
    set('ShiftLeft', cfg.boost && v < target - 3 && maxTurn < 0.004 && v > 15);
  };
  requestAnimationFrame(tick);
}

function pageRecorder() {
  // tee every connection to the AudioContext output into a MediaStream for MediaRecorder
  const w = window as unknown as Record<string, any>;
  const orig = AudioNode.prototype.connect as any;
  const taps = new WeakMap<BaseAudioContext, MediaStreamAudioDestinationNode>();
  w.__promoTap = (ctx: AudioContext) => {
    let t = taps.get(ctx);
    if (!t) { t = ctx.createMediaStreamDestination(); taps.set(ctx, t); w.__promoAudio = t.stream; }
    return t;
  };
  (AudioNode.prototype as any).connect = function (this: AudioNode, dest: any, ...rest: any[]) {
    const r = orig.call(this, dest, ...rest);
    if (dest instanceof AudioDestinationNode) orig.call(this, w.__promoTap(this.context as AudioContext));
    return r;
  };
}

async function capture(shot: Shot) {
  const browser = await chromium.launch({
    args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--force_high_performance_gpu',
      '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
  });
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.log('  pageerror', e.message));
  await page.addInitScript(() => {
    localStorage.setItem('apex-drive-3d.settings.v2', JSON.stringify({ quality: 'high', resolutionScale: 1, shadows: 'high', frameCap: 60, showFps: false }));
  });
  await page.addInitScript(pageRecorder);
  const url = `${BASE}?drive&track=${shot.track}&time=${shot.time}&car=${shot.car}&px=1`;
  await page.goto(url);
  await page.waitForFunction(() => (window as any).__apex?.ready, null, { timeout: 120_000 });
  await page.waitForTimeout(2500); // loading screen fade + shader warmup
  if (!shot.hud) await page.addStyleTag({ content: '#app > :not(canvas), .toast, [class*="toast"] { display: none !important; }' });
  // audio context starts on the first key
  await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyX' }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyX' }));
  });
  const road = ROADS[shot.track][shot.road ?? 0];
  const startIdx = Math.floor(shot.t * road.pts.length);
  await page.evaluate(([r, t]) => (window as any).__apex.toRoad(r, t), [shot.road ?? 0, shot.t] as const);
  // camera mode: cycle with C until it matches
  for (let i = 0; i < 4; i++) {
    const m = await page.evaluate(() => (window as any).__apex.state().camera);
    if (m === shot.cam) break;
    await page.evaluate(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyC' }));
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyC' }));
    });
    await page.waitForTimeout(150);
  }
  if (shot.lights && shot.time === 'night') {
    const on = await page.evaluate(() => (window as any).__apex.state().lights);
    console.log('  lights', JSON.stringify(on));
  }
  await page.evaluate(pageAutopilot, { pts: road.pts, closed: road.closed, maxKmh: shot.maxKmh ?? 260, boost: !!shot.boost, startIdx });
  await page.waitForTimeout((shot.warm ?? 3) * 1000);

  // record (chunks stay in the page until the end, so encoding is the only cost while driving)
  const mime = await page.evaluate(() => ['video/mp4;codecs=avc1.640033,opus', 'video/webm;codecs=h264,opus', 'video/webm;codecs=vp8,opus']
    .find((m) => MediaRecorder.isTypeSupported(m)) ?? 'video/webm');
  await page.evaluate(([mime, fps]) => {
    const w = window as any;
    const canvas = document.querySelector('#app canvas') as HTMLCanvasElement;
    const stream = canvas.captureStream(fps);
    const a: MediaStream | undefined = w.__promoAudio;
    a?.getAudioTracks().forEach((t: MediaStreamTrack) => stream.addTrack(t));
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 24_000_000, audioBitsPerSecond: 192_000 });
    w.__rec = rec; w.__recBlobs = [] as Blob[];
    w.__recFrames0 = w.__apex.frames();
    w.__recT0 = performance.now();
    rec.ondataavailable = (e: BlobEvent) => w.__recBlobs.push(e.data);
    w.__recDone = new Promise((res) => (rec.onstop = res));
    rec.start(1000);
  }, [mime, FPS] as const);
  await page.waitForTimeout(shot.secs * 1000);
  const info = await page.evaluate(async () => {
    const w = window as any;
    const fps = ((w.__apex.frames() - w.__recFrames0) * 1000) / (performance.now() - w.__recT0);
    w.__promo.running = false;
    w.__rec.stop();
    await w.__recDone;
    w.__recBlob = new Blob(w.__recBlobs);
    return { fps: +fps.toFixed(1), audio: !!w.__promoAudio, state: w.__apex.state(), size: w.__recBlob.size };
  });
  const chunks: Buffer[] = [];
  for (let off = 0; off < info.size; off += 4 << 20) {
    const b64 = await page.evaluate(async (off) => {
      const buf = new Uint8Array(await (window as any).__recBlob.slice(off, off + (4 << 20)).arrayBuffer());
      let s = '';
      for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      return btoa(s);
    }, off);
    chunks.push(Buffer.from(b64, 'base64'));
  }
  const ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
  let out = `promo/clips/${shot.name}.${ext}`;
  try { writeFileSync(out, Buffer.concat(chunks)); } catch { out = `promo/clips/${shot.name}_${Date.now() % 100000}.${ext}`; writeFileSync(out, Buffer.concat(chunks)); console.log('  (locked, wrote', out + ')'); }
  console.log(`  ${shot.name}: ${(Buffer.concat(chunks).length / 1e6).toFixed(1)} MB, render ${info.fps} fps, audio ${info.audio}, end ${info.state.speedKmh.toFixed(0)} km/h, cam ${info.state.camera}, ${mime}`);
  await browser.close();
}

mkdirSync('promo/clips', { recursive: true });
const want = process.argv.slice(2);
for (const s of SHOTS.filter((s) => !want.length || want.includes(s.name))) {
  console.log('shot', s.name);
  try { await capture(s); } catch (e) { console.log('  FAILED', (e as Error).message); }
}
