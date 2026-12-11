// Unit tests for the navigation grid, A* planner, collision and POI search: `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  clearanceAt, constrainToGrid, decodeNavGrid, findPath, lineOfSight, makeGrid, nearestWalkable,
  pathLength, planRoute, pointAlong, searchPois, walkableAt,
} from "../../app/nav.js";

const APP_RADII = [0.06, 0.03, 0]; // the radii app/guide.js plans with

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

// Build a grid from ASCII art: '.' walkable, '#' blocked. Cell size 0.1, origin (0, 0).
function gridFrom(lines) {
  const rows = lines.length, cols = lines[0].length;
  const walk = new Uint8Array(cols * rows);
  lines.forEach((line, r) => [...line].forEach((ch, c) => { walk[r * cols + c] = ch === "." ? 1 : 0; }));
  return makeGrid({ cols, rows, cell: 0.1, ox: 0, oz: 0, walk });
}
const at = (c, r) => [(c + 0.5) * 0.1, (r + 0.5) * 0.1];

const WALL = gridFrom([
  "............",
  "............",
  "............",
  "#########...",
  "............",
  "............",
  "............",
]);

test("clearance is zero on blocked cells and grows away from walls", () => {
  assert.equal(walkableAt(WALL, ...at(0, 3)), false);
  assert.equal(walkableAt(WALL, ...at(0, 5)), true);
  assert.ok(WALL.clear[5 * 12 + 5] > WALL.clear[4 * 12 + 5]);
  assert.equal(walkableAt(WALL, -1, -1), false); // outside the grid
});

test("A* routes around a wall and never touches blocked cells", () => {
  const from = at(1, 1), to = at(1, 5);
  const path = findPath(WALL, from, to, { radius: 0 });
  assert.ok(path, "path exists");
  assert.ok(path.length > 1.8, `detours through the gap (length ${path.length})`); // straight line would be 0.4
  for (let i = 1; i < path.points.length; i++) assert.ok(lineOfSight(WALL, path.points[i - 1], path.points[i], 0));
  assert.ok(path.points.some(([x]) => x > 0.9), "goes through the gap on the right");
  assert.deepEqual(path.points[0], from);
});

test("path is close to optimal on open floor and smoothing removes zig-zags", () => {
  const open = gridFrom(Array(10).fill(".".repeat(10)));
  const path = findPath(open, at(1, 1), at(8, 6), { radius: 0, wallPenalty: 0 });
  const straight = Math.hypot(0.7, 0.5);
  assert.ok(Math.abs(path.length - straight) < 1e-6, `smoothed to the straight line (${path.length} vs ${straight})`);
  assert.equal(path.points.length, 2);
});

test("diagonal moves cannot cut obstacle corners", () => {
  const corner = gridFrom([
    "..#",
    ".#.",
    "#..",
  ]);
  const path = findPath(corner, at(0, 0), at(2, 2), { radius: 0 }); // only a corner-cut would connect them
  assert.equal(path.reached, false);
  assert.ok(path.goalOffset > 0.1);
});

test("body radius keeps the route away from walls and can close narrow gaps", () => {
  const narrow = gridFrom([
    "......",
    "###.##",
    "......",
  ]);
  assert.ok(findPath(narrow, at(0, 0), at(0, 2), { radius: 0 }));
  // With a 0.12 radius the one-cell gap is impassable, so the goal snaps to the reachable side.
  const wide = findPath(narrow, at(0, 0), at(0, 2), { radius: 0.12 });
  assert.ok(wide === null || wide.reached === false);
});

test("planRoute keeps the full clearance when it can and relaxes it only for a narrow gap", () => {
  const open = gridFrom(Array(9).fill(".".repeat(9)));
  const roomy = planRoute(open, at(2, 2), at(6, 6), { radii: [0.12, 0] });
  assert.equal(roomy.radius, 0.12);
  assert.equal(roomy.reached, true);
  const narrow = gridFrom([
    "......",
    "###.##",
    "......",
  ]);
  const squeezed = planRoute(narrow, at(0, 0), at(0, 2), { radii: [0.12, 0] });
  assert.equal(squeezed.reached, true, "arrives through the one-cell gap");
  assert.equal(squeezed.radius, 0);
  for (let i = 1; i < squeezed.points.length; i++) assert.ok(lineOfSight(narrow, squeezed.points[i - 1], squeezed.points[i], 0));
});

test("walking collision lets a visitor leave a tight spot but not squeeze into a tighter one", () => {
  const room = gridFrom([
    "#########",
    "#.......#",
    "#.......#",
    "#.......#",
    "#.......#",
    "#########",
  ]);
  const tight = at(1, 1);  // corner cell: clearance 0.05, below the 0.1 body radius
  assert.ok(clearanceAt(room, ...tight) < 0.1);
  const out = constrainToGrid(room, tight, [tight[0] + 0.03, tight[1] + 0.03], 0.1);
  assert.deepEqual(out, [tight[0] + 0.03, tight[1] + 0.03], "moves towards open floor without a jump");
  assert.deepEqual(constrainToGrid(room, tight, [tight[0] - 0.06, tight[1]], 0.1), tight, "wall still blocks");
  const roomy = at(4, 2);
  const blocked = constrainToGrid(room, roomy, [roomy[0], roomy[1] - 0.1], 0.1); // into the 0.05-clearance row
  assert.ok(clearanceAt(room, ...blocked) >= 0.1, "full radius applies again in open floor");
});

test("unreachable or blocked goals snap to the nearest passable point", () => {
  const p = nearestWalkable(WALL, ...at(4, 3));
  assert.ok(walkableAt(WALL, p[0], p[1]));
  const path = findPath(WALL, at(1, 1), at(4, 3), { radius: 0 });
  assert.ok(path && path.goalOffset > 0 && path.goalOffset <= 0.11);
});

test("walking collision blocks walls, slides along them and recovers from blocked cells", () => {
  const from = at(2, 2);
  assert.deepEqual(constrainToGrid(WALL, from, [from[0], from[1] + 0.02], 0), [from[0], from[1] + 0.02]);
  const edge = [0.25, 0.295];
  const moved = constrainToGrid(WALL, edge, [0.30, 0.33], 0); // pushes into the wall diagonally
  assert.deepEqual(moved, [0.30, 0.295], "slides along x");
  const recovered = constrainToGrid(WALL, at(2, 3), at(2, 3), 0);
  assert.ok(walkableAt(WALL, recovered[0], recovered[1]));
});

test("random walks with collision never enter a blocked cell", () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
  let p = at(2, 1);
  for (let i = 0; i < 20000; i++) {
    p = constrainToGrid(WALL, p, [p[0] + (rnd() - 0.5) * 0.06, p[1] + (rnd() - 0.5) * 0.06], 0.03);
    assert.ok(walkableAt(WALL, p[0], p[1], 0.03), `entered a blocked cell at ${p}`);
  }
});

test("pointAlong walks a polyline and reports heading", () => {
  const pts = [[0, 0], [0, -1], [1, -1]];
  assert.equal(pathLength(pts), 2);
  const a = pointAlong(pts, 0.5);
  assert.deepEqual(a.point, [0, -0.5]);
  assert.ok(Math.abs(a.yaw) < 1e-9); // moving towards -z is yaw 0
  assert.deepEqual(pointAlong(pts, 99).point, [1, -1]);
});

const POIS = [
  { id: "desk", name: "Study desk", category: "Workspace", keywords: ["laptop", "table"] },
  { id: "bed", name: "Bed", category: "Sleeping", keywords: ["green sheet"] },
  { id: "window", name: "Window", category: "Feature", keywords: ["light", "view"] },
];

test("POI search ranks name matches first and requires every term", () => {
  assert.deepEqual(searchPois(POIS, "").map((p) => p.id), ["desk", "bed", "window"]);
  assert.equal(searchPois(POIS, "bed")[0].id, "bed");
  assert.equal(searchPois(POIS, "lap")[0].id, "desk");
  assert.equal(searchPois(POIS, "STUDY de")[0].id, "desk");
  assert.deepEqual(searchPois(POIS, "desk window"), []);
  assert.deepEqual(searchPois(POIS, "zzz"), []);
});

test("POI search understands Hindi/Hinglish words, typos and questions", () => {
  const places = [...POIS,
    { id: "door", name: "Door", category: "Entrance", keywords: ["exit"] },
    { id: "wardrobe", name: "Wardrobe", category: "Storage", keywords: ["cupboard"] },
  ];
  assert.equal(searchPois(places, "darwaza")[0].id, "door");
  assert.equal(searchPois(places, "khidki")[0].id, "window");
  assert.equal(searchPois(places, "almari")[0].id, "wardrobe");
  assert.equal(searchPois(places, "bistar")[0].id, "bed");
  assert.equal(searchPois(places, "wardobe")[0].id, "wardrobe");   // one letter missing
  assert.equal(searchPois(places, "windw")[0].id, "window");
  assert.equal(searchPois(places, "where is the door")[0].id, "door");
  assert.equal(searchPois(places, "darwaza kahan hai")[0].id, "door");
  assert.deepEqual(searchPois(places, "bedd"), [places[1]]);
  assert.deepEqual(searchPois(places, "kahan"), places);             // only filler words: list everything
  assert.deepEqual(searchPois(places, "qwerty"), []);
});

// The default manifest plus every space in the library that has navigation data.
function publishedRooms() {
  const paths = new Set(["models/manifest.json"]);
  for (const space of JSON.parse(readFileSync(join(root, "public/models/spaces.json"), "utf8")).spaces) paths.add(space.manifest);
  const rooms = [];
  for (const path of paths) {
    const manifest = JSON.parse(readFileSync(join(root, "public", path), "utf8"));
    if (!manifest.nav || !manifest.pois) continue; // a model without navigation data
    const grid = decodeNavGrid(JSON.parse(readFileSync(join(root, "public", manifest.nav), "utf8")));
    const { pois } = JSON.parse(readFileSync(join(root, "public", manifest.pois), "utf8"));
    rooms.push({ name: path, manifest, grid, pois });
  }
  return rooms;
}

function assertClearRoute(grid, route, label) {
  assert.ok(route, `route ${label}`);
  assert.equal(route.reached, true, `${label} arrives`);
  for (let i = 1; i < route.points.length; i++) {
    assert.ok(lineOfSight(grid, route.points[i - 1], route.points[i], route.radius), `${label} segment ${i} is clear`);
  }
}

for (const room of publishedRooms()) test(`published room ${room.name}: nav grid is one connected floor and every POI is reachable from the start`, () => {
  const { manifest, grid, pois } = room;
  const walkable = grid.walk.reduce((a, b) => a + b, 0);
  assert.ok(walkable > 200, `walkable cells: ${walkable}`);
  // flood fill: build_navgrid.py keeps only the floor connected to the start
  const seen = new Uint8Array(grid.walk.length);
  const first = grid.walk.indexOf(1);
  const stack = [first];
  seen[first] = 1;
  let reached = 0;
  while (stack.length) {
    const i = stack.pop();
    reached++;
    const c = i % grid.cols, r = (i - c) / grid.cols;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nc = c + dc, nr = r + dr, ni = nr * grid.cols + nc;
      if (nc >= 0 && nr >= 0 && nc < grid.cols && nr < grid.rows && grid.walk[ni] && !seen[ni]) { seen[ni] = 1; stack.push(ni); }
    }
  }
  assert.equal(reached, walkable, "walkable floor is a single region");
  assert.ok(pois.length >= 5);
  assert.equal(new Set(pois.map((p) => p.id)).size, pois.length, "POI ids are unique");
  for (const poi of pois) {
    const route = planRoute(grid, manifest.start.position, [poi.anchor[0], poi.anchor[2]], { radii: APP_RADII });
    assertClearRoute(grid, route, `start -> ${poi.id}`);
    assert.ok(route.goalOffset < 1.0, `${poi.id} is ${route.goalOffset.toFixed(2)} from the nearest floor`);
  }
});

for (const room of publishedRooms()) test(`published room ${room.name}: every POI can be reached from every other POI`, () => {
  const { grid, pois } = room;
  for (const a of pois) {
    const from = nearestWalkable(grid, a.anchor[0], a.anchor[2], 0);
    for (const b of pois) {
      if (a === b) continue;
      assertClearRoute(grid, planRoute(grid, from, [b.anchor[0], b.anchor[2]], { radii: APP_RADII }), `${a.id} -> ${b.id}`);
    }
  }
});
