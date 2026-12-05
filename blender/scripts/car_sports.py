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
    paint=(0.30, 0.012, 0.018),          # deep metallic red
    caliper=(0.5, 0.36, 0.03),
    # side-profile keys over u (0 = nose, 1 = tail)
    keys=dict(
        zb=[(0, 0.25), (0.02, 0.19), (0.06, 0.155), (0.15, 0.145), (0.85, 0.15), (0.94, 0.17),
            (0.985, 0.25), (1, 0.31)],
        zt=[(0, 0.56), (0.02, 0.61), (0.06, 0.66), (0.15, 0.73), (0.24, 0.785), (0.30, 0.825), (0.37, 1.00),
            (0.445, 1.195), (0.52, 1.255), (0.58, 1.26), (0.645, 1.215), (0.72, 1.10), (0.80, 1.00),
            (0.88, 0.955), (0.95, 0.935), (0.975, 0.925), (0.99, 0.88), (1, 0.80)],
        hw=[(0, 0.70), (0.015, 0.82), (0.04, 0.885), (0.10, 0.925), (0.21, 0.94), (0.35, 0.925), (0.55, 0.92),
            (0.75, 0.95), (0.86, 0.95), (0.95, 0.925), (0.985, 0.86), (1, 0.74)],
        zs=[(0, 0.40), (0.2, 0.54), (0.8, 0.57), (1, 0.50)],
        belt=[(0, 0.80), (0.36, 0.83), (0.70, 0.895), (1, 0.92)],
        wr=[(0, 0.55), (0.35, 0.60), (0.55, 0.655), (0.72, 0.63), (0.85, 0.58), (1, 0.55)],
    ),
    cabin=(0.27, 0.38, 0.80, 0.90),
    side_window=(0.375, 0.445, 0.705, 0.645),   # front-bottom, front-top, rear-bottom, rear-top (u)
    windshield=(0.31, 0.445),
    rear_window=(0.665, 0.80),
    # light patches: (x0, x1, z_bottom@x0, z_bottom@x1, z_top@x0, z_top@x1, end rounding)
    lights=dict(
        head=(0.42, 0.79, 0.50, 0.52, 0.545, 0.575, 0.18),
        ind_f=(0.56, 0.79, 0.468, 0.482, 0.484, 0.498, 0.1),
        tail=(0.30, 0.84, 0.74, 0.73, 0.79, 0.785, 0.08),
        brake=(-0.29, 0.29, 0.755, 0.755, 0.785, 0.785, 0.05),
        ind_r=(0.62, 0.84, 0.70, 0.695, 0.722, 0.718, 0.1),
        reverse=(0.50, 0.70, 0.42, 0.42, 0.45, 0.45, 0.2),
    ),
    grille=[(-0.52, 0.52, 0.25, 0.25, 0.40, 0.40, 0.08)],
    diffuser=[(-0.70, 0.70, 0.33, 0.33, 0.40, 0.40, 0.05)],
    exhaust_x=(0.45, -0.45),
    exhaust_z=0.37,
    mirror=(0.95, -0.50, 0.92),
    interior=dict(seat_x=0.37, seat_y=0.12, seat_z=0.28, dash_y=-0.66, dash_z=0.76,
                  wheel=(0.37, -0.42, 0.85)),
)

car_lib.run(SPEC)
