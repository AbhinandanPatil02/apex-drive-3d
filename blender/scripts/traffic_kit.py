"""Detailed city traffic cars for Apex Drive 3D -> public/assets/models/env/traffic.glb (Medium / High quality;
Low keeps the lean versions in city_props.glb).

Run visibly:  .\\blender\\run.ps1 -Script traffic_kit.py
Original, generic designs (no brands, no logos). Contract with src/game/Traffic.ts (same as city_props.glb):
  objects SM_Traffic_Sedan / _Hatch / _Taxi / _Van / _Bus; origin = centre of the footprint on the ground;
  front = Blender -Y (three.js +Z); dimensions sedan/taxi 4.6 x 1.8, hatch 3.9 x 1.72, van 5.2 x 1.95,
  bus 11 x 2.5 (the colliders match).
  MAT_Paint is white and tinted per instance; the taxi uses MAT_TaxiYellow and the bus MAT_BusBlue (not tinted).
  ONE emissive material, MAT_LampCar, for head and tail lights (the game colours it by position: front white,
  rear red). Tail-light covers are MAT_Red. Every other material is a flat colour (baked to vertex colours).
Bodies: side profile with real wheel-arch cut-outs, extruded across the car and bevelled (rounded shoulders);
glasshouse with tumblehome, dark pillars and frames; tyre + rim + hub wheels; mirrors, grille, bumpers, plates,
door seams and handles. ~650-950 tris per car, bus ~1.2k.
"""
import math
import os
import sys

import bmesh
from mathutils import Matrix

sys.path.insert(0, os.path.dirname(__file__))

import common  # noqa: E402
import kit_lib as K  # noqa: E402
from kit_lib import R, T, mat  # noqa: E402

ENV = ("public", "assets", "models", "env")


def materials():
    return dict(
        paint=mat("MAT_Paint", (0.9, 0.9, 0.9), rough=0.32, metal=0.5),
        taxi=mat("MAT_TaxiYellow", (0.95, 0.68, 0.05), rough=0.32, metal=0.5),
        bus=mat("MAT_BusBlue", (0.12, 0.3, 0.55), rough=0.38, metal=0.5),
        glass=mat("MAT_GlassDark", (0.04, 0.06, 0.08), rough=0.06, metal=0.6),
        black=mat("MAT_Black", (0.025, 0.025, 0.028), rough=0.55),
        trim=mat("MAT_TrimDark", (0.07, 0.075, 0.08), rough=0.6),
        rubber=mat("MAT_Rubber", (0.03, 0.03, 0.032), rough=0.85),
        rim=mat("MAT_Rim", (0.62, 0.63, 0.65), rough=0.3, metal=0.85),
        chrome=mat("MAT_Chrome", (0.75, 0.76, 0.78), rough=0.2, metal=0.9),
        plate=mat("MAT_Plate", (0.92, 0.92, 0.88), rough=0.5),
        white=mat("MAT_White", (0.88, 0.88, 0.86), rough=0.45),
        amber=mat("MAT_Amber", (0.95, 0.45, 0.05), rough=0.3),
        red=mat("MAT_Red", (0.62, 0.05, 0.04), rough=0.35),
        orange=mat("MAT_SignOrange", (1.0, 0.55, 0.1), rough=0.4),
        carlights=mat("MAT_LampCar", (0.9, 0.9, 0.85), rough=0.2, emission=(1.0, 0.95, 0.85), strength=1.0),
    )


# ---------------------------------------------------------------- mesh helpers
def _prism_bm(profile, length, x=0.0):
    """bmesh prism: closed (y, z) profile extruded along X, centred on x."""
    bm = bmesh.new()
    a = [bm.verts.new((x - length / 2, y, z)) for y, z in profile]
    b = [bm.verts.new((x + length / 2, y, z)) for y, z in profile]
    n = len(profile)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((a[i], a[j], b[j], b[i]))
    ca = bm.faces.new(list(reversed(a)))
    cb = bm.faces.new(b)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm, ca, cb


def _tumble(bm, zb, zt, k):
    """Narrow the shape towards the top (car glasshouse): x *= lerp(1, k, (z - zb) / (zt - zb))."""
    for v in bm.verts:
        t = min(1.0, max(0.0, (v.co.z - zb) / max(1e-6, zt - zb)))
        v.co.x *= 1.0 + (k - 1.0) * t


def shell(a, m, profile, width, bevel=0.06, segs=1, tumble=None, smooth=True):
    """Body panel: side profile extruded across the car, outline edges bevelled (rounded shoulders)."""
    bm, ca, cb = _prism_bm(profile, width)
    if bevel > 0:
        edges = list({e for f in (ca, cb) for e in f.edges})
        bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=segs, profile=0.5, affect='EDGES', clamp_overlap=True)
    if tumble:
        _tumble(bm, *tumble)
    a._merge(bm, m, smooth)


def side_piece(a, m, profile, x, thick=0.03, tumble=None):
    """Thin piece in a side plane (pillars, frames, seams): (y, z) profile extruded `thick` at lateral x."""
    bm, _, _ = _prism_bm(profile, thick, x)
    if tumble:
        _tumble(bm, *tumble)
    a._merge(bm, m, False)


def arch_profile(L, clear, wheels, ra, wr, top):
    """Lower-body side profile: bottom edge with an arch over each wheel, then `top` points (rear -> front)."""
    pts = [(-L / 2, clear)]
    s0 = math.asin(max(-1.0, min(1.0, (clear - wr) / ra)))
    for wy in sorted(wheels):
        n = 6
        for k in range(n + 1):
            th = (math.pi - s0) - (math.pi - 2 * s0) * k / n
            pts.append((wy + ra * math.cos(th), wr + ra * math.sin(th)))
    pts.append((L / 2, clear))
    pts += top
    return pts


def wheel(a, M, x, y, r, w, outward, seg=10, hub=True):
    """Tyre + rim + hub centred at lateral x; `outward` = +1 on the +X side, -1 on the -X side."""
    rot = R("Y", math.radians(-90 if outward > 0 else 90))  # cylinder axis +Z -> pointing inward
    x_out = x + outward * w / 2  # outer face; cylinders grow inward from their base
    a.cyl(M["rubber"], r, w, (x_out, y, r), seg=seg, rot=rot)
    a.cyl(M["rim"], r * 0.64, w * 0.5, (x_out + outward * 0.012, y, r), seg=seg, rot=rot)
    if hub:
        a.cyl(M["trim"], r * 0.2, 0.05, (x_out + outward * 0.03, y, r), seg=6, rot=rot)


def lights_front(a, M, W, y, z, w=0.36, h=0.12, inset=0.3):
    for s in (-1, 1):
        a.box(M["carlights"], (w, 0.05, h), (s * (W / 2 - inset), y - 0.012, z))
        a.box(M["amber"], (0.1, 0.04, h * 0.7), (s * (W / 2 - inset * 0.45), y + 0.0, z))


def lights_rear(a, M, W, y, z, w=0.34, h=0.13, inset=0.3):
    for s in (-1, 1):
        a.box(M["carlights"], (w, 0.04, h), (s * (W / 2 - inset), y + 0.008, z))
        a.box(M["red"], (w + 0.02, 0.025, h + 0.02), (s * (W / 2 - inset), y + 0.03, z))


def plate(a, M, y, z, front):
    a.box(M["plate"], (0.52, 0.02, 0.12), (0, y + (-0.012 if front else 0.012), z))


def mirrors(a, M, paint, W, y, z):
    for s in (-1, 1):
        a.box(M["trim"], (0.06, 0.05, 0.05), (s * (W / 2 + 0.03), y, z - 0.04))
        a.box(paint, (0.16, 0.08, 0.11), (s * (W / 2 + 0.11), y + 0.01, z), smooth=False)


# ---------------------------------------------------------------- cars
def passenger_car(name, M, paint, L, W, hatch=False, taxi=False):
    a = K.Asset(name)
    clear, wr = 0.2, 0.33
    belt = 0.98 if not hatch else 1.0
    roof = 1.46 if not hatch else 1.5
    wf, wb = -L / 2 + 0.92, L / 2 - (0.82 if not hatch else 0.68)
    ra = wr + 0.07
    y0, y1 = -L / 2, L / 2
    # glasshouse extents (windshield base -> rear glass base)
    c0 = y0 + (1.45 if not hatch else 1.25)
    c1 = y1 - (1.0 if not hatch else 0.12)
    # lower body (rear -> front along the top after the arched bottom)
    if hatch:
        top = [(y1, clear + 0.12), (y1, belt - 0.05), (y1 - 0.06, belt + 0.02), (c0 + 0.2, belt + 0.02),
               (c0, belt), (y0 + 0.35, belt - 0.12), (y0 + 0.06, belt - 0.27), (y0, belt - 0.4), (y0, clear + 0.1)]
    else:
        top = [(y1, clear + 0.14), (y1, belt - 0.08), (y1 - 0.08, belt + 0.03), (c1 + 0.1, belt + 0.04),
               (c1, belt + 0.02), (c0 + 0.2, belt + 0.02), (c0, belt), (y0 + 0.4, belt - 0.1),
               (y0 + 0.07, belt - 0.26), (y0, belt - 0.4), (y0, clear + 0.1)]
    # arch_profile walks the bottom front -> rear; `top` returns rear -> front
    shell(a, paint, arch_profile(L, clear, (wf, wb), ra, wr, top), W, bevel=0.07)
    # wheel wells (dark), floor pan
    for wy in (wf, wb):
        a.box(M["black"], (W - 0.3, ra * 2 - 0.04, ra + 0.04), (0, wy, wr + ra / 2 - 0.02))
    a.box(M["black"], (W - 0.25, L - 0.5, 0.06), (0, 0, clear + 0.03))
    # glasshouse: glass shell narrowing towards the roof, painted roof panel, dark pillars and frames
    zt = roof
    tumble = (belt, zt, 0.8)
    ws = 0.62 if not hatch else 0.55  # windshield run
    rs = 0.48 if not hatch else 0.12  # rear glass run
    g = [(c0, belt), (c1, belt), (c1 - rs, zt), (c0 + ws, zt)]
    shell(a, M["glass"], g, W * 0.9, bevel=0.035, segs=1, tumble=tumble)
    rf = [(c0 + ws + 0.02, zt - 0.03), (c1 - rs - 0.02, zt - 0.03), (c1 - rs - 0.06, zt + 0.035), (c0 + ws + 0.06, zt + 0.035)]
    shell(a, paint, rf, W * 0.92 * 0.8, bevel=0.025, segs=1)
    gx = W * 0.9 / 2
    bp = c0 + ws + (c1 - rs - c0 - ws) * (0.5 if not hatch else 0.55)
    for s in (-1, 1):
        x = s * (gx + 0.006)
        side_piece(a, M["black"], [(c0, belt), (c0 + 0.1, belt), (c0 + ws + 0.06, zt), (c0 + ws - 0.03, zt)], x, tumble=tumble)  # A
        side_piece(a, M["black"], [(bp - 0.05, belt), (bp + 0.05, belt), (bp + 0.04, zt), (bp - 0.04, zt)], x, tumble=tumble)  # B
        side_piece(a, M["black"], [(c1 - 0.22, belt), (c1, belt), (c1 - rs + 0.02, zt), (c1 - rs - 0.14, zt)], x, tumble=tumble)  # C
        side_piece(a, M["black"], [(c0, belt - 0.03), (c1, belt - 0.03), (c1, belt + 0.03), (c0, belt + 0.03)], x, tumble=tumble)  # sill frame
        side_piece(a, M["black"], [(c0 + ws, zt - 0.05), (c1 - rs, zt - 0.05), (c1 - rs, zt), (c0 + ws, zt)], x, tumble=tumble)  # top frame
        # door seams and handles on the lower body
        xb = s * (W / 2 + 0.004)
        for yy in (c0 + 0.05, bp, (c1 - 0.05) if not hatch else None):
            if yy is None:
                continue
            side_piece(a, M["trim"], [(yy - 0.008, clear + 0.18), (yy + 0.008, clear + 0.18), (yy + 0.008, belt - 0.02), (yy - 0.008, belt - 0.02)], xb, thick=0.012)
        for yy in (bp - 0.32, bp + 0.42 if not hatch else bp + 0.3):
            a.box(M["chrome"], (0.03, 0.16, 0.035), (s * (W / 2 + 0.01), yy, belt - 0.1))
        # side skirt / rub strip
        side_piece(a, M["trim"], [(wf + ra, clear + 0.02), (wb - ra, clear + 0.02), (wb - ra, clear + 0.09), (wf + ra, clear + 0.09)], s * (W / 2 + 0.002), thick=0.03)
    mirrors(a, M, paint, W * 0.9, c0 + 0.18, belt + 0.12)
    # front: grille, lower intake, bumper, lights, plate
    a.box(M["black"], (W * 0.46, 0.05, 0.16), (0, y0 - 0.005, belt - 0.33))
    a.box(M["chrome"], (W * 0.48, 0.04, 0.025), (0, y0 - 0.02, belt - 0.24))
    a.box(M["trim"], (W * 0.94, 0.12, 0.2), (0, y0 + 0.02, clear + 0.14), smooth=False)
    a.box(M["black"], (W * 0.5, 0.05, 0.08), (0, y0 - 0.04, clear + 0.14))
    lights_front(a, M, W, y0 + 0.07, belt - 0.24)
    plate(a, M, y0 - 0.04, clear + 0.28, True)
    # rear: bumper, tails, plate, (sedan) trunk line
    a.box(M["trim"], (W * 0.94, 0.12, 0.2), (0, y1 - 0.02, clear + 0.16), smooth=False)
    lights_rear(a, M, W, y1, belt - 0.16 if not hatch else belt - 0.05, h=0.13 if not hatch else 0.2)
    plate(a, M, y1 + 0.04, clear + 0.36, False)
    # wheels
    for wy in (wf, wb):
        for s in (-1, 1):
            wheel(a, M, s * (W / 2 - 0.08), wy, wr, 0.21, s)
    if taxi:
        # roof rack + lit-looking (not emissive) sign, checker band on the doors
        zr = zt + 0.035
        for yy in (bp - 0.35, bp + 0.35):
            a.box(M["black"], (W * 0.62, 0.05, 0.04), (0, yy, zr + 0.02))
        a.box(M["white"], (0.62, 0.24, 0.2), (0, bp, zr + 0.14))
        a.box(M["black"], (0.64, 0.25, 0.04), (0, bp, zr + 0.05))
        a.box(M["orange"], (0.5, 0.25, 0.07), (0, bp, zr + 0.15))
        for s in (-1, 1):  # checker band: two staggered dark strips along the doors
            for k, dz in ((0, 0.0), (1, 0.05)):
                side_piece(a, M["black"], [(c0 + 0.1, belt - 0.22 + dz), (c1 - 0.1, belt - 0.22 + dz),
                                           (c1 - 0.1, belt - 0.19 + dz), (c0 + 0.1, belt - 0.19 + dz)], s * (W / 2 + 0.006 + 0.002 * k), thick=0.012)
    return a


def van(M):
    a = K.Asset("SM_Traffic_Van")
    L, W = 5.2, 1.95
    clear, wr = 0.22, 0.36
    ra = wr + 0.07
    y0, y1 = -L / 2, L / 2
    wf, wb = y0 + 0.88, y1 - 0.95
    hood = 1.05
    roofz = 2.25
    cab = y0 + 1.05  # windshield base
    top = [(y1, clear + 0.1), (y1, roofz - 0.05), (y1 - 0.06, roofz), (cab + 0.75, roofz), (cab + 0.62, roofz - 0.06),
           (cab, hood + 0.04), (y0 + 0.25, hood), (y0 + 0.05, hood - 0.12), (y0, hood - 0.3), (y0, clear + 0.1)]
    shell(a, M["paint"], arch_profile(L, clear, (wf, wb), ra, wr, top), W, bevel=0.08)
    for wy in (wf, wb):
        a.box(M["black"], (W - 0.3, ra * 2 - 0.04, ra + 0.04), (0, wy, wr + ra / 2 - 0.02))
    # windshield + cab side windows
    for s in (-1, 1):
        x = s * (W / 2 + 0.004)
        side_piece(a, M["glass"], [(cab + 0.08, hood + 0.12), (cab + 0.95, hood + 0.12), (cab + 0.95, roofz - 0.22), (cab + 0.64, roofz - 0.22)], x, thick=0.02)
        side_piece(a, M["trim"], [(cab + 1.0, clear + 0.2), (cab + 1.02, clear + 0.2), (cab + 1.02, roofz - 0.15), (cab + 1.0, roofz - 0.15)], x, thick=0.02)
        side_piece(a, M["trim"], [(cab + 2.3, clear + 0.2), (cab + 2.32, clear + 0.2), (cab + 2.32, roofz - 0.15), (cab + 2.3, roofz - 0.15)], x, thick=0.02)  # sliding door
        side_piece(a, M["trim"], [(cab + 1.1, roofz - 0.62), (cab + 2.2, roofz - 0.62), (cab + 2.2, roofz - 0.58), (cab + 1.1, roofz - 0.58)], x, thick=0.02)  # door rail
        a.box(M["chrome"], (0.03, 0.16, 0.035), (s * (W / 2 + 0.012), cab + 0.85, hood + 0.0))
        side_piece(a, M["trim"], [(wf + ra, clear + 0.03), (wb - ra, clear + 0.03), (wb - ra, clear + 0.12), (wf + ra, clear + 0.12)], s * (W / 2 + 0.002), thick=0.03)
    ws = [(cab + 0.02, hood + 0.06), (cab + 0.6, roofz - 0.1)]
    a.box(M["glass"], (W * 0.86, 0.04, 0.0001 + (ws[1][1] - ws[0][1]) / math.cos(math.atan2(0.58, ws[1][1] - ws[0][1]))),
          ((0, (ws[0][0] + ws[1][0]) / 2 - 0.03, (ws[0][1] + ws[1][1]) / 2)), rot=R("X", -math.atan2(0.58, ws[1][1] - ws[0][1])))
    mirrors(a, M, M["black"], W, cab + 0.12, hood + 0.32)
    a.box(M["black"], (W * 0.6, 0.05, 0.22), (0, y0 - 0.005, hood - 0.4))
    a.box(M["trim"], (W * 0.96, 0.14, 0.24), (0, y0 + 0.03, clear + 0.16), smooth=False)
    lights_front(a, M, W, y0 + 0.04, hood - 0.27, w=0.32, h=0.16)
    plate(a, M, y0 - 0.04, clear + 0.32, True)
    # rear: split doors, bumper, tall tails, plate
    a.box(M["trim"], (0.02, 0.02, roofz - 0.5), (0, y1 + 0.006, (roofz + clear) / 2 + 0.1))
    a.box(M["glass"], (W * 0.36, 0.02, 0.4), (-W * 0.2, y1 + 0.006, roofz - 0.45))
    a.box(M["glass"], (W * 0.36, 0.02, 0.4), (W * 0.2, y1 + 0.006, roofz - 0.45))
    a.box(M["trim"], (W * 0.96, 0.14, 0.24), (0, y1 - 0.03, clear + 0.18), smooth=False)
    for s in (-1, 1):
        a.box(M["carlights"], (0.16, 0.04, 0.34), (s * (W / 2 - 0.12), y1 + 0.008, 0.95))
        a.box(M["red"], (0.18, 0.025, 0.36), (s * (W / 2 - 0.12), y1 + 0.03, 0.95))
    plate(a, M, y1 + 0.04, clear + 0.42, False)
    for wy in (wf, wb):
        for s in (-1, 1):
            wheel(a, M, s * (W / 2 - 0.09), wy, wr, 0.23, s)
    return a


def bus(M):
    a = K.Asset("SM_Traffic_Bus")
    L, W = 11.0, 2.5
    clear, wr = 0.3, 0.5
    ra = wr + 0.08
    y0, y1 = -L / 2, L / 2
    wf, wb = y0 + 2.5, y1 - 3.1
    H = 3.05
    top = [(y1, clear + 0.1), (y1, H - 0.15), (y1 - 0.15, H), (y0 + 0.2, H), (y0, H - 0.25), (y0, clear + 0.1)]
    shell(a, M["bus"], arch_profile(L, clear, (wf, wb), ra, wr, top), W, bevel=0.12)
    for wy in (wf, wb):
        a.box(M["black"], (W - 0.4, ra * 2 - 0.04, ra + 0.06), (0, wy, wr + ra / 2 - 0.02))
    # window band with black pillars; white stripe below
    zb, zt = 1.35, 2.55
    for s in (-1, 1):
        x = s * (W / 2 + 0.004)
        side_piece(a, M["glass"], [(y0 + 1.6, zb), (y1 - 0.5, zb), (y1 - 0.5, zt), (y0 + 1.6, zt)], x, thick=0.02)
        n = 7
        for k in range(n + 1):
            yy = y0 + 1.6 + k * (y1 - 0.5 - y0 - 1.6) / n
            side_piece(a, M["black"], [(yy - 0.05, zb), (yy + 0.05, zb), (yy + 0.05, zt), (yy - 0.05, zt)], s * (W / 2 + 0.008), thick=0.02)
        side_piece(a, M["white"], [(y0 + 0.2, 1.05), (y1 - 0.2, 1.05), (y1 - 0.2, 1.2), (y0 + 0.2, 1.2)], s * (W / 2 + 0.006), thick=0.02)
        side_piece(a, M["trim"], [(y0 + 0.4, clear + 0.04), (y1 - 0.3, clear + 0.04), (y1 - 0.3, clear + 0.16), (y0 + 0.4, clear + 0.16)], s * (W / 2 + 0.004), thick=0.03)
    # passenger doors on the kerb side (-X: right of the driving direction), front and middle; glazed, framed
    for yc in (y0 + 0.95, 0.35):
        x = -(W / 2 + 0.012)
        side_piece(a, M["glass"], [(yc - 0.55, clear + 0.25), (yc + 0.55, clear + 0.25), (yc + 0.55, 2.6), (yc - 0.55, 2.6)], x, thick=0.02)
        side_piece(a, M["black"], [(yc - 0.62, clear + 0.2), (yc - 0.55, clear + 0.2), (yc - 0.55, 2.66), (yc - 0.62, 2.66)], x - 0.004, thick=0.02)
        side_piece(a, M["black"], [(yc + 0.55, clear + 0.2), (yc + 0.62, clear + 0.2), (yc + 0.62, 2.66), (yc + 0.55, 2.66)], x - 0.004, thick=0.02)
        side_piece(a, M["black"], [(yc - 0.02, clear + 0.25), (yc + 0.02, clear + 0.25), (yc + 0.02, 2.6), (yc - 0.02, 2.6)], x - 0.004, thick=0.02)
    # front: big windshield, destination board, lights, bumper; rear: engine grille, window, tails
    a.box(M["glass"], (W - 0.25, 0.04, 1.55), (0, y0 - 0.005, 1.85))
    a.box(M["black"], (W - 0.3, 0.05, 0.34), (0, y0 - 0.01, H - 0.3))
    a.box(M["orange"], (W - 0.9, 0.04, 0.16), (0, y0 - 0.03, H - 0.3))
    a.box(M["trim"], (W, 0.18, 0.35), (0, y0 + 0.05, clear + 0.25), smooth=False)
    lights_front(a, M, W, y0 + 0.02, 0.85, w=0.4, h=0.16, inset=0.32)
    plate(a, M, y0 - 0.05, clear + 0.28, True)
    a.box(M["glass"], (W - 0.5, 0.04, 0.7), (0, y1 + 0.005, 2.25))
    a.box(M["black"], (W - 0.6, 0.04, 0.55), (0, y1 + 0.005, 1.05))
    a.box(M["trim"], (W, 0.18, 0.35), (0, y1 - 0.05, clear + 0.25), smooth=False)
    for s in (-1, 1):
        a.box(M["carlights"], (0.24, 0.04, 0.42), (s * (W / 2 - 0.25), y1 + 0.008, 1.0))
        a.box(M["red"], (0.26, 0.025, 0.44), (s * (W / 2 - 0.25), y1 + 0.03, 1.0))
        # mirror "ears" over the front corners
        a.box(M["black"], (0.06, 0.4, 0.06), (s * (W / 2 + 0.1), y0 + 0.1, 2.75), rot=R("Y", math.radians(25 * s)))
        a.box(M["black"], (0.08, 0.1, 0.4), (s * (W / 2 + 0.25), y0 - 0.05, 2.45))
    plate(a, M, y1 + 0.05, clear + 0.45, False)
    a.box(M["white"], (W - 0.6, 3.2, 0.3), (0, 0.8, H + 0.15))  # roof A/C pod
    for wy in (wf, wb):
        for s in (-1, 1):
            wheel(a, M, s * (W / 2 - 0.16), wy, wr, 0.3, s, seg=12)
    return a


def build():
    M = materials()
    col = common.collection("COL_Traffic")
    assets = [
        passenger_car("SM_Traffic_Sedan", M, M["paint"], 4.6, 1.8),
        passenger_car("SM_Traffic_Hatch", M, M["paint"], 3.9, 1.72, hatch=True),
        passenger_car("SM_Traffic_Taxi", M, M["taxi"], 4.6, 1.8, taxi=True),
        van(M),
        bus(M),
    ]
    objs = [x.build(col) for x in assets]
    common.step(f"traffic kit: built {len(objs)} vehicles")
    kb = K.export_glb(objs, common.path(*ENV, "traffic.glb"))
    stats = {"kb": kb, "tris": {o.name: K.tris(o) for o in objs}}
    common.step(f"traffic kit: exported {kb} KB, tris {stats['tris']}")
    K.layout_row(objs, gap=2.0, y=0.0)
    stats["preview"] = K.render_preview("traffic_kit", objs, height_hint=3)
    return stats


K.run("traffic_kit", build)
