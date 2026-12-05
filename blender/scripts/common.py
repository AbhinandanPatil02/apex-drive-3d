"""Shared helpers for Apex Drive 3D Blender asset scripts.

Conventions (see CLAUDE.md):
  * 1 Blender unit = 1 metre.
  * Blender +Z up, vehicle forward = Blender -Y. The glTF exporter (+Y up) turns that into
    three.js +Z forward, +Y up.
  * Object origin: centre of the car's footprint on the ground plane (z = 0).
  * Collections use the COL_ prefix, meshes SM_, materials MAT_.
"""
import os
import sys

import bpy

ROOT = os.environ.get("APEX_ROOT") or os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..")
)


def script_args():
    """Arguments passed after '--' on the Blender command line."""
    argv = sys.argv
    return argv[argv.index("--") + 1:] if "--" in argv else []


def is_headless():
    return bpy.app.background


def reset_scene():
    # Clear data in place (safer than reloading factory settings while the UI is open).
    for coll in (bpy.data.objects, bpy.data.meshes, bpy.data.materials, bpy.data.cameras,
                 bpy.data.lights, bpy.data.curves, bpy.data.images):
        for block in list(coll):
            coll.remove(block)
    for col in list(bpy.data.collections):
        bpy.data.collections.remove(col)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    return scene


def collection(name, parent=None):
    col = bpy.data.collections.get(name) or bpy.data.collections.new(name)
    parent = parent or bpy.context.scene.collection
    if col.name not in parent.children:
        parent.children.link(col)
    return col


def link(obj, col):
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)
    return obj


def path(*parts):
    p = os.path.join(ROOT, *parts)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    return p


def save_blend(name):
    out = path("blender", "source", f"{name}.blend")
    bpy.ops.wm.save_as_mainfile(filepath=out)
    print(f"[apex] saved {out}")
    return out


def step(msg):
    """Log a build stage; in the visible Blender window, redraw so the user can watch progress."""
    print(f"[apex] {msg}", flush=True)
    if not is_headless():
        try:
            bpy.ops.wm.redraw_timer(type="DRAW_WIN_SWAP", iterations=1)
        except Exception:
            pass


def show_in_viewport():
    """When running with the UI, frame everything in the 3D viewport once the window is ready."""
    if is_headless():
        return

    def _frame():
        for window in bpy.context.window_manager.windows:
            for area in window.screen.areas:
                if area.type == "VIEW_3D":
                    for region in area.regions:
                        if region.type == "WINDOW":
                            with bpy.context.temp_override(window=window, area=area, region=region):
                                bpy.ops.view3d.view_all(center=False)
                            space = area.spaces.active
                            space.shading.type = "MATERIAL"
                            return None
        return 0.5  # window not ready yet, retry

    bpy.app.timers.register(_frame, first_interval=0.5)
