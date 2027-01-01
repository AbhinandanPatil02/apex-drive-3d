// Map factory: builds the drivable world for a track id.
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import { getCityPlan, worldData, type TrackId } from '../config/tracks.ts';
import type { Route } from '../../shared/protocol.ts';
import { TestTrack } from './TestTrack.ts';
import { CityTrack } from './CityTrack.ts';

export type DriveWorld = TestTrack | CityTrack;

export function createWorld(id: TrackId, R: typeof RAPIER_NS, world: RAPIER_NS.World, anisotropy: number, route: Route = 0): DriveWorld {
  if (id === 'city') return new CityTrack(R, world, anisotropy, getCityPlan(route));
  return new TestTrack(R, world, anisotropy, worldData(id, route));
}
