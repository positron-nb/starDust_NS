"""Build a walkable-floor occupancy grid from an exported Gaussian-splat PLY.

Round 2 navigation needs to know where a person can actually stand. Splats have no surfaces,
so this script derives a separate 2D grid from the reconstruction itself:

  * a cell is an OBSTACLE if enough opaque splats sit in the body-height band above the floor
    (default 0.12-1.60 m): beds, desks, walls, hanging clothes. Cells whose splats all hang
    overhead (>= 0.9 m, nothing below) must also be dense, because sparse overhead points are
    the floaters typical of Gaussian splatting, not furniture;
  * a cell is FLOOR if opaque splats lie at floor height, or it lies inside the calibrated walk
    outline (the capture camera path), which covers dark or unobserved floor;
  * walkable = floor and not obstacle, cleaned of speckle, and limited to the single region
    connected to the start pose (so every walkable cell can be reached).

The grid is in viewer world coordinates (after the manifest rotation and scale), so the web app
can use it directly for A* path planning and for collision while walking (app/nav.js).

Example:
    python scripts/build_navgrid.py data/runs/room2-full-local/exports/splat.ply \
        --manifest public/models/manifest.json --out public/models/room2.nav.json \
        --preview data/runs/room2-full-local/web/navgrid.png
"""
from __future__ import annotations

import argparse
import base64
import json
import math
import sys
from collections import deque
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from splat_info import read_ply_vertices  # noqa: E402

ENCODING = "bits-msb-rowmajor-base64"


def rotation_xyz(deg) -> np.ndarray:
    """three.js Euler 'XYZ' rotation matrix (R = Rx @ Ry @ Rz)."""
    rx, ry, rz = (math.radians(a) for a in deg)
    cx, sx, cy, sy, cz, sz = math.cos(rx), math.sin(rx), math.cos(ry), math.sin(ry), math.cos(rz), math.sin(rz)
    mx = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])
    my = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    mz = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    return mx @ my @ mz


def point_in_polygon(px: np.ndarray, pz: np.ndarray, poly) -> np.ndarray:
    inside = np.zeros(px.shape, bool)
    n = len(poly)
    for i in range(n):
        (xi, zi), (xj, zj) = poly[i], poly[i - 1]
        if zi == zj:
            continue
        cond = ((zi > pz) != (zj > pz)) & (px < (xj - xi) * (pz - zi) / (zj - zi) + xi)
        inside ^= cond
    return inside


def neighbour_count(mask: np.ndarray) -> np.ndarray:
    """Number of set cells in each cell's 3x3 block (the cell itself included)."""
    p = np.pad(mask.astype(np.uint8), 1)
    rows, cols = mask.shape
    return sum(p[1 + dz:rows + 1 + dz, 1 + dx:cols + 1 + dx] for dz in (-1, 0, 1) for dx in (-1, 0, 1))


def binary_filter(mask: np.ndarray, min_neighbours: int) -> np.ndarray:
    """Keep cells that are set and have at least `min_neighbours` set cells in their 3x3 block."""
    return mask & (neighbour_count(mask) >= min_neighbours)


def component_from(mask: np.ndarray, seed: tuple[int, int]) -> np.ndarray:
    """4-connected component of `mask` containing the walkable cell nearest to `seed` (row, col)."""
    rows, cols = np.nonzero(mask)
    if len(rows) == 0:
        raise SystemExit("error: no walkable cells found; check the floor height and thresholds")
    k = int(np.argmin((rows - seed[0]) ** 2 + (cols - seed[1]) ** 2))
    start = (int(rows[k]), int(cols[k]))
    out = np.zeros_like(mask)
    out[start] = True
    queue = deque([start])
    while queue:
        r, c = queue.popleft()
        for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            rr, cc = r + dr, c + dc
            if 0 <= rr < mask.shape[0] and 0 <= cc < mask.shape[1] and mask[rr, cc] and not out[rr, cc]:
                out[rr, cc] = True
                queue.append((rr, cc))
    return out


def classify_cells(x, h, z, origin, shape, cell, *, band=(0.12, 1.60), floor_tol=0.08, obstacle_count=4,
                   floor_count=2, overhead=0.9, overhead_count=60):
    """Obstacle and floor-evidence masks (rows x cols) from splat centres.

    x, z are viewer-world coordinates and h the height above the floor of each (opaque) splat.
    """
    rows, cols = shape
    cx = np.floor((np.asarray(x) - origin[0]) / cell).astype(int)
    cz = np.floor((np.asarray(z) - origin[1]) / cell).astype(int)
    h = np.asarray(h)
    inside = (cx >= 0) & (cx < cols) & (cz >= 0) & (cz < rows)

    def count(sel):
        grid = np.zeros(shape, np.int32)
        np.add.at(grid, (cz[sel & inside], cx[sel & inside]), 1)
        return grid

    in_band = (h > band[0]) & (h < band[1])
    band_count = count(in_band)
    lowest = np.full(shape, np.inf)
    sel = in_band & inside
    np.minimum.at(lowest, (cz[sel], cx[sel]), h[sel])
    # Furniture and walls reach down towards the floor. Cells with only a few splats hanging at
    # head height and nothing below are typical Gaussian-splat floaters, so they need real density.
    overhead_only = lowest >= overhead
    obstacle = (band_count >= obstacle_count) & (~overhead_only | (band_count >= overhead_count))
    obstacle = binary_filter(obstacle, 2)  # drop isolated single-cell specks
    floor_seen = count(np.abs(h) <= floor_tol) >= floor_count
    return obstacle, floor_seen


def walkable_floor(obstacle, floor_seen, in_outline, seed):
    """Walkable cells: floor that is not obstacle, de-speckled, and connected to `seed` (row, col)."""
    walkable = (floor_seen | in_outline) & ~obstacle
    walkable = binary_filter(walkable, 4)  # remove thin slivers
    walkable = component_from(walkable, seed)
    for _ in range(2):  # fill pinholes: blocked cells with at least 7 of their 8 neighbours walkable
        walkable = walkable | (~walkable & (neighbour_count(walkable) >= 7))
    return walkable


def encode_grid(walkable, origin, cell, *, floor_y, band, source):
    """JSON document read by decodeNavGrid() in app/nav.js."""
    rows, cols = walkable.shape
    return {
        "version": 1,
        "source": source,
        "cell": cell,
        "origin": [round(float(origin[0]), 4), round(float(origin[1]), 4)],
        "cols": cols,
        "rows": rows,
        "floorY": floor_y,
        "band": list(band),
        "walkableCells": int(walkable.sum()),
        "walkableArea": round(float(walkable.sum()) * cell * cell, 3),
        "encoding": ENCODING,
        "data": base64.b64encode(np.packbits(walkable.astype(np.uint8), axis=None).tobytes()).decode("ascii"),
    }


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("ply", type=Path)
    ap.add_argument("--manifest", type=Path, required=True, help="calibrated viewer manifest")
    ap.add_argument("--out", type=Path, required=True, help="nav grid JSON for the web app")
    ap.add_argument("--preview", type=Path, help="optional PNG preview of the grid")
    ap.add_argument("--cell", type=float, default=0.04, help="cell size in world units (default 0.04)")
    ap.add_argument("--band", type=float, nargs=2, default=(0.12, 1.60), metavar=("LO", "HI"),
                    help="obstacle height band above the floor")
    ap.add_argument("--floor-tol", type=float, default=0.08, help="half-thickness of the floor slab")
    ap.add_argument("--min-opacity", type=float, default=0.5)
    ap.add_argument("--obstacle-count", type=int, default=4, help="splats per cell in the band that make an obstacle")
    ap.add_argument("--floor-count", type=int, default=2, help="floor splats per cell that count as floor evidence")
    ap.add_argument("--overhead", type=float, default=0.9,
                    help="a cell whose lowest band splat is above this height is overhead-only")
    ap.add_argument("--overhead-count", type=int, default=60,
                    help="splats an overhead-only cell needs to block (sparse ones are floaters)")
    ap.add_argument("--margin", type=float, default=0.3, help="grid margin around the walk outline")
    args = ap.parse_args(argv)

    m = json.loads(args.manifest.read_text())
    v = read_ply_vertices(args.ply)
    xyz = np.stack([v["x"], v["y"], v["z"]], axis=1).astype(np.float64)
    world = (xyz @ rotation_xyz(m["rotationDeg"]).T) * m["scale"]
    opacity = 1.0 / (1.0 + np.exp(-v["opacity"].astype(np.float64)))
    ok = np.isfinite(world).all(axis=1) & (opacity >= args.min_opacity)
    x, h, z = world[ok, 0], world[ok, 1] - m["floorY"], world[ok, 2]

    poly = m.get("walkPolygon") or []
    if poly:
        px, pz = [p[0] for p in poly], [p[1] for p in poly]
        x0, x1, z0, z1 = min(px), max(px), min(pz), max(pz)
    else:
        b = m["bounds"]
        x0, z0, x1, z1 = b["min"][0], b["min"][1], b["max"][0], b["max"][1]
    x0, z0, x1, z1 = x0 - args.margin, z0 - args.margin, x1 + args.margin, z1 + args.margin
    cell = args.cell
    cols, rows = int(math.ceil((x1 - x0) / cell)), int(math.ceil((z1 - z0) / cell))

    obstacle, floor_seen = classify_cells(
        x, h, z, (x0, z0), (rows, cols), cell, band=tuple(args.band), floor_tol=args.floor_tol,
        obstacle_count=args.obstacle_count, floor_count=args.floor_count,
        overhead=args.overhead, overhead_count=args.overhead_count)
    gz, gx = np.mgrid[0:rows, 0:cols]
    wx, wz = x0 + (gx + 0.5) * cell, z0 + (gz + 0.5) * cell
    in_outline = point_in_polygon(wx, wz, poly) if poly else np.ones((rows, cols), bool)
    sx, sz = m["start"]["position"]
    walkable = walkable_floor(obstacle, floor_seen, in_outline, (int((sz - z0) / cell), int((sx - x0) / cell)))

    nav = encode_grid(walkable, (x0, z0), cell, floor_y=m["floorY"], band=args.band, source=args.ply.name)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(nav) + "\n")
    print(json.dumps({k: nav[k] for k in nav if k != "data"}, indent=2))

    if args.preview:
        from PIL import Image
        img = np.zeros((rows, cols, 3), np.uint8)
        img[obstacle] = (150, 40, 40)
        img[floor_seen & ~obstacle] = (40, 70, 40)
        img[walkable] = (90, 230, 140)
        scale = max(1, 900 // max(rows, cols))
        args.preview.parent.mkdir(parents=True, exist_ok=True)
        Image.fromarray(img).resize((cols * scale, rows * scale), Image.NEAREST).save(args.preview)
        print(f"preview: {args.preview}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
