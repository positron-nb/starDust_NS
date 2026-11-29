"""Turn capture frames into saved viewer viewpoints (`*.views.json`).

Each view reuses the exact pose and field of view of a training frame, mapped into the viewer's
world coordinates with the run's dataparser transform and the calibrated manifest. The viewer
then shows the room from where the phone actually was, which is where the model looks best.

Example:
    python scripts/make_views.py --transforms data/runs/room3/outputs/processed/transforms.json \
        --dataparser data/runs/room3/dataparser_transforms.json \
        --manifest public/models/room3.manifest.json --image-prefix images/room3-view \
        --view frame_00001.jpg "Room overview" "Bare walls, two windows and a work corner." \
        --out public/models/room3.views.json
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_navgrid import rotation_xyz  # noqa: E402
from calibrate_from_poses import processed_pose_transform  # noqa: E402


def view_from_frame(frame: dict, meta: dict, transform: np.ndarray, dp_scale: float, manifest: dict) -> dict:
    """World position, rotation matrix (three.js column-major 4x4) and vertical FOV of a capture frame."""
    pose = transform @ np.array(frame["transform_matrix"], dtype=np.float64)
    rm = rotation_xyz(manifest["rotationDeg"])
    position = rm @ (pose[:3, 3] * dp_scale) * manifest["scale"]
    rotation = rm @ pose[:3, :3]  # nerfstudio and three.js cameras both look down -Z with +Y up
    matrix = [float(rotation[r, c]) for c in range(3) for r in range(3)]
    matrix = matrix[0:3] + [0.0] + matrix[3:6] + [0.0] + matrix[6:9] + [0.0, 0.0, 0.0, 0.0, 1.0]
    fy = frame.get("fl_y", meta.get("fl_y"))
    height = frame.get("h", meta.get("h"))
    fov = math.degrees(2 * math.atan(height / (2 * fy)))
    return {"position": [float(c) for c in position], "matrix": matrix, "fov": fov}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--transforms", type=Path, required=True)
    ap.add_argument("--dataparser", type=Path, required=True)
    ap.add_argument("--manifest", type=Path, required=True)
    ap.add_argument("--view", nargs=3, action="append", required=True, metavar=("FRAME", "TITLE", "DESCRIPTION"))
    ap.add_argument("--image-prefix", required=True, help="thumbnail path prefix; view i uses <prefix>-<i>.jpg")
    ap.add_argument("--note", default="Saved viewpoints. Each one reuses the pose and field of view of a capture frame.")
    ap.add_argument("--out", type=Path, help="write the views file here (default: print)")
    args = ap.parse_args(argv)

    meta = json.loads(args.transforms.read_text())
    dp = json.loads(args.dataparser.read_text())
    manifest = json.loads(args.manifest.read_text())
    transform, dp_scale = processed_pose_transform(dp, meta), float(dp["scale"])
    frames = {Path(f["file_path"]).name: f for f in meta["frames"]}

    views = []
    for index, (name, title, description) in enumerate(args.view):
        if name not in frames:
            raise SystemExit(f"{name} is not a registered frame")
        view = view_from_frame(frames[name], meta, transform, dp_scale, manifest)
        views.append({"title": title, "description": description, "image": f"{args.image_prefix}-{index}.jpg",
                      **view, "sourceFrame": frames[name]["file_path"]})
    text = json.dumps({"version": 1, "note": args.note, "views": views}, indent=2) + "\n"
    if args.out:
        args.out.write_text(text)
        print(f"wrote {len(views)} views to {args.out}")
    else:
        print(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
