"""People kit for Apex Drive 3D -> public/assets/models/env/people.glb

Run visibly:  .\\blender\\run.ps1 -Script people_kit.py
One low-poly human (SM_Person, ~1.75 m, front -Y = three.js +Z), built for a single instanced draw in the game
(src/game/People.ts). Material names carry what the game needs, there are no textures:

    MAT_P_<role>_<part>
    role: fixed (shoes, keeps its colour) | skin | shirt | pants | hair  -> tinted per instance
    part: body | armL | armR | legL | legR | longhair | cap               -> animated in the vertex shader
          (arms pivot at the shoulders z 1.42, legs at the hips z 0.9; longhair / cap are toggled per instance)

Generic, original design (no likeness, no brands).
"""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))

import common  # noqa: E402
import kit_lib as K  # noqa: E402
from kit_lib import mat  # noqa: E402

ENV = ("public", "assets", "models", "env")
# base colours for the preview only; the game replaces tinted roles per instance
BASE = dict(fixed=(0.06, 0.06, 0.07), skin=(0.78, 0.58, 0.45), shirt=(0.2, 0.4, 0.7), pants=(0.2, 0.22, 0.28),
            hair=(0.15, 0.1, 0.06))


def M(role, part, _cache={}):
    key = f"MAT_P_{role}_{part}"
    if key not in _cache:
        _cache[key] = mat(key, BASE[role], rough=0.8)
    return _cache[key]


def person(col):
    a = K.Asset("SM_Person")
    # legs (pants) + shoes, pivot at the hips (z 0.9)
    for side, part in ((-1, "legL"), (1, "legR")):
        x = side * 0.1
        a.box(M("pants", part), (0.15, 0.17, 0.82), (x, 0, 0.49))
        a.box(M("fixed", part), (0.15, 0.27, 0.09), (x, -0.04, 0.045))
    # torso: hips (pants) + chest (shirt), tapering at the waist
    a.box(M("pants", "body"), (0.36, 0.2, 0.14), (0, 0, 0.92))
    a.prism(M("shirt", "body"), [(-0.1, 0.98), (0.1, 0.98), (0.12, 1.45), (-0.12, 1.45)], 0.42)
    a.box(M("shirt", "body"), (0.46, 0.22, 0.08), (0, 0, 1.42))  # shoulders
    # arms: sleeve + forearm/hand, pivot at the shoulders (z 1.42, x +-0.27)
    for side, part in ((-1, "armL"), (1, "armR")):
        x = side * 0.28
        a.box(M("shirt", part), (0.11, 0.13, 0.3), (x, 0, 1.28))
        a.box(M("skin", part), (0.09, 0.1, 0.36), (x, 0, 0.96))
    # neck + head (+ short hair)
    a.box(M("skin", "body"), (0.1, 0.1, 0.1), (0, 0, 1.5))
    a.ico(M("skin", "body"), 0.115, (0, 0, 1.64), scale=(0.9, 1.0, 1.1), sub=1)
    a.box(M("hair", "body"), (0.21, 0.22, 0.07), (0, 0.02, 1.75))
    a.box(M("hair", "body"), (0.21, 0.06, 0.14), (0, 0.1, 1.68))
    # long hair (toggled per instance)
    a.box(M("hair", "longhair"), (0.22, 0.07, 0.36), (0, 0.11, 1.5))
    # cap (toggled per instance; tinted with the shirt colour)
    a.cyl(M("shirt", "cap"), 0.12, 0.08, (0, 0.0, 1.75), seg=8)
    a.box(M("shirt", "cap"), (0.2, 0.13, 0.02), (0, -0.15, 1.77))
    return a.build(col)


def build():
    col = common.collection("COL_People")
    p = person(col)
    common.step("people kit: built SM_Person")
    kb = K.export_glb([p], common.path(*ENV, "people.glb"))
    stats = {"kb": kb, "assets": {p.name: K.tris(p)}}
    common.step(f"people kit: exported {kb} KB, tris {stats['assets']}")
    stats["preview"] = K.render_preview("people", [p], height_hint=2)
    return stats


K.run("people_kit", build)
