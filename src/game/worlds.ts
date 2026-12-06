// Map factory: builds the drivable world for a track id.
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import type { TrackId } from '../config/tracks.ts';
import { TestTrack } from './TestTrack.ts';
import { CityTrack } from './CityTrack.ts';

export type DriveWorld = TestTrack | CityTrack;

export function createWorld(id: TrackId, R: typeof RAPIER_NS, world: RAPIER_NS.World, anisotropy: number): DriveWorld {
  return id === 'city' ? new CityTrack(R, world, anisotropy) : new TestTrack(R, world, anisotropy);
}
