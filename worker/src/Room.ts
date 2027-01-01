import { DurableObject } from 'cloudflare:workers';
import {
  PROTOCOL_VERSION, MAX_PLAYERS, COUNTDOWN_MS, LOAD_TIMEOUT_MS, FINISH_WINDOW_MS, MIN_LAP_MS, RECONNECT_GRACE_MS, EMPTY_ROOM_TTL_MS, MAX_MESSAGE_BYTES, LAPS_MIN, LAPS_MAX, LAPS_DEFAULT,
  ERROR_TEXT, cleanNickname, isCarId, isCarState, isRoomTrack, nextRoute, parseJson, type Route,
  type ClientMsg, type ErrorCode, type PlayerInfo, type RoomInfo, type ServerMsg, type Phase, type CarState, type RaceResult, type RoomTrack,
} from '../../shared/protocol.ts';
import { LapTracker, type Gate } from '../../shared/checkpoints.ts';
import GATES_JSON from '../../shared/circuitGates.json';
import CITY_GATES_JSON from '../../shared/cityGates.json';
import BEACH_GATES_JSON from '../../shared/beachGates.json';
import ROUTE_GATES from '../../shared/routeGates.json';

const GATES_BY_TRACK: Record<RoomTrack, Gate[]> = { valley: GATES_JSON as Gate[], city: CITY_GATES_JSON as Gate[], beach: BEACH_GATES_JSON as Gate[] };

/** server-side race state per player (the lap tracker's fields, persisted) */
interface RaceRec {
  inRace: boolean;
  lap: number;
  next: number;
  started: boolean;
  lapStartMs: number;
  lastLapMs: number;
  bestLapMs: number;
  finishAt: number;
  /** when the latest checkpoint was passed (earlier = ahead at equal progress) */
  lastCpAt: number;
  /** last position used for gate crossing */
  px: number;
  pz: number;
  hasPos: boolean;
}

interface Env {
  ROOMS: DurableObjectNamespace<Room>;
}

interface PlayerRec extends Omit<PlayerInfo, 'race'> {
  token: string;
  rr?: RaceRec;
  joinedAt: number;
  /** when the socket dropped (0 = connected) */
  lostAt: number;
}

interface Meta {
  created: boolean;
  code: string;
  phase: Phase;
  laps: number;
  /** map (missing in rooms stored before maps existed = valley) */
  track?: RoomTrack;
  route?: Route;
  startAt: number | null;
  /** when the last player left (0 = not empty) */
  emptySince: number;
  /** countdown: start anyway at this time if someone hasn't loaded */
  loadDeadline?: number;
  /** first finisher's time; the race ends FINISH_WINDOW_MS later */
  firstFinishAt?: number;
  results?: RaceResult[] | null;
}

/** per-socket data that survives hibernation */
interface Attachment {
  id: string;
}

/** per-connection message budget: refill rate (msg/s) and burst */
const RATE = 40;
const BURST = 60;
/** fastest plausible car (m/s); faster implied movement between states is dropped as a glitch/cheat */
const MAX_SPEED = 120;

/**
 * One multiplayer room. Authoritative for membership, host, ready flags, phase and (in M7) laps/finish;
 * relays each client's car state to the others. Uses the hibernation WebSocket API, so an idle lobby costs nothing.
 */
export class Room extends DurableObject<Env> {
  private meta: Meta = { created: false, code: '', phase: 'lobby', laps: LAPS_DEFAULT, startAt: null, emptySince: 0 };

  /** checkpoint gates of the room's map */
  private get gates(): Gate[] {
    const track = this.meta.track ?? 'valley';
    return this.meta.route ? ROUTE_GATES[track][this.meta.route - 1] : GATES_BY_TRACK[track];
  }
  private players = new Map<string, PlayerRec>();
  // in-memory only (fine to lose on hibernation)
  private bucket = new Map<string, { tokens: number; at: number; strikes: number }>();
  private lastState = new Map<string, { s: CarState; at: number }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.meta = (await ctx.storage.get<Meta>('meta')) ?? this.meta;
      this.players = new Map(Object.entries((await ctx.storage.get<Record<string, PlayerRec>>('players')) ?? {}));
    });
  }

  private async save() {
    await this.ctx.storage.put({ meta: this.meta, players: Object.fromEntries(this.players) });
  }

  // ------------------------------------------------------------------ HTTP (from the Worker)
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/init' && req.method === 'POST') {
      if (this.meta.created) return new Response('exists', { status: 409 });
      this.meta = { created: true, code: url.searchParams.get('code') ?? '', phase: 'lobby', laps: LAPS_DEFAULT, startAt: null, emptySince: Date.now() };
      await this.save();
      await this.scheduleAlarm();
      return Response.json({ code: this.meta.code });
    }
    if (url.pathname === '/info') {
      if (!this.meta.created) return new Response('not found', { status: 404 });
      const n = this.players.size;
      return Response.json({ exists: true, players: n, full: n >= MAX_PLAYERS, phase: this.meta.phase });
    }
    if (req.headers.get('Upgrade') === 'websocket') {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      if (!this.meta.created) {
        this.sendTo(server, { t: 'error', code: 'room_not_found', message: ERROR_TEXT.room_not_found, fatal: true });
        server.close(4004, 'room_not_found');
      }
      return new Response(null, { status: 101, webSocket: client });
    }
    return new Response('not found', { status: 404 });
  }

  // ------------------------------------------------------------------ WebSocket events
  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const size = typeof raw === 'string' ? raw.length : raw.byteLength;
    if (size > MAX_MESSAGE_BYTES || typeof raw !== 'string') return this.fail(ws, 'bad_message', false);
    const m = parseJson(raw) as ClientMsg | null;
    if (!m || typeof m !== 'object' || typeof (m as { t?: unknown }).t !== 'string') return this.fail(ws, 'bad_message', false);
    const att = ws.deserializeAttachment() as Attachment | null;

    if (m.t === 'hello') return this.onHello(ws, m, att);
    if (!att) return this.fail(ws, 'bad_message', true); // nothing but hello before joining
    const p = this.players.get(att.id);
    if (!p) return this.fail(ws, 'room_not_found', true);
    if (!this.allow(att.id)) return;
    await this.tickPhase();

    switch (m.t) {
      case 'ping':
        this.sendTo(ws, { t: 'pong', c: Number(m.c) || 0, now: Date.now() });
        return;
      case 'state': {
        if (!isCarState(m.s)) return this.fail(ws, 'bad_message', false);
        if (!this.plausible(att.id, m.s)) return;
        const out = JSON.stringify({ t: 'state', id: att.id, s: m.s } satisfies ServerMsg);
        for (const other of this.ctx.getWebSockets()) {
          if (other !== ws && (other.deserializeAttachment() as Attachment | null)) other.send(out);
        }
        if (this.meta.phase === 'racing' && (await this.raceStep(p, m.s[1], m.s[3]))) {
          await this.save();
          this.broadcastRoom();
        }
        return;
      }
      case 'ready':
        if (this.meta.phase !== 'lobby') return;
        p.ready = !!m.ready;
        break;
      case 'car':
        if (this.meta.phase !== 'lobby' || !isCarId(m.car)) return this.fail(ws, 'bad_message', false);
        p.car = m.car;
        p.paint = validPaint(m.paint);
        break;
      case 'laps':
        if (!p.host) return this.fail(ws, 'not_host', false);
        if (this.meta.phase !== 'lobby') return;
        this.meta.laps = Math.min(LAPS_MAX, Math.max(LAPS_MIN, Math.round(Number(m.laps) || LAPS_DEFAULT)));
        break;
      case 'track':
        if (!p.host) return this.fail(ws, 'not_host', false);
        if (this.meta.phase !== 'lobby') return;
        if (!isRoomTrack(m.track)) return this.fail(ws, 'bad_message', false);
        this.meta.route = m.track === (this.meta.track ?? 'valley') ? nextRoute(this.meta.route ?? 0) : 0;
        this.meta.track = m.track;
        break;
      case 'start': {
        if (!p.host) return this.fail(ws, 'not_host', false);
        if (this.meta.phase !== 'lobby') return;
        // grid order = join order; disconnected players are left out of the grid
        const grid = [...this.players.values()].filter((q) => q.connected).sort((a, b) => a.joinedAt - b.joinedAt);
        grid.forEach((q, i) => (q.slot = i));
        this.beginCountdown(grid);
        await this.scheduleAlarm();
        break;
      }
      case 'restart': {
        // same grid order (players who left drop out), straight into a new countdown
        if (!p.host) return this.fail(ws, 'not_host', false);
        if (this.meta.phase !== 'results') return;
        const grid = [...this.players.values()].filter((q) => q.connected).sort((a, b) => a.slot - b.slot);
        grid.forEach((q, i) => (q.slot = i));
        this.beginCountdown(grid);
        await this.scheduleAlarm();
        break;
      }
      case 'loaded':
        if (this.meta.phase !== 'countdown' || p.loaded) return;
        p.loaded = true;
        this.maybeStartCountdown();
        await this.scheduleAlarm();
        break;
      case 'toLobby':
        if (!p.host) return this.fail(ws, 'not_host', false);
        if (this.meta.phase !== 'results') return;
        this.meta.phase = 'lobby';
        this.meta.startAt = null;
        this.meta.results = null;
        this.meta.firstFinishAt = undefined;
        for (const q of this.players.values()) {
          q.ready = false;
          q.rr = undefined;
        }
        break;
      default:
        return this.fail(ws, 'bad_message', false);
    }
    await this.save();
    this.broadcastRoom();
  }

  private async onHello(ws: WebSocket, m: Extract<ClientMsg, { t: 'hello' }>, att: Attachment | null) {
    if (att) return; // already joined on this socket
    if (m.v !== PROTOCOL_VERSION) return this.fail(ws, 'version', true);
    if (!this.meta.created) return this.fail(ws, 'room_not_found', true);
    await this.tickPhase();
    const now = Date.now();
    // reconnect: same token takes the old slot back
    let p = m.token ? [...this.players.values()].find((q) => q.token === m.token) : undefined;
    if (p) {
      for (const old of this.ctx.getWebSockets()) {
        if (old !== ws && (old.deserializeAttachment() as Attachment | null)?.id === p.id) {
          old.serializeAttachment(null);
          old.close(4001, 'replaced');
        }
      }
      p.connected = true;
      p.lostAt = 0;
    } else {
      const name = cleanNickname(m.name);
      if (!name) return this.fail(ws, 'bad_name', true);
      if (!isCarId(m.car)) return this.fail(ws, 'bad_message', true);
      if (this.meta.phase !== 'lobby') return this.fail(ws, 'race_in_progress', true);
      if (this.players.size >= MAX_PLAYERS) return this.fail(ws, 'room_full', true);
      const hasHost = [...this.players.values()].some((q) => q.host);
      p = {
        id: crypto.randomUUID().slice(0, 8), name, car: m.car, paint: validPaint(m.paint), ready: false, connected: true,
        host: !hasHost, slot: this.players.size, loaded: false, token: crypto.randomUUID(), joinedAt: now, lostAt: 0,
      };
      this.players.set(p.id, p);
    }
    ws.serializeAttachment({ id: p.id } satisfies Attachment);
    this.meta.emptySince = 0;
    await this.save();
    this.sendTo(ws, { t: 'welcome', you: p.id, token: p.token, room: this.info(), now });
    this.broadcastRoom(ws);
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string) {
    // finish the closing handshake, or the client's onclose only fires after its own timeout
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, reason);
    } catch {
      // already closed
    }
    await this.dropSocket(ws, code === 1000);
  }

  async webSocketError(ws: WebSocket) {
    await this.dropSocket(ws, false);
  }

  /** A socket went away: a clean leave frees the slot now; a drop keeps it for the reconnect grace period. */
  private async dropSocket(ws: WebSocket, clean: boolean) {
    const att = ws.deserializeAttachment() as Attachment | null;
    ws.serializeAttachment(null);
    if (!att) return;
    const p = this.players.get(att.id);
    if (!p) return;
    // another live socket for this player (a reconnect raced the close)? then nothing changed
    if (this.ctx.getWebSockets().some((o) => o !== ws && (o.deserializeAttachment() as Attachment | null)?.id === p.id)) return;
    this.bucket.delete(p.id);
    this.lastState.delete(p.id);
    if (clean) this.removePlayer(p.id);
    else {
      p.connected = false;
      p.lostAt = Date.now();
      p.ready = false;
    }
    this.passHost();
    this.maybeStartCountdown();
    this.maybeFinishRace();
    if (this.players.size === 0 || ![...this.players.values()].some((q) => q.connected)) {
      this.meta.emptySince ||= Date.now();
    }
    await this.save();
    await this.scheduleAlarm();
    this.broadcastRoom();
  }

  private removePlayer(id: string) {
    this.players.delete(id);
    this.bucket.delete(id);
    this.lastState.delete(id);
  }

  /** the host role goes to the longest-standing connected player if the host is gone or offline */
  private passHost() {
    const all = [...this.players.values()];
    const host = all.find((q) => q.host);
    if (host && host.connected) return;
    const next = all.filter((q) => q.connected).sort((a, b) => a.joinedAt - b.joinedAt)[0];
    if (!next) return; // nobody online: keep the (offline) host so they get it back on reconnect
    if (host) host.host = false;
    next.host = true;
  }

  // ------------------------------------------------------------------ timers
  async alarm() {
    const now = Date.now();
    let changed = false;
    for (const p of [...this.players.values()]) {
      if (!p.connected && p.lostAt && now - p.lostAt >= RECONNECT_GRACE_MS) {
        this.removePlayer(p.id);
        changed = true;
      }
    }
    if (changed) this.passHost();
    if (await this.tickPhase()) changed = true;
    if (this.players.size === 0 || ![...this.players.values()].some((q) => q.connected)) this.meta.emptySince ||= now;
    if (this.meta.emptySince && now - this.meta.emptySince >= EMPTY_ROOM_TTL_MS && this.ctx.getWebSockets().length === 0) {
      // nobody came back: the room is gone (its code stops working)
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
      this.meta = { created: false, code: '', phase: 'lobby', laps: LAPS_DEFAULT, startAt: null, emptySince: 0 };
      this.players.clear();
      return;
    }
    await this.save();
    await this.scheduleAlarm();
    if (changed) this.broadcastRoom();
  }

  private beginCountdown(grid: PlayerRec[]) {
    const now = Date.now();
    for (const q of this.players.values()) {
      q.loaded = false;
      q.rr = undefined;
    }
    for (const q of grid) {
      q.rr = { inRace: true, lap: 0, next: 0, started: false, lapStartMs: 0, lastLapMs: 0, bestLapMs: 0, finishAt: 0, lastCpAt: 0, px: 0, pz: 0, hasPos: false };
    }
    this.meta.phase = 'countdown';
    this.meta.startAt = null; // set once everyone has loaded the track
    this.meta.loadDeadline = now + LOAD_TIMEOUT_MS;
    this.meta.firstFinishAt = undefined;
    this.meta.results = null;
    this.lastState.clear();
  }

  /**
   * Server-side lap validation from the streamed positions: gates must be passed in order, laps faster than
   * MIN_LAP_MS don't count, teleports (resets) never count as crossings. Returns true if standings changed.
   */
  private async raceStep(p: PlayerRec, x: number, z: number): Promise<boolean> {
    const r = p.rr;
    if (!r?.inRace || r.finishAt) return false;
    const now = Date.now();
    const prev = r.hasPos ? { x: r.px, z: r.pz } : null;
    r.px = x;
    r.pz = z;
    r.hasPos = true;
    if (!prev || Math.hypot(x - prev.x, z - prev.z) > 30) return false;
    const t = new LapTracker(this.gates, { minLapMs: MIN_LAP_MS });
    Object.assign(t, { lap: r.lap, next: r.next, started: r.started, lapStartMs: r.lapStartMs, lastLapMs: r.lastLapMs, bestLapMs: r.bestLapMs });
    const ev = t.update(prev.x, prev.z, x, z, now);
    if (!ev.length) return false;
    let changed = false;
    for (const e of ev) {
      if (e.type === 'checkpoint' || e.type === 'start' || e.type === 'lap') {
        r.lastCpAt = now;
        changed = true;
      }
    }
    Object.assign(r, { lap: t.lap, next: t.next, started: t.started, lapStartMs: t.lapStartMs, lastLapMs: t.lastLapMs, bestLapMs: t.bestLapMs });
    if (r.lap >= this.meta.laps) {
      r.finishAt = now;
      this.meta.firstFinishAt ??= now;
      await this.scheduleAlarm();
    }
    this.maybeFinishRace();
    return changed;
  }

  /** results when every racer still online has finished, or the window after the winner has run out */
  private maybeFinishRace(force = false) {
    if (this.meta.phase !== 'racing') return;
    const racers = [...this.players.values()].filter((q) => q.rr?.inRace);
    const waiting = racers.filter((q) => q.connected && !q.rr!.finishAt);
    if (!force && (waiting.length || !racers.some((q) => q.rr!.finishAt))) return;
    this.meta.phase = 'results';
    this.meta.results = this.standings().map(({ q, position }) => ({
      id: q.id, name: q.name, car: q.car, paint: q.paint, position,
      totalMs: q.rr!.finishAt && this.meta.startAt ? q.rr!.finishAt - this.meta.startAt : null,
      bestLapMs: q.rr!.bestLapMs || null,
    }));
  }

  /** live order: finishers by time, then laps + checkpoints, then who got there first, then grid slot */
  private standings(): { q: PlayerRec; position: number }[] {
    const G = this.gates.length;
    const prog = (r: RaceRec) => (r.started ? r.lap * G + r.next : -1);
    return [...this.players.values()]
      .filter((q) => q.rr?.inRace)
      .sort((a, b) => {
        const ra = a.rr!, rb = b.rr!;
        if (ra.finishAt || rb.finishAt) return (ra.finishAt || Infinity) - (rb.finishAt || Infinity);
        return prog(rb) - prog(ra) || (ra.lastCpAt || Infinity) - (rb.lastCpAt || Infinity) || a.slot - b.slot;
      })
      .map((q, i) => ({ q, position: i + 1 }));
  }

  /** everyone connected has loaded (or the load timeout passed): 3-2-1 */
  private maybeStartCountdown(force = false) {
    if (this.meta.phase !== 'countdown' || this.meta.startAt) return;
    const online = [...this.players.values()].filter((q) => q.connected);
    if (force || online.every((q) => q.loaded)) this.meta.startAt = Date.now() + COUNTDOWN_MS;
  }

  /** countdown → racing once the start time has passed */
  private async tickPhase(): Promise<boolean> {
    if (this.meta.phase === 'racing' && this.meta.firstFinishAt && Date.now() >= this.meta.firstFinishAt + FINISH_WINDOW_MS) {
      this.maybeFinishRace(true);
      await this.save();
      this.broadcastRoom();
      return true;
    }
    if (this.meta.phase === 'countdown' && !this.meta.startAt && this.meta.loadDeadline && Date.now() >= this.meta.loadDeadline) {
      this.maybeStartCountdown(true);
      await this.save();
      this.broadcastRoom();
      return true;
    }
    if (this.meta.phase === 'countdown' && this.meta.startAt && Date.now() >= this.meta.startAt) {
      this.meta.phase = 'racing';
      await this.save();
      this.broadcastRoom();
      return true;
    }
    return false;
  }

  private async scheduleAlarm() {
    const times: number[] = [];
    for (const p of this.players.values()) if (!p.connected && p.lostAt) times.push(p.lostAt + RECONNECT_GRACE_MS);
    if (this.meta.phase === 'countdown' && this.meta.startAt) times.push(this.meta.startAt);
    if (this.meta.phase === 'countdown' && !this.meta.startAt && this.meta.loadDeadline) times.push(this.meta.loadDeadline);
    if (this.meta.phase === 'racing' && this.meta.firstFinishAt) times.push(this.meta.firstFinishAt + FINISH_WINDOW_MS);
    if (this.meta.emptySince) times.push(this.meta.emptySince + EMPTY_ROOM_TTL_MS);
    if (times.length) await this.ctx.storage.setAlarm(Math.max(Date.now() + 50, Math.min(...times)));
    else await this.ctx.storage.deleteAlarm();
  }

  // ------------------------------------------------------------------ validation helpers
  /** token bucket per player; persistent flooding gets an error and the socket closed */
  private allow(id: string): boolean {
    const now = Date.now();
    const b = this.bucket.get(id) ?? { tokens: BURST, at: now, strikes: 0 };
    b.tokens = Math.min(BURST, b.tokens + ((now - b.at) / 1000) * RATE);
    b.at = now;
    this.bucket.set(id, b);
    if (b.tokens >= 1) {
      b.tokens -= 1;
      b.strikes = Math.max(0, b.strikes - 0.01);
      return true;
    }
    b.strikes += 1;
    if (b.strikes > 100) {
      for (const ws of this.ctx.getWebSockets()) {
        if ((ws.deserializeAttachment() as Attachment | null)?.id === id) this.fail(ws, 'rate_limited', true);
      }
    }
    return false;
  }

  /** drop states that are out of the world or imply an impossible speed since the last accepted one */
  private plausible(id: string, s: CarState): boolean {
    const [, x, y, z] = s;
    if (Math.abs(x) > 4000 || Math.abs(z) > 4000 || y < -200 || y > 1000) return false;
    const now = Date.now();
    const last = this.lastState.get(id);
    this.lastState.set(id, { s, at: now });
    if (!last) return true;
    const dt = (now - last.at) / 1000;
    if (dt > 1) return true; // after a pause (reset / reconnect) anything goes
    const d = Math.hypot(x - last.s[1], z - last.s[3]);
    if (d > 30 && d / Math.max(dt, 0.02) > MAX_SPEED) return true; // a car reset (teleport): accept, it's a jump not a stream
    return d / Math.max(dt, 0.02) <= MAX_SPEED * 1.5 || d < 3;
  }

  // ------------------------------------------------------------------ output
  private info(): RoomInfo {
    const pos = new Map(this.standings().map(({ q, position }) => [q.id, position]));
    const startAt = this.meta.startAt;
    return {
      code: this.meta.code,
      phase: this.meta.phase,
      laps: this.meta.laps,
      track: this.meta.track ?? 'valley',
      route: this.meta.route ?? 0,
      startAt,
      results: this.meta.phase === 'results' ? this.meta.results ?? null : null,
      endsAt: this.meta.phase === 'racing' && this.meta.firstFinishAt ? this.meta.firstFinishAt + FINISH_WINDOW_MS : null,
      players: [...this.players.values()]
        .sort((a, b) => a.joinedAt - b.joinedAt)
        .map(({ id, name, car, paint, ready, connected, host, slot, loaded, rr }) => ({
          id, name, car, paint, ready, connected, host, slot, loaded: !!loaded,
          race: rr?.inRace
            ? {
              lap: rr.lap, cp: rr.next, finished: !!rr.finishAt,
              totalMs: rr.finishAt && startAt ? rr.finishAt - startAt : null,
              bestLapMs: rr.bestLapMs || null, lastLapMs: rr.lastLapMs || null, position: pos.get(id) ?? 0,
            }
            : null,
        })),
    };
  }

  private broadcastRoom(except?: WebSocket) {
    const msg = JSON.stringify({ t: 'room', room: this.info() } satisfies ServerMsg);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws !== except && ws.deserializeAttachment()) ws.send(msg);
    }
  }

  private sendTo(ws: WebSocket, m: ServerMsg) {
    try {
      ws.send(JSON.stringify(m));
    } catch {
      // socket already closing
    }
  }

  private fail(ws: WebSocket, code: ErrorCode, fatal: boolean) {
    this.sendTo(ws, { t: 'error', code, message: ERROR_TEXT[code], fatal });
    if (fatal) {
      try {
        ws.close(4000, code);
      } catch {
        // already closed
      }
    }
  }
}

function validPaint(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xffffff ? v : null;
}
