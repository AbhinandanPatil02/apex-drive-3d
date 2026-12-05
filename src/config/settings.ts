// Player settings, saved to localStorage. Plain TS (no enums / parameter properties).

export type Quality = 'low' | 'medium' | 'high';
export type ShadowQuality = 'off' | 'low' | 'medium' | 'high';

export interface Settings {
  quality: Quality;
  /** render resolution multiplier on top of devicePixelRatio (0.5 .. 1) */
  resolutionScale: number;
  shadows: ShadowQuality;
  showFps: boolean;
  /** chase camera distance multiplier */
  cameraDistance: number;
  /** chase camera height multiplier */
  cameraHeight: number;
  /** camera orbit drag sensitivity */
  cameraSensitivity: number;
  /** mouse look sensitivity (hood / cockpit) */
  mouseSensitivity: number;
  masterVolume: number;
  engineVolume: number;
  sfxVolume: number;
  muted: boolean;
  /** action -> key codes; only actions the player changed are stored */
  bindings: Record<string, string[]>;
}

/** What each graphics preset sets (the player can still override resolution and shadows separately). */
export const QUALITY_PRESETS: Record<Quality, { resolutionScale: number; shadows: ShadowQuality }> = {
  low: { resolutionScale: 0.75, shadows: 'off' },
  medium: { resolutionScale: 1, shadows: 'medium' },
  high: { resolutionScale: 1, shadows: 'high' },
};

/** Device pixel ratio cap per preset (brief §10), before the resolution scale. */
export const PIXEL_RATIO_CAP: Record<Quality, number> = { low: 1, medium: 1.25, high: 1.5 };
/** View distance per preset (m): camera far plane; fog is pulled in to match on Low. */
export const VIEW_DISTANCE: Record<Quality, number> = { low: 950, medium: 3000, high: 3000 };

/** Shadow map size per shadow setting (0 = no shadows). */
export const SHADOW_MAP_SIZE: Record<ShadowQuality, number> = { off: 0, low: 512, medium: 1024, high: 2048 };

const KEY = 'apex-drive-3d.settings.v1';

export function isMobile() {
  return typeof navigator !== 'undefined' && (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
}

export function defaultSettings(): Settings {
  // first run: Low on mobile, Medium on desktop (brief §10)
  const quality: Quality = isMobile() ? 'low' : 'medium';
  return {
    quality,
    ...QUALITY_PRESETS[quality],
    showFps: false,
    cameraDistance: 1,
    cameraHeight: 1,
    cameraSensitivity: 1,
    mouseSensitivity: 1,
    masterVolume: 0.8,
    engineVolume: 0.8,
    sfxVolume: 0.8,
    muted: false,
    bindings: {},
  };
}

export function loadSettings(): Settings {
  const d = defaultSettings();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return d;
    const saved = JSON.parse(raw) as Partial<Settings>;
    const out = { ...d, ...saved, bindings: { ...(saved.bindings ?? {}) } };
    // sanitise
    if (!['low', 'medium', 'high'].includes(out.quality)) out.quality = d.quality;
    if (!['off', 'low', 'medium', 'high'].includes(out.shadows)) out.shadows = d.shadows;
    const clamp = (v: unknown, lo: number, hi: number, def: number) =>
      typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def;
    out.resolutionScale = clamp(out.resolutionScale, 0.5, 1, d.resolutionScale);
    out.cameraDistance = clamp(out.cameraDistance, 0.6, 1.8, 1);
    out.cameraHeight = clamp(out.cameraHeight, 0.6, 1.8, 1);
    out.cameraSensitivity = clamp(out.cameraSensitivity, 0.2, 3, 1);
    out.mouseSensitivity = clamp(out.mouseSensitivity, 0.2, 3, 1);
    out.masterVolume = clamp(out.masterVolume, 0, 1, d.masterVolume);
    out.engineVolume = clamp(out.engineVolume, 0, 1, d.engineVolume);
    out.sfxVolume = clamp(out.sfxVolume, 0, 1, d.sfxVolume);
    out.muted = !!out.muted;
    out.showFps = !!out.showFps;
    return out;
  } catch {
    return d;
  }
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // private mode / storage full: settings just don't persist
  }
}
