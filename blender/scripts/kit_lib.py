"""Helpers for the environment kits (props, buildings, vegetation).

Every asset is built into ONE bmesh (with per-face material indices) so the game gets one object per asset,
ready for InstancedMesh. Origin = centre of the footprint on the ground. Asset "front" faces Blender -Y
(= three.js +Z after export).
"""
import json
import math
import os
import random
import sys
import time
import traceback

import bmesh
import bpy
from mathutils import Matrix, Vector

import common


# ------------------------------------------------------------------ materials
def mat(name, color, rough=0.6, metal=0.0, emission=None, strength=1.0, alpha=1.0):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    if not m.node_tree:
        m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")

    def put(names, value):
        for n in names:
            if n in b.inputs:
                b.inputs[n].default_value = value
                return

    put(["Base Color"], (*color, 1.0))
    put(["Roughness"], rough)
    put(["Metallic"], metal)
    if emission:
        put(["Emission Color", "Emission"], (*emission, 1.0))
        put(["Emission Strength"], strength)
    if alpha < 1.0:
        put(["Alpha"], alpha)
        for attr, val in (("surface_render_method", "BLENDED"), ("blend_method", "BLEND")):
            try:
                setattr(m, attr, val)
            except Exception:
                pass
    m.diffuse_color = (*color, alpha)
    return m


# ------------------------------------------------------------------ geometry
def T(x=0.0, y=0.0, z=0.0):
    return Matrix.Translation((x, y, z))


def S(x, y, z):
    return Matrix.Diagonal((x, y, z, 1.0))


def R(axis, angle):
    return Matrix.Rotation(angle, 4, axis)


class Asset:
    """Accumulates parts into one bmesh; each part gets a material slot and smooth/flat shading."""

    def __init__(self, name):
        self.name = name
        self.bm = bmesh.new()
        self.mats = []
        self.card_uvs = {}  # face index -> uv list (atlas cards); other faces get metre-scale box UVs
        self.card_nrm = {}  # face index -> fn(co) -> custom normal (foliage: crown-centre normals)
        self.card_ao = {}   # face index -> fn(co) -> 0..1 brightness, exported as vertex colour

    def _slot(self, m):
        if m not in self.mats:
            self.mats.append(m)
        return self.mats.index(m)

    def _merge(self, part, m, smooth):
        me = bpy.data.meshes.new("_tmp")
        part.to_mesh(me)
        part.free()
        before = len(self.bm.faces)
        self.bm.from_mesh(me)
        bpy.data.meshes.remove(me)
        self.bm.faces.ensure_lookup_table()
        idx = self._slot(m)
        for f in self.bm.faces[before:]:
            f.material_index = idx
            f.smooth = smooth

    def box(self, m, size, loc, rot=None, smooth=False):
        """size (x, y, z), loc = box centre."""
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        mat4 = T(*loc) @ (rot or Matrix.Identity(4)) @ S(*size)
        bmesh.ops.transform(bm, matrix=mat4, verts=bm.verts)
        self._merge(bm, m, smooth)

    def cyl(self, m, r1, h, base, r2=None, seg=12, rot=None, caps=True, smooth=True):
        """Cylinder/cone standing on `base` (its bottom centre), axis +Z before `rot`."""
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=caps, cap_tris=False, segments=seg, radius1=r1,
                              radius2=r1 if r2 is None else r2, depth=h)
        mat4 = T(*base) @ (rot or Matrix.Identity(4)) @ T(0, 0, h / 2)
        bmesh.ops.transform(bm, matrix=mat4, verts=bm.verts)
        self._merge(bm, m, smooth)

    def ico(self, m, r, loc, scale=(1, 1, 1), sub=1, jitter=0.0, seed=0, smooth=False):
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r)
        rnd = random.Random(seed)
        if jitter:
            for v in bm.verts:
                v.co *= 1.0 + rnd.uniform(-jitter, jitter)
        bmesh.ops.transform(bm, matrix=T(*loc) @ S(*scale), verts=bm.verts)
        self._merge(bm, m, smooth)

    def prism(self, m, profile, length, loc=(0, 0, 0), rot=None, smooth=False):
        """Extrude a closed (y, z) profile along X, centred, `length` long."""
        bm = bmesh.new()
        n = len(profile)
        a = [bm.verts.new((-length / 2, y, z)) for y, z in profile]
        b = [bm.verts.new((length / 2, y, z)) for y, z in profile]
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((a[i], a[j], b[j], b[i]))
        bm.faces.new(list(reversed(a)))
        bm.faces.new(b)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bmesh.ops.transform(bm, matrix=T(*loc) @ (rot or Matrix.Identity(4)), verts=bm.verts)
        self._merge(bm, m, smooth)

    def poly(self, m, pts, loc=(0, 0, 0), rot=None, thickness=0.02):
        """Flat polygon in the XZ plane (facing -Y), given as (x, z) points, extruded by `thickness` along +Y."""
        bm = bmesh.new()
        front = [bm.verts.new((x, 0, z)) for x, z in pts]
        back = [bm.verts.new((x, thickness, z)) for x, z in pts]
        bm.faces.new(front)
        bm.faces.new(list(reversed(back)))
        n = len(pts)
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((front[j], front[i], back[i], back[j]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bmesh.ops.transform(bm, matrix=T(*loc) @ (rot or Matrix.Identity(4)), verts=bm.verts)
        self._merge(bm, m, False)

    def torus(self, m, major, minor, loc, seg=14, ring=6, smooth=True):
        bm = bmesh.new()
        rows = []
        for i in range(seg):
            u = 2 * math.pi * i / seg
            row = []
            for j in range(ring):
                v = 2 * math.pi * j / ring
                r = major + minor * math.cos(v)
                row.append(bm.verts.new((r * math.cos(u), r * math.sin(u), minor * math.sin(v))))
            rows.append(row)
        for i in range(seg):
            for j in range(ring):
                a, b = rows[i][j], rows[(i + 1) % seg][j]
                c, d = rows[(i + 1) % seg][(j + 1) % ring], rows[i][(j + 1) % ring]
                bm.faces.new((a, b, c, d))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bmesh.ops.transform(bm, matrix=T(*loc), verts=bm.verts)
        self._merge(bm, m, smooth)

    def card(self, m, corners, uvs, nrm=None, ao=None):
        """Single quad with explicit UVs (texture atlas card), corners counter-clockwise.
        nrm(co) -> Vector: custom (bent) normal per corner; ao(co) -> brightness 0..1 as vertex colour."""
        vs = [self.bm.verts.new(c) for c in corners]
        f = self.bm.faces.new(vs)
        f.material_index = self._slot(m)
        f.smooth = True
        self.bm.faces.index_update()
        self.card_uvs[f.index] = uvs
        if nrm:
            self.card_nrm[f.index] = nrm
        if ao:
            self.card_ao[f.index] = ao

    def build(self, col):
        me = bpy.data.meshes.new(self.name)
        self.bm.normal_update()
        uv = self.bm.loops.layers.uv.verify()
        self.bm.faces.index_update()
        for f in self.bm.faces:
            explicit = self.card_uvs.get(f.index)
            if explicit:
                for loop, t in zip(f.loops, explicit):
                    loop[uv].uv = t
                continue
            n = f.normal
            ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
            for loop in f.loops:
                c = loop.vert.co
                # box projection in metres: walls get (horizontal, height), floors/roofs get (x, y)
                if az >= ax and az >= ay:
                    loop[uv].uv = (c.x, c.y)
                elif ax >= ay:
                    loop[uv].uv = (c.y * (1 if n.x > 0 else -1), c.z)
                else:
                    loop[uv].uv = (c.x * (-1 if n.y > 0 else 1), c.z)
        self.bm.to_mesh(me)
        self.bm.free()
        for m in self.mats:
            me.materials.append(m)
        if self.card_nrm:
            # custom split normals: bent card normals, everything else keeps its computed normal
            normals = [Vector(cn.vector) for cn in me.corner_normals]
            for poly in me.polygons:
                fn = self.card_nrm.get(poly.index)
                if fn:
                    for li in poly.loop_indices:
                        normals[li] = fn(Vector(me.vertices[me.loops[li].vertex_index].co)).normalized()
            me.normals_split_custom_set(normals)
        if self.card_ao:
            ca = me.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
            for poly in me.polygons:
                fn = self.card_ao.get(poly.index)
                for li in poly.loop_indices:
                    v = fn(Vector(me.vertices[me.loops[li].vertex_index].co)) if fn else 1.0
                    v = max(0.0, min(1.0, v))
                    ca.data[li].color = (v, v, v, 1.0)
            me.color_attributes.active_color = ca
            me.color_attributes.render_color_index = 0
        obj = bpy.data.objects.new(self.name, me)
        col.objects.link(obj)
        return obj


def tris(obj):
    return sum(len(p.vertices) - 2 for p in obj.data.polygons)


# ------------------------------------------------------------------ export / preview / run
def export_glb(objs, filepath, vertex_colors=False):
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    props = {p.identifier for p in bpy.ops.export_scene.gltf.get_rna_type().properties}
    kw = dict(filepath=filepath, export_format="GLB", use_selection=True, export_apply=True, export_yup=True,
              export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
              export_cameras=False, export_lights=False, export_animations=False, export_extras=False)
    if vertex_colors:  # Blender 4.2+: 'ACTIVE' exports the active colour attribute even if no material uses it
        kw.update(export_vertex_color="ACTIVE", export_all_vertex_colors=False, export_colors=True)
    bpy.ops.export_scene.gltf(**{k: v for k, v in kw.items() if k in props})
    kb = os.path.getsize(filepath) / 1024
    print(f"[apex] exported {filepath} ({kb:.0f} KB)")
    return round(kb, 1)


def layout_row(objs, gap=2.0, y=0.0):
    """Spread objects along X for viewing (after export)."""
    x = 0.0
    for o in objs:
        w = o.dimensions.x
        o.location = (x + w / 2, y, 0)
        x += w + gap
    return x


def render_preview(name, objs, height_hint=8.0):
    scene = bpy.context.scene
    col = common.collection("COL_Studio")
    for o in list(col.objects):  # one studio at a time
        bpy.data.objects.remove(o)
    xs = [o.location.x for o in objs]
    cy = objs[0].location.y
    span = (max(xs) - min(xs)) + max(o.dimensions.x for o in objs)
    cx = (max(xs) + min(xs)) / 2
    bpy.ops.mesh.primitive_plane_add(size=max(80, span * 1.6), location=(cx, cy, 0))
    floor = common.link(bpy.context.active_object, col)
    floor.data.materials.append(mat("MAT_StudioFloor", (0.32, 0.34, 0.30), rough=0.9))
    world = bpy.data.worlds.get("World") or bpy.data.worlds.new("World")
    scene.world = world
    if not world.node_tree:
        world.use_nodes = True
    bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs[0].default_value = (0.62, 0.7, 0.82, 1)
    bg.inputs[1].default_value = 0.9
    bpy.ops.object.light_add(type="SUN", location=(cx, cy - 20, 30))
    sun = common.link(bpy.context.active_object, col)
    sun.data.energy = 3.5
    sun.rotation_euler = (math.radians(50), math.radians(10), math.radians(-35))
    bpy.ops.object.camera_add()
    cam = common.link(bpy.context.active_object, col)
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = span * 1.08
    cam.location = (cx, cy - 60, 40)
    cam.rotation_euler = (math.radians(58), 0, 0)
    tgt_z = height_hint * 0.45
    # aim at the middle of the row
    direction = Vector((cx, cy, tgt_z)) - cam.location
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam
    engines = {e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items}
    scene.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in engines else "BLENDER_EEVEE"
    try:
        scene.eevee.taa_render_samples = 32
    except Exception:
        pass
    scene.render.resolution_x, scene.render.resolution_y = 1600, 640
    out = common.path("blender", "previews", f"{name}.png")
    scene.render.filepath = out
    bpy.ops.render.render(write_still=True)
    common.step(f"rendered preview {out}")
    return out


def run(name, build_fn):
    """build_fn() -> dict of stats. Writes blender/logs/<name>.json + .status (DONE/FAILED)."""
    log = []
    t0 = time.time()
    try:
        common.reset_scene()
        stats = build_fn()
        stats["seconds"] = round(time.time() - t0, 1)
        with open(common.path("blender", "logs", f"{name}.json"), "w") as fh:
            json.dump(stats, fh, indent=2)
        print("[apex] STATS " + json.dumps(stats))
        common.save_blend(name)
        log.append("DONE")
        common.show_in_viewport()
    except Exception:
        tb = traceback.format_exc()
        print(tb)
        log.append("FAILED\n" + tb)
    with open(common.path("blender", "logs", f"{name}.status"), "w") as fh:
        fh.write("\n".join(log))
    if common.is_headless() and log and log[-1].startswith("FAILED"):
        sys.exit(1)
