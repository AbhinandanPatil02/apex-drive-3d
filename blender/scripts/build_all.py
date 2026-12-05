"""Rebuild every game asset from source scripts.  npm run assets  (headless)"""
import os
import runpy
import sys

HERE = os.path.dirname(__file__)
sys.path.insert(0, HERE)

SCRIPTS = [
    "car_sports.py",
    # M3: car_supercar.py, car_sedan.py, kit_roads.py, kit_props.py, kit_buildings.py, terrain.py
]

for name in SCRIPTS:
    print(f"[apex] === {name} ===", flush=True)
    runpy.run_path(os.path.join(HERE, name), run_name="__main__")
