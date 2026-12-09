"""register_space.py: a new venue lands in the gallery with its grid, an empty places file and a cover."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import register_space  # noqa: E402


class RegisterSpace(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = self.root = Path(self.tmp.name)
        (root / "public" / "models").mkdir(parents=True)
        run = self.run_dir = root / "data" / "runs" / "hall"
        (run / "images").mkdir(parents=True)
        for i in range(3):
            Image.new("RGB", (320, 180), (40 * i, 80, 120)).save(run / "images" / f"v1_{i:05d}.jpg")
        (run / "splat_info.json").write_text(json.dumps({"splats": 1234567}))
        (root / "public" / "models" / "hall.spz").write_bytes(b"x" * 321)
        (root / "public" / "models" / "hall.nav.json").write_text("{}")
        (root / "public" / "models" / "hall.manifest.json").write_text(json.dumps({"file": "models/hall.spz", "scale": 1}))
        (root / "public" / "models" / "spaces.json").write_text(json.dumps({"version": 2, "spaces": [
            {"id": "room1", "name": "Room 1", "manifest": "models/room3.manifest.json", "cover": "images/a.jpg"}]}))

    def tearDown(self):
        self.tmp.cleanup()

    def run_register(self, *extra):
        return register_space.main(["--id", "hall", "--name", "Hall 101", "--kind", "Lecture hall",
                                    "--run-dir", str(self.run_dir), "--captured", "2026-12-16", "--root", str(self.root), *extra])

    def test_new_venue_is_linked_and_listed(self):
        self.assertEqual(self.run_register("--first"), 0)
        models = self.root / "public" / "models"
        manifest = json.loads((models / "hall.manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["nav"], "models/hall.nav.json")
        self.assertEqual(manifest["pois"], "models/hall.pois.json")
        self.assertEqual(manifest["title"], "Hall 101 · Lecture hall")
        self.assertEqual(json.loads((models / "hall.pois.json").read_text(encoding="utf-8"))["pois"], [])
        self.assertTrue((self.root / "public" / "images" / "hall-cover.jpg").is_file())
        spaces = json.loads((models / "spaces.json").read_text(encoding="utf-8"))["spaces"]
        self.assertEqual([s["id"] for s in spaces], ["hall", "room1"])
        self.assertEqual(spaces[0]["modelBytes"], 321)
        self.assertEqual(spaces[0]["gaussians"], 1234567)
        self.assertEqual(spaces[0]["cover"], "images/hall-cover.jpg")

    def test_rerun_keeps_tagged_places_and_does_not_duplicate(self):
        self.run_register()
        pois = self.root / "public" / "models" / "hall.pois.json"
        pois.write_text(json.dumps({"pois": [{"id": "stage", "name": "Stage", "anchor": [0, 0, 0]}]}))
        self.run_register()
        self.assertEqual(json.loads(pois.read_text(encoding="utf-8"))["pois"][0]["id"], "stage")
        spaces = json.loads((self.root / "public" / "models" / "spaces.json").read_text(encoding="utf-8"))["spaces"]
        self.assertEqual(sum(s["id"] == "hall" for s in spaces), 1)


if __name__ == "__main__":
    unittest.main()
