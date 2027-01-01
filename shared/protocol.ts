// Multiplayer wire protocol shared by the browser client and the Cloudflare Worker / Durable Object.
// Plain TS (no enums / parameter properties) so it also runs in Node and in workerd.

export const PROTOCOL_VERSION = 1;
export const MAX_PLAYERS = 6;
/** client → server car state rate (Hz) */
export const STATE_HZ = 15;
/** a disconnected player's slot is kept this long for a reconnect with the session token */
export const RECONNECT_GRACE_MS = 30_000;
/** an empty room is deleted after this long */
export const EMPTY_ROOM_TTL_MS = 5 * 60_000;
export const MAX_MESSAGE_BYTES = 2048;
export const LAPS_MIN = 1;
export const LAPS_MAX = 5;
export const LAPS_DEFAULT = 3;
/** after everyone has loaded: 3-2-1 */
export const COUNTDOWN_MS = 3500;
/** start anyway if someone takes longer than this to load */
export const LOAD_TIMEOUT_MS = 20_000;
/** after the first car finishes, the others have this long before they're marked DNF */
export const FINISH_WINDOW_MS = 60_000;
/** laps faster than this are rejected (shortcut / glitch) */
export const MIN_LAP_MS = 20_000;

/** Room codes: 6 characters with no look-alikes (no 0/O, 1/I/L). */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;

export function normalizeCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function isValidCode(code: string): boolean {
  return code.length === CODE_LENGTH && [...code].every((c) => CODE_ALPHABET.includes(c));
}

export function randomCode(rand: () => number = Math.random): string {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_ALPHABET[Math.floor(rand() * CODE_ALPHABET.length)];
  return s;
}

/** Nicknames: 2–16 chars of letters, digits, space, _ - . (any script's letters allowed). */
export function cleanNickname(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (s.length < 2 || s.length > 16) return null;
  if (!/^[\p{L}\p{N} _.\-]+$/u.test(s)) return null;
  return s;
}

export const CAR_IDS = ['sports', 'muscle', 'supercar', 'sedan', 'van'] as const;
export type CarId = (typeof CAR_IDS)[number];
export function isCarId(v: unknown): v is CarId {
  return typeof v === 'string' && (CAR_IDS as readonly string[]).includes(v);
}

export type Phase = 'lobby' | 'countdown' | 'racing' | 'results';

export interface PlayerInfo {
  id: string;
  name: string;
  car: CarId;
  /** paint colour as 0xRRGGBB, or null for the car's default */
  paint: number | null;
  ready: boolean;
  connected: boolean;
  host: boolean;
  /** grid slot (0-based), fixed when the race starts */
  slot: number;
  /** in the game and ready to race (countdown waits for everyone or a timeout) */
  loaded: boolean;
  /** race progress (server-validated); null outside a race */
  race: RaceProgress | null;
}

export interface RaceProgress {
  /** completed laps */
  lap: number;
  /** next checkpoint gate index (0 = start/finish line) */
  cp: number;
  finished: boolean;
  /** race time from GO to the finish */
  totalMs: number | null;
  bestLapMs: number | null;
  lastLapMs: number | null;
  /** 1-based live position */
  position: number;
}

export interface RaceResult {
  id: string;
  name: string;
  car: CarId;
  paint: number | null;
  position: number;
  /** null = did not finish */
  totalMs: number | null;
  bestLapMs: number | null;
}

/** maps a room can race on (optional in messages: older clients/servers mean 'valley') */
export const ROOM_TRACKS = ['valley', 'city', 'beach'] as const;
export type RoomTrack = (typeof ROOM_TRACKS)[number];
export const ROUTES = [0, 1, 2] as const;
export type Route = (typeof ROUTES)[number];
export function nextRoute(route: Route): Route {
  return ROUTES[(route + 1) % ROUTES.length];
}
export function isRoomTrack(v: unknown): v is RoomTrack {
  return typeof v === 'string' && (ROOM_TRACKS as readonly string[]).includes(v);
}

export interface RoomInfo {
  code: string;
  phase: Phase;
  laps: number;
  /** map; missing = 'valley' */
  track?: RoomTrack;
  route?: Route;
  players: PlayerInfo[];
  /** server time (ms) when the countdown ends / the race started; null while waiting for everyone to load */
  startAt: number | null;
  /** final standings (phase 'results') */
  results: RaceResult[] | null;
  /** server time when the race ends for those still driving (60 s after the winner), else null */
  endsAt: number | null;
}

/**
 * Compact car state, sent as a plain array:
 * [t, px, py, pz, qx, qy, qz, qw, vx, vy, vz, steer, wheelSpin, lights, speedKmh]
 * t = sender's clock (ms); lights = bitmask (LIGHT_*).
 */
export type CarState = [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];
export const CAR_STATE_LEN = 15;

export const LIGHT_HEAD = 1;
export const LIGHT_HIGH = 2;
export const LIGHT_BRAKE = 4;
export const LIGHT_REVERSE = 8;
export const LIGHT_IND_L = 16;
export const LIGHT_IND_R = 32;
export const LIGHT_BOOST = 64;

export function isCarState(v: unknown): v is CarState {
  return Array.isArray(v) && v.length === CAR_STATE_LEN && v.every((x) => typeof x === 'number' && Number.isFinite(x));
}

// ---------------------------------------------------------------- client → server
export type ClientMsg =
  | { t: 'hello'; v: number; name: string; car: CarId; paint: number | null; token?: string }
  | { t: 'ready'; ready: boolean }
  | { t: 'car'; car: CarId; paint: number | null }
  | { t: 'laps'; laps: number } // host only
  | { t: 'track'; track: RoomTrack } // host only
  | { t: 'start' } // host only
  | { t: 'loaded' } // my game finished loading (countdown waits for everyone)
  | { t: 'state'; s: CarState }
  | { t: 'toLobby' } // host only (from results)
  | { t: 'restart' } // host only (from results): same grid, new countdown
  | { t: 'ping'; c: number };

// ---------------------------------------------------------------- server → client
export type ErrorCode = 'room_not_found' | 'room_full' | 'race_in_progress' | 'bad_name' | 'bad_message' | 'rate_limited' | 'not_host' | 'version';

export type ServerMsg =
  | { t: 'welcome'; you: string; token: string; room: RoomInfo; now: number }
  | { t: 'room'; room: RoomInfo }
  | { t: 'state'; id: string; s: CarState }
  | { t: 'error'; code: ErrorCode; message: string; fatal: boolean }
  | { t: 'pong'; c: number; now: number };

export const ERROR_TEXT: Record<ErrorCode, string> = {
  room_not_found: 'No room with that code. Check the code and try again.',
  room_full: `That room is full (${MAX_PLAYERS} players).`,
  race_in_progress: 'A race is already running in that room. Try again when it finishes.',
  bad_name: 'Nickname must be 2–16 letters, numbers, spaces, _ - or .',
  bad_message: 'The server rejected a message.',
  rate_limited: 'Too many messages; slow down.',
  not_host: 'Only the host can do that.',
  version: 'Your game is out of date. Reload the page.',
};

export function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
