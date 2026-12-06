// Map factory: builds the drivable world for a track id.
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import { worldData, type TrackId } from '../config/tracks.ts';
import { TestTrack } from './TestTrack.ts';
import { CityTrack } from './CityTrack.ts';

export type DriveWorld = TestTrack | CityTrack;

export function createWorld(id: TrackId, R: typeof RAPIER_NS, world: RAPIER_NS.World, anisotropy: number): DriveWorld {
  if (id === 'city') return new CityTrack(R, world, anisotropy);
  return new TestTrack(R, world, anisotropy, id === 'valley' ? undefined : worldData(id));
}
