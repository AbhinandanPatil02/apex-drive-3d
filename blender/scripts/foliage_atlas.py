"""Foliage card atlas for Apex Drive 3D trees -> public/assets/textures/foliage/leaves.png (RGBA, 1024 x 512)

Left tile  (u 0..0.5): broadleaf twig cluster, twig base at bottom centre.
Right tile (u 0.5..1): pine branch spray, branch base at left middle, tip at right.
Built from hundreds of individual leaf / needle polygons, rendered top-down orthographic with a transparent
background and flat (emission) colours, so the game lights it. Run visibly: .\\blender\\run.ps1 -Script foliage_atlas.py
"""
import json
import math
import os
import random
import sys
import time

sys.path.insert(0, os.path.dirname(__file__))

import bmesh  # noqa: E402
import bpy  # noqa: E402

import common  # noqa: E402

OUT = common.path("public", "assets", "textures", "foliage", "leaves.png")


def flat_mat(name, rgb):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = (*rgb, 1)
    em.inputs["Strength"].default_value = 1.0
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(em.outputs[0], out.inputs[0])
    return m


def shade(base, k, rnd, spread=0.12):
    """base colour * brightness k with a little hue jitter"""
    j = rnd.uniform(-spread, spread)
    return (max(0, base[0] * k * (1 + j * 0.8)), max(0, base[1] * k * (1 + j * 0.3)), max(0, base[2] * k * (1 - j)))


class Sheet:
    """Accumulate flat polygons (z = layer for draw order) and give each a palette material."""

    def __init__(self, name):
        self.bm = bmesh.new()
        self.mats = []
        self.name = name

    def add(self, pts, z, m):
        vs = [self.bm.verts.new((x, y, z)) for x, y in pts]
        f = self.bm.faces.new(vs)
        if m not in self.mats:
            self.mats.append(m)
        f.material_index = self.mats.index(m)

    def build(self, col):
        me = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(me)
        self.bm.free()
        for m in self.mats:
            me.materials.append(m)
        o = bpy.data.objects.new(self.name, me)
        col.objects.link(o)
        return o


def leaf_shape(cx, cy, length, width, ang, n=7):
    """Pointed oval leaf, base at (cx, cy), pointing along ang."""
    pts = []
    for i in range(n + 1):  # one side base -> tip
        t = i / n
        w = width * math.sin(math.pi * t) ** 0.8 * (1 - 0.25 * t)
        pts.append((t * length, w))
    pts += [(x, -y) for x, y in reversed(pts[1:-1])]
    c, s = math.cos(ang), math.sin(ang)
    return [(cx + x * c - y * s, cy + x * s + y * c) for x, y in pts]


def quad_line(x0, y0, x1, y1, w0, w1):
    dx, dy = x1 - x0, y1 - y0
    L = math.hypot(dx, dy) or 1
    nx, ny = -dy / L, dx / L
    return [(x0 + nx * w0, y0 + ny * w0), (x1 + nx * w1, y1 + ny * w1), (x1 - nx * w1, y1 - ny * w1), (x0 - nx * w0, y0 - ny * w0)]


def broadleaf(col, palette, twig):
    """Tile spans x -1..0 (u 0..0.5), y -0.5..0.5. Twig base at bottom centre."""
    rnd = random.Random(5)
    s = Sheet("Atlas_Broadleaf")
    ox, oy = -0.5, -0.5  # tile bottom centre
    # twig skeleton: a main stem and side shoots, leaves spread along them
    stems = []
    def grow(x, y, ang, length, w, depth):
        x1, y1 = x + math.cos(ang) * length, y + math.sin(ang) * length
        stems.append((x, y, x1, y1, w))
        if depth < 4:
            for t in (0.3, 0.55, 0.8):
                side = rnd.choice((-1, 1))
                if rnd.random() < 0.8:
                    ca = ang + side * rnd.uniform(0.4, 0.85)
                    # keep shoots inside the tile, curving upward
                    grow(x + (x1 - x) * t, y + (y1 - y) * t, ca * 0.8 + (math.pi / 2) * 0.2, length * rnd.uniform(0.45, 0.6), w * 0.6, depth + 1)
    grow(ox, oy + 0.02, math.pi / 2, 0.5, 0.012, 0)
    grow(ox, oy + 0.15, math.pi / 2 + 0.75, 0.38, 0.009, 1)
    grow(ox, oy + 0.15, math.pi / 2 - 0.75, 0.38, 0.009, 1)
    for (x0, y0, x1, y1, w) in stems:
        s.add(quad_line(x0, y0, x1, y1, w, w * 0.6), 0.0, twig)
    # leaves: many along each stem, pointing outward; inner/lower ones darker (self shadowing)
    layer = 0.001
    NL = 1700
    for k in range(NL):
        x0, y0, x1, y1, w = stems[rnd.randrange(len(stems))]
        t = rnd.uniform(0.15, 1.0)
        bx, by = x0 + (x1 - x0) * t, y0 + (y1 - y0) * t
        stem_ang = math.atan2(y1 - y0, x1 - x0)
        ang = stem_ang + rnd.choice((-1, 1)) * rnd.uniform(0.3, 1.3)
        length = rnd.uniform(0.042, 0.068)
        pts = leaf_shape(bx, by, length, length * rnd.uniform(0.28, 0.38), ang)
        if any(abs(px - ox) > 0.49 or py < -0.497 or py > 0.497 for px, py in pts):
            continue
        r = math.hypot((bx - ox) / 0.45, (by - 0.02) / 0.48)
        k_ = 0.45 + 0.6 * layer + 0.15 * r + rnd.uniform(-0.15, 0.15)
        layer += 1 / NL
        s.add(pts, layer, palette[rnd.randrange(len(palette))](k_))
    return s.build(col)


def pine(col, palette, twig):
    """Tile spans x 0..1 (u 0.5..1), y -0.5..0.5. Branch base at x=0.01, y=0 (left middle), tip to the right."""
    rnd = random.Random(9)
    s = Sheet("Atlas_Pine")
    shoots = [(0.01, 0.0, 0.98, rnd.uniform(-0.03, 0.03), 0.014)]
    for i in range(9):
        t = 0.12 + i * 0.09
        for side in (1, -1):
            tt = t + (0.03 if side < 0 else 0)
            L = 0.36 * (1 - tt) + 0.08
            bx = 0.01 + 0.97 * tt
            shoots.append((bx, 0.0, bx + L * math.cos(0.75), side * L * math.sin(0.75), 0.006))
    layer = 0.0
    for (x0, y0, x1, y1, w) in shoots:
        s.add(quad_line(x0, y0, x1, y1, w, w * 0.5), layer, twig)
    for (x0, y0, x1, y1, w) in shoots:
        L = math.hypot(x1 - x0, y1 - y0)
        ang = math.atan2(y1 - y0, x1 - x0)
        n = int(L * 330)
        for i in range(n):
            t = i / n
            bx, by = x0 + (x1 - x0) * t, y0 + (y1 - y0) * t
            for side in (-1, 1):
                a = ang + side * rnd.uniform(0.6, 1.15) * (1 - 0.35 * t)
                nl = rnd.uniform(0.05, 0.075) * (1 - 0.35 * t) * (1.0 if w > 0.01 else 0.8)
                ex, ey = bx + math.cos(a) * nl, by + math.sin(a) * nl
                if not (0.0 < ex < 0.995 and -0.495 < ey < 0.495):
                    continue
                layer += 1e-5
                k_ = 0.6 + 0.5 * t + rnd.uniform(-0.12, 0.12)
                s.add(quad_line(bx, by, ex, ey, 0.0028, 0.0008), layer, palette[rnd.randrange(len(palette))](k_))
    return s.build(col)


def build():
    common.reset_scene()
    col = common.collection("COL_FoliageAtlas")
    rnd = random.Random(1)
    # palette materials are bucketed by brightness so the mesh needs only a few dozen materials
    def palette_for(base, name):
        cache = {}
        def get(k):
            b = round(max(0.35, min(1.35, k)) * 10) / 10
            v = rnd.randrange(3)
            key = (b, v)
            if key not in cache:
                cache[key] = flat_mat(f"{name}_{b}_{v}", shade(base, b, random.Random(hash(key) & 0xffff)))
            return cache[key]
        return [lambda k: get(k)]
    leaf_green = palette_for((0.085, 0.16, 0.035), "M_Leaf")
    leaf_yellow = palette_for((0.13, 0.17, 0.04), "M_LeafY")
    needle = palette_for((0.035, 0.085, 0.04), "M_Needle")
    twig = flat_mat("M_Twig", (0.09, 0.06, 0.04))
    common.step("building broadleaf cluster")
    a = broadleaf(col, leaf_green * 3 + leaf_yellow, twig)
    common.step("building pine branch")
    b = pine(col, needle, twig)

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in {e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items} else "BLENDER_EEVEE"
    scene.render.film_transparent = True
    scene.render.resolution_x, scene.render.resolution_y = 1024, 512
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.render.filter_size = 0.9
    cam_data = bpy.data.cameras.new("AtlasCam")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = 2.0
    cam = bpy.data.objects.new("AtlasCam", cam_data)
    cam.location = (0, 0, 5)
    col.objects.link(cam)
    scene.camera = cam
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    scene.render.filepath = OUT
    common.step("rendering atlas")
    bpy.ops.render.render(write_still=True)
    stats = {"out": OUT, "kb": round(os.path.getsize(OUT) / 1024, 1), "faces": [len(a.data.polygons), len(b.data.polygons)]}
    common.save_blend("foliage_atlas")
    common.show_in_viewport()
    return stats


def main():
    log = common.path("blender", "logs", "foliage_atlas")
    t0 = time.time()
    try:
        stats = build()
        stats["seconds"] = round(time.time() - t0, 1)
        with open(log + ".json", "w") as f:
            json.dump(stats, f, indent=2)
        open(log + ".status", "w").write("DONE")
    except Exception:
        import traceback
        traceback.print_exc()
        open(log + ".status", "w").write("FAILED\n" + traceback.format_exc())


main()
