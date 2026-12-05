# Apex Drive 3D — Progress

Overall: **M0–M2 done** (~22% of total work). Estimate remaining: ~29–41 working hours across M3–M9.

| # | Milestone | Status | Est. effort |
|---|---|---|---|
| M0 | Machine check & setup | ✅ Done 2026-12-05 | — |
| M1 | First drivable slice (sports car GLB, test track, Three.js scene, Rapier vehicle, keyboard) | ✅ Done 2026-12-05 | — |
| M2 | Physics realism (off-road, crashes, cornering scrub) & 4 cameras | ✅ Done 2026-12-05 | — |
| M3 | Full environment + supercar + sedan | ⏳ In progress | 8–12 h |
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

## M2 — Physics realism & cameras ✅
Scope included the user's requests: bumpy off-road, crashing into guardrails, speed loss when steering.

**Done**
- **Surfaces**: per-wheel surface lookup (`trackLayout.surfaceAt`). Grass = 62% grip, rolling resistance 0.12 (vs 0.013
  asphalt). HUD shows OFF-ROAD.
- **Bumpy off-road**: real Rapier heightfield (600×800 m, 1 m cells) — flat road + 1 m shoulder, then uneven grass
  (bumps up to ~13 cm, 1–6 m wavelengths). Visual ground mesh follows the same height function (3 m cells).
  Suspension genuinely rides the bumps; camera shake scales with roughness × speed.
- **Guardrails**: steel W-beam rails on posts (instanced) on 5 corner sections, matching box colliders (low friction).
  Car colliders are rounded boxes so the car scrapes along rails instead of snagging.
- **Crashes**: contact-force events → impact Δv; crumple model removes up to 40% speed and adds a yaw jolt on hard hits;
  red vignette + camera shake; crash level exposed for audio in M4.
- **Cornering scrub**: drag from lateral acceleration (tyre slip angle) + steered-wheel drag → steering bleeds speed.
- **Steering lock vs speed** now realistic (~23° at 18 km/h, ~7° at 80 km/h, ~3° at 150 km/h).
- **Cameras** (C cycles, toast shows name): Chase far, Chase close, Hood, Cockpit. Damped follow with lagging heading,
  speed-based FOV/pull-back, raycast camera collision (never behind rails/ground), smooth 0.45 s blends between modes,
  mouse/touch drag orbit with spring-back, head-look in hood/cockpit. Settings hooks for distance/height/sensitivity.
- **Reset (R)**: puts the car on the nearest road point facing the track direction.
- **F1 debug panel** (dev builds only): 22 live physics sliders (grip, scrub, springs, dampers, anti-roll, brakes,
  steering, aero, final drive, mass) + "copy JSON".

**Tested**
- `npm run build` clean. `npm run test:physics` — **20/20 pass**, incl.: steering coast from 80 km/h loses 29 km/h vs
  11 km/h straight; grass vertical-velocity rms 0.114 vs 0.001 m/s; grass coast loses 28 vs 14 km/h; head-on rail at
  80 km/h stops with no tunnelling; 15° rail hit at 100 km/h → 68 km/h and upright; braking 100–0 = 36.9 m.
- Playwright (4 tests, real GPU, console clean): 4 camera modes cycle; mouse orbit moves camera and springs back;
  F1 panel opens/edits/closes; off-road detected and slower; driving into a guardrail registers a crash (79 → 46 km/h
  at impact); R returns to the road. Screenshots in `docs/screenshots/m2-*.png`.

**Known issues / simplified**
- Grass texture tiling is visible from a distance → terrain material with macro variation in M3.
- Bumpy ground mesh is ~107k triangles (total ~210k on screen) → fine for Medium/High; LOD'd terrain chunks in M3/M8
  to meet the Low budget (200k).
- Cockpit: low coupé roofline fills the top of the view; headliner is very dark → lighten in the M3 car polish.
- Camera settings (distance/height/sensitivity) exist in code; the settings UI comes in M4.

## Post-M2 tuning (user feedback) ✅
- **Steering**: first smoothed (eased input), then on feedback "too slow" made quick: full lock in 0.25 s, starts
  responding within one frame, self-centres in ~0.2 s. More lock at speed (fade 12 m/s), tyre grip +12%, light yaw
  damping. Turn rate: 35°/s at 60 km/h, 25°/s at 100 km/h (grip-limited, ~1 g).
- **Nitro boost** (hold Shift): +4.5 m/s² push, +32 km/h top speed, 4 s of boost, refills in 9 s after a 1.2 s pause.
  Blue exhaust flames, FOV kick, light shake, HUD meter. 0–150 km/h: 8.2 s → 4.8 s.
- Tests: physics 28/28 (new: steering quick/no jumps/self-centre, turn response @60/@100, nitro ×3), Playwright 5/5.

## M3 — Full environment + cars ⏳ In progress
Plan: (1) world layout JSON: ~2 km circuit, 6-car grid, hill road with real elevation, larger terrain;
(2) Blender kits (visible window): props, buildings, vegetation; (3) checkpoints + Day/Night presets;
(4) supercar + sedan from the parametric car builder.

**Step 1 — world layout ✅** (src/config/world.json → 	rackLayout.ts → physics + visuals)
- "Kestrel Valley": 1,757 m circuit (340 m start/finish straight, 17 corners), 842 m hill road that leaves the
  straight, climbs a hill to 26 m (max grade 12%) and rejoins it. Roads follow the terrain, smoothed along their length.
- Terrain: gaussian hills + grass bumps; roads flat across with embankments/cuttings blending into the hillside.
  Rapier heightfield 850×750 m at 1 m (built in ~0.2 s); invisible boundary walls at its edge.
  Visual terrain: 42 chunks with 2 LODs (2 m / 8 m, skirts) + one coarse scenic outer ring (3.2 km).
- Markings: edge lines (broken at junctions), dashed centre line on the hill road, red/white kerbs auto-placed on the
  inside of tight corners (kerb surface: slight shake), chequered start/finish line, 6 painted grid boxes (staggered).
- Guardrails follow slopes (pitched colliders); 5 sections on the circuit, 2 on the hill road.
- Spawn on pole position; R resets to the nearest point on any road at the right height.
- Tests: physics 37/37 (new: heightfield incl. hill, circuit length, hill climb, grid slots, 6 cars settle on the grid);
  Playwright 7/7 incl. new m3-world (grid spawn, hill road at 25.6 m, 116–141 draws, 234k tris, clean console).
- Dev tools: 
ode tools/world-inspect.ts out.svg (lengths, grades, clearances, top-down map), 	ools/svg-to-png.ts.
- Known: grass texture tiling visible on distant slopes (macro variation planned with the environment kit);
  a perfectly vertical ray exactly on a whole-metre grid line can slip through the heightfield (Rapier edge case,
  irrelevant for wheels). Class is still named TestTrack (rename when Game.ts is next refactored).

**Sports car + audio (done in a parallel session, commits a67eaec, c8c7a23)**: convertible soft top (B), matte black
racing look (splitter, skirts, wing, air vents), procedural Web Audio with a cross-plane V8 AudioWorklet (engine,
shifts, nitro, tyre squeal, wind, crash, indicator tick; M = mute) — covers most of the M4 audio item.

## Known issues / notes
- Editing files: do not round-trip text through PowerShell 5.1 `Get-Content` without `-Encoding UTF8` (it mangled a `·`).
- Blender MCP not used (per brief); all assets are reproducible scripts.
