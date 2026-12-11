"""detect_pois.cluster: one physical object seen from several frames becomes one suggestion."""
import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from detect_pois import cluster  # noqa: E402  (torch is only imported when detecting)


def hit(label, frame, xyz, score=0.5):
    return {"label": label, "frame": f"f{frame}.jpg", "score": score, "anchor": np.array(xyz, dtype=float)}


class Cluster(unittest.TestCase):
    def test_views_of_one_object_merge(self):
        hits = [hit("door", i, [1.0 + 0.02 * i, 0.0, 2.0]) for i in range(5)]
        out = cluster(hits, merge=0.6, min_views=3)
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["views"], 5)
        np.testing.assert_allclose(out[0]["anchor"], [1.04, 0.0, 2.0], atol=1e-6)

    def test_a_lone_detection_is_dropped(self):
        hits = [hit("door", i, [1.0, 0.0, 2.0]) for i in range(4)] + [hit("whiteboard", 9, [-2.0, 1.0, 0.0], 0.9)]
        labels = [c["label"] for c in cluster(hits, merge=0.6, min_views=3)]
        self.assertEqual(labels, ["door"])

    def test_top_and_bottom_of_a_tall_window_join(self):
        low = [hit("window", i, [3.0, -0.1, -0.9]) for i in range(4)]
        high = [hit("window", 10 + i, [3.0, 0.7, -0.88]) for i in range(4)]
        out = cluster(low + high, merge=0.6, min_views=3)
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["views"], 8)

    def test_two_doors_apart_stay_separate(self):
        hits = [hit("door", i, [0.0, 0.0, 0.0]) for i in range(3)] + [hit("door", 5 + i, [3.0, 0.0, 0.0]) for i in range(3)]
        self.assertEqual(len(cluster(hits, merge=0.6, min_views=3)), 2)

    def test_two_labels_on_one_spot_keep_the_stronger(self):
        hits = [hit("desk", i, [1.0, 0.0, 1.0], 0.8) for i in range(4)] + [hit("table", 10 + i, [1.05, 0.0, 1.0], 0.3) for i in range(3)]
        self.assertEqual([c["label"] for c in cluster(hits, merge=0.6, min_views=3)], ["desk"])


if __name__ == "__main__":
    unittest.main()
