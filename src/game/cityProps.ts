// City street props (traffic lights, shelters, benches, bins ...) from the Blender city kit. Owned by the
// city-props work (C1); called from cityScenery.ts. Node-safe: placements also feed the physics colliders.
import type { CityPlan } from './cityGen.ts';
import type { Placement } from './scenery.ts';

export function cityProps(plan: CityPlan): Placement[] {
  void plan;
  return [];
}
