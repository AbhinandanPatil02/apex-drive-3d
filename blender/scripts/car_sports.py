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
        zb=[(0, 0.21), (0.02, 0.16), (0.06, 0.14), (0.15, 0.135), (0.86, 0.15), (0.93, 0.20),
            (0.975, 0.30), (1, 0.38)],          # rear underside kicks up into the diffuser
        zt=[(0, 0.46), (0.02, 0.53), (0.06, 0.62), (0.15, 0.76), (0.24, 0.815), (0.30, 0.83), (0.37, 0.985),
            (0.445, 1.165), (0.52, 1.22), (0.58, 1.225), (0.645, 1.175), (0.72, 1.07), (0.80, 0.975),
            (0.86, 0.93), (0.93, 0.895), (0.962, 0.90), (0.982, 0.86), (0.995, 0.78), (1, 0.72)],  # fastback into a ducktail lip
        hw=[(0, 0.62), (0.015, 0.78), (0.04, 0.87), (0.10, 0.925), (0.21, 0.94), (0.35, 0.915), (0.52, 0.91),
            (0.72, 0.97), (0.82, 0.975), (0.90, 0.945), (0.95, 0.89), (0.98, 0.80), (1, 0.66)],  # tail tapers in plan
        zs=[(0, 0.33), (0.2, 0.50), (0.8, 0.56), (1, 0.50)],
        belt=[(0, 0.72), (0.36, 0.81), (0.70, 0.90), (1, 0.93)],
        wr=[(0, 0.55), (0.35, 0.59), (0.55, 0.64), (0.72, 0.61), (0.85, 0.57), (1, 0.55)],
        # bonnet valley depth (m) below the fender crests; fades out at the nose and at the windscreen
        valley=[(0, 0.0), (0.03, 0.05), (0.09, 0.10), (0.18, 0.115), (0.25, 0.09), (0.30, 0.035), (0.34, 0.0),
                (0.86, 0.0), (0.90, 0.035), (0.95, 0.055), (0.985, 0.035), (1, 0.0)],  # + raised rear haunches
    ),
    cabin=(0.27, 0.38, 0.80, 0.90),
    side_window=(0.375, 0.445, 0.705, 0.645),   # front-bottom, front-top, rear-bottom, rear-top (u)
    windshield=(0.31, 0.445),
    rear_window=(0.665, 0.80),
    # light patches: (x0, x1, z_bottom@x0, z_bottom@x1, z_top@x0, z_top@x1, end rounding)
    lights=dict(
        head=(0.40, 0.78, 0.428, 0.422, 0.447, 0.490, 0.04),      # crisp wedge: straight edges, sharp thin inner end, taller outer end
        ind_f=(0.60, 0.80, 0.352, 0.368, 0.364, 0.38, 0.1),
        # tail lamps: top edge follows the rear's upper edge (rises over the haunches, rolls down at the corner);
        # slim inboard, tall at the outer end; dark housing behind
        tail=[(0.30, 0.42, 0.782, 0.800, 0.800, 0.846, 0.0),
              (0.42, 0.62, 0.800, 0.782, 0.846, 0.852, 0.0),
              (0.62, 0.79, 0.782, 0.742, 0.852, 0.812, 0.0)],
        brake=(-0.16, 0.16, 0.812, 0.812, 0.822, 0.822, 0.0),   # slim high centre brake light
        ind_r=(0.62, 0.78, 0.758, 0.722, 0.776, 0.736, 0.0),    # amber strip under the tall outer end
        bezel=[(0.29, 0.42, 0.772, 0.790, 0.810, 0.856, 0.0),
               (0.42, 0.62, 0.790, 0.748, 0.856, 0.862, 0.0),
               (0.62, 0.80, 0.748, 0.712, 0.862, 0.820, 0.0)],
        reverse=(0.34, 0.48, 0.44, 0.44, 0.465, 0.465, 0.2),
    ),
    # big central intake + two corner vents
    grille=[(-0.50, 0.50, 0.17, 0.17, 0.33, 0.33, 0.25), (0.58, 0.76, 0.19, 0.17, 0.32, 0.30, 0.3),
            (-0.58, -0.76, 0.19, 0.17, 0.32, 0.30, 0.3)],
    # rear: big dark vent openings under each lamp + a wide black diffuser band across the bottom
    diffuser=[(0.30, 0.74, 0.58, 0.56, 0.69, 0.665, 0.06), (-0.30, -0.74, 0.58, 0.56, 0.69, 0.665, 0.06),
              (-0.66, 0.66, 0.385, 0.385, 0.53, 0.53, 0.04)],
    diffuser_fins=(7, 0.54, 0.30, 0.47, 0.42),       # vertical strakes under the tail
    splitter=(1.50, 0.30, 0.15),                     # width, depth, height
    skirts=(0.885, 0.20, -0.92, 0.93, 0.13, 0.075),  # x, z, y range between the wheels, height, thickness: bold lower border
    wing=(1.80, 0.31, 2.00, 1.07, 0.89),             # span, chord, y, z, strut base z
    wing_rise=0.07,
    wing_thick=0.14,                                 # chunky, muscular section                                  # smooth aerofoil wing, U-shaped: tips up, centre down
    vents=[],                                       # no vents: clean body
    exhaust_x=(0.15, 0.05, -0.05, -0.15),           # quad tips grouped in the centre
    exhaust_z=0.46,
    mirror=(0.95, -0.50, 0.91),
    interior=dict(seat_x=0.37, seat_y=0.12, seat_z=0.28, dash_y=-0.66, dash_z=0.76,
                  wheel=(0.37, -0.42, 0.85)),
)

car_lib.run(SPEC)
