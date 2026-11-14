"""Nav grid builder tests (scripts/build_navgrid.py): `python -m unittest discover -s test/py -v`."""
from __future__ import annotations

import base64
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = ROOT / "scripts"
FIXTURE = ROOT / "test" / "sample_data" / "synthetic_room.ply"
sys.path.insert(0, str(SCRIPTS))
from build_navgrid import classify_cells, walkable_floor  # noqa: E402

CELL = 0.1
SHAPE = (20, 20)  # rows (z) x cols (x): a 2 m x 2 m room with origin (0, 0)


def block(x0, x1, z0, z1, heights, per_cell):
    """Splat centres filling the cells of [x0, x1) x [z0, z1), `per_cell` per height per cell."""
    xs, zs, hs = [], [], []
    for cx in np.arange(x0, x1 - 1e-9, CELL):
        for cz in np.arange(z0, z1 - 1e-9, CELL):
            for h in heights:
                xs += [cx + CELL / 2] * per_cell
                zs += [cz + CELL / 2] * per_cell
                hs += [h] * per_cell
    return np.array(xs), np.array(hs), np.array(zs)


def synthetic_room():
    parts = [
        block(0, 2, 0, 2, [0.0], 3),             # floor everywhere
        block(0, 0.6, 0, 2, [0.2, 0.45], 10),    # bed along the left wall, reaches the floor
        block(1.2, 1.4, 1.0, 1.1, [1.3], 10),    # sparse floaters hanging at head height
        block(1.6, 1.8, 0.4, 0.8, [1.2], 100),   # dense wall shelf at head height
    ]
    return tuple(np.concatenate([p[i] for p in parts]) for i in range(3))


class ClassifyCells(unittest.TestCase):
    def setUp(self):
        x, h, z = synthetic_room()
        self.obstacle, self.floor = classify_cells(x, h, z, (0.0, 0.0), SHAPE, CELL)

    def test_furniture_that_reaches_the_floor_blocks(self):
        self.assertTrue(self.obstacle[10, 2])  # row = z / cell, col = x / cell

    def test_sparse_overhead_floaters_do_not_block(self):
        self.assertFalse(self.obstacle[10, 12])
        self.assertFalse(self.obstacle[10, 13])

    def test_dense_overhead_objects_still_block(self):
        self.assertTrue(self.obstacle[5, 16])

    def test_open_floor_is_floor(self):
        self.assertFalse(self.obstacle[15, 10])
        self.assertTrue(self.floor[15, 10])

    def test_walkable_region_avoids_obstacles_and_is_connected(self):
        walk = walkable_floor(self.obstacle, self.floor, np.zeros(SHAPE, bool), (15, 10))
        self.assertTrue(walk[10, 12], "floater cells are walkable")
        self.assertFalse(walk[10, 2], "bed is not walkable")
        self.assertFalse(walk[5, 16], "shelf is not walkable")
        from build_navgrid import component_from
        self.assertEqual(component_from(walk, (15, 10)).sum(), walk.sum(), "one connected region")


class BuildFromFixture(unittest.TestCase):
    def test_cli_writes_a_decodable_grid(self):
        with tempfile.TemporaryDirectory() as tmp:
            draft, out = Path(tmp) / "draft.json", Path(tmp) / "nav.json"
            r = subprocess.run([sys.executable, str(SCRIPTS / "splat_info.py"), str(FIXTURE), "--up", "z",
                                "--manifest-out", str(draft), "--model-file", "models/test.sog"],
                               capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)
            r = subprocess.run([sys.executable, str(SCRIPTS / "build_navgrid.py"), str(FIXTURE),
                                "--manifest", str(draft), "--out", str(out), "--cell", "0.1"],
                               capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)
            nav = json.loads(out.read_text())
            self.assertEqual(nav["encoding"], "bits-msb-rowmajor-base64")
            bits = np.unpackbits(np.frombuffer(base64.b64decode(nav["data"]), np.uint8))[: nav["rows"] * nav["cols"]]
            self.assertEqual(int(bits.sum()), nav["walkableCells"])
            self.assertGreater(nav["walkableCells"], 100)
            self.assertAlmostEqual(nav["walkableArea"], nav["walkableCells"] * 0.01, places=3)


if __name__ == "__main__":
    unittest.main()
