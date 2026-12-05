"""Sedan: four-door saloon, taller glasshouse, long roof and a short boot. Original design, no real-brand shapes.

Run:  .\blender\run.ps1 -Script car_sedan.py [-Headless]
Outputs: public/assets/models/cars/sedan.glb, sedan_lod1.glb, blender/source/sedan.blend,
         blender/previews/sedan_*.png, blender/logs/sedan.json
"""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import car_lib  # noqa: E402

L = 4.85
FRONT_OVERHANG = 0.95
WHEELBASE = 2.85

SPEC = dict(
    name="sedan",
    L=L,
    track=1.58,
    axle_f=-L / 2 + FRONT_OVERHANG,
    axle_r=-L / 2 + FRONT_OVERHANG + WHEELBASE,
    tyre_r=0.33, tyre_w=0.225, rim_r=0.23,
    paint=(0.02, 0.05, 0.12),            # deep metallic navy
    paint_metal=0.6,
    paint_rough=0.3,
    paint_coat=1.0,
    rim=(0.55, 0.56, 0.58),
    rimdark=(0.12, 0.12, 0.13),
    caliper=(0.18, 0.18, 0.19),
    seat=(0.10, 0.08, 0.06),
    tumble=0.93,
    b_pillar=(0.545, 0.575),             # station range (v) of the pillar between the door windows
    keys=dict(
        zb=[(0, 0.26), (0.03, 0.20), (0.08, 0.17), (0.90, 0.18), (0.97, 0.24), (1, 0.32)],
        zt=[(0, 0.66), (0.03, 0.74), (0.10, 0.82), (0.22, 0.88), (0.30, 0.92), (0.36, 1.12), (0.42, 1.38),
            (0.48, 1.44), (0.60, 1.45), (0.68, 1.40), (0.75, 1.24), (0.81, 1.10), (0.86, 1.06),
            (0.96, 1.05), (0.99, 1.00), (1, 0.90)],
        hw=[(0, 0.70), (0.02, 0.82), (0.06, 0.88), (0.15, 0.91), (0.50, 0.92), (0.85, 0.91), (0.96, 0.88),
            (0.99, 0.82), (1, 0.74)],
        zs=[(0, 0.42), (0.2, 0.55), (0.8, 0.60), (1, 0.58)],
        belt=[(0, 0.84), (0.35, 0.94), (0.75, 0.98), (1, 1.00)],
        wr=[(0, 0.60), (0.35, 0.66), (0.55, 0.71), (0.75, 0.69), (1, 0.62)],
    ),
    cabin=(0.27, 0.37, 0.80, 0.86),
    side_window=(0.35, 0.42, 0.77, 0.69),
    windshield=(0.30, 0.42),
    rear_window=(0.70, 0.81),
    lights=dict(
        head=(0.48, 0.84, 0.56, 0.56, 0.62, 0.63, 0.2),
        ind_f=(0.70, 0.86, 0.52, 0.52, 0.54, 0.54, 0.1),
        tail=(0.40, 0.86, 0.76, 0.75, 0.86, 0.85, 0.15),
        brake=(-0.38, 0.38, 0.80, 0.80, 0.83, 0.83, 0.02),
        ind_r=(0.62, 0.86, 0.70, 0.70, 0.73, 0.73, 0.1),
        reverse=(0.30, 0.45, 0.70, 0.70, 0.73, 0.73, 0.2),
    ),
    # wide horizontal upper grille + lower intake
    grille=[(-0.42, 0.42, 0.44, 0.44, 0.60, 0.60, 0.15), (-0.55, 0.55, 0.26, 0.26, 0.36, 0.36, 0.25)],
    diffuser=[(-0.60, 0.60, 0.32, 0.32, 0.40, 0.40, 0.05)],
    exhaust_x=(0.55, -0.55),
    exhaust_z=0.30,
    mirror=(0.98, -0.70, 1.08),
    interior=dict(seat_x=0.38, seat_y=0.0, seat_z=0.36, dash_y=-0.78, dash_z=0.88,
                  wheel=(0.38, -0.52, 0.98)),
)

car_lib.run(SPEC)
