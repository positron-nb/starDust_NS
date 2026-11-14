# Round 2: POIs, spatial search and obstacle-aware navigation

Round 2 turns the room2 walkthrough into a space you can query and be guided through. Every
feature runs in the browser on top of the same Gaussian-splat model: no extra 3D assets and no
server. The navigation data is two small JSON files generated from the reconstruction itself.

![Top-down render of room2 with the walkable floor grid, POIs and three planned routes](img/room2_navigation_map.jpg)

*Top-down render of the published room2 splats (ceiling removed). Green: walkable floor grid
(4 cm cells). Lines: routes planned by `app/nav.js`, the same code the viewer runs. They bend
around the foot of the green bed and the corner of the study desk instead of crossing them.*

## What a visitor can do

| Feature | How it works in the viewer |
|---|---|
| **POI labels** | Nine named places (beds, desks, window, door, wardrobe, clothes line, jacket hooks) are anchored on the real objects. Labels follow their objects as you move, brighten when you are close, stack nearest on top and hide when the object is behind you. |
| **Click to identify** | Click an object, or aim the crosshair at it in pointer-lock mode. A card shows its name, category, description, walking distance and time. |
| **Spatial search** | Press `/` (or `K`) and type: `desk`, `lap` (laptop), `exit`, `almirah`… Results rank by name, category and keywords and update on every key, each with its walking distance. Enter picks a result: the view turns smoothly towards the place (0.6 s ease) while its route appears on the floor. |
| **Glide there** | `J` (or **Glide there**) moves you to the place along its floor route in a short eased glide (0.8–2 s) that speeds up, cruises and slows down. It never cuts through furniture and ends facing the object. |
| **Obstacle-aware routes** | `G` (or **Guide me**) plans a route on the walkable floor that keeps off beds, desks and walls. An animated arrow ribbon is drawn on the floor, and a beacon marks the destination. The route is replanned every 0.3 s from where you are standing, so you can walk any way you like and it follows. |
| **Guided walking** | `T` (or **Auto-walk**) walks the route for you at a steady pace, facing the direction of travel. Any movement key gives control back to you. |
| **Collision while walking** | Free walking with `W A S D` collides with walls and furniture and slides along them, like a first-person game. You cannot walk through a bed. |
| **Floor map** | The corner map shows the walkable floor, every POI, your position and heading, and the current route. |
| **Share a place** | The share link includes the selected place (`?poi=door`). Opening it starts a route to that place as soon as you begin walking. |

## Controls

| Key | Action |
|---|---|
| `/` or `K` | Open search (`↑ ↓` to move, `Enter` to choose, `Esc` to close) |
| Click / crosshair | Select the POI under the pointer |
| `G` | Guide me to the selected POI |
| `J` | Glide to the selected POI along its floor route (ends on the nearest floor spot, facing it) |
| `T` | Auto-walk along the route on/off |
| `X` | End navigation |
| `W A S D` | Walk (with collision); also takes over from auto-walk |

## How it works

```
splat.ply ──► build_navgrid.py ──► room2.nav.json ─┐
(export)      floor/obstacle grid    (1.2 KB)        ├─► nav.js: clearance map, A*, smoothing, collision
room2.pois.json (names, anchors) ────────────────────┤
manifest.json  ("nav", "pois") ──────────────────────┴─► guide.js: labels, picking, search, route ribbon, auto-walk
```

### 1. Walkable floor grid (offline, `scripts/build_navgrid.py`)

Splats have no surfaces, so collision cannot use the visual model directly. The script builds a
separate 2D occupancy grid from the reconstruction in viewer world coordinates (the manifest's
rotation and scale are applied first):

1. Keep opaque splats only (opacity ≥ 0.5).
2. **Obstacle cell:** at least 4 splats in the body-height band 0.12–1.60 above the floor. Beds,
   desks, walls and hanging clothes all qualify.
3. **Floater rejection:** if all of a cell's band splats hang overhead (lowest ≥ 0.9, nothing
   below), the cell must have at least 60 splats to block. Furniture and walls reach down towards
   the floor and real hanging objects are dense. Sparse points in mid-air are the "floaters"
   typical of Gaussian splatting. In room2 they had split the open floor between the door and the
   wardrobe. With this rule the walkable area grew from 738 to 937 cells and the gap reopened,
   while every bed and desk stays blocked (checked on the render above).
4. **Floor cell:** splats within ±0.08 of the floor, or a cell inside the calibrated walk outline.
   This covers dark or unobserved floor.
5. Walkable = floor and not obstacle. Thin slivers are then removed. Only the region connected to
   the start pose is kept, so every walkable cell can be reached. Finally, pinholes are filled
   (blocked cells with at least 7 of their 8 neighbours walkable).

| Option | Default | Meaning |
|---|---|---|
| `--cell` | 0.04 | cell size (world units) |
| `--band LO HI` | 0.12 1.60 | obstacle height band above the floor |
| `--obstacle-count` | 4 | band splats that make a cell an obstacle |
| `--overhead` / `--overhead-count` | 0.9 / 60 | floater rejection for overhead-only cells |
| `--floor-tol` / `--floor-count` | 0.08 / 2 | floor slab half-thickness and evidence count |
| `--min-opacity` | 0.5 | ignore translucent splats |

Published room2 grid: 77 × 73 cells, 937 walkable (1.50 square world units), 1.2 KB of JSON (the bits are base64-encoded).

### 2. Path planning (`app/nav.js`)

- **Clearance map:** a two-pass chamfer distance transform gives every walkable cell its distance
  to the nearest obstacle.
- **A\***: 8-connected search with an octile heuristic. A diagonal step needs both orthogonal
  neighbours free, so routes never cut the corner of an obstacle. Cells closer than 0.22 to an
  obstacle cost more, which keeps the route in the middle of corridors rather than scraping along
  furniture.
- **Goal snapping:** POI anchors sit on furniture, so the goal snaps to the nearest standable
  floor spot. If that spot is cut off, the route ends at the reachable cell closest to the place.
- **Clearance relaxation (`planRoute`):** the route is planned with a 0.06 body clearance first. If
  that cannot arrive (a gap narrower than the margin, or a destination squeezed beside a bed), it
  retries at 0.03 and then 0. Every candidate stays on walkable cells; a smaller margin only means a
  tighter squeeze. Because the floor is one connected region, every POI is reachable from
  everywhere (tested).
- **Smoothing:** string-pulling removes grid zig-zags wherever a straight segment has line of
  sight. Line of sight is sampled every quarter cell, so the shortcut never crosses a blocked cell.
- **Speed:** 0.33 ms median and 1.03 ms at the 95th percentile per route, over all 72 POI-to-POI
  routes repeated 20 times (Node 24, development laptop). The grid decodes in about 1 ms.

### 3. Walking collision

Each frame's move is checked against the grid with the same clearance. If the full move is
blocked, the walker slides along the obstacle (x-only, then z-only), as in a first-person game.
In a spot tighter than the clearance (for example where a route ended beside furniture), the
clearance of that spot is used instead. You can walk out smoothly without a jump, but you can
never move into a tighter gap. Without a nav grid, the older calibrated outline keeps the visitor
inside the room. `?calibrate` mode also uses the outline, so the room can be explored freely.

### 4. POIs, labels and picking (`app/guide.js`)

`public/models/room2.pois.json` lists each place with `id`, `name`, `category`, `icon`,
`description`, `keywords`, an `anchor` [x, y, z] in viewer world coordinates and a pick `radius`.
Anchors were placed by casting rays from labelled screenshots into the splat centres and taking
the first dense surface hit, so labels sit on the actual objects. Clicking picks the POI whose
anchor is closest to the pointer ray inside an angular cone sized by its radius, with a 4° margin.

### 5. Search

Every query term must match the name, category or a keyword. Name matches weigh three times more,
and prefix matches score above matches inside a word. So `window de` returns *Window desk* first,
then *Window*, and `exit` finds the door through its keywords.

### 6. Guided navigation UI

- Route ribbon: a flowing-chevron shader drawn just above the floor and always visible.
- Destination: a beacon (ring, light beam and gem).
- Banner: the place name, remaining distance and walking time.
- Arrival is announced within 0.14 of the goal, and the camera turns to face the place. Pitch is
  clamped so the view stays natural.
- **Transitions.** Choosing a search result eases the view towards the place. A glide follows the
  route with ease-in/ease-out timing. Auto-walk keeps a steady pace, and the heading turns
  smoothly into each segment.
  - Auto-walk and glides follow the planned polyline exactly and finish when it ends, so they
    always arrive.
  - Moving the mouse cancels a turn; a movement key takes over from auto-walk or a glide.
  - With the operating-system "reduce motion" setting, turns and glides become instant cuts.

## Data formats

`room2.nav.json` (written by `build_navgrid.py`, read by `decodeNavGrid`):

```json
{ "version": 1, "cell": 0.04, "origin": [-1.5279, -1.4653], "cols": 77, "rows": 73,
  "floorY": -1.252304, "walkableCells": 937, "encoding": "bits-msb-rowmajor-base64", "data": "…" }
```

The manifest links both files: `"nav": "models/room2.nav.json", "pois": "models/room2.pois.json"`.
Both are optional and validated. A model without them loads normally with the guide hidden.

## Add navigation to a new room

1. Calibrate and publish the model as in the README (rotation, scale, floor, walk outline, start).
2. Build the grid:
   ```powershell
   python scripts/build_navgrid.py data/runs/<RunId>/exports/splat.ply `
       --manifest public/models/<RunId>.manifest.json --out public/models/<RunId>.nav.json `
       --preview data/runs/<RunId>/web/navgrid.png
   ```
   Check the preview: bright green is walkable, red is obstacle, dark green is floor that was
   seen but is not walkable.
3. Write `public/models/<RunId>.pois.json`. Find anchors with `?calibrate`: stand in front of an
   object and read the position from the HUD, or use the ray-cast method above.
4. Add `"nav"` and `"pois"` to the manifest, then run `npm test`. It checks that the grid is one
   connected region, that every POI is reachable from the start and from every other POI, and that
   every route segment is clear.

## Verification

Automated tests (`npm test`, also run in CI):

- `test/js/nav.test.mjs`:
  - clearance;
  - A* detours around walls;
  - no corner cutting;
  - optimal straight-line smoothing;
  - clearance relaxation;
  - collision sliding and escaping tight spots;
  - a 20,000-step random walk that never enters a blocked cell;
  - search ranking;
  - the published room: one connected floor, every POI reachable from the start, all 72
    POI-to-POI routes arriving with clear segments.
- `test/py/test_navgrid.py`: furniture blocks, sparse overhead floaters do not, dense overhead
  objects still block, and the walkable region is connected. An end-to-end CLI run on the
  synthetic fixture checks the encoding.

Checked by hand in the local viewer (Chromium):

- Labels land on the right objects.
- `window de` ranks *Window desk* first, and `exit` finds the door.
- The route ribbon and beacon render.
- Choosing *Wardrobe* in search turns the view until its label is at screen centre.
- The glide to the wardrobe eases in and out: 13 sampled positions, all on the grid, then
  "You have arrived".
- Auto-walk from the wardrobe to the door: 18 positions, all on the grid, then arrival.
- Walking into furniture in all four directions: 933 position samples, none of them off the
  walkable grid.

Not measured yet:

- Frame rate with the guide active on low-end hardware.
- Touch interaction with labels and search on phones. Desktop is the target platform.

## Limitations

- **One floor, 2D grid.** Space under a desk or bed is treated as blocked, and stairs or
  multi-level rooms are out of scope.
- **Approximate scale.** COLMAP is scale-free and the room was scaled by eye, so distances and
  walking times are approximate.
- **Small body clearance.** The 0.06 clearance is a comfort margin from obstacle cells, not a full
  human body. The obstacle cells already include furniture edges, and the free floor of this room
  is a narrow corridor between the beds.
- **Hand-placed POIs.** POIs are placed by hand (ray-cast anchors), not by automatic object
  detection.
- **Offline grid.** The grid is generated per model, so it must be rebuilt after recalibrating.
