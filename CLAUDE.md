# Apex Drive 3D — project notes

Browser 3D driving/racing game. Full brief: `D:\animation\APEX_DRIVE_PROMPT.md`. Status: `PROGRESS.md`.

## Hard rule: nothing on C:
- npm cache `D:\dev-cache\npm` (set in user npmrc). Playwright browsers `D:\dev-cache\ms-playwright`
  (`PLAYWRIGHT_BROWSERS_PATH`, user env var). pip `D:\dev-cache\pip`. Wrangler config `XDG_CONFIG_HOME=D:\dev-cache\config`.
- Blender user config `BLENDER_USER_RESOURCES=D:\dev-cache\blender`; temp `D:\dev-cache\tmp` (set by `blender/run.ps1`).
- No `npx` for tools that cache; use local `node_modules\.bin\...`. No global installs.

## Stack
Blender 5.3 (`D:\Blender\blender.exe`, headless Python scripts) → GLB · TypeScript + Vite + Three.js (WebGL2) ·
Rapier (`@dimforge/rapier3d-compat`) · Cloudflare Worker + Durable Objects (SQLite, hibernation) · Pages · Playwright.

## Commands
- `npm run dev` / `npm run build` (tsc + vite) / `npm test` (Playwright)
- Blender, visible window (user likes to watch): `.\blender\run.ps1 -Script <name>.py [-- args]`
- Blender headless: `.\blender\run.ps1 -Script <name>.py -Headless`; all assets: `npm run assets`

## Asset conventions
- 1 Blender unit = 1 m. Blender +Z up; car forward = Blender **-Y** → after glTF export: three.js **+Z forward, +Y up**.
- Car origin: centre of footprint on ground (z=0), transforms applied.
- Names: `COL_` collections, `SM_` meshes, `MAT_` materials. Car parts code relies on:
  `Wheel_FL/FR/RL/RR`, `SteeringWheel`, `Light_Head_L/R`, `Light_Tail_L/R`, `Light_Brake`, `Light_Reverse`,
  `Light_Ind_FL/FR/RL/RR`, `Glass`, `Body`, `Interior`.
- One script per asset kit in `blender/scripts/`, shared helpers in `common.py`; `.blend` → `blender/source/`,
  previews → `blender/previews/`, GLBs → `public/assets/models/...`.
- Blender skills in use (D:\animation\.claude\skills): blender-director, vehicle-artist, materials, realistic-style,
  uv-workflow, texture-workflow, lighting, rendering, environment-artist, procedural-modeling, prop-artist,
  vegetation-artist, genre-racing-sports, asset-optimization, lod-pipeline, export-pipeline, qa-review.
  The brief overrides skill advice (no Unity/Unreal exports, web budgets, MCP not used).

## Code conventions
- Imports use explicit `.ts` extensions so physics/config modules also run in plain Node (`npm run test:physics`).
  Keep `src/vehicles/VehiclePhysics.ts` and `src/config/*` free of TS-only runtime syntax (enums, parameter properties).
- Physics frame: chassis origin = car origin on the ground; Rapier wheel axle = -X (forward = up × axle = +Z);
  positive steer = left. Wheel spin is about local X, positive when rolling forward.
- `window.__apex.state()` exposes read-only car state for Playwright.
- Playwright: `.\node_modules\.bin\playwright.cmd test` with PLAYWRIGHT_BROWSERS_PATH/TEMP on D:.
- PowerShell 5.1 `Get-Content` reads ANSI by default — use the Edit tool or `-Encoding UTF8`.

## Milestone routine
`npm run build` clean → Playwright screenshots + clean console → update PROGRESS.md → git commit → summary.
