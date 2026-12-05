"""Sports car: balanced front-engine coupe. Original design, no real-brand shapes.

Run:  .\\blender\\run.ps1 -Script car_sports.py            (visible Blender window)
      .\\blender\\run.ps1 -Script car_sports.py -Headless
Outputs: public/assets/models/cars/sports.glb, sports_lod1.glb, blender/source/sports.blend,
         blender/previews/sports_*.png, blender/logs/sports.json
"""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import car_lib  # noqa: E402

L = 4.45
FRONT_OVERHANG = 0.92
WHEELBASE = 2.62

SPEC = dict(
    name="sports",
    L=L,
    track=1.62,
    axle_f=-L / 2 + FRONT_OVERHANG,
    axle_r=-L / 2 + FRONT_OVERHANG + WHEELBASE,
    tyre_r=0.335, tyre_w=0.245, rim_r=0.241,
    convertible=True,                    # fabric soft top folds back onto the rear deck
    # original long-hood GT: low fastback roof, wide rear haunches, short ducktail deck
    paint=(0.012, 0.012, 0.013),         # whole car matte black
    paint_metal=0.0,
    paint_rough=0.7,
    paint_coat=0.0,
    rim=(0.02, 0.02, 0.022),             # black wheels
    rimdark=(0.015, 0.015, 0.016),
    caliper=(0.025, 0.025, 0.027),       # black calipers
    seat=(0.02, 0.02, 0.021),            # black seats
    # side-profile keys over u (0 = nose, 1 = tail): low wedge nose for a racing front
    keys=dict(
        zb=[(0, 0.21), (0.02, 0.16), (0.06, 0.14), (0.15, 0.135), (0.85, 0.15), (0.94, 0.17),
            (0.985, 0.25), (1, 0.31)],
        zt=[(0, 0.56), (0.02, 0.60), (0.06, 0.655), (0.15, 0.735), (0.24, 0.79), (0.30, 0.82), (0.37, 0.985),
            (0.445, 1.165), (0.52, 1.22), (0.58, 1.225), (0.645, 1.175), (0.72, 1.07), (0.80, 0.985),
            (0.88, 0.955), (0.95, 0.955), (0.975, 0.96), (0.99, 0.915), (1, 0.81)],
        hw=[(0, 0.62), (0.015, 0.78), (0.04, 0.87), (0.10, 0.925), (0.21, 0.94), (0.35, 0.915), (0.52, 0.91),
            (0.72, 0.965), (0.86, 0.965), (0.95, 0.935), (0.985, 0.86), (1, 0.73)],
        zs=[(0, 0.33), (0.2, 0.50), (0.8, 0.56), (1, 0.50)],
        belt=[(0, 0.72), (0.36, 0.81), (0.70, 0.90), (1, 0.93)],
        wr=[(0, 0.55), (0.35, 0.59), (0.55, 0.64), (0.72, 0.61), (0.85, 0.57), (1, 0.55)],
    ),
    cabin=(0.27, 0.38, 0.80, 0.90),
    side_window=(0.375, 0.445, 0.705, 0.645),   # front-bottom, front-top, rear-bottom, rear-top (u)
    windshield=(0.31, 0.445),
    rear_window=(0.665, 0.80),
    # light patches: (x0, x1, z_bottom@x0, z_bottom@x1, z_top@x0, z_top@x1, end rounding)
    lights=dict(
        head=(0.40, 0.80, 0.47, 0.505, 0.515, 0.545, 0.22),       # slim angular lamps, inner end dipping to the grille
        ind_f=(0.56, 0.80, 0.448, 0.47, 0.458, 0.48, 0.1),
        tail=(0.34, 0.86, 0.76, 0.745, 0.785, 0.772, 0.12),       # thin horizontal tail blades ...
        brake=(-0.34, 0.34, 0.768, 0.768, 0.782, 0.782, 0.02),    # ... joined by a full-width light bar
        ind_r=(0.64, 0.86, 0.722, 0.712, 0.738, 0.728, 0.1),
        reverse=(0.50, 0.70, 0.42, 0.42, 0.45, 0.45, 0.2),
    ),
    # lower lip slot (the big intakes are 3D vents below)
    grille=[(-0.40, 0.40, 0.165, 0.165, 0.19, 0.19, 0.3)],
    diffuser=[(-0.72, 0.72, 0.30, 0.30, 0.40, 0.40, 0.05)],
    splitter=(1.50, 0.30, 0.15),                     # width, depth, height
    skirts=(0.87, 0.175, -1.05, 1.15),               # x, z, y range between the wheels
    wing=(1.50, 0.26, 2.02, 1.12, 0.95),             # span, chord, y, z, strut base z
    # air vents: real 3D openings (dark pit, raised carbon lip, angled blades). a/b per car_lib.build_vents
    vents=[
        # front: one big upright centre intake (wider at the bottom) + deep corner intakes
        dict(axis="Y", a=(-0.34, 0.34), b=(0.21, 0.21, 0.45, 0.45), fins=4, round=0.12, lip=0.022, lean=-0.012),
        dict(axis="Y", mirror=True, a=(0.46, 0.80), b=(0.19, 0.17, 0.41, 0.36), fins=2, round=0.2, lip=0.02, lean=-0.01),
        # bonnet: big centre extractor + two angled side slots (race-car layout)
        dict(axis="Z", a=(-0.26, 0.26), b=(-1.66, -1.66, -1.30, -1.30), fins=6, round=0.1, lip=0.02, lean=0.012),
        dict(axis="Z", mirror=True, a=(0.40, 0.58), b=(-1.70, -1.62, -1.56, -1.48), fins=0, round=0.25, lip=0.018),
        # fender extractor behind each front wheel + side intake ahead of each rear wheel
        dict(axis="X", mirror=True, a=(-0.80, -0.50), b=(0.45, 0.45, 0.60, 0.60), fins=3, round=0.15, lip=0.016, lean=-0.008),
        dict(axis="X", mirror=True, a=(0.42, 0.88), b=(0.30, 0.30, 0.52, 0.52), fins=3, round=0.25, lip=0.02, lean=-0.01),
    ],
    exhaust_x=(0.50, 0.40, -0.40, -0.50),                          # quad tips
    exhaust_z=0.36,
    mirror=(0.95, -0.50, 0.91),
    interior=dict(seat_x=0.37, seat_y=0.12, seat_z=0.28, dash_y=-0.66, dash_z=0.76,
                  wheel=(0.37, -0.42, 0.85)),
)

car_lib.run(SPEC)
