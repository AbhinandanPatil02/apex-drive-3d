import { isMobile } from './settings.ts';

/**
 * Renderer features that cost phones far more than desktops (fill rate / bandwidth), decided once at start.
 * URL overrides for measuring: ?aa=0|1 (MSAA), ?a2c=0|1 (alpha-to-coverage on leaves), ?px=<cap> (pixel-ratio cap).
 */
const q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
const flag = (name: string, def: boolean) => (q.has(name) ? q.get(name) !== '0' : def);
const mobile = isMobile();

export const GFX = {
  /** MSAA: on a 2.5–3x dense phone screen edges are already fine, and 4x MSAA multiplies the frame's memory traffic */
  msaa: flag('aa', !mobile),
  /** alpha-to-coverage needs MSAA; without it, plain alpha test */
  alphaToCoverage: flag('a2c', !mobile),
  /** headlight spot lights in daylight (phones: night only) */
  daySpotlights: flag('spots', !mobile),
  /** phones: trees switch to cheaper versions nearer the camera (fewer alpha-tested leaf cards on screen) */
  phoneTrees: mobile,
  /** adaptive resolution on phones (?adapt=0 turns it off) */
  adaptive: flag('adapt', mobile),
  /** pixel-ratio cap override (testing) */
  pixelCap: q.has('px') ? Number(q.get('px')) : undefined,
};
