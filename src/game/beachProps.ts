// Beach props (huts, lifeguard towers, umbrellas + loungers, pier, rocks, lighthouse ...) from the Blender beach
// kit. Owned by the beach-props work (C1); called from TestTrack.ts on maps with a coastline. Node-safe:
// placements also feed the physics colliders (COLLIDERS in scenery.ts).
import type { TrackLayout } from './trackLayout.ts';
import type { Placement } from './scenery.ts';

export function beachProps(L: TrackLayout): Placement[] {
  void L;
  return [];
}
