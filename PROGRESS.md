# Apex Drive 3D — Progress

Overall: **M0–M9 done.** Live at https://apex-drive-3d.mrsinchan002.workers.dev · code on https://github.com/AbhinandanPatil02/apex-drive-3d

| # | Milestone | Status | Est. effort |
|---|---|---|---|
| M0 | Machine check & setup | ✅ Done 2026-12-05 | — |
| M1 | First drivable slice (sports car GLB, test track, Three.js scene, Rapier vehicle, keyboard) | ✅ Done 2026-12-05 | — |
| M2 | Physics realism (off-road, crashes, cornering scrub) & 4 cameras | ✅ Done 2026-12-05 | — |
| M3 | Full environment + supercar + sedan | ✅ Done 2026-12-05 | — |
| M4 | Lights, HUD, settings, audio | ✅ Done 2026-12-05 | — |
| M5 | Main menu, car select, Free Drive | ✅ Done 2026-12-05 | — |
| M6 | Multiplayer (Worker + Durable Object) | ✅ Done 2026-12-06 (ffce252), local wrangler dev | — |
| M7 | Racing (server-validated) | ✅ Done 2026-12-06 (4dbda09), local wrangler dev | — |
| M8 | Mobile + optimisation (LOD, KTX2, budgets) | ✅ Done 2026-12-06 | — |
| M9 | Deployment | ✅ Live 2026-12-06 | — |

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

**Step 2 — environment kits ✅** (bb46459, 83ed688, d57e3c5, 8318255) `blender/scripts/env_kits.py` + `kit_lib.py`
- Props, buildings (pit garage, grandstand, control tower, houses, sheds, start gantry), street lights, signs, rocks;
  placed from world.json (`scenery.ts`), instanced in `SceneryView.ts` (<= 2 draws per asset), colliders for solid ones.
- Vegetation: foliage atlas (`foliage_atlas.py`, leaves + pine sprays rendered in Blender, alpha dilated).
  Pine = 15 levels x 7 crossed branch cards, broadleaf = 120 crossed cards in an ellipsoid crown, bush = 16 cards;
  crown-centre (bent) normals + baked AO as vertex colour; shader keeps bent normals on back faces.
- 3-level tree LOD: near (< 75 m, casts shadows) / mid (< 160 m) / far = impostor billboards rendered in Blender
  (unlit albedo on 2 crossed quads, 8 tris). Tree triangles ~120k -> ~50k while looking much denser.
  Only tree groups whose LOD changed are re-uploaded.
- White-trees bug fixed (foliage was merged into the flat vertex-colour material, losing its texture).
- Dev tools: `window.__scenery.drawBreakdown()` and `tests/zz-perf.spec.ts` (draws/tris per object at 3 viewpoints).

**Step 3 — checkpoints + Day/Night ✅**
- `shared/checkpoints.ts` (no three.js, reusable by the M7 server): gate crossing test, `LapTracker`
  (start on the line, checkpoints in order, lap/best times, missed checkpoint = lap not counted, wrong way,
  minimum lap time). `src/racing/trackCheckpoints.ts`: 12 gates every ~150 m on the circuit, gate 0 = start line,
  moved clear of the hill-road junctions. Toasts for lap/missed/wrong way; HUD line shows lap, time, best, CP n/12.
- Day/Night (`Lighting.ts`): **N** toggles, `?time=night` URL param. Night = generated starry sky with moon
  (canvas equirect + PMREM), cool moonlight as the shadow light, dark fog; street-lamp heads + start gantry glow;
  one additive light pool per street lamp on the road (single instanced draw). Real headlight beams: 2 SpotLights
  at the Light_Head lenses, dipped (L) / main beam (Shift+L), no shadows; intensity 0 when off (no recompiles).
- Shaders are compiled with all car lights on at load (removed a ~1 s hitch on the first L / brake).
- Tests: `npm run test:logic` 15/15 (gates, 3 clean laps, running wide counts, cutting the track doesn't,
  wrong way, too-fast lap rejected); Playwright 10/10 incl. new m3-checkpoints-night (lap timer starts on the line,
  gate 1 counted, night + dipped/main beam, back to day with N, < 200 draws, clean console).

**GPU note (important):** Playwright's Chromium was running on the **Intel Iris Xe**, not the RTX 3050 (earlier fps
numbers were Intel numbers). `playwright.config.ts` now passes `--force_high_performance_gpu`: on the RTX 3050 the
game holds **60 fps** with 115–147 draws and ~320–370k tris at the grid/hill/circuit views. On the Intel iGPU it runs
~30–40 fps with ~1 s hitches when the near broadleaf trees re-upload → to fix in M8 (Low preset: fewer/cheaper near
trees, no foliage alpha-to-coverage, smaller shadow map). Tip: in Windows Settings → Display → Graphics, set Chrome to
"High performance" so the game uses the RTX.

**Step 4 — supercar + sedan ✅** (parallel session, 313e513): AWD supercar, FWD four-door sedan from car_lib,
V / `?car=` switching; car meshes merged by material (~20 draws per car). Tyre fixes: physics road surface matches
the drawn road (a5d3abb); lamp pools draped on the ground instead of a flat sheet (6301764);
`tests/tyres-ground.spec.ts` checks every tyre is within 3 cm of the visible ground.

## M4 — Lights, HUD, settings, audio ✅ (50d868d, ca0197f, touch wiring)
**Done**
- **HUD** (`src/ui/Hud.ts`): speedometer with rpm arc + redline, gear D1–6/R/N, nitro, OFF-ROAD warning,
  lap box (lap, time, best, last, position slot for races), SVG minimap (roads, start line, heading arrow),
  light status icons (dipped, main beam, indicators, hazards, brake), pause button, optional FPS/draws/tris counter.
- **Pause menu** (`src/ui/PauseMenu.ts`, Esc or button; the world freezes, audio suspends): Resume, Restart
  (back to the grid, lap timing reset), Return to menu (fresh start until the M5 menu exists). Tabs: Camera (view,
  chase distance/height, orbit and mouse-look sensitivity), Graphics (Low/Medium/High preset, shadows off/low/
  medium/high, resolution scale, FPS counter), Audio (master/engine/effects volume, mute), Controls (rebind every
  action, a reused key moves to the new action, reset to defaults).
- **Settings** (`src/config/settings.ts`): saved to localStorage, sanitised on load; first run Low on mobile,
  Medium on desktop. Applied live (pixel ratio, shadow map size, camera, audio buses, bindings).
- **Lights**: dipped/main-beam SpotLights (M3) + soft additive beam cones at night; brake, reverse, indicators
  (1.5 Hz) and hazards with relay tick (earlier).
- **Audio** (`CarAudio.ts`): engine bus + effects bus + master, day ambience (air bed + birdsong), night ambience
  (darker bed + crickets), UI click sounds, suspend while paused. Engine, tyres, brakes, crash, wind, nitro,
  indicator tick were done earlier by the parallel session.
- Tests: `m4-hud-menu.spec.ts` (HUD values and icons, pause freezes the car, restart, settings survive a reload,
  rebinding headlights to K works). Full suite 18/18, physics 38, checkpoints 15.

- **Touch controls** (`src/controls/Touch.ts`, parallel session): steer buttons left, pedals/handbrake/nitro right,
  light/indicator/camera/pause row on top, multi-touch, 56 px targets, landscape prompt; on when the pointer is
  coarse or `?touch=1`. On phones the HUD hides its own pause button and light icons and puts a smaller speedometer
  between the thumbs. `m4-touch-game.spec.ts` drives the car by touch in the real game. Full suite 24/24.
- Car-select screen (`src/ui/CarSelect.ts`, parallel session) is built and tested; it gets wired in with the M5 menus.

## M5 — Main menu, car select, Free Drive ✅ (143b1e9)
- **Main menu** (`src/ui/MainMenu.ts`): "APEX DRIVE 3D" over a dark studio with the last-driven car slowly turning;
  Free Drive, Multiplayer, Settings and Controls (the pause menu's tabs, standalone),
  About; ↑/↓ + Enter.
- **Car select** (`src/ui/CarSelect.ts`, parallel session): turntable studio, car cards with stats, paint swatches,
  Day/Night, Drive / Back. The last pick is remembered.
- **Flow** (`src/main.ts`): menu → car select → drive; pause → Return to menu. Direct links `?car=`, `?time=`,
  `?drive` skip the menus (tests, the V car switch, shared links).
- **Cars**: Corvane RS arch clearance fixed and Halden 4 restyled as a performance saloon (parallel session);
  new **Ranza Mini** microvan (`car_van.py`, original design): one-box body, sliding door, rear hatch, small wheels,
  RWD, 980 kg, 145 km/h.
- Tests: `m5-menus.spec.ts` (whole flow; settings changed in the menu apply in game; menu renderers disposed),
  cars.spec covers 4 cars. Full suite 25/25 before the van; car specs 6/6 after.
- Loading screen with real progress (`src/ui/Loading.ts`, parallel session) on every game start.

## M6 — Multiplayer ✅ (9387c72, ffce252)
- **Server** (`worker/`): Cloudflare Worker + one Durable Object per room (SQLite storage, hibernating WebSockets,
  alarms). `POST /api/rooms` → 6-character code (no 0/O/1/I/L); `/api/rooms/CODE` lookup; `/api/rooms/CODE/ws`.
  Up to 6 players; first player is host, passes on when the host leaves. Session token in sessionStorage →
  reconnect within 30 s keeps the id and grid slot. Empty rooms are deleted after 5 min. Per-socket token bucket
  (40 msg/s, burst 60), 2 KB message cap, nickname cleaning, speed-plausibility check on car states.
- **Protocol** (`shared/protocol.ts`, shared by client and server): JSON messages; car state is a compact
  15-number array at 15 Hz.
- **Client**: `NetClient` (connect / reconnect with backoff / pings for clock offset and RTT), Lobby (parallel
  session: create, join by code or `?room=CODE` link, car pick, ready, laps, host start), `RemoteCars`
  (100 ms snapshot interpolation, ≤250 ms extrapolation, wheels/steering/lights/nitro, name tags, kinematic
  colliders so cars can bump, minimap dots). Countdown starts only when every player's game has loaded (20 s cap).
- **Verified**: `npm run test:server` (protocol checks against `wrangler dev`) and `m6-multiplayer.spec.ts`:
  3 independent browser contexts in one room — start, held until GO, each sees the other two cars within metres
  of their real position, token reconnect keeps the id, closed browser → shown disconnected, host leaves →
  host passes on.
- Simplifications: clients are authoritative for their own car's physics (server checks plausibility and
  validates laps, but does not simulate). Collisions between players are kinematic on each side (you bump into
  their interpolated car; they see the result through your state), so contact is not perfectly symmetric.
  Not yet deployed — everything above runs on local `wrangler dev`.

## M7 — Racing (server-validated) ✅ (4dbda09)
- The server counts laps from the streamed positions with the same 12 checkpoint gates as the client
  (`shared/circuitGates.json`, generated by `node tools/gen-gates.ts`; a test fails if it goes stale):
  gates must be passed in order, laps under 20 s are rejected, teleports/resets never count as crossings.
- Live positions (laps, then checkpoints, then who got there first), finish times, best/last lap per player.
  Results when every connected racer has finished, or 60 s after the winner (the rest are DNF).
- In game: race board (live standings), lap N/total and position in the HUD, "Final lap" / "Finished 2nd"
  toasts, Results screen (parallel session) with podium and gaps; host **Race again** (same grid, new countdown)
  or **Back to lobby** (everyone rejoins the room automatically).
- Night: the car now starts with dipped headlights on (L toggles), so it is visible to others too.
- **Verified**: server checks (full 1-lap race: positions, order, times, host-only restart, shortcut rejected)
  and `m7-race.spec.ts` (2 contexts: countdown → lap → positions → results on both → race again → back to lobby).
  Full suite 33/33.

## M8 — Mobile + optimisation ✅ (101121e, a746149, 6919a42, 8b7eb7c, asset budget tool)
- **Budgets measured** (`m8-budget.spec.ts`, worst of 7 spots around the circuit at 1920×1080, RTX 3050):

  | Preset | Draw calls (budget) | Triangles (budget) | FPS |
  |---|---|---|---|
  | Low | 110 (120) | 187k (200k) | 60 |
  | Medium | 159 (200) | 377k (500k) | 60 |
  | High | 159 (300) | 377k (800k) | 60 |

- **Low preset**: 256 m terrain chunks with 3 LOD levels, coarser outer terrain, nearer tree LOD switches, 950 m
  view distance with the fog pulled in. Pixel-ratio cap per preset 1 / 1.25 / 1.5. Live stats overlay
  (fps · draws · triangles) via Settings → Show FPS.
- **KTX2** (parallel session): every runtime PBR texture has a Basis-compressed twin (GPU-compressed, ~4–6× less
  VRAM, no JPEG decode on the main thread); JPG fallback; `?ktx2=0` forces JPGs.
- **Asset budget** (parallel session): `npm run budget` → `reports/asset-budget.md`: 23.4 MB worst-case first
  download (budget 40 MB), every LOD0 ≤ 70k, every LOD1 ≤ 15k (van LOD1 cut 18.7k → 13.3k, muscle 16.5k → 11.9k),
  textures 1K (road 2K). Exits 1 if anything goes over.
- **Phones** (`m8-mobile.spec.ts`, Pixel 7 + iPhone 14 emulation): first run picks Low; menus → car select → drive
  by tapping; Low budget holds; HUD panels moved below the touch light row (they overlapped on iPhone);
  car select has a phone landscape layout (parallel session); portrait shows the rotate prompt.
- Simplification: phone testing is emulation in desktop Chromium (real-device FPS not measured; Low is sized
  to stay well inside the budget). Medium and High share the same scene detail; High adds the bigger
  shadow map, pixel ratio and AO.
- **Post-processing** (`src/render/PostFx.ts`): Low none; Medium light bloom + SMAA; High GTAO (reuses the main
  depth buffer, so no second scene pass) + bloom + SMAA. A clamp pass before bloom stops half-float overflow from
  sun glints turning the whole frame black. Bloom threshold 2.6 (HDR): only real light sources glow.
  SMAA instead of FXAA on Medium (three's FXAA trips ANGLE compiler warnings; SMAA is as cheap and sharper).
  Budgets with post FX: Medium 175 draws, High 181 draws, 60 fps; m8-budget also checks the frame is not black
  and the console is clean.

## Pre-deploy check ✅
- `npm run test:prod`: builds the production bundle with `VITE_SERVER_URL` pointing at a separate Worker
  (`wrangler dev` on :8788 with `ALLOWED_ORIGINS` = the site), serves `dist-prod/` with `vite preview`, and two
  browsers go main menu → Multiplayer → create room → invite link → join → ready → start → both in the race,
  seeing each other (race board + minimap dots). Same shape as Pages site + Worker; no dev proxy or test hooks.
- The Worker now refuses browser requests (HTTP and WebSocket) from origins outside `ALLOWED_ORIGINS` (403);
  before, the setting only controlled CORS headers.
- Note: the main JS chunk is 5.3 MB minified (Rapier's WASM is inlined by `rapier3d-compat`); it compresses well
  over HTTP and is inside the 40 MB first-download budget, but it is the first thing to split if load time matters.

## M9 — Deployment ✅ (2026-12-06)
- Cloudflare Pages is now part of Workers (`wrangler pages project create` delegates and fails), so the site is a
  Worker with static assets: `wrangler.site.jsonc` → https://apex-drive-3d.mrsinchan002.workers.dev.
- Multiplayer server: `worker/wrangler.jsonc` → https://apex-drive-3d-server.mrsinchan002.workers.dev,
  `ALLOWED_ORIGINS` = the site (other origins get 403, checked live).
- Deploy: `VITE_SERVER_URL=https://apex-drive-3d-server.mrsinchan002.workers.dev npm run build`, then
  `wrangler deploy --config wrangler.site.jsonc` (and `--config worker/wrangler.jsonc` for server changes).
- GitHub: https://github.com/AbhinandanPatil02/apex-drive-3d (origin/main). No auto-deploy Action yet.
- Phones: the first tap requests fullscreen + landscape lock, and the rotate prompt has a "Play in landscape" button,
  because with auto-rotate off the player was stuck on the prompt (Android Chrome; iOS Safari can't lock orientation).

## City map: Meridian City (C2, 3b6a011, 295e7ba, c480222)
- Second map next to Kestrel Valley (Hills). Car select **Map: Hills / City**; lobby host picks the map; `?track=city`.
- `src/config/city.json` → `cityGen.ts` (seeded): 6×7 street grid (14 m streets, 20 m avenues), **2.6 km street
  circuit** with 10 corners, 17 open side streets, raised sidewalks with 10 cm curbs (physics too), ~500 buildings
  fitted to the blocks (downtown towers with setbacks up to ~165 m, mid-rise offices, low shops/apartments), a park,
  an outer ring of buildings closing the city, distant skyline.
- Buildings: merged per quadrant (a handful of draws); one facade shader draws punched / curtain-wall / ribbon
  windows and shopfronts: reflective glass by day, ~35% of windows lit at night. Cornices, plinths, rooftop units.
- Streets: lane lines, yellow double centre line on avenues, zebra crossings + stop lines at every intersection,
  start grid + chequered line + gantry, street lights along the circuit (night light pools), corner chevrons.
- Multiplayer: optional `track` in RoomInfo + host-only `{t:'track'}` (old clients = valley); server validates laps
  with `shared/cityGates.json` (17 gates).
- Budgets (city-budget.spec, RTX 3050 1080p): Low 81 draws / 121k tris (night), Medium 124 / 142k, 60 fps.
- Tests: city.spec, city-budget.spec, city-race.spec (2 browsers), mp-server-sanity map checks, checkpoints-sanity.
- In progress (C1): Blender street-props kit (traffic lights, shelters, benches …) via `src/game/cityProps.ts`; deploy.

## Beach map: Saltwind Bay (C2, 5acde1c)
- Third map: car select / lobby **Map: Hills / City / Beach**, `?track=beach`. Same terrain + road pipeline as the
  valley (`TestTrack` takes the map's WorldData), from `src/config/beach.json` with a coastline (`terrain.coast`).
- 2.1 km circuit: seafront promenade straight beside the sand, climb over the north headland, inland back road,
  south cove. Seafront village, street lights along the promenade.
- `beach.ts`: sand on the terrain (dry, wet at the waterline), opaque sea (turquoise shallows to deep blue, animated
  wave normals with sun glitter, surf rolling onto the beach, night tone), ~670 palms in two instanced LODs with
  distance culling and trunk colliders; no pine forest on the coast. Off-road surfaces: sand (loose) and water (drag).
- Multiplayer: 'beach' room map, server gates `shared/beachGates.json` (14). Worker must deploy before the site.
- Budgets (beach-budget.spec): Low (night) 111 draws / 188k tris, Medium 171 / 372k, 60 fps.
- Next (C1): Blender beach kit (huts, lifeguard towers, umbrellas, pier, lighthouse) via `src/game/beachProps.ts`.

## Sky life + detailed traffic cars (C2, 8d3d0cd, ababbad)
- `Wildlife.ts`: birds (1 instanced draw, wing flap in the vertex shader; gulls on the beach, pigeons and crows in
  the city incl. a park flock that lifts off and lands, crows and hawks in the valley; most roost at night) and
  aircraft (1 instanced draw: airliner with contrails, banner plane over the beach, light plane over the valley,
  news helicopter over downtown; spinning rotors, blinking nav lights). Pure function of the shared clock.
  `planes()` / `flocks()` feed C3's world audio. Test: wildlife.spec (3 maps, day + night).
- `traffic_kit.py` → `traffic.glb` (Medium/High; Low keeps the lean city_props cars): arched, bevelled bodies,
  glasshouse with pillars, tyre + rim + hub wheels, mirrors, grilles, plates; taxi sign, van doors, bus doors.
  ~1.0–1.27k tris per vehicle. City Medium 178 draws / 441k tris.
- Beach Low: palms one LOD, sea on an 8 m grid; with people + wildlife 118 draws / 185k tris.

## Known issues / notes
- Editing files: do not round-trip text through PowerShell 5.1 `Get-Content` without `-Encoding UTF8` (it mangled a `·`).
- Blender MCP not used (per brief); all assets are reproducible scripts.
