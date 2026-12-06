// Track registry: every map the game can load. Node-safe (physics tests, gate baking, the server).
import WORLD from './world.json' with { type: 'json' };
import CITY from './city.json' with { type: 'json' };
import BEACH from './beach.json' with { type: 'json' };
import type { WorldData } from '../game/trackLayout.ts';
import { generateCity, type CityPlan, type CitySpec } from '../game/cityGen.ts';

export type TrackId = 'valley' | 'city' | 'beach';
export const TRACK_IDS: TrackId[] = ['valley', 'city', 'beach'];

export const TRACKS: Record<TrackId, { id: TrackId; name: string; blurb: string }> = {
  valley: { id: 'valley', name: 'Kestrel Valley', blurb: 'Hills circuit and mountain road' },
  city: { id: 'city', name: 'Meridian City', blurb: 'Street circuit through downtown' },
  beach: { id: 'beach', name: 'Saltwind Bay', blurb: 'Seafront promenade and headland climb' },
};

export function isTrackId(v: unknown): v is TrackId {
  return v === 'valley' || v === 'city' || v === 'beach';
}

let cityPlan: CityPlan | undefined;
/** The generated city (cached: deterministic, so every client and the server get the same one). */
export function getCityPlan() {
  return (cityPlan ??= generateCity(CITY as CitySpec));
}

export function worldData(id: TrackId): WorldData {
  return id === 'city' ? getCityPlan().world : id === 'beach' ? (BEACH as unknown as WorldData) : (WORLD as WorldData);
}
