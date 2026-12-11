"""Give every place a real photo: the capture frame that shows it best, cropped around it.

For each place in a .pois.json file the place's 3D anchor is projected into every registered
frame of the run. Frames where it is in view, not hidden behind something (a ray from the camera
must reach the place before hitting other splats), well centred and at a comfortable distance win.
The crop is saved under public/images/places/<venue>/<place-id>.jpg and written to the place as
"photo", which search results and the place card show.

    python scripts/poi_photos.py --run-dir data/runs/room3 --manifest public/models/room3.manifest.json \
        --pois public/models/room3.pois.json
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
from poi_anchor import first_surface  # noqa: E402
from splat_info import read_ply_vertices  # noqa: E402


def cameras(meta: dict, transform: np.ndarray, dp_scale: float):
    """Per frame: name, rotation (camera → splat frame), origin and intrinsics."""
    out = []
    for f in meta["frames"]:
        pose = transform @ np.array(f["transform_matrix"], dtype=np.float64)
        out.append({
            "name": Path(f["file_path"]).name, "R": pose[:3, :3], "origin": pose[:3, 3] * dp_scale,
            "fx": f.get("fl_x", meta.get("fl_x")), "fy": f.get("fl_y", meta.get("fl_y")),
            "cx": f.get("cx", meta.get("cx")), "cy": f.get("cy", meta.get("cy")),
            "w": f.get("w", meta.get("w")), "h": f.get("h", meta.get("h")),
        })
    return out


def project(cam: dict, p: np.ndarray):
    """Pixel (u, v) and depth along the view of splat-frame point p, or None when behind the camera."""
    q = cam["R"].T @ (p - cam["origin"])
    if q[2] >= -1e-6:  # cameras look down -z
        return None
    z = -q[2]
    return cam["cx"] + cam["fx"] * q[0] / z, cam["cy"] - cam["fy"] * q[1] / z, z


def rank_views(cams, anchor_s: np.ndarray, to_metres: float, margin: float = 0.12, ideal: float = 1.8):
    """Candidate frames for one place, best first: (score, cam, u, v, metres)."""
    ranked = []
    for cam in cams:
        hit = project(cam, anchor_s)
        if hit is None:
            continue
        u, v, _ = hit
        w, h = cam["w"], cam["h"]
        if not (margin * w < u < (1 - margin) * w and margin * h < v < (1 - margin) * h):
            continue
        metres = float(np.linalg.norm(anchor_s - cam["origin"])) * to_metres
        if metres < 0.5:
            continue
        off = np.hypot((u - w / 2) / w, (v - h / 2) / h)
        ranked.append((-2.0 * off - abs(np.log(metres / ideal)), cam, u, v, metres))
    ranked.sort(key=lambda r: -r[0])
    return ranked


def visible(points: np.ndarray, cam: dict, anchor_s: np.ndarray, tolerance: float = 0.2) -> bool:
    """True when nothing solid stands between the camera and the place."""
    d = anchor_s - cam["origin"]
    dist = float(np.linalg.norm(d))
    t = first_surface(points, cam["origin"], d / dist, cone_deg=0.8, slack=0.015, min_hits=8)
    return t is None or t > dist * (1 - tolerance)


def save_crop(image: Path, u: float, v: float, half: float, out: Path, size: int = 360) -> None:
    from PIL import Image
    im = Image.open(image).convert("RGB")
    half = int(min(half, im.width / 2, im.height / 2))
    x0 = int(np.clip(u - half, 0, im.width - 2 * half))
    y0 = int(np.clip(v - half, 0, im.height - 2 * half))
    crop = im.crop((x0, y0, x0 + 2 * half, y0 + 2 * half))
    crop.thumbnail((size, size))
    out.parent.mkdir(parents=True, exist_ok=True)
    crop.save(out, quality=82, optimize=True)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--run-dir", type=Path, required=True, help="run with images/, exports/splat.ply and poses")
    ap.add_argument("--manifest", type=Path, required=True, help="calibrated viewer manifest of the space")
    ap.add_argument("--pois", type=Path, required=True, help=".pois.json to give photos (updated in place)")
    ap.add_argument("--out", type=Path, help="photo folder (default public/images/places/<venue>)")
    ap.add_argument("--keep", action="store_true", help="keep photos places already have")
    args = ap.parse_args(argv)

    run = args.run_dir
    meta = json.loads((run / "outputs" / "processed" / "transforms.json").read_text())
    dp = json.loads((run / "dataparser_transforms.json").read_text())
    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    cams = cameras(meta, processed_pose_transform(dp, meta), float(dp["scale"]))
    to_world = rotation_xyz(manifest["rotationDeg"]).T * manifest["scale"]
    from_world = np.linalg.inv(to_world)
    to_metres = float(manifest["scale"])

    v = read_ply_vertices(run / "exports" / "splat.ply")
    xyz = np.stack([v["x"], v["y"], v["z"]], axis=1).astype(np.float64)
    opacity = 1.0 / (1.0 + np.exp(-v["opacity"].astype(np.float64)))
    points = xyz[np.isfinite(xyz).all(axis=1) & (opacity >= 0.5)]
    if len(points) > 600_000:
        points = points[np.random.default_rng(0).choice(len(points), 600_000, replace=False)]

    data = json.loads(args.pois.read_text(encoding="utf-8"))
    venue = args.pois.name.replace(".pois.json", "")
    out_dir = args.out or args.pois.parent.parent / "images" / "places" / venue
    done = 0
    for poi in data.get("pois", []):
        if args.keep and poi.get("photo"):
            continue
        anchor_s = np.array(poi["anchor"], dtype=np.float64) @ from_world
        chosen = None
        for score, cam, u, vv, metres in rank_views(cams, anchor_s, to_metres)[:25]:
            if (run / "images" / cam["name"]).is_file() and visible(points, cam, anchor_s):
                chosen = (cam, u, vv, metres)
                break
        if chosen is None:
            print(f"  {poi['name']:<28} no clear view, skipped")
            continue
        cam, u, vv, metres = chosen
        # Frame the object with some of its surroundings: about 2.6 x its radius across.
        half = cam["fx"] * max(float(poi.get("radius", 0.45)), 0.35) * 1.3 / metres
        half = max(half, 0.16 * cam["h"])
        out = out_dir / f"{poi['id']}.jpg"
        save_crop(run / "images" / cam["name"], u, vv, half, out)
        poi["photo"] = f"images/places/{venue}/{out.name}"
        done += 1
        print(f"  {poi['name']:<28} {cam['name']}  {metres:.1f} m")
    args.pois.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{done} of {len(data.get('pois', []))} places have a photo -> {out_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
