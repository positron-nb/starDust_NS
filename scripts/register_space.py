"""Add a freshly reconstructed venue to the web app (last stage of scripts/venue.ps1).

- Links the floor grid and the places file from the scene manifest and gives it a title.
- Creates an empty places file (public/models/<id>.pois.json) unless one exists, so places can be
  tagged in the browser with the editor (?edit).
- Writes a cover image from a capture frame (public/images/<id>-cover.jpg).
- Adds or updates the venue in public/models/spaces.json (the gallery and Rooms menu).

Example:
    python scripts/register_space.py --id lhc --name "LHC Hall 101" --kind "Lecture hall" \
        --run-dir data/runs/lhc --captured 2026-12-16 --capture "9 min · 4K phone video"
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent


def write_json(path: Path, data: dict) -> None:
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def pick_cover(run_dir: Path) -> Path | None:
    frames = sorted((run_dir / "images").glob("*.jpg"))
    return frames[len(frames) // 2] if frames else None


def short_gaussians(n: int) -> str:
    return f"{n / 1e6:.1f}M" if n >= 1e6 else f"{round(n / 1e3)}K"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--id", required=True, help="space id; also the file stem in public/models")
    ap.add_argument("--name", required=True)
    ap.add_argument("--kind", default="Venue")
    ap.add_argument("--category", default=None)
    ap.add_argument("--tagline", default=None)
    ap.add_argument("--description", default=None)
    ap.add_argument("--run-dir", type=Path, required=True)
    ap.add_argument("--captured", default=None, help="YYYY-MM-DD")
    ap.add_argument("--capture", default=None, help="e.g. '9 min · 4K phone video'")
    ap.add_argument("--cover", type=Path, help="cover image (default: the middle capture frame)")
    ap.add_argument("--first", action="store_true", help="put the venue first in the gallery (the default space)")
    ap.add_argument("--root", type=Path, default=ROOT, help=argparse.SUPPRESS)  # tests
    args = ap.parse_args(argv)
    root = args.root
    MODELS, IMAGES = root / "public" / "models", root / "public" / "images"

    manifest_path = MODELS / f"{args.id}.manifest.json"
    if not manifest_path.is_file():
        print(f"error: {manifest_path} not found (run the web stage first)", file=sys.stderr)
        return 2
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["title"] = f"{args.name} · {args.kind}"
    if (MODELS / f"{args.id}.nav.json").is_file():
        manifest["nav"] = f"models/{args.id}.nav.json"
    pois_path = MODELS / f"{args.id}.pois.json"
    if not pois_path.is_file():
        write_json(pois_path, {"version": 1, "note": "Places for this venue. Tag them in the browser: ?space=<id>&edit", "pois": []})
        print(f"created empty places file {pois_path.relative_to(root)}")
    manifest["pois"] = f"models/{args.id}.pois.json"
    write_json(manifest_path, manifest)

    cover_src = args.cover or pick_cover(args.run_dir)
    cover_rel = f"images/{args.id}-cover.jpg"
    if cover_src:
        IMAGES.mkdir(parents=True, exist_ok=True)
        img = Image.open(cover_src).convert("RGB")
        img.thumbnail((1280, 1280))
        img.save(IMAGES / f"{args.id}-cover.jpg", quality=84, optimize=True)

    info_path = args.run_dir / "splat_info.json"
    info = json.loads(info_path.read_text()) if info_path.is_file() else {}
    gaussians = info.get("count") or info.get("num_splats") or info.get("splats")
    model_file = root / "public" / manifest["file"]

    entry = {"id": args.id, "name": args.name, "kind": args.kind}
    if args.category: entry["category"] = args.category
    if args.tagline: entry["tagline"] = args.tagline
    if args.description: entry["description"] = args.description
    entry["manifest"] = f"models/{args.id}.manifest.json"
    entry["cover"] = cover_rel
    if args.captured: entry["captured"] = args.captured
    if args.capture: entry["capture"] = args.capture
    if isinstance(gaussians, int) and gaussians > 0:
        entry["gaussians"] = gaussians
        entry["summary"] = f"{short_gaussians(gaussians)} Gaussians · search, places and floor navigation"
    if model_file.is_file():
        entry["modelBytes"] = model_file.stat().st_size

    lib_path = MODELS / "spaces.json"
    lib = json.loads(lib_path.read_text(encoding="utf-8"))
    spaces = [s for s in lib["spaces"] if s["id"] != args.id]
    spaces.insert(0 if args.first else len(spaces), entry)
    lib["spaces"] = spaces
    write_json(lib_path, lib)
    print(f"registered '{args.id}' in {lib_path.relative_to(root)} ({len(spaces)} spaces)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
