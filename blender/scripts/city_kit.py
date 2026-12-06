"""City street-props kit for Apex Drive 3D (Meridian City) -> public/assets/models/env/city_props.glb

Run visibly:  .\\blender\\run.ps1 -Script city_kit.py
Original, generic designs (no brands, no real-world logos). Each asset = one object, origin on the ground,
front facing -Y (three.js +Z after export) = the side that faces the road / the driving direction.

Budget: flat materials only (the game merges them into <= 2 vertex-coloured draws per asset); emissive parts
are separate draws, so each asset has at most one lit material. Materials named MAT_Lamp* are night-boosted by
the game (street lamps, ad panels, kiosk signs, billboards, vehicle head/tail lights).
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
        steel=mat("MAT_Steel", (0.62, 0.64, 0.66), rough=0.4, metal=0.85),
        steel_dark=mat("MAT_SteelDark", (0.16, 0.17, 0.18), rough=0.45, metal=0.7),
        pole=mat("MAT_PoleGreen", (0.09, 0.16, 0.13), rough=0.5, metal=0.6),
        concrete=mat("MAT_Concrete", (0.58, 0.58, 0.56), rough=0.85),
        concrete_dark=mat("MAT_ConcreteDark", (0.36, 0.36, 0.35), rough=0.9),
        black=mat("MAT_Black", (0.03, 0.03, 0.03), rough=0.6),
        rubber=mat("MAT_Rubber", (0.035, 0.035, 0.04), rough=0.8),
        wood=mat("MAT_Wood", (0.42, 0.27, 0.15), rough=0.8),
        red=mat("MAT_Red", (0.62, 0.05, 0.04), rough=0.5),
        yellow=mat("MAT_Yellow", (0.85, 0.62, 0.05), rough=0.5),
        blue=mat("MAT_MailBlue", (0.05, 0.16, 0.42), rough=0.5),
        green=mat("MAT_BinGreen", (0.1, 0.22, 0.14), rough=0.6),
        white=mat("MAT_White", (0.85, 0.85, 0.83), rough=0.5),
        glass=mat("MAT_GlassDark", (0.05, 0.08, 0.1), rough=0.08, metal=0.6),
        shrub=mat("MAT_Shrub", (0.12, 0.24, 0.08), rough=0.9),
        awning=mat("MAT_Awning", (0.55, 0.1, 0.08), rough=0.7),
        # matte variants for street props (one merged draw per asset instead of matte + metal)
        steel_m=mat("MAT_SteelMatte", (0.5, 0.52, 0.54), rough=0.55),
        steel_dark_m=mat("MAT_SteelDarkMatte", (0.14, 0.15, 0.16), rough=0.6),
        pole_m=mat("MAT_PoleGreenMatte", (0.08, 0.15, 0.12), rough=0.6),
        glass_m=mat("MAT_GlassMatte", (0.06, 0.09, 0.11), rough=0.15),
        # paint: white base, the game tints each traffic car per instance
        paint=mat("MAT_Paint", (0.9, 0.9, 0.9), rough=0.35, metal=0.5),
        taxi=mat("MAT_TaxiYellow", (0.95, 0.68, 0.05), rough=0.35, metal=0.5),
        bus=mat("MAT_BusBlue", (0.12, 0.3, 0.55), rough=0.4, metal=0.5),
        # lit (one emissive material per asset at most)
        lamp=mat("MAT_Lamp", (1.0, 0.92, 0.78), rough=0.3, emission=(1.0, 0.86, 0.62), strength=1.0),
        go=mat("MAT_SignalGo", (0.05, 0.5, 0.25), rough=0.2, emission=(0.1, 1.0, 0.45), strength=1.0),
        stop=mat("MAT_SignalStop", (0.6, 0.04, 0.03), rough=0.2, emission=(1.0, 0.08, 0.04), strength=1.0),
        ad=mat("MAT_LampAd", (0.75, 0.82, 0.9), rough=0.3, emission=(0.62, 0.75, 0.95), strength=1.0),
        sign=mat("MAT_LampSign", (0.95, 0.75, 0.4), rough=0.3, emission=(1.0, 0.7, 0.3), strength=1.0),
        board=mat("MAT_LampBoard", (0.85, 0.5, 0.75), rough=0.3, emission=(0.95, 0.45, 0.8), strength=1.0),
        carlights=mat("MAT_LampCar", (0.9, 0.9, 0.85), rough=0.2, emission=(1.0, 0.95, 0.85), strength=1.0),
    )


def traffic_light(M, col, name, lens):
    """Corner pole facing the approaching traffic (-Y) with a mast arm reaching over the lanes (towards -X:
    placed on the right-hand corner, the road is to the pole's -X). Lit lens: green (Go) or red (Stop).
    Lean: box lenses, one head on the arm + a small one on the pole (~150 tris)."""
    a = K.Asset(name)
    a.cyl(M["pole_m"], 0.1, 5.6, (0, 0, 0), r2=0.08, seg=8)
    a.box(M["pole_m"], (5.2, 0.09, 0.09), (-2.6, 0, 5.5))
    for (x, z, s) in ((-4.2, 5.0, 1.0), (0.0, 2.75, 0.8)):
        a.box(M["black"], (0.36 * s, 0.26, 1.0 * s), (x, -0.18, z))
        for k, zz in enumerate((z + 0.31 * s, z, z - 0.31 * s)):
            lit = (lens == "stop" and k == 0) or (lens == "go" and k == 2)
            m = M[lens] if lit else M["steel_dark_m"]
            a.box(m, (0.2 * s, 0.03, 0.2 * s), (x, -0.32, zz))
    return a.build(col)


def build_props(M, col):
    objs = [traffic_light(M, col, "SM_TrafficLight_Go", "go"), traffic_light(M, col, "SM_TrafficLight_Stop", "stop")]

    a = K.Asset("SM_BusShelter")  # 4.2 x 1.6 m, open to the road (-Y), lit ad panel at one end
    for x in (-2.0, 2.0):
        for y in (-0.7, 0.7):
            a.box(M["steel_dark_m"], (0.08, 0.08, 2.5), (x, y, 1.25))
    a.box(M["steel_dark_m"], (4.4, 1.8, 0.12), (0, 0, 2.56))
    a.box(M["glass_m"], (4.0, 0.04, 2.0), (0, 0.7, 1.25))
    a.box(M["ad"], (0.06, 1.3, 1.7), (2.0, 0.0, 1.25))
    a.box(M["steel_m"], (2.6, 0.42, 0.06), (-0.4, 0.4, 0.48))
    for x in (-1.5, 0.7):
        a.box(M["steel_dark_m"], (0.06, 0.38, 0.45), (x, 0.4, 0.23))
    objs.append(a.build(col))

    a = K.Asset("SM_Bench")  # 1.8 m, seat faces the road
    for z, y in ((0.44, -0.12), (0.44, 0.0), (0.44, 0.12)):
        a.box(M["wood"], (1.8, 0.1, 0.04), (0, y, z))
    for z in (0.62, 0.76):
        a.box(M["wood"], (1.8, 0.04, 0.1), (0, 0.2, z))
    for x in (-0.75, 0.75):
        a.box(M["steel_dark_m"], (0.06, 0.42, 0.42), (x, 0.02, 0.21))
        a.box(M["steel_dark_m"], (0.06, 0.05, 0.5), (x, 0.22, 0.6))
    objs.append(a.build(col))

    a = K.Asset("SM_Bin")
    a.cyl(M["green"], 0.27, 0.9, (0, 0, 0), r2=0.3, seg=12)
    a.cyl(M["steel_dark_m"], 0.32, 0.06, (0, 0, 0.9), seg=12)
    objs.append(a.build(col))

    a = K.Asset("SM_Hydrant")
    a.cyl(M["red"], 0.14, 0.62, (0, 0, 0), seg=10)
    a.cyl(M["red"], 0.17, 0.1, (0, 0, 0.0), seg=10)
    a.ico(M["red"], 0.15, (0, 0, 0.64), scale=(1, 1, 0.8), sub=1, smooth=True)
    a.cyl(M["red"], 0.06, 0.38, (-0.19, 0, 0.42), seg=8, rot=R("Y", math.radians(90)))
    a.cyl(M["steel_m"], 0.065, 0.1, (0, -0.2, 0.42), seg=8, rot=R("X", math.radians(90)))
    objs.append(a.build(col))

    a = K.Asset("SM_Bollard")
    a.cyl(M["steel_dark_m"], 0.1, 0.95, (0, 0, 0), seg=10)
    a.cyl(M["white"], 0.102, 0.07, (0, 0, 0.78), seg=10)
    objs.append(a.build(col))

    a = K.Asset("SM_ParkingMeter")
    a.cyl(M["steel_dark_m"], 0.04, 1.1, (0, 0, 0), seg=8)
    a.box(M["steel_m"], (0.2, 0.16, 0.34), (0, 0, 1.25))
    a.box(M["glass_m"], (0.14, 0.02, 0.1), (0, -0.09, 1.32))
    objs.append(a.build(col))

    a = K.Asset("SM_Mailbox")
    a.box(M["blue"], (0.5, 0.45, 0.9), (0, 0, 0.55))
    a.prism(M["blue"], [(-0.225, 0), (0.225, 0), (0.225, 0.12), (0, 0.2), (-0.225, 0.12)], 0.5, loc=(0, 0, 1.0))
    a.box(M["black"], (0.3, 0.02, 0.05), (0, -0.23, 0.82))
    for x in (-0.2, 0.2):
        a.box(M["steel_dark_m"], (0.06, 0.4, 0.1), (x, 0, 0.05))
    objs.append(a.build(col))

    a = K.Asset("SM_Kiosk")  # newsstand: closed box, awning to the road, lit sign band
    a.box(M["green"], (2.4, 1.6, 2.4), (0, 0, 1.2))
    a.box(M["glass_m"], (1.8, 0.04, 1.0), (0, -0.81, 1.35))
    a.box(M["wood"], (2.0, 0.5, 0.06), (0, -1.0, 0.95))
    a.prism(M["awning"], [(-0.8, 2.45), (-1.45, 2.05), (-1.45, 1.95), (-0.8, 2.35)], 2.6)
    a.box(M["sign"], (2.2, 0.04, 0.32), (0, -0.81, 2.6))
    a.box(M["steel_dark_m"], (2.5, 1.7, 0.1), (0, 0, 2.85))
    objs.append(a.build(col))

    a = K.Asset("SM_Planter")  # concrete box with clipped shrubs
    a.box(M["concrete"], (1.4, 1.4, 0.55), (0, 0, 0.275))
    for i, (x, y) in enumerate(((-0.3, -0.25), (0.3, 0.2), (0.25, -0.3), (-0.25, 0.3))):
        a.ico(M["shrub"], 0.42, (x, y, 0.72), scale=(1, 1, 0.85), sub=1, jitter=0.12, seed=i)
    objs.append(a.build(col))

    a = K.Asset("SM_Billboard")  # rooftop: 9 x 3.4 m lit panel on a steel frame, faces -Y
    for x in (-3.4, 0, 3.4):
        a.box(M["steel_dark_m"], (0.18, 0.18, 3.2), (x, 0.4, 1.6))
        a.box(M["steel_dark_m"], (0.12, 1.2, 0.12), (x, 0.0, 0.2), rot=R("X", math.radians(-35)))
    a.box(M["steel_dark_m"], (9.4, 0.3, 3.8), (0, 0.2, 4.6))
    a.box(M["board"], (9.0, 0.04, 3.4), (0, 0.03, 4.6))
    a.box(M["steel_m"], (9.6, 0.6, 0.08), (0, -0.2, 2.62))  # catwalk
    objs.append(a.build(col))
    return objs


def car_body(a, M, paint, length, width, h_body, h_roof, cabin, nose, clear=0.22, wheel_r=0.32, track_in=0.12):
    """Low-poly car along Y (front = -Y). cabin = (start, end) of the glasshouse from the front, in metres."""
    L, W = length, width
    y0 = -L / 2
    # lower body: side profile extruded across X
    prof = [(y0, clear), (y0, clear + h_body * 0.55), (y0 + nose, clear + h_body), (L / 2 - 0.15, clear + h_body),
            (L / 2, clear + h_body * 0.75), (L / 2, clear)]
    a.prism(paint, prof, W)  # prism extrudes a (y, z) profile along X
    # glasshouse
    c0, c1 = y0 + cabin[0], y0 + cabin[1]
    top = clear + h_body
    g = [(c0, top), (c0 + 0.55, top + h_roof), (c1 - 0.35, top + h_roof), (c1, top)]
    a.prism(M["glass"], g, W * 0.86)
    a.prism(paint, [(c0 + 0.6, top + h_roof - 0.02), (c1 - 0.38, top + h_roof - 0.02), (c1 - 0.38, top + h_roof + 0.05),
                    (c0 + 0.6, top + h_roof + 0.05)], W * 0.88)
    # wheels
    for yy in (y0 + 0.75 + wheel_r * 0.6, L / 2 - 0.65 - wheel_r * 0.5):
        for x in (-W / 2 + track_in, W / 2 - track_in):
            a.cyl(M["rubber"], wheel_r, 0.22, (x - 0.11 if x < 0 else x + 0.11, yy, wheel_r), seg=10,
                  rot=R("Y", math.radians(90 if x < 0 else -90)))
    # lights: headlights (front, -Y) and tail lights (+Y) share one lit material; tails get a red cover
    for x in (-W / 2 + 0.28, W / 2 - 0.28):
        a.box(M["carlights"], (0.34, 0.04, 0.13), (x, y0 - 0.005, clear + h_body * 0.62))
        a.box(M["carlights"], (0.3, 0.04, 0.12), (x, L / 2 + 0.005, clear + h_body * 0.7))
        a.box(M["red"], (0.32, 0.03, 0.14), (x, L / 2 + 0.03, clear + h_body * 0.7))
    a.box(M["black"], (W * 0.5, 0.05, 0.16), (0, y0 - 0.01, clear + h_body * 0.35))  # grille


def build_traffic(M, col):
    objs = []
    for name, paint, dims in (
        ("SM_Traffic_Sedan", M["paint"], (4.6, 1.8, 0.62, 0.5, (1.5, 3.65), 1.1)),
        ("SM_Traffic_Hatch", M["paint"], (3.9, 1.72, 0.64, 0.54, (1.3, 3.75), 0.85)),
        ("SM_Traffic_Taxi", M["taxi"], (4.6, 1.8, 0.62, 0.5, (1.5, 3.65), 1.1)),
    ):
        a = K.Asset(name)
        L, W, hb, hr, cab, nose = dims
        car_body(a, M, paint, L, W, hb, hr, cab, nose)
        if name == "SM_Traffic_Taxi":
            a.box(M["white"], (0.6, 0.22, 0.18), (0, -0.1, 0.22 + hb + hr + 0.13))
        objs.append(a.build(col))

    a = K.Asset("SM_Traffic_Van")  # tall box van
    L, W = 5.2, 1.95
    a.box(M["paint"], (W, L - 1.3, 2.0), (0, 0.65, 0.25 + 1.0))
    a.prism(M["paint"], [(-L / 2, 0.25), (-L / 2, 1.0), (-L / 2 + 0.3, 1.15), (-L / 2 + 1.3, 1.15), (-L / 2 + 1.3, 0.25)], W)
    a.prism(M["glass"], [(-L / 2 + 0.35, 1.15), (-L / 2 + 1.1, 2.05), (-L / 2 + 1.3, 2.05), (-L / 2 + 1.3, 1.15)], W * 0.9)
    a.box(M["paint"], (W, 0.25, 0.9), (0, -L / 2 + 1.42, 1.8))
    for yy in (-L / 2 + 0.85, L / 2 - 0.85):
        for x in (-W / 2 + 0.12, W / 2 - 0.12):
            a.cyl(M["rubber"], 0.36, 0.24, (x - 0.12 if x < 0 else x + 0.12, yy, 0.36), seg=10,
                  rot=R("Y", math.radians(90 if x < 0 else -90)))
    for x in (-W / 2 + 0.3, W / 2 - 0.3):
        a.box(M["carlights"], (0.3, 0.04, 0.14), (x, -L / 2 - 0.005, 0.72))
        a.box(M["carlights"], (0.2, 0.04, 0.3), (x, L / 2 + 0.005, 0.8))
        a.box(M["red"], (0.22, 0.03, 0.32), (x, L / 2 + 0.03, 0.8))
    objs.append(a.build(col))

    a = K.Asset("SM_Traffic_Bus")  # 11 m city bus
    L, W = 11.0, 2.5
    a.box(M["bus"], (W, L, 2.6), (0, 0, 0.3 + 1.3))
    a.box(M["glass"], (W + 0.02, L - 1.6, 1.0), (0, 0.4, 2.05))
    a.box(M["glass"], (W - 0.3, 0.04, 1.4), (0, -L / 2 - 0.01, 1.9))
    a.box(M["white"], (W + 0.02, L, 0.12), (0, 0, 1.45))
    a.box(M["steel"], (W - 0.4, L * 0.5, 0.25), (0, 0.6, 3.02))
    for yy in (-L / 2 + 2.2, L / 2 - 2.6):
        for x in (-W / 2 + 0.15, W / 2 - 0.15):
            a.cyl(M["rubber"], 0.5, 0.3, (x - 0.15 if x < 0 else x + 0.15, yy, 0.5), seg=12,
                  rot=R("Y", math.radians(90 if x < 0 else -90)))
    for x in (-W / 2 + 0.35, W / 2 - 0.35):
        a.box(M["carlights"], (0.36, 0.04, 0.16), (x, -L / 2 - 0.01, 0.75))
        a.box(M["carlights"], (0.26, 0.04, 0.36), (x, L / 2 + 0.01, 0.9))
        a.box(M["red"], (0.28, 0.03, 0.38), (x, L / 2 + 0.04, 0.9))
    objs.append(a.build(col))
    return objs


def build():
    M = materials()
    col = common.collection("COL_CityProps")
    props = build_props(M, col)
    cars = build_traffic(M, col)
    objs = props + cars
    common.step(f"city kit: built {len(objs)} assets")
    kb = K.export_glb(objs, common.path(*ENV, "city_props.glb"))
    stats = {"kb": kb, "assets": {o.name: K.tris(o) for o in objs}}
    common.step(f"city kit: exported {kb} KB")
    K.layout_row(props, gap=1.5, y=0.0)
    K.layout_row(cars, gap=2.0, y=14.0)
    for o in cars:
        o.hide_render = True
    stats["preview_props"] = K.render_preview("city_props", props, height_hint=6)
    for o in cars:
        o.hide_render = False
    for o in props:
        o.hide_render = True
    stats["preview_traffic"] = K.render_preview("city_traffic", cars, height_hint=3)
    for o in props:
        o.hide_render = False
    return stats


K.run("city_kit", build)
