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
console.log(failures ? `${failures} FAILED` : 'all multiplayer server checks passed');
process.exit(failures ? 1 : 0);
