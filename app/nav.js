// Floor navigation: occupancy grid, A* path planning, path smoothing and walking collision.
// The grid comes from scripts/build_navgrid.py (walkable floor cells in viewer world x/z).
// Free of three.js/DOM imports so it can be unit-tested with `node --test`.

const SQRT2 = Math.SQRT2;

/** Decode the JSON written by build_navgrid.py into typed arrays and compute wall clearance. */
export function decodeNavGrid(json) {
  if (!json || json.encoding !== "bits-msb-rowmajor-base64") throw new Error("unsupported nav grid encoding");
  const { cols, rows, cell } = json;
  if (!(cols > 0 && rows > 0 && cell > 0)) throw new Error("invalid nav grid size");
  const bytes = typeof atob === "function"
    ? Uint8Array.from(atob(json.data), (c) => c.charCodeAt(0))
    : Uint8Array.from(Buffer.from(json.data, "base64"));
  const walk = new Uint8Array(cols * rows);
  for (let i = 0; i < walk.length; i++) walk[i] = (bytes[i >> 3] >> (7 - (i & 7))) & 1;
  return makeGrid({ cols, rows, cell, ox: json.origin[0], oz: json.origin[1], walk });
}

/** Build a grid object from a walk mask (also used by tests). */
export function makeGrid({ cols, rows, cell, ox, oz, walk }) {
  const grid = { cols, rows, cell, ox, oz, walk, clear: null };
  grid.clear = clearanceMap(grid);
  return grid;
}

// Distance (world units) from each walkable cell centre to the nearest blocked cell,
// by a two-pass chamfer transform. Cells outside the grid count as blocked.
function clearanceMap({ cols, rows, cell, walk }) {
  const d = new Float32Array(cols * rows);
  const at = (c, r) => (c < 0 || r < 0 || c >= cols || r >= rows ? 0 : d[r * cols + c]);
  for (let i = 0; i < d.length; i++) d[i] = walk[i] ? Infinity : 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (!walk[i]) continue;
      d[i] = Math.min(d[i], at(c - 1, r) + 1, at(c, r - 1) + 1, at(c - 1, r - 1) + SQRT2, at(c + 1, r - 1) + SQRT2);
    }
  }
  for (let r = rows - 1; r >= 0; r--) {
    for (let c = cols - 1; c >= 0; c--) {
      const i = r * cols + c;
      if (!walk[i]) continue;
      d[i] = Math.min(d[i], at(c + 1, r) + 1, at(c, r + 1) + 1, at(c + 1, r + 1) + SQRT2, at(c - 1, r + 1) + SQRT2);
    }
  }
  // A blocked neighbour's centre is one cell away, but its edge is half a cell away.
  for (let i = 0; i < d.length; i++) d[i] = walk[i] ? (d[i] - 0.5) * cell : 0;
  return d;
}

export const cellOf = (g, x, z) => [Math.floor((x - g.ox) / g.cell), Math.floor((z - g.oz) / g.cell)];
export const centerOf = (g, c, r) => [g.ox + (c + 0.5) * g.cell, g.oz + (r + 0.5) * g.cell];
const inGrid = (g, c, r) => c >= 0 && r >= 0 && c < g.cols && r < g.rows;

/** True if a body of `radius` can stand at world point (x, z). */
export function walkableAt(g, x, z, radius = 0) {
  const [c, r] = cellOf(g, x, z);
  if (!inGrid(g, c, r)) return false;
  const i = r * g.cols + c;
  return g.walk[i] === 1 && g.clear[i] >= radius;
}

/** Distance from (x, z) to the nearest obstacle (world units); -1 off the walkable floor. */
export function clearanceAt(g, x, z) {
  const [c, r] = cellOf(g, x, z);
  if (!inGrid(g, c, r) || g.walk[r * g.cols + c] !== 1) return -1;
  return g.clear[r * g.cols + c];
}

/** Centre of the passable cell nearest to (x, z), or null if the grid has none. */
export function nearestWalkable(g, x, z, radius = 0) {
  if (walkableAt(g, x, z, radius)) return [x, z];
  let best = null, bestD = Infinity;
  for (let r = 0; r < g.rows; r++) {
    for (let c = 0; c < g.cols; c++) {
      const i = r * g.cols + c;
      if (!g.walk[i] || g.clear[i] < radius) continue;
      const [cx, cz] = centerOf(g, c, r);
      const d = (cx - x) ** 2 + (cz - z) ** 2;
      if (d < bestD) { bestD = d; best = [cx, cz]; }
    }
  }
  return best;
}

/** True if the straight segment a→b stays on passable cells (sampled every quarter cell). */
export function lineOfSight(g, a, b, radius = 0) {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / (g.cell * 0.25)));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    if (!walkableAt(g, a[0] + dx * t, a[1] + dz * t, radius)) return false;
  }
  return true;
}

class MinHeap {
  constructor() { this.keys = []; this.vals = []; }
  get size() { return this.keys.length; }
  push(key, val) {
    const k = this.keys, v = this.vals;
    let i = k.length;
    k.push(key); v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= k[i]) break;
      [k[p], k[i]] = [k[i], k[p]]; [v[p], v[i]] = [v[i], v[p]];
      i = p;
    }
  }
  pop() {
    const k = this.keys, v = this.vals;
    const top = v[0];
    const lastK = k.pop(), lastV = v.pop();
    if (k.length) {
      k[0] = lastK; v[0] = lastV;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < k.length && k[l] < k[m]) m = l;
        if (r < k.length && k[r] < k[m]) m = r;
        if (m === i) break;
        [k[m], k[i]] = [k[i], k[m]]; [v[m], v[i]] = [v[i], v[m]];
        i = m;
      }
    }
    return top;
  }
}

const NEIGHBOURS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, SQRT2], [1, -1, SQRT2], [-1, 1, SQRT2], [-1, -1, SQRT2]];

/**
 * A* over the grid from world point `from` to `to` (both [x, z]).
 * - 8-connected; a diagonal step is allowed only if both adjacent orthogonal cells are passable,
 *   so the path never cuts a corner of an obstacle.
 * - Cells closer to obstacles than `comfort` cost more, which keeps the route mid-corridor.
 * - Start and goal snap to the nearest passable cell.
 * Returns { points, length, snappedGoal, goalOffset } or null when no route exists.
 */
export function findPath(g, from, to, { radius = 0.1, comfort = 0.22, wallPenalty = 2.5, smooth = true } = {}) {
  const start = nearestWalkable(g, from[0], from[1], radius);
  const goal = nearestWalkable(g, to[0], to[1], radius);
  if (!start || !goal) return null;
  const [sc, sr] = cellOf(g, start[0], start[1]);
  const [gc, gr] = cellOf(g, goal[0], goal[1]);
  const { cols, rows, cell, walk, clear } = g;
  const pass = (c, r) => inGrid(g, c, r) && walk[r * cols + c] === 1 && clear[r * cols + c] >= radius;
  const startI = sr * cols + sc, goalI = gr * cols + gc;
  const gScore = new Float32Array(cols * rows).fill(Infinity);
  const parent = new Int32Array(cols * rows).fill(-1);
  const closed = new Uint8Array(cols * rows);
  const h = (c, r) => {  // octile distance: admissible for 8-connected movement
    const dc = Math.abs(c - gc), dr = Math.abs(r - gr);
    return (Math.max(dc, dr) + (SQRT2 - 1) * Math.min(dc, dr)) * cell;
  };
  const open = new MinHeap();
  gScore[startI] = 0;
  open.push(h(sc, sr), startI);
  let found = false;
  while (open.size) {
    const cur = open.pop();
    if (closed[cur]) continue;
    closed[cur] = 1;
    if (cur === goalI) { found = true; break; }
    const cc = cur % cols, cr = (cur - cc) / cols;
    for (const [dc, dr, w] of NEIGHBOURS) {
      const nc = cc + dc, nr = cr + dr;
      if (!pass(nc, nr)) continue;
      if (dc !== 0 && dr !== 0 && (!pass(cc + dc, cr) || !pass(cc, cr + dr))) continue;
      const ni = nr * cols + nc;
      if (closed[ni]) continue;
      const near = Math.max(0, (comfort - clear[ni]) / comfort);
      const cost = gScore[cur] + w * cell * (1 + wallPenalty * near);
      if (cost < gScore[ni]) {
        gScore[ni] = cost;
        parent[ni] = cur;
        open.push(cost + h(nc, nr), ni);
      }
    }
  }
  // If the goal cell is cut off (for example a pocket too narrow for the body), stop at the
  // reachable cell closest to the requested point instead of failing.
  let endI = goalI;
  if (!found) {
    let bestD = Infinity;
    for (let i = 0; i < closed.length; i++) {
      if (!closed[i]) continue;
      const [cx, cz] = centerOf(g, i % cols, (i - (i % cols)) / cols);
      const d = (cx - to[0]) ** 2 + (cz - to[1]) ** 2;
      if (d < bestD) { bestD = d; endI = i; }
    }
  }
  const cells = [];
  for (let i = endI; i !== -1; i = parent[i]) cells.push(i);
  cells.reverse();
  let points = cells.map((i) => centerOf(g, i % cols, (i - (i % cols)) / cols));
  const end = found ? goal : points[points.length - 1];
  points[0] = start;
  points[points.length - 1] = end;
  if (smooth) points = smoothPath(g, points, radius);
  return {
    points,
    length: pathLength(points),
    reached: found,
    snappedGoal: end,
    goalOffset: Math.hypot(end[0] - to[0], end[1] - to[1]),
  };
}

/**
 * Route for a visitor: plan with the full body clearance first and relax it only when that
 * cannot arrive (a gap narrower than the comfort margin, or a start squeezed against furniture).
 * Every candidate stays on walkable floor cells; radius 0 is still collision-free, just tighter.
 * Returns the findPath result plus the `radius` that produced it.
 */
export function planRoute(g, from, to, { radii = [0.06, 0.03, 0], ...options } = {}) {
  let best = null;
  for (const radius of radii) {
    const result = findPath(g, from, to, { ...options, radius });
    if (!result) continue;
    result.radius = radius;
    if (result.reached) return result;
    if (!best || result.goalOffset < best.goalOffset) best = result;
  }
  return best;
}

/** String-pulling: drop intermediate points whenever a direct, collision-free shortcut exists. */
export function smoothPath(g, points, radius = 0) {
  if (points.length <= 2) return points.slice();
  const out = [points[0]];
  let anchor = 0;
  while (anchor < points.length - 1) {
    let next = points.length - 1;
    while (next > anchor + 1 && !lineOfSight(g, points[anchor], points[next], radius)) next--;
    out.push(points[next]);
    anchor = next;
  }
  return out;
}

export function pathLength(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  return total;
}

/** Point at distance `d` along a polyline, with the heading (radians, viewer yaw) of that segment. */
export function pointAlong(points, d) {
  let left = Math.max(0, d);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (left <= seg || i === points.length - 1) {
      const t = seg > 0 ? Math.min(1, left / seg) : 1;
      return { point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], yaw: Math.atan2(-(b[0] - a[0]), -(b[1] - a[1])) };
    }
    left -= seg;
  }
  return { point: points[points.length - 1], yaw: 0 };
}

/**
 * Collision for free walking: resolve a move from `from` to `to` against the grid.
 * Tries the full move, then each axis alone (sliding along obstacles), else stays put.
 * In a spot tighter than `radius` (for example where a route ended beside furniture) the
 * clearance of that spot is used instead, so the visitor walks out smoothly but never into a
 * tighter gap. A body that is somehow off the floor is moved to the nearest passable cell.
 */
export function constrainToGrid(g, from, to, radius = 0.1) {
  const here = clearanceAt(g, from[0], from[1]);
  if (here < 0) return nearestWalkable(g, from[0], from[1], radius) || nearestWalkable(g, from[0], from[1], 0) || from;
  const r = Math.min(radius, here);
  if (lineOfSight(g, from, to, r)) return to;
  const xOnly = [to[0], from[1]];
  if (lineOfSight(g, from, xOnly, r)) return xOnly;
  const zOnly = [from[0], to[1]];
  if (lineOfSight(g, from, zOnly, r)) return zOnly;
  return from;
}

// Hindi / Hinglish and everyday words visitors type, mapped to the English words places use.
export const SYNONYMS = {
  darwaza: ["door"], darwaja: ["door"], dwar: ["door"], gate: ["door", "entrance"], exit: ["exit", "door"],
  khidki: ["window"], khirki: ["window"],
  almari: ["wardrobe", "almirah"], almirah: ["wardrobe", "almirah"], almira: ["wardrobe", "almirah"], cupboard: ["wardrobe"],
  kursi: ["chair", "seat"], mez: ["table", "desk"], mej: ["table", "desk"], table: ["table", "desk"],
  bistar: ["bed"], palang: ["bed"], charpai: ["bed"],
  pankha: ["fan"], batti: ["light"], light: ["light", "lamp"],
  seedhi: ["stairs"], sidhi: ["stairs"], steps: ["stairs"], lift: ["lift", "elevator"],
  toilet: ["washroom", "toilet"], bathroom: ["washroom"], restroom: ["washroom"], shauchalay: ["washroom"], loo: ["washroom"],
  paani: ["water"], pani: ["water"], cooler: ["water", "cooler"],
  kapde: ["clothes"], kapda: ["clothes"], kooda: ["dustbin"], kachra: ["dustbin"], balti: ["bucket"], dustbin: ["dustbin", "bin"],
  board: ["board", "whiteboard", "blackboard"], screen: ["screen", "projector"],
};
// Filler words in questions like "where is the door" or "darwaza kahan hai".
const STOPWORDS = new Set(["the", "a", "an", "to", "is", "are", "where", "find", "show", "me", "my", "take", "go", "nearest",
  "kahan", "kaha", "hai", "ka", "ki", "ke", "ko", "mujhe", "jana", "dikhao", "batao", "wala", "wali"]);

/** Levenshtein distance, stopping early once it exceeds `max`. */
function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Rank POIs against a text query (name, category, keywords). Empty query returns all.
 * Every meaningful word must match: exactly, as a prefix, inside a word, through a Hindi/Hinglish
 * synonym (darwaza → door), or with a small typo (wardobe → wardrobe).
 */
export function searchPois(pois, query) {
  const q = query.trim().toLowerCase();
  if (!q) return pois.slice();
  const words = q.split(/[\s,?!.]+/).filter(Boolean);
  const terms = words.filter((w) => !STOPWORDS.has(w));
  if (!terms.length) return pois.slice();
  const scored = [];
  for (const poi of pois) {
    const name = poi.name.toLowerCase();
    const fields = [name, (poi.category || "").toLowerCase(), ...(poi.keywords || []).map((k) => k.toLowerCase())];
    let score = 0;
    for (const term of terms) {
      const variants = [[term, 1], ...(SYNONYMS[term] || []).map((s) => [s, 0.9])];
      let best = 0;
      for (const [t, factor] of variants) {
        fields.forEach((field, index) => {
          const weight = (index === 0 ? 3 : 1) * factor;
          const parts = field.split(/[\s/()-]+/).filter(Boolean);
          if (field === t) best = Math.max(best, 5 * weight);
          else if (field.startsWith(t) || parts.some((w) => w.startsWith(t))) best = Math.max(best, 3 * weight);
          else if (field.includes(t)) best = Math.max(best, 1.5 * weight);
          else if (t.length >= 4) {
            const max = t.length >= 7 ? 2 : 1;
            if (parts.some((w) => w.length >= 3 && editDistance(t, w, max) <= max)) best = Math.max(best, 1.2 * weight);
          }
        });
      }
      if (best === 0) { score = 0; break; }  // every term must match something
      score += best;
    }
    if (score > 0) scored.push({ poi, score });
  }
  scored.sort((a, b) => b.score - a.score || a.poi.name.localeCompare(b.poi.name));
  return scored.map((s) => s.poi);
}

/**
 * Turn-by-turn directions for a route: [{ at, turn, text }], where `at` is the distance (m) from
 * the start of the route to the turn. Bends under 25° count as straight; `turn` is
 * "slight-left" | "left" | "sharp-left" (and right) | "arrive".
 */
export function routeSteps(points, { minTurnDeg = 25 } = {}) {
  const steps = [];
  let along = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1], b = points[i], c = points[i + 1];
    along += Math.hypot(b[0] - a[0], b[1] - a[1]);
    const h1 = [b[0] - a[0], b[1] - a[1]], h2 = [c[0] - b[0], c[1] - b[1]];
    if (Math.hypot(...h1) < 1e-6 || Math.hypot(...h2) < 1e-6) continue;
    // Floor is x (right) / z (towards the viewer): positive = clockwise from above = a right turn.
    const deg = (Math.atan2(h1[0] * h2[1] - h1[1] * h2[0], h1[0] * h2[0] + h1[1] * h2[1]) * 180) / Math.PI;
    const size = Math.abs(deg);
    if (size < minTurnDeg) continue;
    const side = deg > 0 ? "right" : "left";
    const turn = size < 60 ? `slight-${side}` : size > 135 ? `sharp-${side}` : side;
    const text = size < 60 ? `Bear ${side}` : size > 135 ? `Turn sharply ${side}` : `Turn ${side}`;
    steps.push({ at: along, turn, text });
  }
  steps.push({ at: pathLength(points), turn: "arrive", text: "Arrive" });
  return steps;
}

/** The place nearest to a floor point, within `range` metres (landmarks for directions). */
function landmarkNear(pois, point, range, skip) {
  let best = null, bestD = range;
  for (const poi of pois || []) {
    if (!poi.anchor || poi === skip || (skip?.name && poi.name === skip.name)) continue;
    const d = Math.hypot(poi.anchor[0] - point[0], poi.anchor[2] - point[1]);
    if (d < bestD) { best = poi; bestD = d; }
  }
  return best;
}

const fmtM = (d) => `${d < 10 ? d.toFixed(1) : Math.round(d)} m`;

/**
 * Google-Maps-style directions for a route, from its start:
 * [{ turn, text, at, then }] where `at` is the distance (m) to the manoeuvre and `then` the walk
 * after it. Turns name the nearest place within `range` m ("Turn left near Study desk").
 */
export function routeDirections(points, { pois = [], goal = null, range = 1.2 } = {}) {
  const total = pathLength(points);
  const goalName = goal?.name || "";
  if (points.length < 2 || total < 0.6) return [{ turn: "arrive", text: `You have arrived${goalName ? `: ${goalName}` : ""}`, at: 0, then: 0 }];
  const steps = routeSteps(points);
  const out = [{ turn: "start", text: "Walk straight", at: 0, then: steps[0].at }];
  let along = 0, i = 1;
  for (const step of steps) {
    if (step.turn === "arrive") {
      out.push({ turn: "arrive", text: `Arrive at ${goalName || "the destination"}`, at: step.at, then: 0 });
      break;
    }
    // Find the route vertex where this turn happens, for its landmark.
    while (i < points.length - 1 && along + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]) < step.at - 1e-6) {
      along += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
      i++;
    }
    const mark = landmarkNear(pois, points[Math.min(i, points.length - 1)], range, goal);
    const next = steps[steps.indexOf(step) + 1];
    out.push({ turn: step.turn, text: `${step.text}${mark ? ` near ${mark.name}` : ""}`, at: step.at, then: next.at - step.at });
  }
  return out.map((s) => ({ ...s, detail: s.turn === "arrive" ? "" : `then walk ${fmtM(s.then)}` }));
}

/** The next instruction from the start of a route, e.g. "Turn left in 2.1 m" or "Arrive in 0.8 m". */
export function nextInstruction(points, goalName = "", pois = []) {
  const dirs = routeDirections(points, { pois, goal: { name: goalName } });
  const step = dirs.find((s) => s.turn !== "start") || dirs[0];
  if (step.turn === "arrive" && step.at === 0) return goalName ? `You have arrived: ${goalName}` : "You have arrived";
  const dist = fmtM(step.at).replace(" m", "");
  if (step.turn === "arrive") return step.at < 0.6 ? `You have arrived${goalName ? `: ${goalName}` : ""}` : `Straight on ${dist} m${goalName ? ` to ${goalName}` : ""}`;
  return step.at < 0.6 ? `${step.text} now` : `${step.text} in ${dist} m`;
}
