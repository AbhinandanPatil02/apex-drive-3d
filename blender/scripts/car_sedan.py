"""Sedan: performance four-door saloon: low fastback roofline, wide flared stance, sharp nose, lip spoiler,
quad exhaust. Original design, no real-brand shapes.

Run:  .lenderun.ps1 -Script car_sedan.py [-Headless]
Outputs: public/assets/models/cars/sedan.glb, sedan_lod1.glb, blender/source/sedan.blend,
         blender/previews/sedan_*.png, blender/logs/sedan.json
"""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import car_lib  # noqa: E402

L = 4.85
FRONT_OVERHANG = 0.90
WHEELBASE = 2.88

SPEC = dict(
    name="sedan",
    L=L,
    track=1.62,
    axle_f=-L / 2 + FRONT_OVERHANG,
    axle_r=-L / 2 + FRONT_OVERHANG + WHEELBASE,
    tyre_r=0.345, tyre_w=0.265, rim_r=0.262,
    paint=(0.02, 0.05, 0.12),            # deep metallic navy
    paint_metal=0.6,
    paint_rough=0.3,
    paint_coat=1.0,
    rim=(0.07, 0.07, 0.08),              # dark performance rims
    rimdark=(0.02, 0.02, 0.022),
    caliper=(0.72, 0.05, 0.04),
    seat=(0.05, 0.05, 0.055),
    tumble=0.90,
    b_pillar=(0.545, 0.575),             # station range (v) of the pillar between the door windows
    keys=dict(
        zb=[(0, 0.22), (0.03, 0.16), (0.08, 0.14), (0.90, 0.15), (0.97, 0.22), (1, 0.30)],
        # low roof, long fastback slope into a short deck with a lip-spoiler kick at the tail
        zt=[(0, 0.60), (0.03, 0.68), (0.10, 0.76), (0.22, 0.82), (0.30, 0.85), (0.37, 1.06), (0.43, 1.28),
            (0.50, 1.355), (0.58, 1.36), (0.66, 1.31), (0.74, 1.20), (0.82, 1.06), (0.88, 0.99),
            (0.94, 0.97), (0.975, 0.99), (0.99, 0.95), (1, 0.86)],
        # flared front and rear haunches (muscular stance), pinched waist between them
        hw=[(0, 0.66), (0.02, 0.84), (0.06, 0.93), (0.13, 0.975), (0.19, 0.985), (0.27, 0.97), (0.36, 0.94),
            (0.50, 0.935), (0.64, 0.95), (0.76, 0.985), (0.80, 0.99), (0.88, 0.975), (0.95, 0.93),
            (0.98, 0.86), (1, 0.76)],
        zs=[(0, 0.40), (0.2, 0.48), (0.8, 0.52), (1, 0.52)],
        belt=[(0, 0.76), (0.35, 0.86), (0.75, 0.93), (1, 0.95)],
        wr=[(0, 0.58), (0.35, 0.64), (0.55, 0.68), (0.75, 0.64), (1, 0.58)],
        valley=[(0, 0.0), (0.06, 0.02), (0.15, 0.04), (0.26, 0.03), (0.32, 0.0), (1, 0.0)],
    ),
    cabin=(0.27, 0.37, 0.80, 0.88),
    side_window=(0.36, 0.43, 0.76, 0.66),
    windshield=(0.30, 0.43),
    rear_window=(0.64, 0.82),            # long raked fastback glass
    lights=dict(
        head=(0.50, 0.86, 0.50, 0.53, 0.545, 0.585, 0.06),     # slim wedge headlamps
        ind_f=(0.68, 0.86, 0.47, 0.475, 0.485, 0.49, 0.1),
        tail=(0.30, 0.86, 0.84, 0.82, 0.88, 0.87, 0.06),       # slim full-width-style tail strip
        brake=(-0.30, 0.30, 0.855, 0.855, 0.87, 0.87, 0.02),
        ind_r=(0.60, 0.86, 0.79, 0.78, 0.805, 0.795, 0.1),
        reverse=(0.22, 0.34, 0.79, 0.79, 0.81, 0.81, 0.2),
    ),
    # slim upper grille + big lower intake
    grille=[(-0.36, 0.36, 0.40, 0.40, 0.52, 0.52, 0.2), (-0.62, 0.62, 0.20, 0.20, 0.34, 0.34, 0.25)],
    splitter=(1.56, 0.22, 0.15),
    skirts=(0.955, 0.17, -0.95, 1.05),
    diffuser=[(-0.66, 0.66, 0.31, 0.31, 0.44, 0.44, 0.05)],
    exhaust_x=(0.56, 0.46, -0.46, -0.56),  # quad tips
    exhaust_z=0.37,
    mirror=(0.99, -0.72, 1.00),
    interior=dict(seat_x=0.38, seat_y=0.0, seat_z=0.30, dash_y=-0.66, dash_z=0.76,
                  wheel=(0.38, -0.52, 0.92)),
)

car_lib.run(SPEC)
