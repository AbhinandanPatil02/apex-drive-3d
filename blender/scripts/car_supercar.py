"""Supercar: low, wide, mid-engine wedge with a cab-forward canopy and long engine deck. Original design, no real-brand shapes.

Run:  .\blender\run.ps1 -Script car_supercar.py [-Headless]
Outputs: public/assets/models/cars/supercar.glb, supercar_lod1.glb, blender/source/supercar.blend,
         blender/previews/supercar_*.png, blender/logs/supercar.json
"""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import car_lib  # noqa: E402

L = 4.55
FRONT_OVERHANG = 0.98
WHEELBASE = 2.70

SPEC = dict(
    name="supercar",
    L=L,
    track=1.68,
    axle_f=-L / 2 + FRONT_OVERHANG,
    axle_r=-L / 2 + FRONT_OVERHANG + WHEELBASE,
    tyre_r=0.345, tyre_w=0.285, rim_r=0.255,
    paint=(0.62, 0.10, 0.015),           # deep lava orange, metallic with clear coat
    paint_metal=0.45,
    paint_rough=0.28,
    paint_coat=1.0,
    rim=(0.05, 0.05, 0.055),
    rimdark=(0.02, 0.02, 0.022),
    caliper=(0.85, 0.65, 0.05),
    seat=(0.03, 0.03, 0.032),
    tumble=0.90,
    keys=dict(
        zb=[(0, 0.20), (0.02, 0.14), (0.06, 0.12), (0.15, 0.12), (0.85, 0.14), (0.95, 0.18),
            (0.99, 0.26), (1, 0.32)],
        zt=[(0, 0.42), (0.03, 0.54), (0.10, 0.71), (0.20, 0.83), (0.27, 0.86), (0.34, 0.96), (0.42, 1.09),
            (0.50, 1.13), (0.56, 1.12), (0.64, 1.05), (0.74, 0.98), (0.86, 0.95), (0.95, 0.94),
            (0.99, 0.90), (1, 0.80)],
        hw=[(0, 0.66), (0.02, 0.84), (0.06, 0.96), (0.11, 1.03), (0.16, 1.05), (0.26, 1.04), (0.33, 0.99), (0.40, 0.95), (0.55, 0.97),
            (0.72, 1.02), (0.86, 1.02), (0.95, 0.98), (0.99, 0.90), (1, 0.78)],
        zs=[(0, 0.32), (0.2, 0.47), (0.8, 0.53), (1, 0.50)],
        belt=[(0, 0.70), (0.10, 0.78), (0.18, 0.81), (0.30, 0.81), (0.65, 0.88), (1, 0.92)],
        wr=[(0, 0.55), (0.35, 0.56), (0.50, 0.60), (0.70, 0.58), (1, 0.55)],
    ),
    cabin=(0.24, 0.34, 0.66, 0.78),
    side_window=(0.33, 0.40, 0.64, 0.58),
    windshield=(0.27, 0.40),
    rear_window=(0.60, 0.72),            # glass engine cover
    lights=dict(
        # thin LED line tracing the bonnet's leading edge, sweeping up and back along the front fender
        head=[(0.36, 0.55, 0.388, 0.372, 0.406, 0.390, 0.0),
              (0.55, 0.70, 0.372, 0.378, 0.390, 0.398, 0.0),
              (0.70, 0.82, 0.378, 0.404, 0.398, 0.426, 0.0),
              (0.82, 0.92, 0.404, 0.446, 0.426, 0.470, 0.0)],
        ind_f=(0.62, 0.84, 0.346, 0.352, 0.358, 0.366, 0.0),
        tail=(0.40, 0.92, 0.66, 0.66, 0.74, 0.73, 0.2),
        brake=(-0.40, 0.40, 0.69, 0.69, 0.71, 0.71, 0.02),
        ind_r=(0.70, 0.92, 0.62, 0.62, 0.645, 0.645, 0.1),
        reverse=(0.20, 0.34, 0.62, 0.62, 0.645, 0.645, 0.2),
    ),
    grille=[(-0.55, 0.55, 0.16, 0.16, 0.30, 0.30, 0.25), (0.62, 0.86, 0.16, 0.15, 0.32, 0.30, 0.3),
            (-0.62, -0.86, 0.16, 0.15, 0.32, 0.30, 0.3)],
    diffuser=[(-0.80, 0.80, 0.24, 0.24, 0.44, 0.44, 0.05)],
    splitter=(1.70, 0.30, 0.14),
    skirts=(0.97, 0.17, -1.05, 1.15),
    wing=(1.60, 0.28, 2.05, 1.10, 0.94),
    exhaust_x=(0.13, -0.13),             # centre twin tips through the diffuser
    exhaust_z=0.40,
    mirror=(1.02, -0.55, 0.90),
    interior=dict(seat_x=0.38, seat_y=-0.10, seat_z=0.24, dash_y=-0.85, dash_z=0.70,
                  wheel=(0.38, -0.62, 0.80)),
)

car_lib.run(SPEC)
