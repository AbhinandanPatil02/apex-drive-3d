# Apex Drive 3D — Progress

Overall: **M0 done** (~3% of total work). Estimate remaining: ~35–50 working hours across M1–M9.

| # | Milestone | Status | Est. effort |
|---|---|---|---|
| M0 | Machine check & setup | ✅ Done 2026-12-05 | — |
| M1 | First drivable slice (sports car GLB, test track, Three.js scene, Rapier vehicle, keyboard) | ⏳ Next | 4–6 h |
| M2 | Physics tuning & 4 cameras | ⬜ | 3–5 h |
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

## Known issues / notes
- Blender MCP not used (per brief); all assets are reproducible scripts.
