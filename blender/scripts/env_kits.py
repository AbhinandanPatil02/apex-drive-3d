"""Environment kits for Apex Drive 3D -> public/assets/models/env/{props,buildings,vegetation}.glb

Run visibly:  .\\blender\\run.ps1 -Script env_kits.py
Original, generic designs (no brands). Each asset = one object, origin on the ground, front facing -Y.
"""
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(__file__))

import bpy  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

import common  # noqa: E402
import kit_lib as K  # noqa: E402
from kit_lib import R, S, T, mat  # noqa: E402

ENV = ("public", "assets", "models", "env")


def materials():
    return dict(
        concrete=mat("MAT_Concrete", (0.58, 0.58, 0.56), rough=0.85),
        concrete_dark=mat("MAT_ConcreteDark", (0.36, 0.36, 0.35), rough=0.9),
        steel=mat("MAT_Steel", (0.62, 0.64, 0.66), rough=0.4, metal=0.85),
        steel_dark=mat("MAT_SteelDark", (0.16, 0.17, 0.18), rough=0.45, metal=0.7),
        lamp=mat("MAT_Lamp", (1.0, 0.92, 0.78), rough=0.3, emission=(1.0, 0.86, 0.62), strength=1.0),
        rubber=mat("MAT_Rubber", (0.04, 0.04, 0.045), rough=0.8),
        orange=mat("MAT_Orange", (0.9, 0.28, 0.04), rough=0.55),
        white=mat("MAT_White", (0.85, 0.85, 0.83), rough=0.5),
        black=mat("MAT_Black", (0.03, 0.03, 0.03), rough=0.6),
        red=mat("MAT_Red", (0.62, 0.05, 0.04), rough=0.5),
        blue=mat("MAT_SignBlue", (0.03, 0.17, 0.48), rough=0.5),
        gantry_lights=mat("MAT_GantryLights", (0.35, 0.02, 0.02), rough=0.3, emission=(1.0, 0.06, 0.04), strength=1.0),
        cladding=mat("MAT_Cladding", (0.78, 0.8, 0.82), rough=0.45, metal=0.6),
        door=mat("MAT_RollerDoor", (0.28, 0.3, 0.33), rough=0.5, metal=0.6),
        glass=mat("MAT_GlassDark", (0.05, 0.08, 0.1), rough=0.08, metal=0.6),
        seats=mat("MAT_Seats", (0.08, 0.22, 0.5), rough=0.55),
        render=mat("MAT_Render", (0.86, 0.84, 0.78), rough=0.9),
        roof_tiles=mat("MAT_RoofTiles", (0.38, 0.12, 0.08), rough=0.8),
        wood=mat("MAT_Wood", (0.33, 0.22, 0.13), rough=0.85),
        bark=mat("MAT_Bark", (0.11, 0.075, 0.05), rough=0.95),
        pine=mat("MAT_PineNeedles", (0.06, 0.13, 0.06), rough=0.9),
        leaves=mat("MAT_Leaves", (0.11, 0.2, 0.06), rough=0.85),
        bush=mat("MAT_BushLeaves", (0.13, 0.19, 0.07), rough=0.9),
        rock=mat("MAT_Rock", (0.4, 0.39, 0.36), rough=0.9),
    )


# =========================================================================== PROPS
def build_props(M, col):
    objs = []

    a = K.Asset("SM_StreetLight")  # 8.6 m pole, arm reaching over the road (towards -Y)
    a.cyl(M["concrete_dark"], 0.28, 0.45, (0, 0, 0), seg=10)
    a.cyl(M["steel"], 0.11, 8.2, (0, 0, 0.45), r2=0.07, seg=10)
    a.cyl(M["steel"], 0.055, 2.5, (0, 0, 8.45), seg=8, rot=R("X", math.radians(98)))
    a.box(M["steel_dark"], (0.42, 0.9, 0.16), (0, -2.55, 8.12))
    a.box(M["lamp"], (0.34, 0.76, 0.03), (0, -2.55, 8.03))
    objs.append(a.build(col))

    a = K.Asset("SM_Barrier")  # 3 m concrete jersey barrier along X
    prof = [(-0.3, 0), (0.3, 0), (0.3, 0.08), (0.12, 0.33), (0.075, 0.81), (-0.075, 0.81), (-0.12, 0.33), (-0.3, 0.08)]
    a.prism(M["concrete"], prof, 2.98)
    objs.append(a.build(col))

    a = K.Asset("SM_TyreStack")  # 4 stacked tyres, painted top band
    for i in range(4):
        a.torus(M["white"] if i == 3 else M["rubber"], 0.27, 0.1, (0, 0, 0.1 + i * 0.2), seg=14, ring=6)
    objs.append(a.build(col))

    a = K.Asset("SM_Cone")
    a.box(M["rubber"], (0.38, 0.38, 0.03), (0, 0, 0.015))
    a.cyl(M["orange"], 0.15, 0.68, (0, 0, 0.03), r2=0.028, seg=12)
    a.cyl(M["white"], 0.112, 0.13, (0, 0, 0.3), r2=0.088, seg=12, caps=False)
    objs.append(a.build(col))

    for name, d in (("SM_Sign_ChevronL", 1), ("SM_Sign_ChevronR", -1)):
        a = K.Asset(name)  # corner chevron board: white arrows on red, pointing the way the road turns
        for x in (-0.45, 0.45):
            a.box(M["steel"], (0.06, 0.06, 1.75), (x, 0.05, 0.875))
        a.box(M["red"], (1.3, 0.04, 0.8), (0, 0, 1.4))
        for k in (-0.32, 0.12):
            pts = [(k, 1.08), (k + 0.16, 1.08), (k + 0.34, 1.4), (k + 0.16, 1.72), (k, 1.72), (k + 0.18, 1.4)]
            if d < 0:
                pts = [(-x, z) for x, z in reversed(pts)]
            a.poly(M["white"], pts, loc=(0, -0.025, 0))
        objs.append(a.build(col))

    for n in (3, 2, 1):  # braking-distance boards: 300 / 200 / 100 m (bars)
        a = K.Asset(f"SM_Sign_Marker{n}")
        a.box(M["steel"], (0.07, 0.07, 1.9), (0, 0.05, 0.95))
        a.box(M["white"], (0.7, 0.04, 1.0), (0, 0, 1.45))
        for k in range(n):
            a.box(M["black"], (0.12, 0.01, 0.8), (-0.21 * (n - 1) / 2 + k * 0.21, -0.025, 1.45))
        objs.append(a.build(col))

    a = K.Asset("SM_Sign_Junction")  # blue direction sign (white bent arrow) for the hill road
    a.box(M["steel"], (0.08, 0.08, 2.9), (0, 0.06, 1.45))
    a.box(M["blue"], (1.3, 0.04, 0.95), (0, 0, 2.35))
    a.box(M["white"], (0.12, 0.01, 0.55), (-0.15, -0.025, 2.2))
    a.poly(M["white"], [(-0.21, 2.47), (0.18, 2.47), (0.18, 2.6), (0.42, 2.41), (0.18, 2.22), (0.18, 2.35), (-0.21, 2.35)],
           loc=(0, -0.025, 0))
    objs.append(a.build(col))

    a = K.Asset("SM_Gantry_Start")  # start/finish gantry spanning a 13 m road (+ margins)
    for x in (-8.0, 8.0):
        a.box(M["steel_dark"], (0.5, 0.5, 7.0), (x, 0, 3.5))
        a.box(M["concrete"], (0.9, 0.9, 0.4), (x, 0, 0.2))
    a.box(M["steel_dark"], (16.5, 0.7, 1.5), (0, 0, 6.6))
    a.box(M["white"], (9.0, 0.06, 0.55), (0, -0.38, 6.85))
    for i in range(5):  # start lights
        a.box(M["black"], (0.55, 0.3, 0.55), (-1.4 + i * 0.7, -0.45, 5.75))
        a.cyl(M["gantry_lights"], 0.16, 0.04, (-1.4 + i * 0.7, -0.6, 5.75), seg=10, rot=R("X", math.radians(90)))
    objs.append(a.build(col))

    return objs


# =========================================================================== BUILDINGS
def build_buildings(M, col):
    objs = []

    a = K.Asset("SM_PitGarage")  # 6 garages, 40 x 12 m, doors face -Y (the pit lane / road)
    W, D, H = 40.0, 12.0, 5.4
    a.box(M["cladding"], (W, D - 0.4, H), (0, 0.2, H / 2))  # shell (back/sides/roof)
    a.box(M["concrete"], (W + 0.4, 0.5, 1.7), (0, -D / 2 + 0.25, H - 0.85))  # lintel band
    a.box(M["steel_dark"], (W + 0.4, 0.06, 0.8), (0, -D / 2 - 0.01, H - 0.85))  # signage strip
    for i in range(7):
        x = -W / 2 + i * (W / 6)
        a.box(M["concrete"], (0.7, 0.5, H - 1.7), (x, -D / 2 + 0.25, (H - 1.7) / 2))
    for i in range(6):
        x = -W / 2 + (i + 0.5) * (W / 6)
        a.box(M["door"], (W / 6 - 0.7, 0.1, H - 1.7), (x, -D / 2 + 0.45, (H - 1.7) / 2))
    a.box(M["cladding"], (W + 2, 3.2, 0.22), (0, -D / 2 - 1.5, H + 0.05))  # canopy over the pit lane
    a.box(M["glass"], (W - 2, 0.05, 1.0), (0, D / 2 + 0.01, H - 1.4))  # rear office windows
    objs.append(a.build(col))

    a = K.Asset("SM_Grandstand")  # 40 m, 10 tiers rising away from the track (-Y = track side)
    W = 40.0
    for i in range(10):
        y = -5.5 + i * 1.1
        z = 1.0 + i * 0.5
        a.box(M["concrete"], (W, 1.1, z), (0, y, z / 2))
        a.box(M["seats"], (W - 0.6, 0.5, 0.35), (0, y + 0.15, z + 0.17))
    a.box(M["concrete"], (W, 0.4, 10.5), (0, 5.8, 5.25))  # back wall
    for x in (-W / 2, W / 2):
        a.prism(M["concrete"], [(-6.05, 0), (6.0, 0), (6.0, 10.5), (-6.05, 1.0)], 0.4, loc=(x, 0, 0), rot=None)
    for i in range(6):
        a.box(M["steel_dark"], (0.35, 0.35, 10.6), (-W / 2 + 1 + i * (W - 2) / 5, 5.4, 5.3))
    a.box(M["cladding"], (W + 1.5, 13.5, 0.3), (0, -0.6, 10.9), rot=R("X", math.radians(-6)))  # roof, sloping to front
    a.box(M["white"], (W - 4, 0.05, 1.0), (0, -6.06, 0.5))  # front fascia
    objs.append(a.build(col))

    a = K.Asset("SM_ControlTower")
    a.box(M["concrete"], (5.5, 5.5, 7.5), (0, 0, 3.75))
    a.box(M["glass"], (7.4, 7.4, 2.8), (0, 0, 7.5 + 1.4))
    for x in (-3.65, 3.65):
        for y in (-3.65, 3.65):
            a.box(M["steel_dark"], (0.2, 0.2, 2.8), (x, y, 8.9))
    a.box(M["cladding"], (8.6, 8.6, 0.35), (0, 0, 10.45))
    a.box(M["steel_dark"], (8.0, 8.0, 0.25), (0, 0, 7.6))
    a.box(M["steel"], (0.08, 0.08, 3.0), (2.5, 2.5, 12.1))  # antenna
    objs.append(a.build(col))

    a = K.Asset("SM_Shed")  # small metal shed with a gable roof
    a.box(M["cladding"], (5.0, 4.0, 2.6), (0, 0, 1.3))
    a.prism(M["cladding"], [(-2.0, 2.6), (2.0, 2.6), (0.0, 3.5)], 5.0)
    a.prism(M["steel_dark"], [(-2.2, 2.55), (0.0, 3.55), (2.2, 2.55), (2.2, 2.65), (0.0, 3.68), (-2.2, 2.65)], 5.3)
    a.box(M["door"], (2.4, 0.06, 2.2), (0, -2.02, 1.1))
    objs.append(a.build(col))

    a = K.Asset("SM_House")  # rural house: rendered walls, tiled roof, chimney
    a.box(M["render"], (9.0, 7.0, 3.2), (0, 0, 1.6))
    a.prism(M["render"], [(-3.5, 3.2), (3.5, 3.2), (0.0, 5.6)], 9.0)
    a.prism(M["roof_tiles"], [(-3.9, 3.0), (0.0, 5.75), (3.9, 3.0), (3.9, 3.18), (0.0, 5.95), (-3.9, 3.18)], 9.6)
    a.box(M["concrete_dark"], (0.7, 0.7, 2.4), (2.8, 1.4, 5.0))
    for x in (-3.0, 0.0, 3.0):
        a.box(M["glass"], (1.2, 0.06, 1.2), (x, -3.52, 1.8))
        a.box(M["white"], (1.4, 0.08, 0.1), (x, -3.54, 1.15))
    a.box(M["wood"], (1.0, 0.06, 2.1), (-1.5, 3.52, 1.05))
    objs.append(a.build(col))

    return objs


# =========================================================================== VEGETATION
ATLAS = common.path("public", "assets", "textures", "foliage", "leaves.png")
IMPOSTOR = common.path("public", "assets", "textures", "foliage", "impostor_{}.png")
BROAD_UV = [(0.0, 0.0), (0.5, 0.0), (0.5, 1.0), (0.0, 1.0)]  # twig base = bottom centre of the left tile
PINE_UV = [(0.5, 0.0), (0.5, 1.0), (1.0, 1.0), (1.0, 0.0)]   # branch base = left middle of the right tile


def image_material(name, path):
    """Alpha cut-out material from an RGBA texture (foliage atlas, tree impostors)."""
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(path, check_existing=True)
    tex.image.reload()
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
    bsdf.inputs["Roughness"].default_value = 0.85
    for attr, val in (("surface_render_method", "DITHERED"), ("blend_method", "CLIP")):
        try:
            setattr(m, attr, val)
        except Exception:
            pass
    m.use_backface_culling = False
    return m


def foliage_material():
    return image_material("MAT_Foliage", ATLAS)


def _frame(d, roll):
    """card axes: d = growth direction, w = width axis rotated by roll around d"""
    d = Vector(d).normalized()
    ref = Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((1, 0, 0))
    w = d.cross(ref).normalized()
    return d, (Matrix.Rotation(roll, 3, d) @ w).normalized()


def leaf_card(a, m, uv, base, d, roll, size, nrm, ao, cross=True):
    """Foliage card from `base` growing along d; with cross=True a second card at 90 deg gives volume from any side."""
    for r in ((roll, roll + math.pi / 2) if cross else (roll,)):
        dd, w = _frame(d, r)
        b = Vector(base)
        h = w * size / 2
        a.card(m, [b - h, b + h, b + h + dd * size, b - h + dd * size], uv, nrm, ao)


def crown_normal(centre, up=0.35, squash=(1.0, 1.0, 1.0)):
    """Normals pointing out from the crown centre (soft, volumetric lighting instead of flat card shading)."""
    c = Vector(centre)

    def fn(co):
        d = co - c
        d = Vector((d.x / squash[0], d.y / squash[1], d.z / squash[2]))
        if d.length < 1e-3:
            d = Vector((0, 0, 1))
        return d.normalized() + Vector((0, 0, up))
    return fn


def pine_normal(co):
    """cone crown: outward from the trunk axis, tilted up"""
    d = Vector((co.x, co.y, 0))
    d = d.normalized() if d.length > 0.05 else Vector((0, 0, 0))
    return d + Vector((0, 0, 0.75))


def dilate_png(path, iterations=10):
    """Bleed leaf colours into the transparent area so mipmaps/alpha-test edges don't turn dark or white."""
    import numpy as np
    img = bpy.data.images.load(path, check_existing=False)
    w, h = img.size
    px = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(h, w, 4)
    known = px[..., 3] > 0.02
    rgb = px[..., :3] * known[..., None]
    for _ in range(iterations):
        acc = np.zeros_like(rgb)
        cnt = np.zeros(known.shape, np.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            acc += np.roll(np.roll(rgb, dy, 0), dx, 1)
            cnt += np.roll(np.roll(known, dy, 0), dx, 1)
        grow = (~known) & (cnt > 0)
        rgb[grow] = acc[grow] / cnt[grow][:, None]
        known = known | grow
    px[..., :3] = np.where(known[..., None], rgb, px[..., :3])
    img.pixels.foreach_set(px.ravel())
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)


def render_impostor(obj, kind, ppm=40):
    """Render obj from the front (orthographic, unlit albedo x vertex AO, transparent) -> impostor PNG.
    Returns (x0, x1, z0, z1) of the rendered area in metres."""
    scene = bpy.context.scene
    col = common.collection("COL_ImpostorStudio")
    tmp = obj.copy()
    tmp.data = obj.data.copy()
    col.objects.link(tmp)
    # unlit stand-in materials: foliage = texture x vertex AO, the rest = flat base colour
    for i, src in enumerate(tmp.data.materials):
        m = bpy.data.materials.new(f"_imp_{src.name}")
        m.use_nodes = True
        nt = m.node_tree
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        em = nt.nodes.new("ShaderNodeEmission")
        if src.name == "MAT_Foliage":
            tex = nt.nodes.new("ShaderNodeTexImage")
            tex.image = bpy.data.images.load(ATLAS, check_existing=True)
            vc = nt.nodes.new("ShaderNodeVertexColor")
            vc.layer_name = "Col"
            mul = nt.nodes.new("ShaderNodeVectorMath")
            mul.operation = "MULTIPLY"
            nt.links.new(tex.outputs["Color"], mul.inputs[0])
            nt.links.new(vc.outputs["Color"], mul.inputs[1])
            nt.links.new(mul.outputs[0], em.inputs["Color"])
            tr = nt.nodes.new("ShaderNodeBsdfTransparent")
            mix = nt.nodes.new("ShaderNodeMixShader")
            nt.links.new(tex.outputs["Alpha"], mix.inputs[0])
            nt.links.new(tr.outputs[0], mix.inputs[1])
            nt.links.new(em.outputs[0], mix.inputs[2])
            nt.links.new(mix.outputs[0], out.inputs[0])
        else:
            em.inputs["Color"].default_value = tuple(src.diffuse_color[:3]) + (1.0,)
            nt.links.new(em.outputs[0], out.inputs[0])
        tmp.data.materials[i] = m
    hidden = [o for o in scene.objects if o is not tmp and not o.hide_render]
    for o in hidden:
        o.hide_render = True
    xs = [v.co.x for v in tmp.data.vertices]
    zs = [v.co.z for v in tmp.data.vertices]
    x0, x1, z0, z1 = min(xs) - 0.1, max(xs) + 0.1, 0.0, max(zs) + 0.1
    W, H = x1 - x0, z1 - z0
    cam = bpy.data.objects.new("_ImpCam", bpy.data.cameras.new("_ImpCam"))
    col.objects.link(cam)
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = max(W, H)
    cam.location = ((x0 + x1) / 2, -60, (z0 + z1) / 2)
    cam.rotation_euler = (math.radians(90), 0, 0)
    prev_cam, prev_ft = scene.camera, scene.render.film_transparent
    scene.camera = cam
    engines = {e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items}
    scene.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in engines else "BLENDER_EEVEE"
    scene.render.film_transparent = True
    scene.render.resolution_x = int(round(W * ppm / 4)) * 4
    scene.render.resolution_y = int(round(H * ppm / 4)) * 4
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    path = IMPOSTOR.format(kind)
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    dilate_png(path)
    common.step(f"impostor {kind}: {scene.render.resolution_x}x{scene.render.resolution_y} px, {W:.1f} x {H:.1f} m")
    # restore
    for o in hidden:
        o.hide_render = False
    scene.camera, scene.render.film_transparent = prev_cam, prev_ft
    scene.view_settings.view_transform = "AgX" if "AgX" in [i.identifier for i in scene.view_settings.bl_rna.properties["view_transform"].enum_items] else "Filmic"
    mats = list(tmp.data.materials)
    me = tmp.data
    bpy.data.objects.remove(tmp)
    bpy.data.meshes.remove(me)
    bpy.data.objects.remove(cam)
    for m in mats:
        bpy.data.materials.remove(m)
    return x0, x1, z0, z1


def impostor_asset(name, kind, box, col):
    """Two crossed textured quads (each split down the middle so the centre gets an 'up' normal)."""
    x0, x1, z0, z1 = box
    m = image_material(f"MAT_Impostor_{kind.capitalize()}", IMPOSTOR.format(kind))
    a = K.Asset(name)
    half = max(abs(x0), abs(x1)) or 1.0

    def nrm(co):
        r = Vector((co.x, co.y, 0)) / half
        return r * 0.8 + Vector((0, 0, 0.55))
    xm = 0.0
    um = (xm - x0) / (x1 - x0)
    for rot in (0.0, math.pi / 2):
        Rz = Matrix.Rotation(rot, 3, "Z")
        for (xa, xb, ua, ub) in ((x0, xm, 0.0, um), (xm, x1, um, 1.0)):
            corners = [Rz @ Vector((xa, 0, z0)), Rz @ Vector((xb, 0, z0)), Rz @ Vector((xb, 0, z1)), Rz @ Vector((xa, 0, z1))]
            a.card(m, corners, [(ua, 0), (ub, 0), (ub, 1), (ua, 1)], nrm)
    return a.build(col)


def build_vegetation(M, col):
    objs = []
    dilate_png(ATLAS)
    F = foliage_material()

    def broad(name, lod):
        rnd = random.Random(31)
        a = K.Asset(name)
        a.cyl(M["bark"], 0.3, 3.8, (0, 0, 0), r2=0.2, seg=8 if lod == 0 else 5)
        cz, rad = 6.1, Vector((2.5, 2.5, 1.75))  # crown centre and radii
        if lod == 0:  # scaffold branches up into the crown
            for k in range(6):
                ang = k * 2.4 + rnd.uniform(-0.3, 0.3)
                a.cyl(M["bark"], 0.13, 2.9, (0, 0, 3.3), r2=0.04, seg=5, rot=R("Z", ang) @ R("Y", rnd.uniform(0.45, 0.85)))
        nrm = crown_normal((0, 0, cz - 0.6), up=0.3)

        def ao(co):
            d = co - Vector((0, 0, cz))
            r = math.sqrt((d.x / rad.x) ** 2 + (d.y / rad.y) ** 2 + (d.z / rad.z) ** 2)
            return 0.5 + 0.38 * min(1.0, r / 1.25) + 0.12 * max(-1.0, min(1.0, d.z / rad.z))
        n = 120 if lod == 0 else 34
        golden = math.pi * (3 - math.sqrt(5))
        for i in range(n):
            y = 1 - (i + 0.5) / n * 1.8  # fibonacci sphere, bottom cap left open
            r = math.sqrt(max(0.0, 1 - y * y))
            th = i * golden
            dvec = Vector((math.cos(th) * r, math.sin(th) * r, y))
            f = rnd.uniform(0.25, 0.8) if lod == 0 else rnd.uniform(0.35, 0.6)
            base = Vector((dvec.x * rad.x, dvec.y * rad.y, dvec.z * rad.z)) * f + Vector((0, 0, cz - 0.7))
            grow = (dvec + Vector((0, 0, 0.5)) + Vector((rnd.uniform(-.35, .35), rnd.uniform(-.35, .35), 0))).normalized()
            size = rnd.uniform(2.0, 2.6) if lod == 0 else rnd.uniform(2.9, 3.4)
            leaf_card(a, F, BROAD_UV, base, grow, rnd.uniform(-0.9, 0.9), size, nrm, ao)
        return a.build(col)

    def pine(name, lod):
        rnd = random.Random(17)
        a = K.Asset(name)
        H = 12.5
        a.cyl(M["bark"], 0.27, H, (0, 0, 0), r2=0.04, seg=7 if lod == 0 else 5)
        levels, per = (15, 7) if lod == 0 else (10, 6)

        def ao(co):
            r = math.hypot(co.x, co.y)
            t = max(0.0, min(1.0, (co.z - 1.8) / (H - 2.5)))
            Lmax = 3.6 * (1 - t) ** 0.9 + 0.7
            return 0.42 + 0.43 * min(1.0, r / Lmax) + 0.15 * t
        for li in range(levels):
            t = li / (levels - 1)
            z = 1.8 + t * (H - 3.0) + rnd.uniform(-0.15, 0.15)
            L = 3.6 * (1 - t) ** 0.9 + 0.7
            for k in range(per):
                ang = (k + (li % 2) * 0.5) / per * 2 * math.pi + rnd.uniform(-0.25, 0.25)
                droop = math.radians(rnd.uniform(-20, -6) + 16 * t)
                d = Vector((math.cos(ang) * math.cos(droop), math.sin(ang) * math.cos(droop), math.sin(droop)))
                size = L * rnd.uniform(0.92, 1.08) * (1.15 if lod else 1.0)
                leaf_card(a, F, PINE_UV, (0, 0, z), d, rnd.uniform(-0.3, 0.3), size, pine_normal, ao)
        for k in range(2):  # leader at the top
            leaf_card(a, F, PINE_UV, (0, 0, H - 1.4), (0.04 * (k - 0.5), 0, 1), k * math.pi / 2, 1.6, pine_normal, ao, cross=False)
        return a.build(col)

    pine0, broad0 = pine("SM_Tree_Pine", 0), broad("SM_Tree_Broad", 0)
    objs += [pine0, pine("SM_Tree_Pine_LOD1", 1), broad0, broad("SM_Tree_Broad_LOD1", 1)]
    common.step("trees built; rendering far-LOD impostors")
    objs.append(impostor_asset("SM_Tree_Pine_LOD2", "pine", render_impostor(pine0, "pine"), col))
    objs.append(impostor_asset("SM_Tree_Broad_LOD2", "broad", render_impostor(broad0, "broad"), col))

    a = K.Asset("SM_Bush")
    rnd = random.Random(3)
    bnrm = crown_normal((0, 0, 0.1), up=0.4, squash=(1, 1, 0.7))
    for i in range(16):
        ang = i * 2.39996
        dvec = Vector((math.cos(ang), math.sin(ang), rnd.uniform(0.5, 1.4))).normalized()
        leaf_card(a, F, BROAD_UV, Vector((dvec.x * 0.3, dvec.y * 0.3, 0.02)), dvec, rnd.uniform(-1, 1),
                  rnd.uniform(1.0, 1.45), bnrm, lambda co: 0.55 + 0.35 * min(1.0, co.z / 1.2))
    objs.append(a.build(col))

    a = K.Asset("SM_Rock")
    a.ico(M["rock"], 1.0, (0, 0, 0.25), scale=(1.3, 1.0, 0.6), sub=2, jitter=0.2, seed=42)
    objs.append(a.build(col))
    return objs


# =========================================================================== main
def build():
    M = materials()
    stats = {}
    kits = (("props", build_props), ("buildings", build_buildings), ("vegetation", build_vegetation))
    shown = []
    for row, (kit, fn) in enumerate(kits):
        col = common.collection(f"COL_{kit.capitalize()}")
        objs = fn(M, col)
        common.step(f"{kit}: built {len(objs)} assets")
        kb = K.export_glb(objs, common.path(*ENV, f"{kit}.glb"), vertex_colors=(kit == "vegetation"))
        stats[kit] = {"kb": kb, "assets": {o.name: K.tris(o) for o in objs}}
        common.step(f"{kit}: exported {kb} KB")
        # lay out for the viewport/preview (after export, so exported origins stay at 0)
        K.layout_row(objs, gap=3.0 if kit != "props" else 1.5, y=row * 30.0)
        shown.append((kit, objs))
    for kit, objs in shown:
        for o in [o for k, oo in shown if k != kit for o in oo]:
            o.hide_render = True
        for o in objs:
            o.hide_render = False
        stats[kit]["preview"] = K.render_preview(f"env_{kit}", objs, height_hint=12 if kit == "buildings" else 6)
    for kit, objs in shown:
        for o in objs:
            o.hide_render = False
    return stats


K.run("env_kits", build)
