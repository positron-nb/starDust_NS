"""Ray picking used to place POI anchors (scripts/poi_anchor.py)."""
import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from poi_anchor import first_surface  # noqa: E402


class FirstSurface(unittest.TestCase):
    def setUp(self):
        rng = np.random.default_rng(0)
        # A dense wall 2 m in front of the camera, along -z.
        self.wall = np.column_stack([rng.uniform(-0.5, 0.5, 4000), rng.uniform(-0.5, 0.5, 4000), np.full(4000, -2.0)])
        self.origin = np.zeros(3)
        self.forward = np.array([0.0, 0.0, -1.0])

    def test_hits_the_wall(self):
        t = first_surface(self.wall, self.origin, self.forward)
        self.assertAlmostEqual(t, 2.0, places=3)

    def test_a_lone_floater_does_not_stop_the_ray(self):
        floater = np.array([[0.0, 0.0, -1.0]])
        t = first_surface(np.vstack([floater, self.wall]), self.origin, self.forward)
        self.assertAlmostEqual(t, 2.0, places=3)

    def test_nothing_behind_the_camera_counts(self):
        self.assertIsNone(first_surface(self.wall, self.origin, -self.forward))


if __name__ == "__main__":
    unittest.main()
