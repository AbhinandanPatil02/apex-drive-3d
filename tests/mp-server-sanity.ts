// Protocol checks against a running local server (npm run server). Run: node tests/mp-server-sanity.ts
import type { ServerMsg, RoomInfo, CarState } from '../shared/protocol.ts';

const BASE = process.env.SERVER ?? 'http://127.0.0.1:8787';
let failures = 0;
function check(name: string, ok: boolean, extra = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` (${extra})` : ''}`);
  if (!ok) failures++;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class C {
  ws: WebSocket;
  msgs: ServerMsg[] = [];
  room?: RoomInfo;
  you = '';
  token = '';
  closed = false;
  closeCode = 0;
  mark = 0;
  constructor(code: string) {
    this.ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/api/rooms/${code}/ws`);
    this.ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as ServerMsg;
      this.msgs.push(m);
      if (m.t === 'welcome') {
        this.you = m.you;
        this.token = m.token;
        this.room = m.room;
      }
      if (m.t === 'room') this.room = m.room;
    };
    this.ws.onclose = (e) => {
      this.closed = true;
      this.closeCode = e.code;
    };
  }
  opened() {
    return new Promise<void>((res, rej) => {
      if (this.ws.readyState === WebSocket.OPEN) return res();
      this.ws.addEventListener('open', () => res());
      this.ws.addEventListener('error', () => rej(new Error('ws error')));
    });
  }
  send(m: unknown) {
    this.ws.send(JSON.stringify(m));
  }
  async hello(name: string, token?: string) {
    await this.opened();
    this.mark = this.msgs.length;
    this.send({ t: 'hello', v: 1, name, car: 'sports', paint: null, token });
    return this.waitFor((m) => m.t === 'welcome' || m.t === 'error');
  }
  async waitFor(pred: (m: ServerMsg) => boolean, ms = 3000): Promise<ServerMsg | undefined> {
    const t0 = Date.now();
    let seen = this.mark; // only messages that arrived after the last wait

    while (Date.now() - t0 < ms) {
      for (; seen < this.msgs.length; seen++) {
        if (pred(this.msgs[seen])) {
          this.mark = seen + 1;
          return this.msgs[seen];
        }
      }
      await sleep(20);
    }
    return undefined;
  }
}

async function create(): Promise<string> {
  const r = await fetch(`${BASE}/api/rooms`, { method: 'POST' });
  return ((await r.json()) as { code: string }).code;
}

const code = await create();
check('create room returns a 6-char code', /^[A-HJ-NP-Z2-9]{6}$/.test(code), code);
const info = await (await fetch(`${BASE}/api/rooms/${code}`)).json();
check('lookup existing room', info.exists === true && info.players === 0);
check('lookup unknown room is 404', (await fetch(`${BASE}/api/rooms/ZZZZZZ`)).status === 404);
check('lookup malformed code is 404', (await fetch(`${BASE}/api/rooms/O0I1`)).status === 404);

const bad = new C('ZZZZZZ');
const e1 = await bad.hello('Ghost');
check('join unknown room -> room_not_found', e1?.t === 'error' && e1.code === 'room_not_found');

const a = new C(code);
const wa = await a.hello('Alice');
check('first player joins and is host', wa?.t === 'welcome' && !!a.room?.players.find((p) => p.id === a.you)?.host);
const badName = new C(code);
const e2 = await badName.hello('<script>');
check('bad nickname rejected', e2?.t === 'error' && e2.code === 'bad_name');

const b = new C(code);
await b.hello('Bob');
await a.waitFor((m) => m.t === 'room' && m.room.players.length === 2);
check('host sees the second player', a.room?.players.length === 2);

// state relay
const s: CarState = [1, 10, 0.5, 20, 0, 0, 0, 1, 0, 0, 5, 0.1, 3, 5, 18];
a.send({ t: 'state', s });
const got = await b.waitFor((m) => m.t === 'state');
check('state relayed to others', got?.t === 'state' && got.id === a.you && got.s[1] === 10);
check('state not echoed to sender', !(await a.waitFor((m) => m.t === 'state', 300)));
b.send({ t: 'state', s: [1, 2, 3] });
check('malformed state rejected', !!(await b.waitFor((m) => m.t === 'error' && m.code === 'bad_message')));

// non-host cannot start
b.send({ t: 'start' });
check('non-host start rejected', !!(await b.waitFor((m) => m.t === 'error' && m.code === 'not_host')));

// fill to 6, 7th is refused
const extra: C[] = [];
for (const n of ['Cara', 'Dev', 'Eli', 'Fay']) {
  const c = new C(code);
  await c.hello(n);
  extra.push(c);
}
const g = new C(code);
const e3 = await g.hello('Gus');
check('7th player -> room_full', e3?.t === 'error' && e3.code === 'room_full');
for (const c of extra) c.ws.close(1000);
await a.waitFor((m) => m.t === 'room' && m.room.players.length === 2);
check('clean leave frees slots', a.room?.players.length === 2, String(a.room?.players.length));

// reconnect with the token keeps the slot
const bToken = b.token, bId = b.you;
b.ws.close(4000, 'drop');
await a.waitFor((m) => m.t === 'room' && !!m.room.players.find((p) => p.id === bId && !p.connected));
check('dropped player kept as disconnected', a.room?.players.find((p) => p.id === bId)?.connected === false);
const b2 = new C(code);
await b2.hello('Bob', bToken);
check('reconnect with token gets the same id', b2.you === bId);

// host leaves -> host passes to Bob
a.ws.close(1000);
await b2.waitFor((m) => m.t === 'room' && m.room.players.length === 1);
check('host role passes on', !!b2.room?.players.find((p) => p.id === bId)?.host);

// start -> countdown -> racing; joining during the race is refused
b2.send({ t: 'laps', laps: 9 });
await b2.waitFor((m) => m.t === 'room' && m.room.laps === 5);
check('laps clamped to 1..5', b2.room?.laps === 5);
b2.send({ t: 'start' });
await b2.waitFor((m) => m.t === 'room' && m.room.phase === 'countdown');
check('start -> countdown, waiting for players to load', b2.room?.phase === 'countdown' && b2.room.startAt === null);
b2.send({ t: 'loaded' });
await b2.waitFor((m) => m.t === 'room' && !!m.room.startAt);
check('everyone loaded -> 3-2-1 start time set', !!b2.room?.startAt && b2.room.startAt > Date.now());
const late = new C(code);
const e4 = await late.hello('Late');
check('join during race -> race_in_progress', e4?.t === 'error' && e4.code === 'race_in_progress');
await b2.waitFor((m) => m.t === 'room' && m.room.phase === 'racing', 6000);
check('countdown -> racing on time', b2.room?.phase === 'racing');

// ping/pong
b2.send({ t: 'ping', c: 123 });
const pong = await b2.waitFor((m) => m.t === 'pong');
check('ping -> pong with server time', pong?.t === 'pong' && pong.c === 123 && pong.now > 0);

// rate limiting: a flood is cut down, not relayed in full
const watcher = new C(code); // refused (racing) — use b2 alone: count our own pongs
watcher.ws.close();
for (let i = 0; i < 300; i++) b2.send({ t: 'ping', c: i });
await sleep(800);
const pongs = b2.msgs.filter((m) => m.t === 'pong').length;
check('flood is rate limited', pongs < 150, `${pongs} of 300 answered`);

b2.ws.close(1000);
await sleep(200);
// ---------------------------------------------------------------- a full 1-lap race, validated by the server
{
  const { readFileSync } = await import('node:fs');
  const gates = JSON.parse(readFileSync(new URL('../shared/circuitGates.json', import.meta.url), 'utf8')) as { x: number; z: number; dx: number; dz: number }[];
  const rc = await create();
  const p1 = new C(rc), p2 = new C(rc);
  await p1.hello('Racer1');
  await p2.hello('Racer2');
  p1.send({ t: 'laps', laps: 1 });
  await p1.waitFor((m) => m.t === 'room' && m.room.laps === 1);
  p1.send({ t: 'start' });
  await p1.waitFor((m) => m.t === 'room' && m.room.phase === 'countdown');
  p1.send({ t: 'loaded' });
  p2.send({ t: 'loaded' });
  await p1.waitFor((m) => m.t === 'room' && m.room.phase === 'racing', 8000);
  check('race: countdown -> racing after both loaded', p1.room?.phase === 'racing');
  // route: from the grid through every gate centre and back over the line
  const g0 = gates[0];
  const route = [{ x: g0.x - g0.dx * 12, z: g0.z - g0.dz * 12 }, ...gates.map((g) => ({ x: g.x, z: g.z })), { x: g0.x + g0.dx * 6, z: g0.z + g0.dz * 6 }];
  let len = 0;
  for (let k = 1; k < route.length; k++) len += Math.hypot(route[k].x - route[k - 1].x, route[k].z - route[k - 1].z);
  const at = (d: number) => {
    for (let k = 1; k < route.length; k++) {
      const seg = Math.hypot(route[k].x - route[k - 1].x, route[k].z - route[k - 1].z);
      if (d <= seg) return { x: route[k - 1].x + (route[k].x - route[k - 1].x) * (d / seg), z: route[k - 1].z + (route[k].z - route[k - 1].z) * (d / seg) };
      d -= seg;
    }
    return route[route.length - 1];
  };
  const lapS = 22; // must exceed the 20 s minimum lap
  const t0 = Date.now();
  let midChecked = false;
  for (;;) {
    const el = (Date.now() - t0) / 1000;
    const d1 = Math.min(len, (el / lapS) * len);
    const d2 = Math.min(len, ((el - 1.2) / lapS) * len); // Racer2 trails by 1.2 s
    const a1 = at(Math.max(0, d1)), a2 = at(Math.max(0, d2));
    p1.send({ t: 'state', s: [Date.now(), a1.x, 0.5, a1.z, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0] });
    p2.send({ t: 'state', s: [Date.now(), a2.x, 0.5, a2.z, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0] });
    if (!midChecked && el > lapS / 2) {
      midChecked = true;
      const me1 = p1.room?.players.find((q) => q.id === p1.you)?.race;
      const me2 = p2.room?.players.find((q) => q.id === p2.you)?.race;
      check('race: live positions (leader 1st, chaser 2nd)', me1?.position === 1 && me2?.position === 2, `${me1?.position}/${me2?.position}`);
      check('race: checkpoints counted in order', (me1?.cp ?? 0) >= 5, `next gate ${me1?.cp}`);
    }
    if (d2 >= len) break;
    await sleep(66);
  }
  await p1.waitFor((m) => m.t === 'room' && m.room.phase === 'results', 5000);
  const res = p1.room?.results ?? [];
  check('race: both finish -> results', p1.room?.phase === 'results' && res.length === 2);
  check('race: finish order and times', res[0]?.id === p1.you && res[1]?.id === p2.you && (res[0]?.totalMs ?? 0) > 20000 && (res[1]?.totalMs ?? 0) > (res[0]?.totalMs ?? 0),
    res.map((r) => `${r.position}. ${r.name} ${r.totalMs}`).join(', '));
  // host: race again -> new countdown with the same two on the grid
  p2.send({ t: 'restart' });
  check('race: non-host cannot restart', !!(await p2.waitFor((m) => m.t === 'error' && m.code === 'not_host')));
  p1.send({ t: 'restart' });
  await p1.waitFor((m) => m.t === 'room' && m.room.phase === 'countdown');
  check('race: host restart -> countdown, progress cleared', p1.room?.phase === 'countdown' && p1.room.players.every((q) => q.race?.lap === 0 && !q.race.finished));
  // a too-short "lap" (cutting from the line straight back over it) is not counted
  p1.send({ t: 'loaded' });
  p2.send({ t: 'loaded' });
  await p1.waitFor((m) => m.t === 'room' && m.room.phase === 'racing', 8000);
  for (const z of [g0.z - 8, g0.z - 2, g0.z + 3, g0.z + 8, g0.z + 3, g0.z - 3, g0.z - 8, g0.z - 3, g0.z + 3, g0.z + 9]) {
    p1.send({ t: 'state', s: [Date.now(), g0.x, 0.5, z, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0] });
    await sleep(70);
  }
  await sleep(300);
  check('race: shortcut over the line does not count a lap', p1.room?.players.find((q) => q.id === p1.you)?.race?.lap === 0);
  p1.ws.close(1000);
  p2.ws.close(1000);
}

// ---------------------------------------------------------------- city map: host picks it, server uses the city gates
{
  const { readFileSync } = await import('node:fs');
  const city = JSON.parse(readFileSync(new URL('../shared/cityGates.json', import.meta.url), 'utf8')) as { x: number; z: number; dx: number; dz: number }[];
  const valley = JSON.parse(readFileSync(new URL('../shared/circuitGates.json', import.meta.url), 'utf8')) as { x: number; z: number }[];
  const rc = await create();
  const p1 = new C(rc), p2 = new C(rc);
  await p1.hello('Host');
  await p2.hello('Guest');
  check('map: new room defaults to the valley', (p1.room?.track ?? 'valley') === 'valley');
  p2.send({ t: 'track', track: 'city' });
  check('map: guest cannot change the map', !!(await p2.waitFor((m) => m.t === 'error' && m.code === 'not_host')));
  p1.send({ t: 'track', track: 'moon' });
  check('map: unknown map rejected', !!(await p1.waitFor((m) => m.t === 'error' && m.code === 'bad_message')));
  p1.send({ t: 'track', track: 'city' });
  await p2.waitFor((m) => m.t === 'room' && m.room.track === 'city');
  check('map: host sets city, everyone sees it', p2.room?.track === 'city');
  p1.send({ t: 'laps', laps: 1 });
  await p1.waitFor((m) => m.t === 'room' && m.room.laps === 1);
  p1.send({ t: 'start' });
  await p1.waitFor((m) => m.t === 'room' && m.room.phase === 'countdown');
  p1.send({ t: 'loaded' });
  p2.send({ t: 'loaded' });
  await p1.waitFor((m) => m.t === 'room' && m.room.phase === 'racing', 8000);
  const drive = async (who: InstanceType<typeof C>, gates: { x: number; z: number; dx?: number; dz?: number }[], seconds: number) => {
    const g0 = gates[0];
    const dx = g0.dx ?? 0, dz = g0.dz ?? 1;
    const route = [{ x: g0.x - dx * 12, z: g0.z - dz * 12 }, ...gates.map((g) => ({ x: g.x, z: g.z })), { x: g0.x + dx * 6, z: g0.z + dz * 6 }];
    // densify so no step exceeds the server's 30 m teleport limit
    const pts: { x: number; z: number }[] = [route[0]];
    for (let k = 1; k < route.length; k++) {
      const a = route[k - 1], b = route[k];
      const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 12);
      for (let j = 1; j <= n; j++) pts.push({ x: a.x + ((b.x - a.x) * j) / n, z: a.z + ((b.z - a.z) * j) / n });
    }
    for (const q of pts) {
      who.send({ t: 'state', s: [Date.now(), q.x, 0.5, q.z, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0] });
      await sleep((seconds * 1000) / pts.length);
    }
  };
  // the guest follows the valley's gates: none of them are city gates, so no progress
  await Promise.all([drive(p1, city, 22), drive(p2, valley as { x: number; z: number }[], 3)]);
  await sleep(400);
  const r1 = p1.room?.players.find((q) => q.id === p1.you)?.race;
  const r2 = p1.room?.players.find((q) => q.id === p2.you)?.race;
  check('map: lap through the city gates counted', !!r1?.finished && (r1?.totalMs ?? 0) > 20000, `lap ${r1?.lap} finished ${r1?.finished} ${r1?.totalMs}`);
  check('map: valley route earns nothing on the city', (r2?.lap ?? 0) === 0 && !r2?.finished, `lap ${r2?.lap} cp ${r2?.cp}`);
  p1.ws.close(1000);
  p2.ws.close(1000);
}

console.log(failures ? `${failures} FAILED` : 'all multiplayer server checks passed');
process.exit(failures ? 1 : 0);
