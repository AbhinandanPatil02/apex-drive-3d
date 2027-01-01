// Track registry: every map the game can load. Node-safe (physics tests, gate baking, the server).
import WORLD from './world.json' with { type: 'json' };
import CITY from './city.json' with { type: 'json' };
import BEACH from './beach.json' with { type: 'json' };
import type { WorldData } from '../game/trackLayout.ts';
import { generateCity, type CityPlan, type CitySpec } from '../game/cityGen.ts';
import type { Route } from '../../shared/protocol.ts';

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

export const ROUTE_NAMES: Record<TrackId, Record<Route, string>> = {
  valley: ['Grand Prix', 'East Ridge', 'Clover Bend'],
  city: ['Downtown', 'East Loop', 'Cross Town'],
  beach: ['Promenade', 'High Tide', 'Lagoon'],
};

// Keep the grid, pit buildings, junctions and seafront in place. Only the
// inland legs change. City routes follow existing streets between junctions.
const circuits: Record<TrackId, Record<Route, number[][]>> = {
  valley: [
    WORLD.roads[0].points,
    [[0,40],[0,130],[0,220],[24,318],[104,366],[205,348],[258,280],[322,228],
      [422,196],[465,114],[429,32],[332,4],[263,-45],[245,-137],[192,-228],
      [98,-260],[30,-242],[0,-150],[0,-55]],
    [[0,40],[0,130],[0,220],[32,288],[110,280],[152,204],[136,120],[76,52],
      [94,-22],[178,-42],[268,12],[352,-4],[391,-94],[353,-206],[268,-280],
      [162,-298],[76,-284],[22,-232],[0,-150],[0,-55]],
  ],
  city: [
    CITY.circuit,
    [[60,-60],[60,120],[180,120],[180,360],[300,360],[300,-120],
      [180,-120],[180,-360],[-60,-360],[-60,-240],[60,-240]],
    [[60,-60],[60,240],[-60,240],[-60,360],[-300,360],[-300,0],
      [-180,0],[-180,-240],[-60,-240],[-60,-360],[300,-360],[300,-240],[60,-240]],
  ],
  beach: [
    BEACH.roads[0].points,
    [...BEACH.roads[0].points.slice(0,5),[174,394],[114,492],[14,518],[-78,468],
      [-104,364],[-86,267],[-134,198],[-236,170],[-292,80],[-262,-18],
      [-168,-72],[-72,-108],[-38,-206],[-12,-297],...BEACH.roads[0].points.slice(21)],
    [...BEACH.roads[0].points.slice(0,5),[176,385],[80,368],[28,292],[48,192],
      [8,119],[-78,88],[-158,120],[-228,84],[-244,-11],[-183,-112],
      [-185,-217],[-112,-312],...BEACH.roads[0].points.slice(20)],
  ],
};

const cityPlans = new Map<Route, CityPlan>();
/** The generated city (cached: deterministic, so every client and the server get the same one). */
export function getCityPlan(route: Route = 0) {
  let plan = cityPlans.get(route);
  if (!plan) {
    plan = generateCity({ ...CITY, circuit: circuits.city[route] } as CitySpec);
    cityPlans.set(route, plan);
  }
  return plan;
}

export function worldData(id: TrackId, route: Route = 0): WorldData {
  if (id === 'city') return getCityPlan(route).world;
  const data = (id === 'beach' ? BEACH : WORLD) as WorldData;
  if (!route) return data;
  const [circuit, ...others] = data.roads;
  return { ...data, roads: [{ ...circuit, points: circuits[id][route], rails: [] }, ...others] };
}
