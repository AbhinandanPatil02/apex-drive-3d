"""Parametric car builder shared by all Apex Drive car scripts (sports, supercar, sedan).

Body = a lofted shell: smooth side-profile curves (keys over u, 0 = nose, 1 = tail) define a
cross-section at every station. Window outlines are aligned to the grid by warping station
positions along the pillar lines, so glass edges are clean instead of stair-stepped.

Axis convention: Blender +Z up, car forward = -Y, left = +X (glTF/three.js: +Z forward, +Y up, left = +X).
Origin = centre of the footprint on the ground. 1 unit = 1 m.
"""
import json
import math
import os
import sys
import time
import traceback

import bmesh
import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(__file__))
import common  # noqa: E402

PAINT, GLASS, UNDER, WELL, INTERIOR, HOOD, SIDEGLASS, ROOF, ROOFGLASS = range(9)
HOOD_SHUT_S = 7.0  # profile index of the hood shut line (centre panel, clear of the wheel arches)


# ----------------------------------------------------------------------------- helpers
def lerp(a, b, t):
    return a + (b - a) * t


def clamp01(x):
    return max(0.0, min(1.0, x))


def smoothstep(e0, e1, x):
    t = clamp01((x - e0) / (e1 - e0))
    return t * t * (3 - 2 * t)


def smin(a, b, k):
    h = max(k - abs(a - b), 0.0) / k
    return min(a, b) - h * h * k * 0.25


def mono_cubic(keys):
    """Monotone cubic (Fritsch-Carlson) interpolation through (x, y) keys: smooth, no overshoot."""
    xs = [k[0] for k in keys]
    ys = [k[1] for k in keys]
    n = len(xs)
    d = [(ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]) for i in range(n - 1)]
    m = [d[0]] + [0.0 if d[i - 1] * d[i] <= 0 else (d[i - 1] + d[i]) / 2 for i in range(1, n - 1)] + [d[-1]]
    for i in range(n - 1):
        if d[i] == 0:
            m[i] = m[i + 1] = 0.0
        else:
            a, b = m[i] / d[i], m[i + 1] / d[i]
            s = a * a + b * b
            if s > 9:
                t = 3 / math.sqrt(s)
                m[i], m[i + 1] = t * a * d[i], t * b * d[i]

    def f(x):
        if x <= xs[0]:
            return ys[0]
        if x >= xs[-1]:
            return ys[-1]
        i = 0
        while xs[i + 1] < x:
            i += 1
        h = xs[i + 1] - xs[i]
        t = (x - xs[i]) / h
        h00 = 2 * t ** 3 - 3 * t ** 2 + 1
        h10 = t ** 3 - 2 * t ** 2 + t
        h01 = -2 * t ** 3 + 3 * t ** 2
        h11 = t ** 3 - t ** 2
        return h00 * ys[i] + h10 * h * m[i] + h01 * ys[i + 1] + h11 * h * m[i + 1]

    return f


def catmull(p0, p1, p2, p3, t):
    t2, t3 = t * t, t * t * t
    return tuple(0.5 * (2 * p1[d] + (-p0[d] + p2[d]) * t + (2 * p0[d] - 5 * p1[d] + 4 * p2[d] - p3[d]) * t2
                        + (-p0[d] + 3 * p1[d] - 3 * p2[d] + p3[d]) * t3) for d in range(2))


def resample(ctrl, k):
    """Catmull-Rom through half-profile control points; mirrored phantoms keep the centreline smooth."""
    P = [(-ctrl[1][0], ctrl[1][1])] + ctrl + [(-ctrl[-2][0], ctrl[-2][1])]
    out = []
    for i in range(len(ctrl) - 1):
        for j in range(k):
            out.append(catmull(P[i], P[i + 1], P[i + 2], P[i + 3], j / k))
    out.append(ctrl[-1])
    return [(max(0.0, x), z) for x, z in out]


def principled(name, base, metallic=0.0, rough=0.5, coat=0.0, coat_rough=0.03, emission=None, alpha=1.0,
               pearl=None, pearl_weight=0.8):
    m = bpy.data.materials.new(name)
    if not m.node_tree:
        m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")

    def put(names, value):
        for n in names:
            if n in b.inputs:
                b.inputs[n].default_value = value
                return

    put(["Base Color"], (*base, 1.0))
    put(["Metallic"], metallic)
    put(["Roughness"], rough)
    if coat:
        put(["Coat Weight", "Clearcoat"], coat)
        put(["Coat Roughness", "Clearcoat Roughness"], coat_rough)
    if pearl:  # pearl: coloured sheen at grazing angles (shaded curves) + thin-film shimmer
        put(["Sheen Weight", "Sheen"], pearl_weight)
        put(["Sheen Tint"], (*pearl, 1.0))
        put(["Sheen Roughness"], 0.35)
        put(["Thin Film Thickness"], 380.0)
        put(["Thin Film IOR"], 1.45)
    if emission:
        put(["Emission Color", "Emission"], (*emission, 1.0))
        put(["Emission Strength"], 1.0)
    if alpha < 1.0:
        put(["Alpha"], alpha)
        for attr, val in (("surface_render_method", "BLENDED"), ("blend_method", "BLEND")):
            try:
                setattr(m, attr, val)
            except Exception:
                pass
    m.diffuse_color = (*base, alpha)
    return m


def make_materials(spec):
    P = principled
    return dict(
        paint=P("MAT_Paint", spec["paint"], metallic=spec.get("paint_metal", 0.55), rough=spec.get("paint_rough", 0.32),
                coat=spec.get("paint_coat", 1.0), coat_rough=0.03, pearl=spec.get("pearl"),
                pearl_weight=spec.get("pearl_weight", 0.8)),
        vent=P("MAT_VentDark", (0.0015, 0.0015, 0.0015), rough=0.95),
        louvre=P("MAT_Louvre", (0.012, 0.012, 0.013), rough=0.62),
        lip=P("MAT_VentLip", (0.014, 0.014, 0.015), rough=0.42),
        carbon=P("MAT_Carbon", (0.012, 0.012, 0.013), metallic=0.3, rough=0.35, coat=0.6),
        softtop=P("MAT_SoftTop", (0.018, 0.018, 0.02), rough=0.92),
        hood_inner=P("MAT_HoodInner", (0.11, 0.11, 0.115), metallic=0.3, rough=0.6),
        engine=P("MAT_Engine", (0.06, 0.06, 0.065), metallic=0.8, rough=0.45),
        glass=P("MAT_Glass", (0.015, 0.02, 0.025), rough=0.04, alpha=0.32),
        under=P("MAT_Underbody", (0.015, 0.015, 0.015), rough=0.85),
        well=P("MAT_WheelWell", (0.01, 0.01, 0.01), rough=0.95),
        interior=P("MAT_Interior", (0.035, 0.035, 0.037), rough=0.75),
        seat=P("MAT_Seat", spec.get("seat", (0.05, 0.045, 0.04)), rough=0.65),
        trim=P("MAT_Trim", (0.012, 0.012, 0.013), rough=0.45),
        grille=P("MAT_Grille", (0.008, 0.008, 0.008), rough=0.6),
        exhaust=P("MAT_Exhaust", (0.35, 0.35, 0.36), metallic=1.0, rough=0.3),
        tyre=P("MAT_Tyre", (0.018, 0.018, 0.018), rough=0.88),
        rim=P("MAT_Rim", spec.get("rim", (0.62, 0.63, 0.65)), metallic=1.0, rough=0.22),
        rimdark=P("MAT_RimDark", spec.get("rimdark", (0.08, 0.08, 0.085)), metallic=1.0, rough=0.5),
        disc=P("MAT_BrakeDisc", (0.32, 0.32, 0.33), metallic=1.0, rough=0.42),
        caliper=P("MAT_Caliper", spec.get("caliper", (0.45, 0.03, 0.02)), rough=0.4),
        mirror=P("MAT_MirrorGlass", (0.9, 0.9, 0.9), metallic=1.0, rough=0.03),
        head=P("MAT_Light_Head", (0.85, 0.87, 0.9), metallic=0.2, rough=0.05, emission=(1.0, 0.97, 0.9)),
        tail=P("MAT_Light_Tail", (0.25, 0.005, 0.005), rough=0.08, emission=(1.0, 0.02, 0.01)),
        brake=P("MAT_Light_Brake", (0.25, 0.005, 0.005), rough=0.08, emission=(1.0, 0.02, 0.01)),
        reverse=P("MAT_Light_Reverse", (0.7, 0.7, 0.72), rough=0.08, emission=(1.0, 1.0, 1.0)),
        ind=P("MAT_Light_Ind", (0.6, 0.25, 0.02), rough=0.08, emission=(1.0, 0.45, 0.0)),
    )


def obj_from_bm(name, bm, mats, col, location=(0, 0, 0)):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    ob.location = location
    col.objects.link(ob)
    return ob


def apply_modifiers(ob):
    mats = list(ob.data.materials)
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    old = ob.data
    ob.modifiers.clear()
    ob.data = me
    if len(me.materials) == 0:
        for m in mats:
            me.materials.append(m)
    bpy.data.meshes.remove(old)


def tris(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


def box(bm, center, size, mat, rot=None, bevel=0.0, segs=2, smooth=False):
    mtx = Matrix.Translation(center) @ (rot or Matrix.Identity(4)) @ Matrix.Diagonal((*size, 1.0))
    verts = bmesh.ops.create_cube(bm, size=1.0, matrix=mtx)["verts"]
    if bevel > 0:
        edges = list({e for v in verts for e in v.link_edges})
        res = bmesh.ops.bevel(bm, geom=edges, offset=bevel, offset_type="OFFSET", segments=segs,
                              profile=0.5, affect="EDGES", clamp_overlap=True)
        verts = list(set(verts) | set(res.get("verts", [])))
    faces = {f for v in verts if v.is_valid for f in v.link_faces}
    for f in faces:
        f.material_index = mat
        f.smooth = smooth
    return faces


def cylinder(bm, center, radius, depth, mat, axis="X", segs=24, smooth=True):
    rot = {"X": Matrix.Rotation(math.pi / 2, 4, "Y"), "Y": Matrix.Rotation(math.pi / 2, 4, "X"),
           "Z": Matrix.Identity(4)}[axis]
    mtx = Matrix.Translation(center) @ rot
    verts = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=radius,
                                  radius2=radius, depth=depth, matrix=mtx)["verts"]
    for f in {f for v in verts for f in v.link_faces}:
        f.material_index = mat
        f.smooth = smooth
        if len(f.verts) > 4:
            f.smooth = False
    return verts


def revolve(bm, profile, segs, mats):
    """Closed (axial x, radius) profile revolved around the X axis. mats[i] = material of segment i."""
    n = len(profile)
    rings = []
    for k in range(segs):
        a = 2 * math.pi * k / segs
        c, s = math.cos(a), math.sin(a)
        rings.append([bm.verts.new((px, r * c, r * s)) for px, r in profile])
    for k in range(segs):
        r0, r1 = rings[k], rings[(k + 1) % segs]
        for i in range(n):
            j = (i + 1) % n
            f = bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
            f.material_index = mats[i]
            f.smooth = True


# ----------------------------------------------------------------------------- body
def body_section(spec, fns, u):
    zb, zt, hw = fns["zb"](u), fns["zt"](u), fns["hw"](u)
    zbelt = smin(zt - 0.055, fns["belt"](u), 0.05)
    zs = min(fns["zs"](u), zbelt - 0.06)
    c0, c1, c2, c3 = spec["cabin"]
    cab = smoothstep(c0, c1, u) * (1 - smoothstep(c2, c3, u))
    wbelt = hw * spec.get("tumble", 0.925)
    wr = fns["wr"](u)
    pts = [(0.0, zb), (hw * 0.78, zb), (hw * 0.94, zb + 0.07), (hw, zs),
           (hw * 0.985, zs + (zbelt - zs) * 0.55), (wbelt, zbelt)]
    if "valley" in fns:
        # sculpted bonnet: raised fender crests either side, centre dipping into a valley between them
        d = fns["valley"](u)  # > 0 dips the centre (valley), < 0 raises it (power bulge)
        hood = [(wbelt * 0.86, zbelt + (zt - zbelt) * 0.80), (wbelt * 0.70, zt),
                (wbelt * 0.42, zt - d * 0.80), (0.0, zt - d)]
    else:
        hood = [(wbelt * 0.80, zbelt + (zt - zbelt) * 0.55), (wbelt * 0.55, zbelt + (zt - zbelt) * 0.85),
                (wbelt * 0.28, zt - 0.004), (0.0, zt)]
    cabin = [(wbelt + (wr - wbelt) * 0.55, zbelt + (zt - zbelt) * 0.55), (wr, zt - 0.045),
             (wr * 0.55, zt - 0.008), (0.0, zt)]
    for h, c in zip(hood, cabin):
        pts.append((lerp(h[0], c[0], cab), lerp(h[1], c[1], cab)))
    return pts


def build_body(spec, M, col, lod):
    k = 3 if lod == 0 else 2
    ds = 0.035 if lod == 0 else 0.075
    L = spec["L"]
    fns = {key: mono_cubic(v) for key, v in spec["keys"].items()}
    a0b, a0t, c1b, c1t = spec["side_window"]
    ws0, ws1 = spec["windshield"]
    r0, r1 = spec["rear_window"]
    band_lo, band_hi, ws_s, rear_s = 5 + 1 / k, 7 - 1 / k, 7.0, 7 + 1 / k

    def f_of(s):
        return clamp01((s - band_lo) / (band_hi - band_lo))

    def pw(v, kv, ku):
        for q in range(len(kv) - 1):
            if v <= kv[q + 1] + 1e-12:
                return ku[q] + (v - kv[q]) * (ku[q + 1] - ku[q]) / (kv[q + 1] - kv[q])
        return ku[-1]

    def umap(v, f):  # warp station v so pillar lines become grid lines
        return pw(v, [0, a0b, c1b, 1], [0, lerp(a0b, a0t, f), lerp(c1b, c1t, f), 1])

    def vinv1(u):
        return pw(u, [0, a0t, c1t, 1], [0, a0b, c1b, 1])

    conv = spec.get("convertible", False)
    opening_hood = spec.get("hood") is not None   # opt-in: a separate hinged bonnet panel
    hood_v0, hood_gap = spec.get("hood") or (0.045, 0.012)
    hood_v1 = vinv1(ws0) - hood_gap   # hood ends one cowl strip ahead of the windshield
    knots = sorted({0.0, 1.0, a0b, c1b, vinv1(ws0), vinv1(ws1), vinv1(r0), vinv1(r1), hood_v0, hood_v1,
                    0.006, 0.015, 0.03, 0.06, 0.94, 0.97, 0.985, 0.994} | set(spec.get("b_pillar", ())))
    vs = [0.0]
    for a, b in zip(knots, knots[1:]):
        n = max(1, math.ceil((b - a) * L / ds))
        vs += [a + (b - a) * t / n for t in range(1, n + 1)]

    H = 9 * k + 1
    svals = [j / k for j in range(H)]
    R = 2 * H - 2
    cache = {}

    def half_profile(u):
        key = round(u, 6)
        if key not in cache:
            cache[key] = resample(body_section(spec, fns, u), k)
        return cache[key]

    bm = bmesh.new()
    rows = []
    for v in vs:
        ring = []
        for r in range(R):
            j = r if r < H else 2 * H - 2 - r
            side = 1.0 if r < H else -1.0
            u = umap(v, f_of(svals[j]))
            x, z = half_profile(u)[j]
            ring.append(bm.verts.new((side * x, -L / 2 + u * L, z)))
        rows.append(ring)

    def classify(i, r):
        j0 = r if r < H else 2 * H - 2 - r
        r2 = (r + 1) % R
        j1 = r2 if r2 < H else 2 * H - 2 - r2
        s_lo, s_hi = min(svals[j0], svals[j1]), max(svals[j0], svals[j1])
        v0, v1 = vs[i], vs[i + 1]
        e = 1e-6
        if s_hi <= 1.0 + e:
            return UNDER
        if opening_hood and s_lo >= HOOD_SHUT_S - e and v0 >= hood_v0 - e and v1 <= hood_v1 + e:
            return HOOD
        if s_lo >= band_lo - e and s_hi <= band_hi + e and v0 >= a0b - e and v1 <= c1b + e:
            bp = spec.get("b_pillar")  # four-door: body-colour pillar between front and rear door glass
            if bp and v0 >= bp[0] - e and v1 <= bp[1] + e:
                return PAINT
            return SIDEGLASS if conv else GLASS
        u0, u1 = umap(v0, 1.0), umap(v1, 1.0)
        if s_lo >= ws_s - e and u0 >= ws0 - e and u1 <= ws1 + e:
            return GLASS
        if s_lo >= rear_s - e and u0 >= r0 - e and u1 <= r1 + e:
            return ROOFGLASS if conv else GLASS
        if conv and s_lo >= band_hi - e and u0 >= ws1 - e and u1 <= r1 + e:
            return ROOF  # everything above the side windows from the windshield header to the rear-window base
        return PAINT

    for i in range(len(rows) - 1):
        for r in range(R):
            f = bm.faces.new((rows[i][r], rows[i][(r + 1) % R], rows[i + 1][(r + 1) % R], rows[i + 1][r]))
            f.material_index = classify(i, r)
            f.smooth = True

    # end caps (slightly domed), with a sharp edge around them
    for ring, y_sign in ((rows[0], -1), (rows[-1], 1)):
        cz = sum(v.co.z for v in ring) / len(ring)
        c = bm.verts.new((0.0, y_sign * (L / 2 + 0.025), cz))
        for r in range(R):
            f = bm.faces.new((c, ring[(r + 1) % R], ring[r]))
            f.smooth = True
            f.material_index = PAINT
        for r in range(R):
            e = bm.edges.get((ring[r], ring[(r + 1) % R]))
            if e:
                e.smooth = False

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    body = obj_from_bm("Body", bm, [M["paint"], M["glass"], M["under"], M["well"], M["interior"], M["paint"],
                                    M["glass"], M["softtop"], M["glass"]], col)
    common.step(f"body shell: {len(vs)} stations x {R} ring verts")

    # wheel arches (boolean cutters only on the outside of the body)
    cut_col = common.collection("COL_Cutters")
    bmc = bmesh.new()
    ar = spec["tyre_r"] + spec.get("arch_gap", 0.035)
    for y in (spec["axle_f"], spec["axle_r"]):
        for sx in (1, -1):
            cylinder(bmc, Vector((sx * 0.95, y, spec["tyre_r"])), ar, 0.86, 0, axis="X", segs=48)
    cutter = obj_from_bm("Cutters", bmc, [M["well"]], cut_col)
    mod = body.modifiers.new("Arches", "BOOLEAN")
    mod.operation = "DIFFERENCE"
    mod.operand_type = "OBJECT"
    mod.object = cutter
    for attr, val in (("solver", "EXACT"), ("material_mode", "TRANSFER")):
        try:
            setattr(mod, attr, val)
        except Exception:
            pass
    apply_modifiers(body)
    bpy.data.objects.remove(cutter)
    bpy.data.collections.remove(cut_col)
    common.step("wheel arches cut")
    arch_lips = build_arch_lips(spec, body, M, col, ar, lod)

    # separate glass
    bm = bmesh.new()
    bm.from_mesh(body.data)
    bmg = bm.copy()
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index == GLASS], context="FACES")
    bmesh.ops.delete(bmg, geom=[f for f in bmg.faces if f.material_index != GLASS], context="FACES")
    for f in bmg.faces:
        f.material_index = 0
    bm.to_mesh(body.data)
    bm.free()
    glass = obj_from_bm("Glass", bmg, [M["glass"]], col)
    common.step("glass separated")
    hood = build_hood(body, M, col) if opening_hood else None
    extra = build_soft_top(body, M, col, lod) if conv else []

    if lod == 0:  # inner skin = cabin trim, door cards, floor, headliner
        sol = body.modifiers.new("Skin", "SOLIDIFY")
        sol.thickness = 0.018
        sol.offset = -1.0
        sol.use_rim = True
        sol.use_even_offset = True
        sol.material_offset = 4
        sol.material_offset_rim = 4
        apply_modifiers(body)
        for p in body.data.polygons:
            if p.material_index > INTERIOR:
                p.material_index = INTERIOR
    if arch_lips:
        extra = extra + [arch_lips]
    return body, glass, hood, extra


def build_arch_lips(spec, body, M, col, ar, lod):
    """Smooth rolled fender lip around each wheel arch. The boolean cut edge follows the body's polygon rings
    and looks stepped; this strip follows the arch circle exactly, sits on the body surface (found by ray
    casting), rolls over the cut edge and tucks into the wheel well, hiding the raw edge."""
    bpy.context.view_layer.update()
    bm = bmesh.new()
    segs = 40 if lod == 0 else 20
    z0 = spec["tyre_r"]

    def surf_x(sx, y, z):
        hit, loc, _n, _i = body.ray_cast(Vector((sx * 2.5, y, z)), Vector((-sx, 0, 0)), distance=3.0)
        return loc.x if hit else None

    for yc in (spec["axle_f"], spec["axle_r"]):
        for sx in (1, -1):
            rows = []
            for i in range(segs + 1):
                phi = math.radians(-14 + 208 * i / segs)   # front-low, over the top, to rear-low
                c, sn = math.cos(phi), math.sin(phi)

                def at(r):
                    return yc - c * r, z0 + sn * r       # -Y = forward

                ya, za = at(ar + 0.050)
                yb, zb = at(ar + 0.014)
                yd, zd = at(ar - 0.004)
                xa, xb = surf_x(sx, ya, za), surf_x(sx, yb, zb)
                if xa is None or xb is None:
                    rows.append(None)
                    continue
                rows.append([bm.verts.new((xa + sx * 0.002, ya, za)),           # feathers into the panel
                             bm.verts.new((xb + sx * 0.012, yb, zb)),           # rolled crown
                             bm.verts.new((xb + sx * 0.004, yd, zd)),           # over the cut edge
                             bm.verts.new((xb - sx * 0.07, yd, zd))])           # tucked into the well
            for i in range(segs):
                r0, r1 = rows[i], rows[i + 1]
                if r0 is None or r1 is None:
                    continue
                for j in range(3):
                    f = bm.faces.new((r0[j], r1[j], r1[j + 1], r0[j + 1]))
                    f.smooth = True
                    f.material_index = 0 if j < 2 else 1
    if not bm.faces:
        bm.free()
        return None
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    # outward: the crown faces should point away from the car centre
    ob = obj_from_bm("ArchLips", bm, [M["paint"], M["well"]], col)
    common.step("rolled fender lips over the wheel arches")
    return ob


def take_faces(body, indices):
    """Remove faces with the given material indices from the body; return them as a new bmesh."""
    bm = bmesh.new()
    bm.from_mesh(body.data)
    out = bm.copy()
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index in indices], context="FACES")
    bmesh.ops.delete(out, geom=[f for f in out.faces if f.material_index not in indices], context="FACES")
    bm.to_mesh(body.data)
    bm.free()
    return out


def build_soft_top(body, M, col, lod):
    """Convertible: 'Roof' (fabric soft top + rear window, origin on its rear hinge at the deck, so three.js
    folds it back by rotating about local X) and 'SideGlass' (drops straight down into the doors)."""
    bms = take_faces(body, {SIDEGLASS})
    for f in bms.faces:
        f.material_index = 0
    side = obj_from_bm("SideGlass", bms, [M["glass"]], col)

    bmr = take_faces(body, {ROOF, ROOFGLASS})
    ymax = max(v.co.y for v in bmr.verts)
    rear = [v.co.z for v in bmr.verts if v.co.y > ymax - 0.02]
    hinge = Vector((0.0, ymax, sum(rear) / len(rear)))
    bmesh.ops.translate(bmr, vec=-hinge, verts=bmr.verts)
    bmw = bmr.copy()  # rear window, kept single-sided (no headliner behind it)
    bmesh.ops.delete(bmr, geom=[f for f in bmr.faces if f.material_index != ROOF], context="FACES")
    bmesh.ops.delete(bmw, geom=[f for f in bmw.faces if f.material_index != ROOFGLASS], context="FACES")
    for f in bmr.faces:
        f.material_index = 0
    roof = obj_from_bm("Roof", bmr, [M["softtop"], M["glass"], M["interior"]], col, hinge)
    sol = roof.modifiers.new("Fabric", "SOLIDIFY")  # fabric thickness + headliner underneath
    sol.thickness = 0.02
    sol.offset = -1.0
    sol.use_rim = True
    sol.use_even_offset = True
    sol.material_offset = 2
    sol.material_offset_rim = 2
    apply_modifiers(roof)
    for f in bmw.faces:
        f.material_index = 1
    me = bpy.data.meshes.new("tmp_rearglass")
    bmw.to_mesh(me)
    bmw.free()
    bm = bmesh.new()
    bm.from_mesh(roof.data)
    bm.from_mesh(me)
    bm.to_mesh(roof.data)
    bm.free()
    bpy.data.meshes.remove(me)
    common.step(f"soft top separated (hinge y={hinge.y:.2f}, z={hinge.z:.2f}) + drop-down side glass")
    return [roof, side]


def build_hood(body, M, col):
    """Cut the HOOD faces out of the body into a hinged panel 'Hood' (origin on the hinge line at the
    windshield end, so three.js opens it by rotating about local X; negative angle = front lifts)."""
    bm = bmesh.new()
    bm.from_mesh(body.data)
    bmh = bm.copy()
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index == HOOD], context="FACES")
    bmesh.ops.delete(bmh, geom=[f for f in bmh.faces if f.material_index != HOOD], context="FACES")
    bm.to_mesh(body.data)
    bm.free()
    for f in bmh.faces:
        f.material_index = 0
    # shut-line gap: pull the panel edge 4 mm in from the opening
    c = sum((v.co for v in bmh.verts), Vector()) / len(bmh.verts)
    edge = {v for e in bmh.edges if e.is_boundary for v in e.verts}
    for v in edge:
        d = Vector((c.x - v.co.x, c.y - v.co.y, 0.0))
        if d.length > 1e-6:
            v.co += d.normalized() * 0.004
        v.co.z -= 0.002
    ymax = max(v.co.y for v in bmh.verts)
    hinge = Vector((0.0, ymax, max(v.co.z for v in bmh.verts if v.co.y > ymax - 0.02)))
    bmesh.ops.translate(bmh, vec=-hinge, verts=bmh.verts)
    hood = obj_from_bm("Hood", bmh, [M["paint"], M["hood_inner"]], col, hinge)
    sol = hood.modifiers.new("Panel", "SOLIDIFY")
    sol.thickness = 0.014
    sol.offset = -1.0
    sol.use_rim = True
    sol.use_even_offset = True
    sol.material_offset = 1
    sol.material_offset_rim = 1
    apply_modifiers(hood)
    common.step(f"hood panel separated (hinge at y={hinge.y:.2f}, z={hinge.z:.2f})")
    return hood


def build_engine_bay(hood, M, col):
    """Visible when the hood is open: engine block, intake, strut towers, radiator."""
    bb = [hood.matrix_world @ Vector(v) for v in hood.bound_box]
    x0, x1 = min(v.x for v in bb), max(v.x for v in bb)
    y0, y1 = min(v.y for v in bb), max(v.y for v in bb)
    ztop = min(v.z for v in bb)
    cy, hw = (y0 + y1) / 2, (x1 - x0) / 2
    bm = bmesh.new()
    box(bm, Vector((0, cy + 0.05, ztop - 0.17)), (hw * 0.85, (y1 - y0) * 0.55, 0.22), 0, bevel=0.02)   # block
    box(bm, Vector((0, cy + 0.05, ztop - 0.05)), (hw * 0.60, (y1 - y0) * 0.40, 0.05), 1, bevel=0.015)  # cover
    for sx in (1, -1):
        box(bm, Vector((sx * hw * 0.32, cy + 0.05, ztop - 0.075)), (0.05, (y1 - y0) * 0.42, 0.04), 2, bevel=0.01)
        cylinder(bm, Vector((sx * hw * 0.82, cy + 0.12, ztop - 0.12)), 0.08, 0.18, 0, axis="Z", segs=16)
    box(bm, Vector((0, y0 + 0.10, ztop - 0.16)), (hw * 1.4, 0.04, 0.22), 2)  # radiator
    cylinder(bm, Vector((hw * 0.55, y0 + 0.30, ztop - 0.08)), 0.07, 0.07, 3, axis="Z", segs=16)  # oil cap / reservoir
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return obj_from_bm("EngineBay", bm, [M["engine"], M["paint"], M["grille"], M["caliper"]], col)


# ----------------------------------------------------------------------------- lights & trim decals
def patch(name, spec, body, parts, mat, col, sign, axis="Y", offset=0.004):
    """Lens/decal/vent patches projected onto the body along an axis.
    parts = [(a0, a1, bb0, bb1, bt0, bt1, round)]: a runs along the patch, b across it (bottom -> top).
      axis Y (front/back faces): a = x, b = z      axis X (sides): a = y, b = z      axis Z (top): a = x, b = y"""
    L = spec["L"]
    far = {"Y": L / 2 + 0.3, "X": 1.6, "Z": 2.5}[axis]

    def place(a, b):
        if axis == "Y":
            return (a, sign * far, b)
        if axis == "X":
            return (sign * far, a, b)
        return (a, b, far)

    bm = bmesh.new()
    nx, ny = 16, 3
    for (x0, x1, zb0, zb1, zt0, zt1, q) in parts:
        grid = []
        for i in range(nx + 1):
            t = i / nx
            d = min(t, 1 - t)
            e = 1.0 if d >= q else max(0.3, math.sqrt(max(0.0, 1 - ((q - d) / q) ** 2)))
            zb, zt = lerp(zb0, zb1, t), lerp(zt0, zt1, t)
            mid, half = (zb + zt) / 2, (zt - zb) / 2 * e
            grid.append([bm.verts.new(place(lerp(x0, x1, t), mid - half + 2 * half * j / ny))
                         for j in range(ny + 1)])
        new = []
        for i in range(nx):
            for j in range(ny):
                f = bm.faces.new((grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]))
                f.smooth = True
                new.append(f)
        bm.normal_update()
        k = "XYZ".index(axis)
        if new[0].normal[k] * (sign if axis != "Z" else 1) < 0:
            bmesh.ops.reverse_faces(bm, faces=new)
    ob = obj_from_bm(name, bm, [mat], col)
    sw = ob.modifiers.new("Project", "SHRINKWRAP")
    sw.target = body
    sw.wrap_method = "PROJECT"
    sw.use_project_x, sw.use_project_y, sw.use_project_z = (axis == "X", axis == "Y", axis == "Z")
    sw.use_negative_direction = True
    sw.use_positive_direction = True
    sw.offset = offset
    apply_modifiers(ob)
    k = "XYZ".index(axis)
    stray = [v for v in ob.data.vertices if abs(v.co[k]) > far - 0.05]
    if stray:
        print(f"[apex] WARNING {name}: {len(stray)} verts missed the body")
    return ob


def _boundary_loop(bm):
    """Ordered boundary vertex loop of an open patch (one hole-free region)."""
    edges = [e for e in bm.edges if len(e.link_faces) == 1]
    if not edges:
        return []
    nxt = {}
    for e in edges:
        a, b = e.verts
        nxt.setdefault(a, []).append(b)
        nxt.setdefault(b, []).append(a)
    start = edges[0].verts[0]
    loop, prev, cur = [start], None, start
    while True:
        cand = [v for v in nxt[cur] if v is not prev]
        if not cand or cand[0] is start:
            break
        prev, cur = cur, cand[0]
        loop.append(cur)
        if len(loop) > len(edges) + 2:
            break
    return loop


def _vent_lip(name, opening, mat, col, lip_h, lip_w):
    """Raised surround around a projected vent opening: a sloped outer face rising from the body to a crisp
    edge, then an inner wall dropping into the dark pit (so the vent reads as a real recessed opening)."""
    src = bmesh.new()
    src.from_mesh(opening.data)
    src.normal_update()
    loop = _boundary_loop(src)
    if len(loop) < 4:
        src.free()
        return None
    cen = sum((v.co for v in loop), Vector()) / len(loop)
    nrm = sum((v.normal for v in loop), Vector()).normalized()
    bm = bmesh.new()
    rings = []
    for v in loop:
        n = v.normal.normalized()
        o = (v.co - cen)
        o = (o - n * o.dot(n))
        o = o.normalized() if o.length > 1e-6 else Vector((1, 0, 0))
        rings.append((bm.verts.new(v.co + o * lip_w + n * 0.001),        # outer foot on the body
                      bm.verts.new(v.co + o * lip_w * 0.25 + n * lip_h),  # crisp top edge
                      bm.verts.new(v.co - n * 0.012)))                    # wall foot, below the pit floor
    k = len(rings)
    for i in range(k):
        a, b = rings[i], rings[(i + 1) % k]
        for j in range(2):
            try:
                bm.faces.new((a[j], b[j], b[j + 1], a[j + 1]))
            except ValueError:
                pass
    bm.normal_update()
    # outward-facing: the sloped outer faces should point roughly along the surface normal
    test = [f for f in bm.faces][0]
    if test.normal.dot(nrm) < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
    for f in bm.faces:
        f.smooth = False
    src.free()
    return obj_from_bm(name, bm, [mat], col)


def _vent_fins(name, strips_ob, mat, col, height, shear):
    """Turn thin projected strips into standing blades: extrude along the surface normal, leaning by `shear`."""
    bm = bmesh.new()
    bm.from_mesh(strips_ob.data)
    bm.normal_update()
    nmap = {v.index: v.normal.copy() for v in bm.verts}
    base = {v.index: v for v in bm.verts}
    res = bmesh.ops.extrude_face_region(bm, geom=bm.faces[:])
    new_verts = [g for g in res["geom"] if isinstance(g, bmesh.types.BMVert)]
    for v in new_verts:
        near = min(base.values(), key=lambda b: (b.co - v.co).length_squared)
        n = nmap[near.index]
        v.co += n * height + shear
    bm.normal_update()
    for f in bm.faces:
        f.smooth = False
    me = strips_ob.data
    bm.to_mesh(me)
    bm.free()
    strips_ob.name = name
    strips_ob.data.materials.clear()
    strips_ob.data.materials.append(mat)
    return strips_ob


def build_vents(spec, M, body, col):
    """Real 3D air vents: a dark pit, a raised carbon lip around it and angled louvre blades inside.
    spec["vents"] = [dict(axis, mirror, a=(a0, a1), b=(bb0, bb1, bt0, bt1), fins, round, lip, lean)]
      axis Z (top, a = x, b = y), X (sides, a = y, b = z), Y (front face, a = x, b = z). b may be skewed:
      bottom edge bb0 -> bb1 and top edge bt0 -> bt1 along a. lean = blade tilt along +b (m)."""
    out = []
    for n, v in enumerate(spec.get("vents", [])):
        axis, (a0, a1) = v["axis"], v["a"]
        bb0, bb1, bt0, bt1 = v["b"]
        q, fins = v.get("round", 0.15), v.get("fins", 0)
        lip_h, lip_w = v.get("lip", 0.018), v.get("lip_w", 0.014)
        sides = (1, -1) if v.get("mirror") else (1,)
        for sx in sides:
            if axis == "X":
                rect, sign, ax0, ax1 = (a0, a1, bb0, bb1, bt0, bt1, q), sx, a0, a1
            else:
                ax0, ax1 = sx * a0, sx * a1
                rect, sign = (ax0, ax1, bb0, bb1, bt0, bt1, q), -1
            tag = f"Vent{n}{'L' if sx > 0 else 'R'}"
            opening = patch(tag, spec, body, [rect], M["vent"], col, sign, axis=axis, offset=0.002)
            out.append(opening)
            lip = _vent_lip(tag + "_Lip", opening, M["paint"], col, lip_h, lip_w)  # body-coloured edge, like a pressed panel
            if lip:
                out.append(lip)
            if fins and spec.get("_lod", 0) == 0:  # louvre blades only on the close-up model
                strips = []
                span = ax1 - ax0
                m = abs(span) * max(0.05, q * 0.45)
                d = 1 if span > 0 else -1
                w = 0.004
                for k in range(fins):
                    f = (k + 0.5) / fins
                    c0 = lerp(bb0, bt0, f)
                    c1 = lerp(bb0 + (bb1 - bb0), bt0 + (bt1 - bt0), f)
                    strips.append((ax0 + d * m, ax1 - d * m, c0, c1, c0 + w, c1 + w, 0.02))
                st = patch(tag + "_Fins", spec, body, strips, M["louvre"], col, sign, axis=axis, offset=0.0)
                bdir = {"Z": Vector((0, 1, 0)), "X": Vector((0, 0, 1)), "Y": Vector((0, 0, 1))}[axis]
                out.append(_vent_fins(tag + "_Fins", st, M["louvre"], col, lip_h * 0.85, bdir * v.get("lean", 0.0)))
    if out:
        common.step(f"{len(out)} vent parts (pits, lips, blades)")
    return out


def build_lights_and_trim(spec, M, body, col, hood=None):
    lt = spec["lights"]
    out = []
    target = body
    if hood is not None:  # project onto the closed silhouette (body + shut hood)
        tmp = bmesh.new()
        tmp.from_mesh(hood.data)
        bmesh.ops.translate(tmp, vec=hood.location, verts=tmp.verts)
        bm = bmesh.new()
        bm.from_mesh(body.data)
        me_h = bpy.data.meshes.new("tmp_hood")
        tmp.to_mesh(me_h)
        tmp.free()
        bm.from_mesh(me_h)
        bpy.data.meshes.remove(me_h)
        target = obj_from_bm("ProjTarget", bm, [], col)
    body = target

    def segs(v):  # a light may be one patch tuple or a list of joined segments (to follow body contours)
        return list(v) if isinstance(v, list) else [v]

    def mirror(v):
        return [(-p[0], -p[1], *p[2:]) for p in segs(v)]

    out.append(patch("Light_Head_L", spec, body, segs(lt["head"]), M["head"], col, -1))
    out.append(patch("Light_Head_R", spec, body, mirror(lt["head"]), M["head"], col, -1))
    out.append(patch("Light_Ind_FL", spec, body, segs(lt["ind_f"]), M["ind"], col, -1))
    out.append(patch("Light_Ind_FR", spec, body, mirror(lt["ind_f"]), M["ind"], col, -1))
    if lt.get("bezel"):  # dark lamp housings behind the tail lenses (lenses sit slightly proud of them)
        out.append(patch("TailBezel", spec, body, segs(lt["bezel"]) + mirror(lt["bezel"]), M["trim"], col, 1,
                         offset=0.002))
    out.append(patch("Light_Tail_L", spec, body, segs(lt["tail"]), M["tail"], col, 1))
    out.append(patch("Light_Tail_R", spec, body, mirror(lt["tail"]), M["tail"], col, 1))
    out.append(patch("Light_Brake", spec, body, segs(lt["brake"]), M["brake"], col, 1))
    out.append(patch("Light_Ind_RL", spec, body, segs(lt["ind_r"]), M["ind"], col, 1))
    out.append(patch("Light_Ind_RR", spec, body, mirror(lt["ind_r"]), M["ind"], col, 1))
    out.append(patch("Light_Reverse", spec, body, segs(lt["reverse"]) + mirror(lt["reverse"]), M["reverse"], col, 1))
    grille = patch("Grille", spec, body, spec["grille"], M["grille"], col, -1)
    diff = patch("Diffuser", spec, body, spec["diffuser"], M["grille"], col, 1)
    out += [grille, diff]
    out += build_vents(spec, M, body, col)
    if target.name == "ProjTarget":
        bpy.data.objects.remove(target)
    common.step("lights, grille and diffuser projected onto body")
    return out


# ----------------------------------------------------------------------------- wheels
def build_wheel(spec, M, col, name, loc, side, lod):
    """side = +1 for left wheels (rim faces +X), -1 for right wheels."""
    segs = 48 if lod == 0 else 20
    R, w, rr = spec["tyre_r"], spec["tyre_w"] / 2, spec["rim_r"]
    bm = bmesh.new()
    tyre = [(w * 0.80, rr), (w * 0.95, rr + 0.02), (w, rr + 0.05), (w * 0.98, R - 0.035), (w * 0.88, R - 0.008),
            (w * 0.6, R), (w * 0.2, R), (-w * 0.2, R), (-w * 0.6, R), (-w * 0.88, R - 0.008),
            (-w * 0.98, R - 0.035), (-w, rr + 0.05), (-w * 0.95, rr + 0.02), (-w * 0.8, rr)]
    if lod:
        tyre = [tyre[i] for i in (0, 2, 4, 6, 7, 9, 11, 13)]
    revolve(bm, tyre, segs, [0] * len(tyre))
    rim = [(w * 0.86, rr + 0.012), (w * 0.78, rr + 0.014), (w * 0.70, rr - 0.006), (w * 0.62, rr - 0.022),
           (-w * 0.85, rr - 0.022), (-w * 0.9, rr - 0.005), (-w * 0.9, rr + 0.002)]
    revolve(bm, rim, segs, [1, 1, 1, 2, 2, 2, 2])
    # 5 double spokes, slightly concave
    for kk in range(5):
        for off in (-0.13, 0.13):
            a = 2 * math.pi * kk / 5 + off
            rot = Matrix.Rotation(a, 4, "X")
            length = rr - 0.03 - 0.055
            mid = 0.055 + length / 2
            c = rot @ Vector((w * 0.55, mid, 0.0))
            spoke_rot = rot @ Matrix.Rotation(-0.10, 4, "Z")
            box(bm, c, (0.028, length, 0.030), 1, rot=spoke_rot)
    cylinder(bm, Vector((w * 0.45, 0, 0)), 0.068, 0.05, 1, axis="X", segs=segs // 2)
    if lod == 0:
        cylinder(bm, Vector((-w * 0.25, 0, 0)), 0.17, 0.022, 3, axis="X", segs=32)
    if side < 0:
        bmesh.ops.transform(bm, matrix=Matrix.Rotation(math.pi, 4, "Z"), verts=bm.verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    wheel = obj_from_bm(name, bm, [M["tyre"], M["rim"], M["rimdark"], M["disc"]], col, loc)

    # caliper: does not spin, but steers with the wheel
    bmc = bmesh.new()
    alpha = math.radians(40)
    c = Vector((-side * w * 0.25, 0.15 * math.cos(alpha), 0.15 * math.sin(alpha)))
    box(bmc, c, (0.06, 0.11, 0.045), 0, rot=Matrix.Rotation(alpha + math.pi / 2, 4, "X"),
        bevel=0.008 if lod == 0 else 0.0)
    caliper = obj_from_bm(name.replace("Wheel", "Caliper"), bmc, [M["caliper"]], col, loc)
    return wheel, caliper


# ----------------------------------------------------------------------------- cabin, mirrors, steering wheel
def build_interior(spec, M, col):
    it = spec["interior"]
    bm = bmesh.new()
    for sx in (1, -1):
        x = sx * it["seat_x"]
        box(bm, Vector((x, it["seat_y"], it["seat_z"])), (0.50, 0.52, 0.12), 1, bevel=0.03)
        back = Matrix.Rotation(-0.28, 4, "X")
        box(bm, Vector((x, it["seat_y"] + 0.30, it["seat_z"] + 0.36)), (0.50, 0.12, 0.66), 1, rot=back, bevel=0.03)
        box(bm, Vector((x, it["seat_y"] + 0.40, it["seat_z"] + 0.78)), (0.24, 0.09, 0.15), 1, rot=back, bevel=0.03)
    box(bm, Vector((0, it["dash_y"], it["dash_z"])), (1.58, 0.42, 0.17), 0, bevel=0.04)
    box(bm, Vector((it["seat_x"], it["dash_y"] + 0.17, it["dash_z"] + 0.10)), (0.36, 0.16, 0.06), 0, bevel=0.02)
    box(bm, Vector((0, it["seat_y"] - 0.35, 0.40)), (0.22, 0.95, 0.20), 0, bevel=0.03)
    cylinder(bm, Vector((it["seat_x"], it["dash_y"] + 0.22, it["dash_z"] + 0.02)), 0.035, 0.30, 0, axis="Y", segs=12)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    interior = obj_from_bm("Interior", bm, [M["interior"], M["seat"]], col)

    # steering wheel: its own object so code can turn it around its local axis (three.js local +Y)
    bm = bmesh.new()
    Rm, rmin, seg_a, seg_b = 0.18, 0.017, 32, 8
    rings = []
    for a in range(seg_a):
        A = 2 * math.pi * a / seg_a
        ring = []
        for b in range(seg_b):
            B = 2 * math.pi * b / seg_b
            r = Rm + rmin * math.cos(B)
            ring.append(bm.verts.new((r * math.cos(A), r * math.sin(A), rmin * math.sin(B))))
        rings.append(ring)
    for a in range(seg_a):
        for b in range(seg_b):
            f = bm.faces.new((rings[a][b], rings[(a + 1) % seg_a][b], rings[(a + 1) % seg_a][(b + 1) % seg_b],
                              rings[a][(b + 1) % seg_b]))
            f.smooth = True
    cylinder(bm, Vector((0, 0, -0.01)), 0.05, 0.05, 0, axis="Z", segs=16)
    for c, size in (((0.11, 0, 0), (0.14, 0.035, 0.015)), ((-0.11, 0, 0), (0.14, 0.035, 0.015)),
                    ((0, 0.11, 0), (0.035, 0.14, 0.015))):
        box(bm, Vector(c), size, 0)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    sw = obj_from_bm("SteeringWheel", bm, [M["trim"]], col, it["wheel"])
    sw.rotation_euler = (-1.22, 0, 0)

    # side mirrors
    bm = bmesh.new()
    mx, my, mz = spec["mirror"]
    for sx in (1, -1):
        mtx = Matrix.Translation((sx * mx, my, mz)) @ Matrix.Diagonal((0.11, 0.05, 0.065, 1))
        verts = bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=10, radius=1.0, matrix=mtx)["verts"]
        for f in {f for v in verts for f in v.link_faces}:
            f.smooth = True
        box(bm, Vector((sx * (mx - 0.10), my + 0.01, mz - 0.035)), (0.12, 0.05, 0.03), 0, bevel=0.01)
        box(bm, Vector((sx * mx, my + 0.043, mz)), (0.17, 0.012, 0.09), 1)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mirrors = obj_from_bm("Mirrors", bm, [M["paint"], M["mirror"]], col)

    # exhaust tips
    bm = bmesh.new()
    for x in spec["exhaust_x"]:
        cylinder(bm, Vector((x, spec["L"] / 2 - 0.04, spec["exhaust_z"])), 0.045, 0.16, 0, axis="Y", segs=20)
    exhaust = obj_from_bm("Exhaust", bm, [M["exhaust"]], col)
    return [interior, sw, mirrors, exhaust]


def _curved_wing(bm, span, chord, y, z, strut_z, rise, thick=0.11):
    """Smooth rear wing: a cambered aerofoil section lofted along a U-shaped span (tips up by `rise`, centre
    down, echoing the rear deck), rounded tips, and two slim tapered struts."""
    aoa = math.radians(-7)
    nsec, nspan = 14, 28

    def section(c, t=thick, m=0.035):
        """closed aerofoil outline in (chord, up) for chord c: NACA-like thickness + camber, round nose"""
        pts = []
        for k in range(nsec):
            th = 2 * math.pi * k / nsec
            xc = 0.5 * (1 + math.cos(th))            # 1 at trailing edge -> 0 at nose -> back to 1
            yt = 5 * t * (0.2969 * math.sqrt(xc) - 0.126 * xc - 0.3516 * xc ** 2 + 0.2843 * xc ** 3 - 0.1036 * xc ** 4)
            yc = m * (1 - (2 * xc - 1) ** 2)
            up = yc + (yt if k < nsec / 2 else -yt)
            pts.append(((xc - 0.35) * c, up * c))
        return pts

    rings = []
    for i in range(nspan + 1):
        u = i / nspan * 2 - 1                          # -1 .. 1 across the span
        x = u * span / 2
        zc = z + rise * (u * u)                        # U shape: up at both tips, down in the middle
        tip = 1 - 0.35 * max(0.0, abs(u) - 0.85) / 0.15   # chord tapers into rounded tips
        c = chord * tip
        ring = []
        for cx, cz in section(c):
            # rotate the section by the angle of attack about the span axis; chord runs along +Y (rearward)
            yy = cx * math.cos(aoa) - cz * math.sin(aoa)
            zz = cx * math.sin(aoa) + cz * math.cos(aoa)
            ring.append(bm.verts.new((x, y + yy, zc + zz)))
        rings.append(ring)
    for i in range(nspan):
        for k in range(nsec):
            f = bm.faces.new((rings[i][k], rings[i][(k + 1) % nsec], rings[i + 1][(k + 1) % nsec], rings[i + 1][k]))
            f.smooth = True
    for ring in (rings[0], rings[-1]):  # rounded end caps
        f = bm.faces.new(ring)
        f.smooth = True
    # two slim tapered struts, each meeting the wing's underside at its own height
    for sx in (1, -1):
        u = 0.56
        xs = sx * u * span / 2
        ztop = z + rise * u * u - 0.01
        cyl = bmesh.ops.create_cone(bm, segments=12, radius1=0.022 * thick / 0.11, radius2=0.03 * thick / 0.11, depth=ztop - strut_z,
                                    matrix=Matrix.Translation((xs, y + 0.03, (ztop + strut_z) / 2)) @ Matrix.Scale(2.2, 4, (0, 1, 0)))
        for f in {f for v in cyl["verts"] for f in v.link_faces}:
            f.smooth = True


def build_aero(spec, M, col):
    """Racing aero in carbon: front splitter blade, side skirts and a rear wing on two struts (all optional)."""
    bm = bmesh.new()
    L = spec["L"]
    if "splitter" in spec:
        w, depth, z = spec["splitter"]
        box(bm, Vector((0, -L / 2 + depth / 2 + 0.02, z)), (w, depth, 0.022), 0, bevel=0.006)
        for sx in (1, -1):  # end plates
            box(bm, Vector((sx * (w / 2 - 0.01), -L / 2 + 0.14, z + 0.035)), (0.012, 0.20, 0.07), 0, bevel=0.003)
    if "skirts" in spec:
        # side skirt: the dark "border" along the bottom of the body; optional height / thickness
        x, z, y0, y1, *hw = spec["skirts"]
        h, t = (hw + [0.06, 0.05])[:2] if len(hw) < 2 else hw
        for sx in (1, -1):
            box(bm, Vector((sx * x, (y0 + y1) / 2, z)), (t, y1 - y0, h), 0, bevel=min(0.012, h * 0.2))
    if "wing" in spec and spec.get("wing_rise") is not None:
        span, chord, y, z, strut_z = spec["wing"]
        _curved_wing(bm, span, chord, y, z, strut_z, spec["wing_rise"], spec.get("wing_thick", 0.11))
    elif "wing" in spec:
        span, chord, y, z, strut_z = spec["wing"]
        rot = Matrix.Rotation(math.radians(-8), 4, "X")  # angle of attack
        box(bm, Vector((0, y, z)), (span, chord, 0.025), 0, rot=rot, bevel=0.008)
        for sx in (1, -1):
            box(bm, Vector((sx * span / 2, y, z - 0.02)), (0.012, chord + 0.04, 0.10), 0, bevel=0.003)  # end plates
            box(bm, Vector((sx * span * 0.28, y + 0.02, (z + strut_z) / 2)), (0.025, 0.10, z - strut_z), 0)
    if "diffuser_fins" in spec:
        # vertical strakes under the rear: (count, x half-span, z bottom, z top, length) ending at the tail
        n, xh, z0, z1, ln = spec["diffuser_fins"]
        for k in range(n):
            x = -xh + 2 * xh * k / (n - 1)
            box(bm, Vector((x, L / 2 - ln / 2 - 0.02, (z0 + z1) / 2)), (0.012, ln, z1 - z0), 0, bevel=0.003)
    if not bm.verts:
        bm.free()
        return []
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return [obj_from_bm("Aero", bm, [M["carbon"]], col)]


# ----------------------------------------------------------------------------- assembly / export / preview
def build_scoop(spec, body, M, col):
    """Bonnet air scoop: a body-coloured hump sitting on the bonnet surface (found by ray casts), tallest at the
    open front mouth and fading into the bonnet towards the windscreen; a dark recessed intake inside the mouth.
    spec["scoop"] = (y_front, y_back, half_width, height)"""
    y0, y1, w, h = spec["scoop"]

    def surf(x, y):
        hit, loc, _n, _i = body.ray_cast(Vector((x, y, 3.0)), Vector((0, 0, -1)))
        return loc.z if hit else None

    bm = bmesh.new()
    nsec, nx = (16, 14) if spec.get("_lod", 0) == 0 else (6, 8)
    rings = []
    for j in range(nsec + 1):
        t = j / nsec
        y = lerp(y0, y1, t)
        ww = w * (1 - 0.22 * t)
        hh = h * (1 - t) ** 0.85 + 0.003
        ring = []
        for k in range(nx + 1):
            x = -ww + 2 * ww * k / nx
            s = x / ww
            z0 = surf(x, y)
            if z0 is None:
                bm.free()
                return []
            ring.append(bm.verts.new((x, y, z0 - 0.006 + (hh + 0.006) * max(0.0, 1 - s ** 4) ** 0.5)))
        rings.append(ring)
    for j in range(nsec):
        for k in range(nx):
            f = bm.faces.new((rings[j][k], rings[j][k + 1], rings[j + 1][k + 1], rings[j + 1][k]))
            f.smooth = True
    # recessed dark intake inside the open front
    mouth = [bm.verts.new(v.co + Vector((0, 0.035, 0))) for v in rings[0]]
    for k in range(nx):
        f = bm.faces.new((rings[0][k + 1], rings[0][k], mouth[k], mouth[k + 1]))
        f.material_index = 1
    f = bm.faces.new(mouth[::-1])
    f.material_index = 1
    bm.normal_update()
    for f in bm.faces:  # shell faces should point up / out, the mouth forward (-Y)
        if (f.material_index == 0 and f.normal.z < 0) or (f.material_index == 1 and f.normal.y > 0):
            f.normal_flip()
    common.step("bonnet air scoop")
    return [obj_from_bm("Scoop", bm, [M["paint"], M["vent"]], col)]


def build_car(spec, lod):
    common.reset_scene()
    spec["_lod"] = lod  # lets detail builders (vent blades, scoop) simplify the distant model
    M = make_materials(spec)
    col = common.collection(f"COL_{spec['name'].title()}_LOD{lod}")
    common.step(f"building {spec['name']} LOD{lod}")
    body, glass, hood, extra = build_body(spec, M, col, lod)
    objs = [body, glass] + ([hood] if hood else []) + extra
    objs += build_lights_and_trim(spec, M, body, col, hood)
    if spec.get("scoop"):
        objs += build_scoop(spec, body, M, col)
    if lod == 0 and hood:
        objs.append(build_engine_bay(hood, M, col))
    tw = spec["track"] / 2
    for nm, x, y in (("FL", tw, spec["axle_f"]), ("FR", -tw, spec["axle_f"]),
                     ("RL", tw, spec["axle_r"]), ("RR", -tw, spec["axle_r"])):
        objs += build_wheel(spec, M, col, f"Wheel_{nm}", (x, y, spec["tyre_r"]), 1 if x > 0 else -1, lod)
    common.step("wheels, tyres, rims, brakes")
    objs += build_aero(spec, M, col)
    if lod == 0:
        objs += build_interior(spec, M, col)
        common.step("interior, steering wheel, mirrors")
    return objs


def export_glb(objs, filepath):
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    props = {p.identifier for p in bpy.ops.export_scene.gltf.get_rna_type().properties}
    kw = dict(filepath=filepath, export_format="GLB", use_selection=True, export_apply=True, export_yup=True,
              export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
              export_cameras=False, export_lights=False, export_animations=False, export_extras=False)
    bpy.ops.export_scene.gltf(**{k: v for k, v in kw.items() if k in props})
    print(f"[apex] exported {filepath} ({os.path.getsize(filepath) / 1024:.0f} KB)")


def studio_and_render(spec):
    scene = bpy.context.scene
    col = common.collection("COL_Studio")
    bpy.ops.mesh.primitive_plane_add(size=60, location=(0, 0, 0))
    floor = common.link(bpy.context.active_object, col)
    floor.data.materials.append(principled("MAT_StudioFloor", (0.30, 0.31, 0.33), rough=0.55))
    world = bpy.data.worlds.get("World") or bpy.data.worlds.new("World")
    scene.world = world
    if not world.node_tree:
        world.use_nodes = True
    bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs[0].default_value = (0.55, 0.6, 0.68, 1)
    bg.inputs[1].default_value = 0.6
    for loc, energy, size in (((4, -5, 6), 2500, 5), ((-6, 2, 4), 900, 6), ((0, 7, 3), 1200, 4)):
        bpy.ops.object.light_add(type="AREA", location=loc)
        lamp = common.link(bpy.context.active_object, col)
        lamp.data.energy, lamp.data.size = energy, size
        lamp.rotation_euler = (Vector((0, 0, 0.6)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    target = bpy.data.objects.new("CamTarget", None)
    col.objects.link(target)
    target.location = (0, 0, 0.6)
    bpy.ops.object.camera_add()
    cam = common.link(bpy.context.active_object, col)
    con = cam.constraints.new("TRACK_TO")
    con.target = target
    scene.camera = cam
    scene.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in {
        e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items} else "BLENDER_EEVEE"
    try:
        scene.eevee.taa_render_samples = 48
    except Exception:
        pass
    scene.render.resolution_x, scene.render.resolution_y = 1280, 720
    shots = {"front34": ((5.6, -6.4, 1.7), 50), "rear34": ((-5.4, 6.6, 2.0), 50),
             "side": ((12.0, 0.0, 0.8), 85)}
    outs = []
    for shot, (loc, lens) in shots.items():
        cam.location = loc
        cam.data.lens = lens
        scene.render.filepath = common.path("blender", "previews", f"{spec['name']}_{shot}.png")
        bpy.ops.render.render(write_still=True)
        outs.append(scene.render.filepath)
        common.step(f"rendered preview {shot}")
    return outs


def run(spec):
    log = []
    t0 = time.time()
    try:
        cars_dir = ("public", "assets", "models", "cars")
        stats = {}
        for lod in (1, 0):  # LOD0 last so it stays open in the Blender window
            objs = build_car(spec, lod)
            suffix = "" if lod == 0 else "_lod1"
            export_glb(objs, common.path(*cars_dir, f"{spec['name']}{suffix}.glb"))
            stats[f"lod{lod}"] = {"triangles": sum(tris(o) for o in objs),
                                  "objects": {o.name: tris(o) for o in objs}}
            common.step(f"LOD{lod}: {stats[f'lod{lod}']['triangles']} triangles exported")
        body = bpy.data.objects["Body"]
        stats["dimensions_m"] = [round(d, 3) for d in body.dimensions]
        common.save_blend(spec["name"])
        stats["previews"] = studio_and_render(spec)
        stats["seconds"] = round(time.time() - t0, 1)
        with open(common.path("blender", "logs", f"{spec['name']}.json"), "w") as fh:
            json.dump(stats, fh, indent=2)
        print("[apex] STATS " + json.dumps({k: v for k, v in stats.items() if k != "previews"}))
        log.append("DONE")
        common.show_in_viewport()
    except Exception:
        tb = traceback.format_exc()
        print(tb)
        log.append("FAILED\n" + tb)
    with open(common.path("blender", "logs", f"{spec['name']}.status"), "w") as fh:
        fh.write("\n".join(log))
    if common.is_headless() and log and log[-1].startswith("FAILED"):
        sys.exit(1)
