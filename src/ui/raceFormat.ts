import { CARS } from '../config/cars.ts';

/** Live race progress of one player (server-validated laps). */
export interface RaceProgress {
  /** completed laps */
  lap: number;
  /** next gate index */
  cp: number;
  finished: boolean;
  totalMs: number | null;
  bestLapMs: number | null;
  lastLapMs: number | null;
  /** 1-based live position */
  position: number;
}

export interface RacePlayer {
  id: string;
  name: string;
  car: string;
  paint: number | null;
  connected?: boolean;
  host?: boolean;
  race?: RaceProgress | null;
}

export interface RaceResult {
  id: string;
  name: string;
  car: string;
  paint: number | null;
  position: number;
  /** null = did not finish */
  totalMs: number | null;
  bestLapMs: number | null;
}

/** The part of the room the race UI reads (structurally compatible with protocol RoomInfo). */
export interface RaceRoom {
  phase: string;
  laps: number;
  players: RacePlayer[];
  results?: RaceResult[] | null;
}

/** 83456 -> "1:23.456"; null -> "—" */
export function fmtTime(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '—';
  const t = Math.max(0, Math.round(ms));
  const m = Math.floor(t / 60000);
  const s = Math.floor((t % 60000) / 1000);
  const r = t % 1000;
  return `${m}:${String(s).padStart(2, '0')}.${String(r).padStart(3, '0')}`;
}

/** gap to the leader: "+1.234" / "+1:02.345" */
export function fmtGap(ms: number): string {
  const t = Math.max(0, Math.round(ms));
  if (t < 60000) return `+${(t / 1000).toFixed(3)}`;
  return `+${fmtTime(t)}`;
}

export function ordinal(n: number): string {
  const v = n % 100;
  const suf = v >= 11 && v <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
  return `${n}${suf}`;
}

export function carName(id: string) {
  return CARS[id]?.name ?? id;
}

/** CSS colour of a player's car: their paint, else the car's default paint (sports default = satin black) */
export function paintCss(car: string, paint: number | null) {
  const c = paint ?? CARS[car]?.paint?.color ?? 0x141416;
  return `#${c.toString(16).padStart(6, '0')}`;
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export function addStyle(id: string, css: string) {
  if (document.getElementById(id)) return;
  const st = document.createElement('style');
  st.id = id;
  st.textContent = css;
  document.head.appendChild(st);
}
