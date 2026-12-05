"""Muscle car: two-door American-style coupe. Long flat bonnet with a raised power bulge, open air scoop and
louvred heat extractors, blunt upright nose with a wide grille, short deck with a ducktail, full-width tail bar,
wide stance. Original design, no real-brand shapes.

Run:  .\blender\run.ps1 -Script car_muscle.py [-Headless]
Outputs: public/assets/models/cars/muscle.glb, muscle_lod1.glb, blender/source/muscle.blend,
         blender/previews/muscle_*.png, blender/logs/muscle.json
"""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import car_lib  # noqa: E402

L = 5.00
FRONT_OVERHANG = 0.98
WHEELBASE = 2.95
YF = -L / 2  # front face (car forward = -Y)

SPEC = dict(
    name="muscle",
    L=L,
    track=1.60,
    axle_f=YF + FRONT_OVERHANG,
    axle_r=YF + FRONT_OVERHANG + WHEELBASE,
    tyre_r=0.355, tyre_w=0.275, rim_r=0.27,
    paint=(0.32, 0.012, 0.016),          # deep metallic crimson
    paint_metal=0.55,
    paint_rough=0.28,
    paint_coat=1.0,
    rim=(0.06, 0.06, 0.065),
    rimdark=(0.02, 0.02, 0.022),
    caliper=(0.75, 0.55, 0.04),
    seat=(0.04, 0.04, 0.042),
    tumble=0.94,                          # upright, slab-sided body
    keys=dict(
        zb=[(0, 0.24), (0.02, 0.18), (0.06, 0.16), (0.92, 0.18), (0.97, 0.24), (1, 0.32)],
        # blunt upright nose, long flat bonnet, upright-ish screen, short roof, flat deck with a ducktail
        zt=[(0, 0.70), (0.01, 0.84), (0.03, 0.90), (0.10, 0.93), (0.25, 0.95), (0.33, 0.97), (0.37, 1.06),
            (0.44, 1.30), (0.50, 1.39), (0.60, 1.40), (0.67, 1.33), (0.74, 1.16), (0.79, 1.04), (0.84, 1.00),
            (0.95, 0.99), (0.985, 1.005), (1, 0.92)],
        # wide and boxy: full width carried right to both ends, hips swelling over the rear wheels
        hw=[(0, 0.86), (0.01, 0.90), (0.04, 0.95), (0.12, 0.985), (0.20, 0.99), (0.30, 0.975), (0.50, 0.97),
            (0.70, 0.99), (0.80, 1.00), (0.90, 0.99), (0.97, 0.96), (0.995, 0.92), (1, 0.88)],
        zs=[(0, 0.48), (0.2, 0.52), (0.8, 0.55), (1, 0.55)],
        belt=[(0, 0.80), (0.35, 0.90), (0.75, 0.94), (1, 0.94)],
        wr=[(0, 0.58), (0.35, 0.66), (0.55, 0.70), (0.75, 0.66), (1, 0.60)],
        # negative valley = raised power bulge down the middle of the bonnet
        valley=[(0, 0.0), (0.03, -0.03), (0.08, -0.065), (0.28, -0.07), (0.34, -0.03), (0.38, 0.0), (1, 0.0)],
    ),
    cabin=(0.30, 0.40, 0.80, 0.86),
    side_window=(0.38, 0.44, 0.78, 0.70),
    windshield=(0.33, 0.45),
    rear_window=(0.66, 0.79),
    lights=dict(
        # slim rectangular LED lamps at the outer ends of the grille opening, amber strips below
        head=(0.58, 0.84, 0.625, 0.615, 0.705, 0.695, 0.03),
        ind_f=(0.60, 0.84, 0.575, 0.57, 0.592, 0.587, 0.0),
        # full-width tail bar in a dark surround
        tail=(0.10, 0.88, 0.80, 0.80, 0.875, 0.875, 0.0),
        brake=(-0.10, 0.10, 0.80, 0.80, 0.875, 0.875, 0.0),
        ind_r=(0.72, 0.88, 0.762, 0.762, 0.782, 0.782, 0.0),
        reverse=(0.30, 0.44, 0.762, 0.762, 0.782, 0.782, 0.0),
        bezel=[(0.0, 0.90, 0.75, 0.75, 0.89, 0.89, 0.0)],
    ),
    # wide upper grille between the lamps + big lower intake
    grille=[(-0.54, 0.54, 0.56, 0.56, 0.74, 0.74, 0.04), (-0.66, 0.66, 0.27, 0.27, 0.42, 0.42, 0.12)],
    diffuser=[(-0.70, 0.70, 0.33, 0.33, 0.43, 0.43, 0.05)],
    splitter=(1.72, 0.10, 0.18),          # chin spoiler
    exhaust_x=(0.62, 0.52, -0.52, -0.62),  # dual tips each side
    exhaust_z=0.37,
    # air scoop on the power bulge: (y front, y back, half width, height)
    scoop=(YF + 0.55, YF + 1.50, 0.30, 0.105),
    # louvred heat extractors either side of the bulge, blades leaning back to show the airflow
    vents=[dict(axis="Z", mirror=True, a=(0.40, 0.68), b=(YF + 0.50, YF + 0.50, YF + 1.05, YF + 1.05),
                fins=8, round=0.12, lip=0.012, lip_w=0.012, lean=0.006)],
    mirror=(1.00, -0.55, 1.02),
    interior=dict(seat_x=0.38, seat_y=0.10, seat_z=0.30, dash_y=-0.62, dash_z=0.80,
                  wheel=(0.38, -0.42, 0.92)),
)

car_lib.run(SPEC)
