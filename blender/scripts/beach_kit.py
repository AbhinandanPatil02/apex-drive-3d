"""Beach props kit for Apex Drive 3D (Saltwind Bay) -> public/assets/models/env/beach.glb

Run visibly:  .\\blender\\run.ps1 -Script beach_kit.py
Original, generic designs. Each asset = one object, origin on the ground, front facing -Y (three.js +Z after
export) = the side that faces the sea.

Budget (Beach Low at night has ~9 draws / 10k tris of headroom): 5 assets, flat non-metal materials only, so
each asset is ONE merged vertex-coloured draw; the lighthouse lantern is the only lit material (MAT_LampBeacon,
night-boosted by the game like every MAT_Lamp*). Palms are C2's (instanced in src/game/beach.ts); headland
rocks reuse the existing SM_Rock.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))

import common  # noqa: E402
import kit_lib as K  # noqa: E402
from kit_lib import R, mat  # noqa: E402

ENV = ("public", "assets", "models", "env")


def materials():
    return dict(
        white=mat("MAT_BeachWhite", (0.86, 0.85, 0.8), rough=0.7),
        red=mat("MAT_BeachRed", (0.72, 0.1, 0.07), rough=0.6),
        wood=mat("MAT_BeachWood", (0.5, 0.36, 0.22), rough=0.85),
        wood_dark=mat("MAT_BeachWoodDark", (0.27, 0.18, 0.11), rough=0.9),
        blue=mat("MAT_BeachBlue", (0.12, 0.42, 0.62), rough=0.6),
        mint=mat("MAT_BeachMint", (0.48, 0.76, 0.66), rough=0.6),
        yellow=mat("MAT_BeachYellow", (0.95, 0.75, 0.2), rough=0.6),
        coral=mat("MAT_BeachCoral", (0.92, 0.45, 0.36), rough=0.6),
        stone=mat("MAT_BeachStone", (0.5, 0.48, 0.44), rough=0.9),
        dark=mat("MAT_BeachDark", (0.08, 0.09, 0.1), rough=0.6),
        glass=mat("MAT_BeachGlass", (0.1, 0.16, 0.2), rough=0.15),
        beacon=mat("MAT_LampBeacon", (1.0, 0.92, 0.7), rough=0.3, emission=(1.0, 0.85, 0.55), strength=1.0),
    )


def lifeguard_tower(M, col):
    """Raised hut on stilts, ramp down the back (+Y), lookout window to the sea (-Y). ~3 x 3 m, 5 m tall."""
    a = K.Asset("SM_LifeguardTower")
    for x in (-1.1, 1.1):
        for y in (-1.1, 1.1):
            a.box(M["white"], (0.16, 0.16, 2.2), (x, y, 1.1))
    a.box(M["white"], (0.08, 2.3, 0.08), (-1.1, 0, 0.9))
    a.box(M["white"], (0.08, 2.3, 0.08), (1.1, 0, 0.9))
    a.box(M["wood"], (3.0, 3.0, 0.14), (0, -0.1, 2.27))  # deck (sticks out to the sea side)
    a.box(M["blue"], (2.2, 1.8, 1.6), (0, 0.3, 3.14))  # cabin
    a.box(M["glass"], (1.8, 0.04, 0.6), (0, -0.61, 3.4))
    a.box(M["red"], (0.7, 0.04, 0.18), (0, -0.62, 2.82))  # cross bar
    a.box(M["red"], (0.18, 0.04, 0.55), (0, -0.62, 2.82))
    a.prism(M["white"], [(-0.9, 3.94), (1.5, 3.94), (0.3, 4.55)], 2.5, loc=(0, 0, 0))  # roof
    a.box(M["white"], (0.05, 2.9, 0.06), (-1.45, -0.1, 2.8))  # rails
    a.box(M["white"], (0.05, 2.9, 0.06), (1.45, -0.1, 2.8))
    a.box(M["white"], (2.9, 0.05, 0.06), (0, -1.58, 2.8))
    a.box(M["wood"], (0.9, 2.9, 0.08), (0, 2.45, 1.15), rot=R("X", math.radians(-50)))  # ramp
    a.cyl(M["white"], 0.03, 2.0, (1.35, -1.45, 2.34), seg=6)  # flag pole
    a.box(M["red"], (0.04, 0.6, 0.4), (1.35, -1.15, 4.1))
    return a.build(col)


def beach_hut(M, col):
    """Small timber hut / cafe kiosk with a pitched roof, counter and awning facing the sea (-Y). 3 x 3 m."""
    a = K.Asset("SM_BeachHut")
    a.box(M["wood_dark"], (3.2, 3.2, 0.25), (0, 0, 0.12))  # raised deck
    a.box(M["mint"], (2.8, 2.6, 2.3), (0, 0.2, 1.4))
    a.box(M["white"], (2.2, 0.06, 0.9), (0, -1.12, 1.55))  # serving hatch frame
    a.box(M["dark"], (1.9, 0.04, 0.7), (0, -1.14, 1.6))
    a.box(M["wood"], (2.4, 0.45, 0.08), (0, -1.3, 1.1))  # counter
    a.prism(M["white"], [(-1.3, 2.55), (1.7, 2.55), (0.2, 3.5)], 3.2, loc=(0, 0, 0))  # pitched roof (ridge along X)
    a.prism(M["coral"], [(-1.12, 2.35), (-2.0, 1.95), (-2.0, 1.85), (-1.12, 2.25)], 2.8)  # awning
    a.box(M["white"], (0.5, 0.04, 0.12), (-1.1, 1.52, 1.3))  # door handle side detail
    a.box(M["coral"], (0.8, 0.05, 1.8), (-0.6, 1.52, 1.15))  # back door
    return a.build(col)


def beach_set(M, col):
    """Parasol + two loungers + towel; loungers face the sea (-Y). ~3 x 2.5 m."""
    a = K.Asset("SM_BeachSet")
    a.cyl(M["white"], 0.035, 2.3, (0, 0.5, 0), seg=6)
    # parasol canopy: low 8-sided cone + a white valance ring
    a.cyl(M["yellow"], 1.35, 0.5, (0, 0.5, 2.05), r2=0.04, seg=8)
    a.cyl(M["white"], 1.36, 0.12, (0, 0.5, 1.95), seg=8, caps=False)
    for x in (-0.65, 0.65):
        a.box(M["white"], (0.62, 1.4, 0.08), (x, 0.15, 0.3))  # bed
        a.box(M["white"], (0.62, 0.6, 0.08), (x, 0.98, 0.5), rot=R("X", math.radians(-40)))  # back rest
        a.box(M["blue"] if x < 0 else M["coral"], (0.5, 1.2, 0.03), (x, 0.15, 0.355))  # cushion
        for y in (-0.45, 0.75):
            a.box(M["white"], (0.6, 0.05, 0.28), (x, y, 0.14))
    a.box(M["coral"], (0.9, 1.6, 0.01), (0.0, -1.2, 0.01))  # towel on the sand
    return a.build(col)


def pier_section(M, col):
    """10 m of timber pier (along Y), deck top at 2.2 m, piles down to -3 m. Sections chain along -Y (seaward)."""
    a = K.Asset("SM_PierSection")
    a.box(M["wood"], (4.0, 10.0, 0.2), (0, 0, 2.1))
    for y in (-4.5, 0.5):
        for x in (-1.8, 1.8):
            a.cyl(M["wood_dark"], 0.16, 5.2, (x, y, -3.0), seg=6)
        a.box(M["wood_dark"], (3.8, 0.14, 0.2), (0, y, 1.7))
    for x in (-1.95, 1.95):
        a.box(M["white"], (0.08, 10.0, 0.08), (x, 0, 3.15))  # hand rail
        for y in (-4.5, -2.0, 0.5, 3.0):
            a.box(M["white"], (0.08, 0.08, 1.0), (x, y, 2.7))
    return a.build(col)


def lighthouse(M, col):
    """Headland lighthouse: tapered white tower with red bands, gallery, lit lantern. 17 m."""
    a = K.Asset("SM_Lighthouse")
    a.cyl(M["stone"], 3.4, 0.8, (0, 0, 0), r2=3.2, seg=12)
    # tower: 4 stacked frustums (white / red / white / red) from r 2.3 to 1.5
    zs = [0.8, 4.4, 7.4, 10.6, 13.4]
    rs = [2.3, 2.0, 1.8, 1.62, 1.5]
    for i in range(4):
        a.cyl(M["white"] if i % 2 == 0 else M["red"], rs[i], zs[i + 1] - zs[i], (0, 0, zs[i]), r2=rs[i + 1], seg=12)
    a.cyl(M["dark"], 2.1, 0.2, (0, 0, 13.4), seg=12)  # gallery floor
    a.cyl(M["dark"], 2.05, 0.06, (0, 0, 14.4), seg=12, caps=False)  # rail ring
    for i in range(8):
        ang = 2 * math.pi * i / 8
        a.box(M["dark"], (0.06, 0.06, 1.0), (2.0 * math.cos(ang), 2.0 * math.sin(ang), 13.9))
    a.cyl(M["beacon"], 1.05, 1.8, (0, 0, 13.6), seg=10)  # lantern
    a.cyl(M["red"], 1.25, 1.1, (0, 0, 15.4), r2=0.12, seg=10)  # cap
    a.box(M["dark"], (0.9, 0.08, 1.6), (0, -2.12, 1.6))  # door
    return a.build(col)


def build():
    M = materials()
    col = common.collection("COL_BeachProps")
    objs = [lifeguard_tower(M, col), beach_hut(M, col), beach_set(M, col), pier_section(M, col), lighthouse(M, col)]
    common.step(f"beach kit: built {len(objs)} assets")
    kb = K.export_glb(objs, common.path(*ENV, "beach.glb"))
    stats = {"kb": kb, "assets": {o.name: K.tris(o) for o in objs}}
    common.step(f"beach kit: exported {kb} KB, tris {stats['assets']}")
    K.layout_row(objs, gap=3.0, y=0.0)
    stats["preview"] = K.render_preview("beach_props", objs, height_hint=12)
    return stats


K.run("beach_kit", build)
