// Frame-exact promo capture: the page runs on a virtual clock; each frame is rendered, read back and piped to ffmpeg.
// Run: node promo/tools/capture2.ts [shotName ...]     Output: promo/clips/<shot>.mp4 (1080x1920, 60 fps, no audio)
// Audio pass (real time, engine sound only): node promo/tools/capture2.ts --audio <track>
import { chromium, type Page } from '@playwright/test';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';

const FPS = 60;
const W = 1080, H = 1920;
const BASE = process.env.PROMO_URL ?? 'https://apex-drive-3d.mrsinchan002.workers.dev/';
const ROADS = JSON.parse(readFileSync('promo/tools/roads.json', 'utf8')) as Record<string, { pts: number[][]; closed: boolean }[]>;

interface Shot {
  name: string; track: 'valley' | 'city' | 'beach'; time: 'day' | 'night'; car: string;
  cam: 'chaseFar' | 'chaseClose' | 'hood' | 'cockpit';
  road?: number; t: number; secs: number; maxKmh?: number; boost?: boolean; hud?: boolean;
  /** seconds of driving before recording starts (get up to speed) */
  warm?: number;
}

const SHOTS: Shot[] = [
  { name: 'valley_day_chase', track: 'valley', time: 'day', car: 'sports', cam: 'chaseClose', t: 0.05, secs: 10, boost: true, warm: 5 },
  { name: 'valley_day_far', track: 'valley', time: 'day', car: 'supercar', cam: 'chaseFar', t: 0.35, secs: 9, boost: true, warm: 5 },
  { name: 'valley_day_cockpit', track: 'valley', time: 'day', car: 'supercar', cam: 'cockpit', t: 0.6, secs: 8, boost: true, warm: 5, hud: true },
  { name: 'valley_night_chase', track: 'valley', time: 'night', car: 'muscle', cam: 'chaseClose', t: 0.2, secs: 9, boost: true, warm: 5 },
  { name: 'valley_night_hood', track: 'valley', time: 'night', car: 'sports', cam: 'hood', t: 0.75, secs: 8, boost: true, warm: 5 },
  { name: 'city_night_chase', track: 'city', time: 'night', car: 'supercar', cam: 'chaseClose', t: 0.3, secs: 10, boost: true, warm: 5, maxKmh: 170 },
  { name: 'city_night_far', track: 'city', time: 'night', car: 'sports', cam: 'chaseFar', t: 0.62, secs: 9, boost: true, warm: 5, maxKmh: 170 },
  { name: 'city_day_chase', track: 'city', time: 'day', car: 'muscle', cam: 'chaseClose', t: 0.45, secs: 9, boost: true, warm: 5, maxKmh: 170 },
  { name: 'valley_day_boost', track: 'valley', time: 'day', car: 'supercar', cam: 'chaseClose', t: 0.85, secs: 9, boost: true, warm: 5 },
  { name: 'city_day_far', track: 'city', time: 'day', car: 'sports', cam: 'chaseFar', t: 0.75, secs: 9, boost: true, warm: 5, maxKmh: 170 },
  { name: 'valley_night_far', track: 'valley', time: 'night', car: 'supercar', cam: 'chaseFar', t: 0.5, secs: 9, boost: true, warm: 5 },
  { name: 'beach_day_chase', track: 'beach', time: 'day', car: 'supercar', cam: 'chaseClose', t: 0.1, secs: 9, boost: true, warm: 5 },
  { name: 'beach_day_far', track: 'beach', time: 'day', car: 'sports', cam: 'chaseFar', t: 0.5, secs: 9, boost: true, warm: 5 },
  { name: 'beach_night_chase', track: 'beach', time: 'night', car: 'muscle', cam: 'chaseClose', t: 0.3, secs: 9, boost: true, warm: 5 },
  { name: 'beach_day_pier', track: 'beach', time: 'day', car: 'sports', cam: 'chaseFar', t: 0.06, secs: 9, boost: true, warm: 2 },
  { name: 'beach_night_lighthouse', track: 'beach', time: 'night', car: 'supercar', cam: 'chaseClose', t: 0.16, secs: 9, boost: true, warm: 3 },
  { name: 'valley_day_crowd', track: 'valley', time: 'day', car: 'sports', cam: 'chaseFar', t: 0.965, secs: 9, boost: true, warm: 1.5 },
  { name: 'city_day_cockpit', track: 'city', time: 'day', car: 'sedan', cam: 'cockpit', t: 0.3, secs: 8, warm: 5, maxKmh: 150, hud: true },
];

// ---- page side ---------------------------------------------------------------------------------------------
/** Virtual clock: rAF + performance.now/Date.now follow real time until __vt.freeze(), then only __vt.step(ms). */
function pageClock() {
  const w = window as any;
  const realNow = performance.now.bind(performance);
  const realDate = Date.now;
  const realRaf = window.requestAnimationFrame.bind(window);
  let frozen = false, vt = 0, offset = 0;
  let queue: [number, FrameRequestCallback][] = [];
  let nextId = 1;
  const now = () => (frozen ? vt : realNow());
  performance.now = now;
  Date.now = () => realDate() - realNow() + now() + offset;
  window.requestAnimationFrame = (cb) => { const id = nextId++; queue.push([id, cb]); return id; };
  window.cancelAnimationFrame = (id) => { queue = queue.filter((q) => q[0] !== id); };
  const run = (t: number) => { const q = queue; queue = []; for (const [, cb] of q) { try { cb(t); } catch (e) { console.error(e); } } };
  const pump = (t: number) => { if (frozen) return; run(realNow()); realRaf(pump); };
  realRaf(pump);
  w.__vt = {
    freeze() { vt = realNow(); frozen = true; },
    step(ms: number) { vt += ms; run(vt); },
  };
}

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
  let idx = cfg.startIdx, acc = 0;
  let prev: number[] | null = null;
  const wrap = (i: number) => (closed ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i)));
  const headingAt = (i: number) => { const a = pts[wrap(i)], b = pts[wrap(i + 1)]; return Math.atan2(b[0] - a[0], b[1] - a[1]); };
  const angDiff = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
  let yaw = headingAt(idx);
  w.__promo = { running: true };
  const tick = () => {
    if (!w.__promo.running) { ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ShiftLeft'].forEach((k) => set(k, false)); return; }
    requestAnimationFrame(tick);
    const s = w.__apex?.state?.();
    if (!s) return;
    const [x, , z] = s.pos;
    if (prev) { const dx = x - prev[0], dz = z - prev[1]; if (dx * dx + dz * dz > 0.0025) yaw = Math.atan2(dx, dz); }
    prev = [x, z];
    let best = idx, bd = Infinity;
    for (let k = -5; k < 40; k++) {
      const p = pts[wrap(idx + k)];
      const d = (p[0] - x) ** 2 + (p[1] - z) ** 2;
      if (d < bd) { bd = d; best = wrap(idx + k); }
    }
    idx = best;
    const v = Math.max(0, s.speedKmh) / 3.6;
    const look = Math.max(5, Math.min(14, 3 + v * 0.35));
    const tp = pts[wrap(idx + Math.round(look))];
    const err = angDiff(Math.atan2(tp[0] - x, tp[1] - z), yaw);
    const steer = Math.max(-1, Math.min(1, err * (2.2 - Math.min(1.2, v / 40))));
    acc += Math.abs(steer);
    const press = acc >= 1;
    if (press) acc -= 1;
    set('KeyA', press && steer > 0);
    set('KeyD', press && steer < 0);
    let maxTurn = 0;
    const horizon = Math.round(Math.max(20, (v * v) / 12) / 2);
    for (let k = 4; k < horizon; k += 3) maxTurn = Math.max(maxTurn, Math.abs(angDiff(headingAt(idx + k + 8), headingAt(idx + k))) / 16);
    const vCurve = maxTurn > 1e-4 ? Math.sqrt(11 / maxTurn) : 999;
    const target = Math.min(cfg.maxKmh / 3.6, vCurve);
    set('KeyW', v < target - 0.5);
    set('KeyS', v > target + 3);
    set('ShiftLeft', cfg.boost && v < target - 3 && maxTurn < 0.004 && v > 15);
  };
  requestAnimationFrame(tick);
}

function pageAudioTap() {
  const w = window as any;
  const orig = AudioNode.prototype.connect as any;
  const taps = new WeakMap<BaseAudioContext, MediaStreamAudioDestinationNode>();
  (AudioNode.prototype as any).connect = function (this: AudioNode, dest: any, ...rest: any[]) {
    const r = orig.call(this, dest, ...rest);
    if (dest instanceof AudioDestinationNode) {
      let t = taps.get(this.context);
      if (!t) { t = (this.context as AudioContext).createMediaStreamDestination(); taps.set(this.context, t); w.__promoAudio = t.stream; }
      orig.call(this, t);
    }
    return r;
  };
}

// ---- node side ---------------------------------------------------------------------------------------------
const key = (page: Page, code: string) => page.evaluate((code) => {
  window.dispatchEvent(new KeyboardEvent('keydown', { code }));
  window.dispatchEvent(new KeyboardEvent('keyup', { code }));
}, code);

async function setup(shot: Shot, realtimeAudio = false) {
  const browser = await chromium.launch({
    args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--force_high_performance_gpu',
      '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
  });
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.log('  pageerror', e.message));
  await page.addInitScript(() => {
    localStorage.setItem('apex-drive-3d.settings.v2', JSON.stringify({ quality: 'high', resolutionScale: 1, shadows: 'high', frameCap: 0, showFps: false }));
  });
  if (!realtimeAudio) await page.addInitScript(pageClock);
  else await page.addInitScript(pageAudioTap);
  await page.goto(`${BASE}?drive&track=${shot.track}&time=${shot.time}&car=${shot.car}&px=1`);
  await page.waitForFunction(() => (window as any).__apex?.ready, null, { timeout: 120_000 });
  await page.waitForTimeout(3000);
  if (!shot.hud) await page.addStyleTag({ content: '#app > :not(canvas) { display: none !important; }' });
  await key(page, 'KeyX'); // starts audio
  const road = ROADS[shot.track][shot.road ?? 0];
  await page.evaluate(([r, t]) => (window as any).__apex.toRoad(r, t), [shot.road ?? 0, shot.t] as const);
  for (let i = 0; i < 4; i++) {
    if ((await page.evaluate(() => (window as any).__apex.state().camera)) === shot.cam) break;
    await key(page, 'KeyC');
    await page.waitForTimeout(100);
  }
  await page.evaluate(pageAutopilot, { pts: road.pts, closed: road.closed, maxKmh: shot.maxKmh ?? 260, boost: !!shot.boost, startIdx: Math.floor(shot.t * road.pts.length) });
  return { browser, page };
}

async function capture(shot: Shot) {
  const { browser, page } = await setup(shot);
  await page.evaluate(() => (window as any).__vt.freeze());
  const step = 1000 / FPS;
  // warm-up: simulate without reading frames
  for (let i = 0; i < (shot.warm ?? 4) * FPS; i += 10) await page.evaluate(([s, k]) => { for (let j = 0; j < k; j++) (window as any).__vt.step(s); }, [step, 10] as const);
  const out = `promo/clips/${shot.name}.mp4`;
  const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '14', '-pix_fmt', 'yuv420p', out], { stdio: ['pipe', 'inherit', 'inherit'] });
  const total = shot.secs * FPS;
  const t0 = Date.now();
  let speeds: number[] = [];
  for (let f = 0; f < total; f++) {
    const r = await page.evaluate((s) => {
      const w = window as any;
      w.__vt.step(s);
      const c = document.querySelector('#app canvas') as HTMLCanvasElement;
      return { img: c.toDataURL('image/jpeg', 0.95), kmh: w.__apex.state().speedKmh as number };
    }, step);
    speeds.push(r.kmh);
    const buf = Buffer.from(r.img.slice(r.img.indexOf(',') + 1), 'base64');
    if (!ff.stdin.write(buf)) await new Promise((res) => ff.stdin.once('drain', res));
  }
  ff.stdin.end();
  await new Promise((res) => ff.on('close', res));
  const st = await page.evaluate(() => (window as any).__apex.state());
  console.log(`  ${out}: ${total} frames in ${((Date.now() - t0) / 1000).toFixed(0)} s, speed ${Math.min(...speeds).toFixed(0)}-${Math.max(...speeds).toFixed(0)} km/h, cam ${st.camera}, offroad ${st.offroad}, crash ${st.crash.toFixed(2)}, traffic hit ${(await page.evaluate(() => (window as any).__apex.traffic?.() ?? [])).filter((c: any) => c.crashed).length}`);
  await browser.close();
}

/** Real-time engine audio for a drive (cheap: audio only). */
async function audioPass(track: 'valley' | 'city', secs = 40) {
  const shot: Shot = { name: `audio_${track}`, track, time: 'day', car: 'supercar', cam: 'chaseFar', t: 0.05, secs, boost: true, maxKmh: track === 'city' ? 170 : 260 };
  const { browser, page } = await setup(shot, true);
  await page.evaluate(async (secs) => {
    const w = window as any;
    const rec = new MediaRecorder(w.__promoAudio, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 256_000 });
    const blobs: Blob[] = [];
    rec.ondataavailable = (e) => blobs.push(e.data);
    const done = new Promise((r) => (rec.onstop = r));
    rec.start(1000);
    await new Promise((r) => setTimeout(r, secs * 1000));
    rec.stop();
    await done;
    w.__aud = new Blob(blobs);
  }, secs);
  const b64 = await page.evaluate(async () => {
    const buf = new Uint8Array(await (window as any).__aud.arrayBuffer());
    let s = '';
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(s);
  });
  writeFileSync(`promo/clips/audio_${track}.webm`, Buffer.from(b64, 'base64'));
  console.log(`  promo/clips/audio_${track}.webm`);
  await browser.close();
}

mkdirSync('promo/clips', { recursive: true });
const args = process.argv.slice(2);
if (args[0] === '--audio') {
  await audioPass((args[1] as 'valley' | 'city') ?? 'valley');
} else {
  for (const s of SHOTS.filter((s) => !args.length || args.includes(s.name))) {
    console.log('shot', s.name);
    try { await capture(s); } catch (e) { console.log('  FAILED', (e as Error).message); }
  }
}
