"""poi_photos: a place's anchor projects into the right pixel, and the best frame is the clearest view."""
import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from poi_photos import project, rank_views, visible  # noqa: E402


def cam(name, origin, yaw=0.0):
    """A level camera at origin looking along -z turned by yaw (radians) about +y."""
    c, s = np.cos(yaw), np.sin(yaw)
    rot = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])
    return {"name": name, "R": rot, "origin": np.array(origin, float), "fx": 500.0, "fy": 500.0,
            "cx": 400.0, "cy": 300.0, "w": 800, "h": 600}


class Photos(unittest.TestCase):
    def test_point_ahead_lands_in_the_middle(self):
        u, v, z = project(cam("a", [0, 0, 0]), np.array([0.0, 0.0, -2.0]))
        self.assertAlmostEqual(u, 400.0)
        self.assertAlmostEqual(v, 300.0)
        self.assertAlmostEqual(z, 2.0)
        u, v, _ = project(cam("a", [0, 0, 0]), np.array([0.4, 0.2, -2.0]))
        self.assertAlmostEqual(u, 500.0)   # right of centre
        self.assertAlmostEqual(v, 250.0)   # up is a smaller row

    def test_point_behind_is_not_projected(self):
        self.assertIsNone(project(cam("a", [0, 0, 0]), np.array([0.0, 0.0, 2.0])))

    def test_centred_view_at_a_good_distance_wins(self):
        target = np.array([0.0, 0.0, -2.0])
        cams = [cam("far", [0, 0, 6.0]), cam("edge", [1.2, 0, 0]), cam("good", [0, 0, 0]),
                cam("behind", [0, 0, -4.0])]
        names = [r[1]["name"] for r in rank_views(cams, target, to_metres=1.0)]
        self.assertEqual(names[0], "good")
        self.assertNotIn("behind", names)

    def test_a_wall_in_between_hides_the_place(self):
        c = cam("a", [0, 0, 0])
        target = np.array([0.0, 0.0, -3.0])
        grid = np.stack(np.meshgrid(np.linspace(-0.3, 0.3, 100), np.linspace(-0.3, 0.3, 100)), -1).reshape(-1, 2)
        wall = np.column_stack([grid[:, 0], grid[:, 1], np.full(len(grid), -1.0)])
        self.assertFalse(visible(wall, c, target))
        self.assertTrue(visible(wall + [0, 0, -2.05], c, target))  # the object's own surface
