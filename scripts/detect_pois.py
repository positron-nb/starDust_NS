"""Detect places (POIs) automatically and suggest them for the place editor.

1. An open-vocabulary detector (OWLv2, google/owlv2-base-patch16-ensemble, Apache-2.0) looks for
   everyday indoor objects (door, window, whiteboard, projector, fire extinguisher, ...) in the
   registered capture frames.
2. Each detection's box centre is cast as a ray from that frame's recovered camera into the
   Gaussian splats; the first dense surface gives its 3D position (the same method as
   scripts/poi_anchor.py), already in the viewer's world coordinates.
3. Detections of the same object seen from several frames are merged: a suggestion needs at least
   --min-views separate frames that agree on its position, which removes most false positives.

The suggestions are written to public/models/<id>.poi-suggestions.json. The place editor (?edit)
shows them; one click accepts a suggestion as a place.

Runs in the WSL training environment (PyTorch + CUDA + transformers):
    python scripts/detect_pois.py --run-dir data/runs/lhc --manifest public/models/lhc.manifest.json \
        --out public/models/lhc.poi-suggestions.json
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_navgrid import rotation_xyz  # noqa: E402
from calibrate_from_poses import processed_pose_transform  # noqa: E402
from poi_anchor import first_surface  # noqa: E402
from splat_info import read_ply_vertices  # noqa: E402

# label → (place name, category, icon, search words). The label is what the detector is asked for.
VOCAB = {
    "door": ("Door", "Entrance", "⇥", ["entrance", "exit", "way out", "entry"]),
    "window": ("Window", "Window", "☀", ["light", "view", "outside"]),
    "whiteboard": ("Whiteboard", "Board", "▦", ["board", "marker board", "writing board"]),
    "blackboard": ("Blackboard", "Board", "▦", ["board", "chalk board", "green board"]),
    "projector screen": ("Projector screen", "Projector", "◩", ["screen", "presentation", "slides"]),
    "projector": ("Projector", "Projector", "◩", ["beamer", "presentation"]),
    "television": ("TV screen", "Projector", "◩", ["tv", "display", "monitor", "screen"]),
    "podium": ("Podium", "Stage", "◭", ["lectern", "stage", "speaker"]),
    "table": ("Table", "Desk", "▭", ["desk", "work table"]),
    "desk": ("Desk", "Desk", "▭", ["table", "study", "work"]),
    "chair": ("Chairs", "Seating", "▤", ["seat", "sit"]),
    "bench": ("Benches", "Seating", "▤", ["seat", "sit", "rows"]),
    "sofa": ("Sofa", "Seating", "▤", ["couch", "lounge", "seat"]),
    "bed": ("Bed", "Seating", "▤", ["sleep", "mattress"]),
    "wardrobe": ("Wardrobe", "Storage", "▥", ["almirah", "cupboard", "closet"]),
    "shelf": ("Shelves", "Storage", "▥", ["rack", "bookshelf", "storage"]),
    "fire extinguisher": ("Fire extinguisher", "Fire safety", "▲", ["fire", "safety", "emergency"]),
    "water dispenser": ("Water dispenser", "Water", "◍", ["water", "drinking water", "cooler"]),
    "dustbin": ("Dustbin", "Feature", "◆", ["bin", "trash", "garbage", "waste"]),
    "staircase": ("Stairs", "Stairs", "⌇", ["steps", "staircase", "upstairs", "downstairs"]),
    "elevator door": ("Lift", "Lift", "⇅", ["elevator", "lift"]),
    "sink": ("Sink", "Washroom", "✦", ["washbasin", "basin", "tap", "wash"]),
    "air conditioner": ("Air conditioner", "Feature", "◆", ["ac", "cooling"]),
    "ceiling fan": ("Ceiling fan", "Feature", "◆", ["fan"]),
    "clock": ("Clock", "Feature", "◆", ["time", "watch"]),
    "notice board": ("Notice board", "Board", "▦", ["notices", "bulletin board", "announcements"]),
    "computer monitor": ("Computer", "Desk", "▭", ["pc", "monitor", "system"]),
}
MAX_PER_LABEL = 6


def load_scene(run_dir: Path, manifest_path: Path, min_opacity: float, max_points: int):
    meta = json.loads((run_dir / "outputs" / "processed" / "transforms.json").read_text())
    dp = json.loads((run_dir / "dataparser_transforms.json").read_text())
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    transform, dp_scale = processed_pose_transform(dp, meta), float(dp["scale"])
    to_world = rotation_xyz(manifest["rotationDeg"]).T * manifest["scale"]
    v = read_ply_vertices(run_dir / "exports" / "splat.ply")
    xyz = np.stack([v["x"], v["y"], v["z"]], axis=1).astype(np.float64)
    opacity = 1.0 / (1.0 + np.exp(-v["opacity"].astype(np.float64)))
    points = xyz[np.isfinite(xyz).all(axis=1) & (opacity >= min_opacity)]
    if len(points) > max_points:  # a random subset keeps the ray test fast and the hit depth stable
        points = points[np.random.default_rng(0).choice(len(points), max_points, replace=False)]
    return meta, transform, dp_scale, to_world, manifest, points


def ray_anchor(frame, meta, transform, dp_scale, to_world, points, u, v):
    fx = frame.get("fl_x", meta.get("fl_x")); fy = frame.get("fl_y", meta.get("fl_y"))
    cx = frame.get("cx", meta.get("cx")); cy = frame.get("cy", meta.get("cy"))
    pose = transform @ np.array(frame["transform_matrix"], dtype=np.float64)
    origin = pose[:3, 3] * dp_scale
    d = pose[:3, :3] @ np.array([(u - cx) / fx, -(v - cy) / fy, -1.0])
    d /= np.linalg.norm(d)
    t = first_surface(points, origin, d, cone_deg=0.8, slack=0.015, min_hits=5)
    if t is None:
        return None
    return (origin + d * t) @ to_world


def detect(images: list[Path], labels: list[str], threshold: float, batch: int):
    import torch
    from PIL import Image
    from transformers import Owlv2ForObjectDetection, Owlv2Processor

    name = "google/owlv2-base-patch16-ensemble"
    processor = Owlv2Processor.from_pretrained(name)
    model = Owlv2ForObjectDetection.from_pretrained(name).to("cuda").eval().half()
    queries = [f"a photo of a {label}" for label in labels]
    out = []
    for i in range(0, len(images), batch):
        chunk = images[i:i + batch]
        pics = [Image.open(p).convert("RGB") for p in chunk]
        inputs = processor(text=[queries] * len(pics), images=pics, return_tensors="pt").to("cuda")
        inputs["pixel_values"] = inputs["pixel_values"].half()
        with torch.no_grad():
            result = model(**inputs)
        # OWLv2 pads each image to a square, so boxes are given for the padded square.
        sizes = torch.tensor([[max(p.size)] * 2 for p in pics], device="cuda")
        dets = processor.post_process_object_detection(result, threshold=threshold, target_sizes=sizes)
        for path, pic, det in zip(chunk, pics, dets):
            w, h = pic.size
            for box, score, lab in zip(det["boxes"].float().cpu().numpy(), det["scores"].float().cpu().numpy(), det["labels"].cpu().numpy()):
                x0, y0, x1, y1 = box
                area = (x1 - x0) * (y1 - y0) / (w * h)
                if area > 0.5 or x1 <= 0 or y1 <= 0 or x0 >= w or y0 >= h:
                    continue  # a box covering most of the frame is a wall or the room, not a place
                out.append({"frame": path.name, "label": labels[int(lab)], "score": float(score),
                            "u": float(np.clip((x0 + x1) / 2, 0, w - 1)), "v": float(np.clip((y0 + y1) / 2, 0, h - 1)),
                            "box": [float(max(0, x0)), float(max(0, y0)), float(min(w, x1)), float(min(h, y1))]})
        print(f"  detected {i + len(chunk)}/{len(images)} frames, {len(out)} boxes", flush=True)
    return out


def cluster(hits: list[dict], merge: float, min_views: int):
    """Greedy merge per label: a cluster is one physical object seen from several frames."""
    clusters = []
    for h in sorted(hits, key=lambda d: -d["score"]):
        for c in clusters:
            if c["label"] == h["label"] and np.linalg.norm(np.median(c["points"], axis=0) - h["anchor"]) < merge:
                c["points"].append(h["anchor"]); c["scores"].append(h["score"]); c["frames"].add(h["frame"])
                break
        else:
            clusters.append({"label": h["label"], "points": [h["anchor"]], "scores": [h["score"]], "frames": {h["frame"]}, "best": h})
    # Second pass: the same object seen at different heights (top and bottom of a window, a
    # tall wardrobe) gives clusters stacked vertically. Join same-label clusters that are close on
    # the floor plan (x, z), largest first.
    clusters.sort(key=lambda c: -len(c["frames"]))
    joined = []
    for c in clusters:
        p = np.median(c["points"], axis=0)
        for j in joined:
            q = np.median(j["points"], axis=0)
            if j["label"] == c["label"] and np.hypot(p[0] - q[0], p[2] - q[2]) < merge * 1.2:
                j["points"] += c["points"]; j["scores"] += c["scores"]; j["frames"] |= c["frames"]
                if c["best"]["score"] > j["best"]["score"]:
                    j["best"] = c["best"]
                break
        else:
            joined.append(c)
    good = []
    for c in joined:
        views = len(c["frames"])
        if views < min_views:
            continue
        pts = np.array(c["points"])
        good.append({"label": c["label"], "anchor": np.median(pts, axis=0), "views": views,
                     "spread": float(np.median(np.linalg.norm(pts - np.median(pts, axis=0), axis=1))),
                     "score": float(np.mean(c["scores"]) * np.log1p(views)), "best": c["best"]})
    # Different labels on the same spot (desk vs table, wardrobe panel vs door): keep the stronger.
    good.sort(key=lambda c: -c["score"])
    kept = []
    for c in good:
        if all(np.hypot(*(c["anchor"] - k["anchor"])[[0, 2]]) > merge * 0.6 for k in kept):
            kept.append(c)
    return kept


def save_thumb(image: Path, box, out: Path, size: int = 200) -> None:
    """A square crop around the detection (with some context), so a person sees what was found."""
    from PIL import Image
    im = Image.open(image).convert("RGB")
    x0, y0, x1, y1 = box
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    half = max(x1 - x0, y1 - y0) * 0.65 + 12
    crop = im.crop((int(cx - half), int(cy - half), int(cx + half), int(cy + half)))
    crop.thumbnail((size, size))
    out.parent.mkdir(parents=True, exist_ok=True)
    crop.save(out, quality=80, optimize=True)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--run-dir", type=Path, required=True)
    ap.add_argument("--manifest", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--labels", nargs="*", default=list(VOCAB), help="objects to look for (default: indoor set)")
    ap.add_argument("--every", type=int, default=3, help="use every Nth registered frame (default 3)")
    ap.add_argument("--threshold", type=float, default=0.25, help="detector confidence (default 0.25)")
    ap.add_argument("--min-views", type=int, default=3, help="frames that must agree on an object (default 3)")
    ap.add_argument("--merge", type=float, default=0.6, help="detections closer than this are one object (m)")
    ap.add_argument("--batch", type=int, default=8)
    ap.add_argument("--redetect", action="store_true", help="ignore the cached detector output")
    ap.add_argument("--thumbs", type=Path, help="folder for object photos (default public/images/suggest/<id>)")
    args = ap.parse_args(argv)

    t0 = time.time()
    meta, transform, dp_scale, to_world, manifest, points = load_scene(args.run_dir, args.manifest, 0.5, 600_000)
    frames = {Path(f["file_path"]).name: f for f in meta["frames"]}
    names = sorted(frames)[:: max(1, args.every)]
    images = [args.run_dir / "images" / n for n in names if (args.run_dir / "images" / n).is_file()]
    print(f"{len(images)} frames, {len(points)} splats, labels: {len(args.labels)}", flush=True)

    # Detector output is cached per run, so the 3D merge can be re-tuned without the GPU pass.
    cache = args.run_dir / "poi_detections.json"
    key = {"v": 2, "labels": args.labels, "every": args.every, "threshold": args.threshold, "frames": len(images)}
    old = json.loads(cache.read_text()) if cache.is_file() else {}
    if old.get("key") == key and not args.redetect:
        raw = old["detections"]
        print(f"reusing {len(raw)} cached detections from {cache}")
    else:
        raw = detect(images, args.labels, args.threshold, args.batch)
        cache.write_text(json.dumps({"key": key, "detections": raw}))
    t_det = time.time() - t0
    hits = []
    for d in raw:
        a = ray_anchor(frames[d["frame"]], meta, transform, dp_scale, to_world, points, d["u"], d["v"])
        if a is not None:
            hits.append({**d, "anchor": a})
    found = cluster(hits, args.merge, args.min_views)

    venue = args.out.name.replace(".poi-suggestions.json", "")
    thumbs = args.thumbs or args.out.parent.parent / "images" / "suggest" / venue
    per_label: dict[str, int] = {}
    suggestions = []
    for c in found:
        n = per_label.get(c["label"], 0)
        if n >= MAX_PER_LABEL:
            continue
        per_label[c["label"]] = n + 1
        name, category, icon, keywords = VOCAB.get(c["label"], (c["label"].title(), "Feature", "◆", []))
        suggestions.append({"label": c["label"], "name": name, "category": category, "icon": icon,
                            "keywords": keywords, "anchor": [round(float(x), 3) for x in c["anchor"]],
                            "radius": 0.45, "views": c["views"], "score": round(c["score"], 3),
                            "spread": round(c["spread"], 3)})
        best = c["best"]
        if best.get("box"):
            thumb = thumbs / f"{len(suggestions)}.jpg"
            save_thumb(args.run_dir / "images" / best["frame"], best["box"], thumb)
            suggestions[-1]["thumb"] = f"images/suggest/{venue}/{thumb.name}"
    # Number repeated names left to right so they can be told apart (Door 1, Door 2, ...).
    for label, count in per_label.items():
        if count > 1:
            same = sorted((s for s in suggestions if s["label"] == label), key=lambda s: (s["anchor"][0], s["anchor"][2]))
            for k, s in enumerate(same, 1):
                s["name"] = f"{s['name']} {k}"
    report = {"version": 1, "detector": "OWLv2 base patch16 ensemble (Apache-2.0)",
              "frames": len(images), "boxes": len(raw), "placed": len(hits),
              "seconds": {"detect": round(t_det, 1), "total": round(time.time() - t0, 1)},
              "suggestions": suggestions}
    args.out.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{len(raw)} boxes -> {len(hits)} placed in 3D -> {len(suggestions)} suggestions "
          f"in {report['seconds']['total']} s -> {args.out}")
    for s in suggestions:
        print(f"  {s['name']:<22} views {s['views']:>3}  score {s['score']:.2f}  at {s['anchor']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
