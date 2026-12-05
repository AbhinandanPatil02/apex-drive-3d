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
    # original long-hood GT coupe: low fastback roof, wide rear haunches, short ducktail deck
    paint=(0.010, 0.010, 0.012),         # gloss black ...
    paint_metal=0.0,
    pearl=(1.0, 0.04, 0.07),             # ... with a red pearl in the shaded curves
    pearl_weight=0.22,
    rim=(0.10, 0.10, 0.11),              # dark gunmetal wheels
    caliper=(0.60, 0.02, 0.02),          # red calipers
    seat=(0.16, 0.02, 0.02),             # red leather
    # side-profile keys over u (0 = nose, 1 = tail)
    keys=dict(
        zb=[(0, 0.24), (0.02, 0.18), (0.06, 0.15), (0.15, 0.14), (0.85, 0.15), (0.94, 0.17),
            (0.985, 0.25), (1, 0.31)],
        zt=[(0, 0.55), (0.02, 0.60), (0.06, 0.65), (0.15, 0.715), (0.24, 0.77), (0.30, 0.805), (0.37, 0.985),
            (0.445, 1.17), (0.52, 1.225), (0.58, 1.23), (0.645, 1.18), (0.72, 1.075), (0.80, 0.985),
            (0.88, 0.95), (0.95, 0.945), (0.975, 0.95), (0.99, 0.905), (1, 0.81)],
        hw=[(0, 0.68), (0.015, 0.81), (0.04, 0.88), (0.10, 0.92), (0.21, 0.935), (0.35, 0.915), (0.52, 0.91),
            (0.72, 0.965), (0.86, 0.965), (0.95, 0.935), (0.985, 0.86), (1, 0.73)],
        zs=[(0, 0.40), (0.2, 0.53), (0.8, 0.56), (1, 0.50)],
        belt=[(0, 0.79), (0.36, 0.82), (0.70, 0.90), (1, 0.93)],
        wr=[(0, 0.55), (0.35, 0.59), (0.55, 0.64), (0.72, 0.61), (0.85, 0.57), (1, 0.55)],
    ),
    cabin=(0.27, 0.38, 0.80, 0.90),
    side_window=(0.375, 0.445, 0.705, 0.645),   # front-bottom, front-top, rear-bottom, rear-top (u)
    windshield=(0.31, 0.445),
    rear_window=(0.665, 0.80),
    # light patches: (x0, x1, z_bottom@x0, z_bottom@x1, z_top@x0, z_top@x1, end rounding)
    lights=dict(
        head=(0.40, 0.80, 0.505, 0.535, 0.535, 0.572, 0.32),      # slim, swept-back blades
        ind_f=(0.58, 0.80, 0.478, 0.50, 0.49, 0.512, 0.1),
        tail=(0.34, 0.86, 0.76, 0.745, 0.785, 0.772, 0.12),       # thin horizontal tail blades ...
        brake=(-0.34, 0.34, 0.768, 0.768, 0.782, 0.782, 0.02),    # ... joined by a full-width light bar
        ind_r=(0.64, 0.86, 0.722, 0.712, 0.738, 0.728, 0.1),
        reverse=(0.50, 0.70, 0.42, 0.42, 0.45, 0.45, 0.2),
    ),
    grille=[(-0.56, 0.56, 0.22, 0.22, 0.43, 0.43, 0.22)],        # large low intake
    diffuser=[(-0.72, 0.72, 0.32, 0.32, 0.40, 0.40, 0.05)],
    exhaust_x=(0.50, 0.40, -0.40, -0.50),                          # quad tips
    exhaust_z=0.36,
    mirror=(0.95, -0.50, 0.91),
    interior=dict(seat_x=0.37, seat_y=0.12, seat_z=0.28, dash_y=-0.66, dash_z=0.76,
                  wheel=(0.37, -0.42, 0.85)),
)

car_lib.run(SPEC)
