"""Microvan "Ranza Mini": a small one-box people carrier. Original design (genre traits only: short flat nose,
tall glasshouse, sliding side doors, small wheels, rear hatch); no real-brand shapes, lamps or badges.

Run:  .\blender\run.ps1 -Script car_van.py [-Headless]
Outputs: public/assets/models/cars/van.glb, van_lod1.glb, blender/source/van.blend,
         blender/previews/van_*.png, blender/logs/van.json
Uses car_lib unchanged; van-only details (bumpers, door seams, sliding-door rail, hatch seam, handles)
are added by wrapping car_lib's trim / aero builders.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import car_lib  # noqa: E402
from mathutils import Vector  # noqa: E402
import bmesh  # noqa: E402

L = 3.50
FRONT_OVERHANG = 0.56
WHEELBASE = 2.06

SPEC = dict(
    name="van",
    L=L,
    track=1.26,
    axle_f=-L / 2 + FRONT_OVERHANG,
    axle_r=-L / 2 + FRONT_OVERHANG + WHEELBASE,
    tyre_r=0.28, tyre_w=0.155, rim_r=0.17,
    arch_gap=0.04,
    paint=(0.62, 0.64, 0.66),            # light silver-grey, plain non-metallic-ish utility paint
    paint_metal=0.25,
    paint_rough=0.38,
    paint_coat=0.6,
    rim=(0.55, 0.56, 0.57),
    rimdark=(0.20, 0.20, 0.21),
    caliper=(0.08, 0.08, 0.08),
    seat=(0.07, 0.07, 0.075),
    tumble=0.975,                         # near-vertical sides: a box
    b_pillar=(0.315, 0.335),
    keys=dict(
        # u: 0 = nose .. 1 = tail
        zb=[(0, 0.30), (0.03, 0.23), (0.07, 0.20), (0.93, 0.20), (0.975, 0.25), (1, 0.32)],
        zt=[(0, 0.90), (0.025, 0.97), (0.055, 1.02), (0.09, 1.25), (0.13, 1.50), (0.165, 1.66), (0.20, 1.71),
            (0.55, 1.73), (0.93, 1.72), (0.965, 1.68), (0.99, 1.38), (1, 1.10)],
        hw=[(0, 0.64), (0.02, 0.69), (0.06, 0.715), (0.5, 0.725), (0.95, 0.72), (0.99, 0.70), (1, 0.66)],
        zs=[(0, 0.62), (0.5, 0.64), (1, 0.64)],
        belt=[(0, 0.93), (0.06, 0.99), (0.3, 1.01), (1, 1.03)],
        wr=[(0, 0.60), (0.15, 0.665), (0.85, 0.67), (1, 0.64)],
    ),
    cabin=(0.015, 0.08, 0.99, 1.0),
    side_window=(0.07, 0.165, 0.955, 0.95),
    windshield=(0.045, 0.165),
    rear_window=(0.968, 0.996),
    lights=dict(
        # front face (a = x, b = z): squarish lamps high on the corners, amber indicators tucked under them
        head=(0.40, 0.62, 0.66, 0.66, 0.78, 0.78, 0.08),
        ind_f=(0.46, 0.62, 0.58, 0.58, 0.63, 0.63, 0.15),
        # back: tall slim lamp stacks on the corners, high brake bar above the hatch handle
        tail=(0.53, 0.65, 0.66, 0.66, 0.96, 0.96, 0.12),
        brake=(-0.26, 0.26, 1.03, 1.03, 1.055, 1.055, 0.05),
        ind_r=(0.53, 0.65, 0.57, 0.57, 0.64, 0.64, 0.1),
        reverse=(0.40, 0.50, 0.58, 0.58, 0.64, 0.64, 0.2),
    ),
    # slim slot grille between the lamps + a lower intake in the bumper area
    grille=[(-0.37, 0.37, 0.665, 0.665, 0.775, 0.775, 0.04), (-0.42, 0.42, 0.41, 0.41, 0.47, 0.47, 0.04)],
    diffuser=[(-0.30, 0.30, 0.45, 0.45, 0.50, 0.50, 0.3)],   # rear: number-plate recess
    exhaust_x=(0.42,),
    exhaust_z=0.24,
    mirror=(0.80, -1.44, 1.10),
    interior=dict(seat_x=0.32, seat_y=-0.80, seat_z=0.62, dash_y=-1.40, dash_z=1.02,
                  wheel=(0.32, -1.16, 1.12)),
)

_orig_trim = car_lib.build_lights_and_trim
_orig_aero = car_lib.build_aero


def _trim(spec, M, body, col, hood=None):
    out = _orig_trim(spec, M, body, col, hood)
    y = lambda v: -L / 2 + v * L  # noqa: E731  station -> Blender Y
    seam = 0.012
    far = spec.get("_lod", 0) > 0  # LOD1 (remote cars): seams in fewer, longer pieces (brief: LOD1 ~10-15k tris)
    pieces = 3 if far else 10

    def vline(yy, z0, z1, n=pieces):  # vertical seam in short pieces so it follows the body's curvature
        return [(yy, yy + seam, z0 + (z1 - z0) * i / n, z0 + (z1 - z0) * i / n,
                 z0 + (z1 - z0) * (i + 1) / n + 0.002, z0 + (z1 - z0) * (i + 1) / n + 0.002, 0.0) for i in range(n)]

    side_parts = [
        # sliding door: bottom edge
        (y(0.345), y(0.64), 0.30, 0.30, 0.30 + seam, 0.30 + seam, 0.0),
        # sliding-door rail: a dark groove running back from the door along the window line
        (y(0.64), y(0.93), 0.965, 0.965, 0.985, 0.985, 0.05),
    ]
    # front door rear edge, sliding door front + rear edges (front door's front edge hides behind the arch)
    for yy in (y(0.305), y(0.345), y(0.64)):
        side_parts += vline(yy, 0.30, 1.00)
    handles = [
        (y(0.27), y(0.30), 0.86, 0.86, 0.885, 0.885, 0.4),     # front door handle
        (y(0.36), y(0.39), 0.86, 0.86, 0.885, 0.885, 0.4),     # sliding door handle
    ]
    for sx in (1, -1):
        out.append(car_lib.patch(f"DoorSeams{'L' if sx > 0 else 'R'}", spec, body, side_parts, M["trim"], col, sx,
                                 axis="X", offset=0.002))
        out.append(car_lib.patch(f"Handles{'L' if sx > 0 else 'R'}", spec, body, handles, M["trim"], col, sx,
                                 axis="X", offset=0.006))
    # rear hatch: seam around the lower hatch + a handle bar
    back = [(-0.50, 0.50, 0.40, 0.40, 0.40 + seam, 0.40 + seam, 0.0),
            (-0.12, 0.12, 0.82, 0.82, 0.85, 0.85, 0.4)]
    for xx in (-0.50, 0.50 - seam):  # hatch sides, in pieces (the back is gently domed)
        dz = 0.7 / pieces
        back += [(xx, xx + seam, z, z, z + dz + 0.002, z + dz + 0.002, 0.0) for z in [0.40 + dz * i for i in range(pieces)]]
    out.append(car_lib.patch("HatchSeam", spec, body, back, M["trim"], col, 1, offset=0.002))
    return out


def _aero(spec, M, col):
    out = _orig_aero(spec, M, col)
    bm = bmesh.new()
    # wrap-around black bumpers front and back, rubbing strips along the sides
    car_lib.box(bm, Vector((0, -L / 2 - 0.035, 0.33)), (1.40, 0.11, 0.16), 0, bevel=0.03)
    car_lib.box(bm, Vector((0, L / 2 + 0.035, 0.33)), (1.40, 0.11, 0.16), 0, bevel=0.03)
    for sx in (1, -1):
        car_lib.box(bm, Vector((sx * 0.735, 0.15, 0.50)), (0.02, 1.10, 0.05), 0, bevel=0.008)
        # roof gutters (drip rails)
        car_lib.box(bm, Vector((sx * 0.655, 0.25, 1.705)), (0.018, 2.65, 0.02), 0, bevel=0.005)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    out.append(car_lib.obj_from_bm("Bumpers", bm, [M["trim"]], col))
    return out


_orig_interior = car_lib.build_interior


def _interior(spec, M, col):
    objs = _orig_interior(spec, M, col)
    interior = objs[0]
    # the shared dashboard is sized for wider cars: keep it inside this narrow cab
    for v in interior.data.vertices:
        v.co.x = max(-0.66, min(0.66, v.co.x))
    # second-row bench seat behind the sliding door
    bm = bmesh.new()
    car_lib.box(bm, Vector((0, 0.15, 0.58)), (1.20, 0.50, 0.12), 0, bevel=0.03)
    car_lib.box(bm, Vector((0, 0.42, 0.92)), (1.20, 0.12, 0.62), 0, bevel=0.03)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    objs.append(car_lib.obj_from_bm("RearBench", bm, [M["seat"]], col))
    return objs


car_lib.build_interior = _interior
car_lib.build_lights_and_trim = _trim
car_lib.build_aero = _aero
car_lib.run(SPEC)
