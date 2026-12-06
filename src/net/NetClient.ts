import {
  PROTOCOL_VERSION, RECONNECT_GRACE_MS, ERROR_TEXT, parseJson,
  type CarId, type CarState, type ClientMsg, type ErrorCode, type RoomInfo, type RoomTrack, type ServerMsg,
} from '../../shared/protocol.ts';

/** Server base URL: VITE_SERVER_URL in production builds (https://<worker>), same origin in dev (Vite proxies /api). */
export function serverBase(): string {
  const env = (import.meta.env.VITE_SERVER_URL as string | undefined)?.replace(/\/$/, '');
  return env || location.origin;
}

export class NetError extends Error {
  constructor(readonly code: ErrorCode | 'network', message?: string) {
    super(message ?? (code === 'network' ? 'Could not reach the game server.' : ERROR_TEXT[code]));
  }
}

export type NetStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

type Events = {
  room: (room: RoomInfo) => void;
  state: (id: string, s: CarState) => void;
  error: (e: NetError, fatal: boolean) => void;
  status: (s: NetStatus) => void;
};

/** One player's connection to a room (Durable Object) over WebSocket, with reconnect by session token. */
export class NetClient {
  /** Ask the server for a new room; resolves with its code. */
  static async createRoom(): Promise<string> {
    let res: Response;
    try {
      res = await fetch(`${serverBase()}/api/rooms`, { method: 'POST' });
    } catch {
      throw new NetError('network');
    }
    if (!res.ok) throw new NetError('network', `Server error ${res.status}`);
    return ((await res.json()) as { code: string }).code;
  }

  /** Check a code before joining (gives clear errors without opening a socket). */
  static async lookup(code: string): Promise<{ exists: boolean; players: number; phase: string; full: boolean }> {
    let res: Response;
    try {
      res = await fetch(`${serverBase()}/api/rooms/${encodeURIComponent(code)}`);
    } catch {
      throw new NetError('network');
    }
    if (res.status === 404) return { exists: false, players: 0, phase: 'lobby', full: false };
    if (!res.ok) throw new NetError('network', `Server error ${res.status}`);
    return (await res.json()) as { exists: boolean; players: number; phase: string; full: boolean };
  }

  room: RoomInfo | null = null;
  you = '';
  status: NetStatus = 'closed';
  /** server clock minus local clock (ms), from pings */
  clockOffset = 0;
  rtt = 0;
  private ws?: WebSocket;
  private hello!: Extract<ClientMsg, { t: 'hello' }>;
  private listeners: { [K in keyof Events]: Events[K][] } = { room: [], state: [], error: [], status: [] };
  private pingTimer = 0;
  private retryTimer = 0;
  private lostAt = 0;
  private leaving = false;

  constructor(readonly code: string) {}

  on<K extends keyof Events>(ev: K, fn: Events[K]) {
    this.listeners[ev].push(fn);
    return () => {
      this.listeners[ev] = this.listeners[ev].filter((f) => f !== fn) as never;
    };
  }

  private emit<K extends keyof Events>(ev: K, ...args: Parameters<Events[K]>) {
    for (const fn of this.listeners[ev]) (fn as (...a: Parameters<Events[K]>) => void)(...args);
  }

  private get tokenKey() {
    return `apex-drive-3d.token.${this.code}`;
  }

  /** Connect and join; resolves on the welcome, rejects with a NetError (room_not_found, room_full, ...). */
  connect(p: { name: string; car: CarId; paint: number | null }): Promise<void> {
    const token = sessionStorage.getItem(this.tokenKey) ?? undefined;
    this.hello = { t: 'hello', v: PROTOCOL_VERSION, name: p.name, car: p.car, paint: p.paint, token };
    this.leaving = false;
    return new Promise((resolve, reject) => this.open(resolve, reject));
  }

  private open(resolve?: () => void, reject?: (e: NetError) => void) {
    this.setStatus(this.status === 'reconnecting' ? 'reconnecting' : 'connecting');
    const url = `${serverBase().replace(/^http/, 'ws')}/api/rooms/${encodeURIComponent(this.code)}/ws`;
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      reject?.(new NetError('network'));
      return;
    }
    this.ws = ws;
    let welcomed = false;
    ws.onopen = () => ws.send(JSON.stringify(this.hello));
    ws.onmessage = (ev) => {
      const m = parseJson(String(ev.data)) as ServerMsg | null;
      if (!m || typeof m !== 'object') return;
      switch (m.t) {
        case 'welcome':
          welcomed = true;
          this.you = m.you;
          this.room = m.room;
          this.clockOffset = m.now - Date.now();
          this.hello.token = m.token;
          sessionStorage.setItem(this.tokenKey, m.token);
          this.lostAt = 0;
          this.setStatus('open');
          this.startPings();
          this.emit('room', m.room);
          resolve?.();
          resolve = undefined;
          break;
        case 'room':
          this.room = m.room;
          this.emit('room', m.room);
          break;
        case 'state':
          this.emit('state', m.id, m.s);
          break;
        case 'pong': {
          const now = Date.now();
          this.rtt = now - m.c;
          // server time at our "now" ≈ m.now + rtt/2
          const off = m.now + this.rtt / 2 - now;
          this.clockOffset += (off - this.clockOffset) * 0.3;
          break;
        }
        case 'error': {
          const e = new NetError(m.code, m.message);
          if (m.fatal) {
            this.leaving = true; // don't auto-reconnect into a rejection
            sessionStorage.removeItem(this.tokenKey);
            if (reject && !welcomed) {
              reject(e);
              reject = undefined;
            }
          }
          this.emit('error', e, m.fatal);
          break;
        }
      }
    };
    ws.onclose = () => {
      clearInterval(this.pingTimer);
      if (this.ws !== ws) return;
      if (!welcomed && reject && this.status !== 'reconnecting') {
        this.setStatus('closed');
        reject(new NetError('network'));
        return;
      }
      if (this.leaving) {
        this.setStatus('closed');
        return;
      }
      // unexpected drop: retry with the session token until the server's grace period runs out
      if (!this.lostAt) this.lostAt = Date.now();
      if (Date.now() - this.lostAt > RECONNECT_GRACE_MS) {
        this.setStatus('closed');
        this.emit('error', new NetError('network', 'Connection lost.'), true);
        return;
      }
      this.setStatus('reconnecting');
      const delay = Math.min(4000, 500 * 2 ** Math.min(3, Math.floor((Date.now() - this.lostAt) / 2000)));
      this.retryTimer = window.setTimeout(() => this.open(), delay);
    };
  }

  private startPings() {
    clearInterval(this.pingTimer);
    const ping = () => this.send({ t: 'ping', c: Date.now() });
    ping();
    this.pingTimer = window.setInterval(ping, 2000);
  }

  private setStatus(s: NetStatus) {
    if (s === this.status) return;
    this.status = s;
    this.emit('status', s);
  }

  /** Server clock now (ms), for countdowns. */
  serverNow() {
    return Date.now() + this.clockOffset;
  }

  private send(m: ClientMsg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  setReady(ready: boolean) {
    this.send({ t: 'ready', ready });
  }
  setCar(car: CarId, paint: number | null) {
    this.hello.car = car;
    this.hello.paint = paint;
    this.send({ t: 'car', car, paint });
  }
  setLaps(laps: number) {
    this.send({ t: 'laps', laps });
  }
  /** host: the room's map */
  setTrack(track: RoomTrack) {
    this.send({ t: 'track', track });
  }
  start() {
    this.send({ t: 'start' });
  }
  /** the game has loaded the track and is on the grid */
  loaded() {
    this.send({ t: 'loaded' });
  }
  toLobby() {
    this.send({ t: 'toLobby' });
  }
  /** host, from the results: race again on the same grid */
  restart() {
    this.send({ t: 'restart' });
  }
  sendState(s: CarState) {
    this.send({ t: 'state', s });
  }

  /** Leave the room for good (frees the slot at once). */
  leave() {
    this.leaving = true;
    clearTimeout(this.retryTimer);
    clearInterval(this.pingTimer);
    sessionStorage.removeItem(this.tokenKey);
    this.ws?.close(1000, 'leave');
    this.setStatus('closed');
  }

  /** test helper: drop the socket as if the network failed (reconnect logic kicks in) */
  dropForTest() {
    this.ws?.close(4000, 'test drop');
  }

  get me() {
    return this.room?.players.find((p) => p.id === this.you);
  }
  get isHost() {
    return !!this.me?.host;
  }
}
