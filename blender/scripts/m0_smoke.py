"""M0 smoke test: proves headless + visible Blender runs work and fixes the scale/axis convention.

Builds a 1:1 sports-coupe proportion blockout (4.45 m x 1.90 m x 1.25 m, wheelbase 2.65 m),
saves blender/source/m0_smoke.blend and renders a small Eevee preview.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402
import common  # noqa: E402

scene = common.reset_scene()
col_ref = common.collection("COL_ScaleRef")

# Ground
bpy.ops.mesh.primitive_plane_add(size=12, location=(0, 0, 0))
ground = common.link(bpy.context.active_object, col_ref)
ground.name = "SM_Ground"

# Body blockout (forward = -Y)
L, W, H, WB, R = 4.45, 1.90, 1.25, 2.65, 0.33
bpy.ops.mesh.primitive_cube_add(location=(0, 0, R + (H - R) / 2))
body = common.link(bpy.context.active_object, col_ref)
body.name = "SM_Blockout_Body"
body.scale = (W / 2, L / 2, (H - R) / 2)
bpy.ops.object.transform_apply(scale=True)

# Wheels
for name, x, y in (("FL", -0.8, -WB / 2), ("FR", 0.8, -WB / 2), ("RL", -0.8, WB / 2), ("RR", 0.8, WB / 2)):
    bpy.ops.mesh.primitive_cylinder_add(radius=R, depth=0.24, vertices=32,
                                        location=(x, y, R), rotation=(0, 1.5708, 0))
    common.link(bpy.context.active_object, col_ref).name = f"SM_Blockout_Wheel_{name}"

# Front marker so the forward axis is obvious
bpy.ops.mesh.primitive_cone_add(radius1=0.25, depth=0.5, location=(0, -L / 2 - 0.6, 0.25),
                                rotation=(1.5708, 0, 0))
common.link(bpy.context.active_object, col_ref).name = "SM_ForwardMarker"

# Light + camera for the preview
bpy.ops.object.light_add(type="SUN", location=(4, -4, 8), rotation=(0.8, 0.2, 0.6))
bpy.context.active_object.data.energy = 3.0
bpy.ops.object.camera_add(location=(6.5, -7.5, 3.2), rotation=(1.25, 0, 0.72))
scene.camera = bpy.context.active_object

scene.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in {
    e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items} else "BLENDER_EEVEE"
scene.render.resolution_x, scene.render.resolution_y = 640, 360
scene.render.filepath = common.path("blender", "previews", "m0_smoke.png")

common.save_blend("m0_smoke")
bpy.ops.render.render(write_still=True)
print(f"[apex] preview {scene.render.filepath}")
print(f"[apex] blender {bpy.app.version_string}, engine {scene.render.engine}")
common.show_in_viewport()
