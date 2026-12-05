# Apex Drive 3D — Progress

Overall: **M0–M1 done** (~13% of total work). Estimate remaining: ~32–45 working hours across M2–M9.

| # | Milestone | Status | Est. effort |
|---|---|---|---|
| M0 | Machine check & setup | ✅ Done 2026-12-05 | — |
| M1 | First drivable slice (sports car GLB, test track, Three.js scene, Rapier vehicle, keyboard) | ✅ Done 2026-12-05 | — |
| M2 | Physics tuning & 4 cameras | ⏳ Next | 3–5 h |
| M3 | Full environment + supercar + sedan | ⬜ | 8–12 h |
| M4 | Lights, HUD, settings, audio | ⬜ | 4–6 h |
| M5 | Main menu, car select, Free Drive | ⬜ | 2–3 h |
| M6 | Multiplayer (Worker + Durable Object) | ⬜ | 5–8 h |
| M7 | Racing (server-validated) | ⬜ | 3–5 h |
| M8 | Mobile + optimisation (LOD, KTX2, budgets) | ⬜ | 4–6 h |
| M9 | Deployment (needs your Cloudflare + GitHub logins) | ⬜ | 2–3 h + your time |

## M0 — Machine check & setup ✅
**Machine**
| Tool | Version | Location |
|---|---|---|
| Node.js | v24.13.0 (LTS) | `C:\Program Files\nodejs` (pre-existing) |
| npm | 11.6.2 | with Node |
| git | 2.52.0 | `C:\Program Files\Git` (pre-existing) |
| Blender | 5.3.0 (brief says 4.x — 5.3 is newer and works; scripts target 5.x API) | `D:\Blender\blender.exe` (not on PATH) |
| GPU | RTX 3050 Laptop 4 GB, driver 610.91 | |
| Disk | C: 46 GB free · D: 74 GB free | |

**Caches moved to D:** npm cache `D:\dev-cache\npm`; user env vars `PLAYWRIGHT_BROWSERS_PATH`, `PIP_CACHE_DIR`,
`XDG_CONFIG_HOME`, `BLENDER_USER_RESOURCES` → `D:\dev-cache\...`; Blender temp → `D:\dev-cache\tmp` (via run.ps1).
Only C: write: `C:\Users\HP\.npmrc` (23 bytes, holds the npm cache setting).

**Done & tested**
- Project skeleton at `D:\animation\apex-drive-3d` (structure per brief §11).
- Local deps: three 0.187, @dimforge/rapier3d-compat 0.21, vite 8.4, typescript 7.0, @types/three, @playwright/test 1.65.
- Playwright Chromium installed to `D:\dev-cache\ms-playwright` (verified nothing in `%LOCALAPPDATA%\ms-playwright`).
- Blender pipeline: `blender/run.ps1` (visible or `-Headless`), `blender/scripts/common.py`, `m0_smoke.py`
  → `blender/source/m0_smoke.blend` + `blender/previews/m0_smoke.png` (1:1 scale/axis blockout). Verified headless and visible.
- git repo initialised.

**Not yet applicable:** `npm run build` / Playwright screenshots — no game code until M1.

## M1 — First drivable slice ✅
**Done**
- `blender/scripts/car_lib.py` — parametric car generator reused for all cars: lofted body from side-profile curves,
  window outlines aligned to the mesh grid (clean pillar lines), boolean wheel arches, inner skin (cabin trim),
  projected light lenses, grille/diffuser, 5-double-spoke wheels with tyre profile, brake discs + calipers,
  interior (seats, dash, console), steering wheel, mirrors, exhaust. LOD0 + LOD1 exported with Draco.
- `car_sports.py` → `public/assets/models/cars/sports.glb` (**41k tris**, 147 KB) + `sports_lod1.glb` (**9.4k tris**, 60 KB);
  previews `blender/previews/sports_{front34,rear34,side}.png`; source `blender/source/sports.blend`.
- Game: Three.js WebGL2, ACES tone mapping, sRGB, Poly Haven HDRI sky + PMREM reflections, one sun with
  2048 shadow map following the player (texel-snapped), fog.
- Test track: ~1.3 km asphalt ribbon (Poly Haven asphalt 2K PBR) with edge lines and start line, grass ground (1K PBR),
  barrier blocks, two ramps, bump blocks.
- Physics: Rapier `DynamicRayCastVehicleController`, fixed 60 Hz step with render interpolation; engine torque curve,
  6-speed auto gearbox (shift cut, clutch-slip launch), RWD, brake bias, handbrake (rear grip drop), speed-dependent
  steering with smoothing, aero drag + rolling resistance + downforce, anti-roll bars, hold-S-to-reverse.
- Keyboard: W/S/A/D + arrows, Space handbrake, R reset, L / Shift+L lights, Q/E indicators, H hazards (emissive only for now).
- Brake/reverse/indicator/head lens emissives work. Minimal dev HUD (speed, gear, rpm, fps, draw calls, tris).

**Tested**
- `npm run build` clean (tsc + vite).
- `npm run test:physics` (headless Rapier): rest height ✓, forward +Z ✓, 0–100 km/h **4.1 s** ✓, 100–0 braking **39.8 m** ✓,
  top speed **268 km/h** ✓, steer left ✓, body roll sane ✓, coast-down ✓, reverse ✓, handbrake rotation ✓, upright ✓.
- `npx`-free Playwright (`tests/m1-drive.spec.ts`, real GPU via ANGLE): loads, drives to 97 km/h in 4 s, steers, brakes,
  L toggles lights, **console clean**. 60 fps, ~85–110 draw calls, ~90k triangles.
- Screenshots: `docs/screenshots/m1-*.png`.

**Simplified for now (planned later)**
- Car styling is a first pass (no door/panel seams, simple headlight lenses) → polish in M3 with the other cars.
- Test track is flat with box obstacles → real circuit, terrain, hill section in M3.
- Only the chase camera; HUD is a dev readout → M2 cameras, M4 HUD. No real headlight SpotLights yet → M4.
- Textures are JPG (~17 MB) → KTX2 in M8.

## Known issues / notes
- Editing files: do not round-trip text through PowerShell 5.1 `Get-Content` without `-Encoding UTF8` (it mangled a `·`).
- Blender MCP not used (per brief); all assets are reproducible scripts.
