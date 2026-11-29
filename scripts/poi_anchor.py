"""Place POI anchors by pointing at objects in capture frames.

For each pick (a training frame and a pixel in it), cast that camera's ray into the splat model and
return the first opaque surface it meets, in the viewer's world coordinates: the space that the
`anchor` field of a `*.pois.json` file uses. This replaces guessing 3D coordinates by hand.

Example:
    python scripts/poi_anchor.py data/runs/room3/exports/splat.ply \
        --transforms data/runs/room3/outputs/processed/transforms.json \
        --dataparser data/runs/room3/dataparser_transforms.json \
        --manifest public/models/room3.manifest.json \
        --pick frame_00090.jpg 980 120 --pick frame_00136.jpg 700 300

Pixels are in the frame's own resolution (the one in transforms.json). The camera optimiser's small
pose refinements are not applied, so anchors can be off by a few centimetres.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_navgrid import rotation_xyz  # noqa: E402
from calibrate_from_poses import processed_pose_transform  # noqa: E402
from splat_info import read_ply_vertices  # noqa: E402


def first_surface(points: np.ndarray, origin: np.ndarray, direction: np.ndarray, *,
                  cone_deg: float = 0.5, slack: float = 0.01, min_hits: int = 5) -> float | None:
    """Distance along the ray to the first dense cluster of splats, or None if the ray hits nothing.

    A single stray splat (a floater) should not stop the ray, so the hit is the depth below which
    `min_hits` splats lie inside a thin cone around the ray.
    """
    rel = points - origin
    t = rel @ direction
    ahead = t > 0.05
    rel, t = rel[ahead], t[ahead]
    perp = np.linalg.norm(rel - np.outer(t, direction), axis=1)
    inside = perp < t * np.tan(np.radians(cone_deg)) + slack
    depths = np.sort(t[inside])
    if depths.size < min_hits:
        return None
    return float(depths[min_hits - 1])


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("ply", type=Path, help="exported splat.ply (nerfstudio dataparser frame)")
    ap.add_argument("--transforms", type=Path, required=True, help="processed/transforms.json")
    ap.add_argument("--dataparser", type=Path, required=True, help="dataparser_transforms.json of the run")
    ap.add_argument("--manifest", type=Path, required=True, help="calibrated viewer manifest")
    ap.add_argument("--pick", nargs=3, action="append", required=True, metavar=("FRAME", "U", "V"),
                    help="frame file name and pixel; repeat for several anchors")
    ap.add_argument("--min-opacity", type=float, default=0.5)
    args = ap.parse_args(argv)

    meta = json.loads(args.transforms.read_text())
    dp = json.loads(args.dataparser.read_text())
    manifest = json.loads(args.manifest.read_text())
    transform, dp_scale = processed_pose_transform(dp, meta), float(dp["scale"])
    to_world = rotation_xyz(manifest["rotationDeg"]).T * manifest["scale"]

    v = read_ply_vertices(args.ply)
    xyz = np.stack([v["x"], v["y"], v["z"]], axis=1).astype(np.float64)
    opacity = 1.0 / (1.0 + np.exp(-v["opacity"].astype(np.float64)))
    points = xyz[np.isfinite(xyz).all(axis=1) & (opacity >= args.min_opacity)]

    frames = {Path(f["file_path"]).name: f for f in meta["frames"]}
    results = []
    for name, u, vpx in args.pick:
        frame = frames.get(name)
        if frame is None:
            results.append({"frame": name, "error": "frame not registered"})
            continue
        fx = frame.get("fl_x", meta.get("fl_x")); fy = frame.get("fl_y", meta.get("fl_y"))
        cx = frame.get("cx", meta.get("cx")); cy = frame.get("cy", meta.get("cy"))
        pose = transform @ np.array(frame["transform_matrix"], dtype=np.float64)
        origin = pose[:3, 3] * dp_scale
        d_cam = np.array([(float(u) - cx) / fx, -(float(vpx) - cy) / fy, -1.0])  # OpenGL camera
        direction = pose[:3, :3] @ d_cam
        direction /= np.linalg.norm(direction)
        t = first_surface(points, origin, direction)
        if t is None:
            results.append({"frame": name, "pixel": [float(u), float(vpx)], "error": "ray hit no surface"})
            continue
        anchor = (origin + direction * t) @ to_world
        results.append({
            "frame": name, "pixel": [float(u), float(vpx)],
            "anchor": [round(float(c), 3) for c in anchor],
            "height_above_floor": round(float(anchor[1] - manifest["floorY"]), 3),
            "camera_distance": round(float(t * manifest["scale"]), 3),
        })
    print(json.dumps(results, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
