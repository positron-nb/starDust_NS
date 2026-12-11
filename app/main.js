// StarDust walkthrough viewer: Three.js + Spark (Gaussian splat renderer).
// The model and its alignment come from public/models/manifest.json, so a new room
// can be swapped in without touching this file (see README "Replacing the model").
import * as THREE from "three";
import { SparkRenderer, SplatMesh } from "@sparkjsdev/spark";
import { DEFAULTS, constrainMove, nearestInside, percentileSorted, validateManifest } from "./manifest.js";
import { createGuide } from "./guide.js";
import { exhibition, loadLibrary } from "./gallery.js";
import { formatGaussians } from "./library.js";

const params = new URLSearchParams(location.search);
const CALIBRATE = params.has("calibrate");
const EDIT = params.has("edit");
let MANIFEST_URL = params.get("manifest") || "models/manifest.json"; // or the chosen space's manifest
let spaces = [];     // space library from models/spaces.json (optional)
let spaceIndex = -1; // library entry on screen; -1 when opened with ?manifest or without a library
let maxDpr = THREE.MathUtils.clamp(Number(params.get("dpr")) || 1.5, 0.5, 2);

const LOOK_SENSITIVITY = 0.0022; // radians per pixel
const PITCH_LIMIT = THREE.MathUtils.degToRad(85);
const EYE_OFFSET_RANGE = [-0.8, 0.6];
// Splats only look right from heights the video was filmed at: above or below them they smear.
// When the manifest knows the filmed heights (calibrate_from_poses.py), crouching and rising stay
// within them, with a small margin.
function eyeRange() {
  const m = state.manifest;
  const h = m?.captureHeights;
  if (!h) return EYE_OFFSET_RANGE;
  const lo = Math.max(EYE_OFFSET_RANGE[0], Math.min(0, h[0] - 0.1 - m.eyeHeight));
  const hi = Math.min(EYE_OFFSET_RANGE[1], Math.max(0, h[2] + 0.15 - m.eyeHeight));
  return [lo, hi];
}
const STALL_TIMEOUT_MS = 30000; // abort a download that receives no bytes for this long
const STATS_MAX_SAMPLES = 200000; // splat centres sampled for floor/bounds estimates
const TOUCH_ONLY = matchMedia("(pointer: coarse)").matches && !matchMedia("(any-pointer: fine)").matches;
document.body.classList.toggle("touch-device", TOUCH_ONLY);

// ---------- DOM ----------
const $ = (id) => document.getElementById(id);
const ui = {
  canvas: $("viewport"), overlay: $("overlay"), title: $("overlay-title"), sub: $("overlay-sub"),
  loader: $("loader"), barFill: $("bar-fill"), status: $("load-status"), pct: $("load-pct"),
  error: $("error"), errorTitle: $("error-title"), errorDetail: $("error-detail"), retry: $("retry"),
  start: $("start"), modelName: $("model-name"), provenance: $("provenance"),
  hud: $("hud"), fps: $("hud-fps"), splats: $("hud-splats"), size: $("hud-size"), load: $("hud-load"),
  pos: $("hud-pos"), mode: $("hud-mode"), toast: $("toast"), touchNote: $("touch-note"),
  btnOpen: $("btn-open"), fileInput: $("file-input"),
  btnReset: $("btn-reset"), btnExit: $("btn-exit"), btnFull: $("btn-fullscreen"), btnHud: $("btn-hud"),
};

// ---------- State ----------
const state = {
  manifest: { ...DEFAULTS },
  mode: "loading", // loading | ready | walk | drag | error
  keys: new Set(),
  yaw: 0,
  pitch: 0,
  eyeOffset: 0,
  velocity: new THREE.Vector3(),
  fly: false,
  arActive: false, // AR directions on a phone (app/ar.js): the 3D view pauses
  area: null, // { polygon } | { bounds } | null: soft navigation boundary, not collision
  draftPolygon: null, // corners being recorded in ?calibrate; the boundary is off while drafting
  loaded: false,
  dragging: false,
  download: null, // AbortController of the in-flight model download
};
let roomViews = []; // curated viewpoints from manifest.views (empty when the model has none)
let activeView = -1;
let highlightsTimer = null;
let mapProject = null;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

// ---------- Renderer ----------
if (!hasWebGL2()) {
  fatal("WebGL 2 is not available", "This viewer needs a browser with WebGL 2 (current Chrome, Edge, Firefox or Safari) and hardware acceleration enabled.");
  exhibition.connectViewer(() => exhibition.hide()); // the gallery still works; opening a space shows why it cannot load
  throw new Error("WebGL2 unavailable");
}

const renderer = new THREE.WebGLRenderer({ canvas: ui.canvas, antialias: false, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, maxDpr));
renderer.setSize(window.innerWidth, window.innerHeight, false);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.03, 300);
camera.rotation.order = "YXZ";
scene.add(camera);

const spark = new SparkRenderer({ renderer });
scene.add(spark);

const modelRoot = new THREE.Group();
scene.add(modelRoot);
let splatMesh = null;
let guide = null; // Round 2: POIs, search and floor routes (created before boot)

ui.canvas.addEventListener("webglcontextlost", (e) => {
  e.preventDefault();
  fatal("Graphics context lost", "The GPU reset or ran out of memory. Reload the page; on low-memory devices try ?dpr=1.");
});

// ---------- Loading ----------
// With a space library the front page is the exhibition (gallery.js) and no model is downloaded
// until a space is opened. A link with ?space=, ?manifest= or ?calibrate opens the viewer directly.
let sceneRequested = false; // a scene has been asked for since the page opened
let localOpen = false;      // the model on screen came from the visitor's own file
async function boot() {
  ui.touchNote.hidden = !TOUCH_ONLY;
  ui.error.hidden = true;
  ui.start.disabled = true;
  if (!params.get("manifest")) {
    spaces = await loadSpaces();
    const wanted = params.get("space");
    spaceIndex = spaces.length ? Math.max(0, spaces.findIndex((s) => s.id === wanted)) : -1;
    if (spaceIndex >= 0) MANIFEST_URL = spaces[spaceIndex].manifest;
  }
  document.body.classList.toggle("has-library", spaces.length > 0);
  $("btn-home").disabled = !spaces.length;
  renderSpaces();
  renderLobby();
  if (spaces.length) exhibition.connectViewer((index) => switchSpace(index, { history: "push" }));
  if (spaces.length && !params.has("space") && !CALIBRATE) {
    if (!exhibition.open) exhibition.show();
    return; // wait in the gallery until a space is chosen
  }
  if (exhibition.open) exhibition.hide();
  return loadScene();
}

// Loads MANIFEST_URL and its model. Picking another room while this runs starts a newer load;
// the older one then stops quietly instead of reporting the aborted download as an error.
let sceneToken = 0;
async function loadScene() {
  const token = ++sceneToken;
  const stale = () => token !== sceneToken;
  sceneRequested = true;
  localOpen = false;
  document.body.classList.remove("scene-ready");
  setLoading("Fetching scene manifest…", null);
  ui.error.hidden = true;
  ui.start.disabled = true;
  try {
    const res = await fetch(MANIFEST_URL, { cache: "no-cache" });
    if (!res.ok) throw new LoadError(`Manifest ${MANIFEST_URL} returned HTTP ${res.status}.`);
    if ((res.headers.get("content-type") || "").includes("text/html")) {
      throw new LoadError(`${MANIFEST_URL} was not found (the server returned an HTML page). Check public/models/manifest.json.`);
    }
    let raw;
    try { raw = await res.json(); } catch (e) { throw new LoadError(`${MANIFEST_URL} is not valid JSON: ${e.message}`); }
    const { manifest, errors, warnings } = validateManifest(raw);
    for (const w of warnings) console.warn(`[stardust] manifest: ${w}`);
    if (stale()) return;
    if (errors.length) {
      return fail("Scene manifest is invalid", new LoadError(`${MANIFEST_URL}: ${errors.join("; ")}`));
    }
    state.manifest = manifest;
  } catch (err) {
    if (stale()) return;
    return fail("Scene manifest missing", err);
  }
  const views = await loadViews(state.manifest);
  if (stale()) return;
  roomViews = views;
  showModelInfo();
  applyTransform();
  resetCamera();

  const t0 = performance.now();
  let bytes;
  try {
    bytes = await fetchWithProgress(state.manifest.file, (loaded, total) => {
      if (stale()) return;
      const mb = (loaded / 2 ** 20).toFixed(1);
      if (total) setLoading(`Downloading model · ${mb} / ${(total / 2 ** 20).toFixed(1)} MB`, loaded / total);
      else setLoading(`Downloading model · ${mb} MB`, null);
    });
  } catch (err) {
    if (stale()) return;
    return fail("Model file could not be downloaded", err);
  }
  if (stale()) return;
  if (await decodeModel(bytes, state.manifest.file.split("/").pop(), t0) && !stale()) finishLoad();
}

// The space library is optional: without it the viewer opens models/manifest.json as before.
// gallery.js fetches it once for both the exhibition and the viewer.
async function loadSpaces() {
  return loadLibrary();
}

// Curated viewpoints are optional: a missing or malformed file only hides the scene browser.
async function loadViews(manifest) {
  if (!manifest.views) return [];
  try {
    const res = await fetch(manifest.views, { cache: "no-cache" });
    if (!res.ok || (res.headers.get("content-type") || "").includes("text/html")) throw new Error(`HTTP ${res.status}`);
    const views = (await res.json()).views || [];
    return views.filter((v) => typeof v.title === "string" && Array.isArray(v.position) && v.position.length === 3
      && Array.isArray(v.matrix) && v.matrix.length === 16 && Number.isFinite(v.fov));
  } catch (err) {
    console.warn(`[stardust] viewpoints unavailable: ${err.message}`);
    return [];
  }
}

function showModelInfo() {
  const m = state.manifest;
  ui.modelName.textContent = m.title || m.name;
  ui.provenance.hidden = false;
  const label = { reconstruction: "Real capture", synthetic: "Synthetic test scene", local: "Local file" };
  ui.provenance.textContent = label[m.provenance] ?? m.provenance;
  ui.provenance.className = `badge ${m.provenance === "reconstruction" ? "real" : "synthetic"}`;
  ui.sub.textContent = m.provenance === "reconstruction"
    ? "An ordinary room, captured on a phone. Step into its digital twin and make yourself at home."
    : m.provenance === "local"
      ? "Opened from your computer: nothing is uploaded. Alignment is estimated automatically from the splats."
      : "Procedurally generated test scene used to verify the viewer. It is not a reconstruction of a real room.";
  scene.background = new THREE.Color(m.background);
  renderLobby();
}

// The library space on screen (or loading), or null for a local file or a ?manifest= link.
function currentSpace() {
  const space = spaces[spaceIndex];
  return space && !localOpen && MANIFEST_URL === space.manifest ? space : null;
}

// The lobby (the overlay before and between walks) introduces the open space with its own words.
function renderLobby() {
  const space = currentSpace();
  const library = spaces.length > 0;
  $("btn-gallery").hidden = !library;
  $("lobby-kicker").textContent = space
    ? [`No. ${String(spaceIndex + 1).padStart(2, "0")}`, space.kind || space.category].filter(Boolean).join(" · ")
    : "A REAL SPACE. A NEW WAY TO SEE IT.";
  const tags = document.querySelector(".experience-tags");
  for (const extra of tags.querySelectorAll("[data-extra]")) extra.remove();
  tags.children[1].hidden = false;
  if (!space) return;
  if (space.description) ui.sub.textContent = space.description;
  if (!state.loaded || state.mode === "loading") setRoomTitle(space);
  const facts = [formatGaussians(space.gaussians) && `${formatGaussians(space.gaussians)} Gaussians`, space.capture].filter(Boolean);
  for (const fact of facts) {
    const span = document.createElement("span");
    span.dataset.extra = "";
    span.textContent = fact;
    tags.append(span);
  }
  tags.children[1].hidden = facts.length > 0; // "No installation" makes room for the facts
  const backdrop = $("lobby-backdrop-img");
  if (space.cover && backdrop.getAttribute("src") !== space.cover) backdrop.src = space.cover;
}

// "Room 1" with the space's tagline as the highlighted line; built from text nodes, never markup.
function setRoomTitle(space) {
  const em = document.createElement("em");
  em.textContent = space.tagline || "ready to explore.";
  ui.title.replaceChildren(space.name, document.createElement("br"), em);
}

// Decode splat bytes into the scene. Returns false (after showing the error) on failure.
async function decodeModel(bytes, fileName, t0) {
  ui.size.textContent = `${(bytes.byteLength / 2 ** 20).toFixed(1)} MB`;
  setLoading("Decoding Gaussian splats…", null);
  try {
    if (splatMesh) { modelRoot.remove(splatMesh); splatMesh.dispose?.(); splatMesh = null; }
    splatMesh = new SplatMesh({ fileBytes: bytes, fileName });
    modelRoot.add(splatMesh);
    await splatMesh.initialized;
  } catch (err) {
    fail("Model file could not be decoded", err);
    return false;
  }
  const loadSeconds = (performance.now() - t0) / 1000;
  const count = splatMesh.packedSplats?.numSplats ?? splatMesh.extSplats?.numSplats ?? splatMesh.numSplats;
  ui.splats.textContent = Number.isFinite(count) ? count.toLocaleString() : "–";
  ui.load.textContent = `${loadSeconds.toFixed(1)} s`;
  console.info(`[stardust] loaded ${fileName}: ${count} splats, ${(bytes.byteLength / 2 ** 20).toFixed(1)} MB in ${loadSeconds.toFixed(2)} s`);
  return true;
}

function finishLoad() {
  state.loaded = true;
  updateBounds();
  resetCamera();
  setLoading("Ready", 1);
  ui.loader.hidden = true;
  ui.error.hidden = true;
  ui.start.disabled = false;
  setMode("ready");
  configureExperience();
  if (!exhibition.open) ui.start.focus({ preventScroll: true });
  if (CALIBRATE) initCalibration();
  loadGuide();
  // The lobby's cover picture is a render from the same viewpoint the camera now has. Give the
  // splats a few frames to sort, then cross-fade from the picture to the live room.
  const token = sceneToken;
  setTimeout(() => { if (token === sceneToken && state.loaded) document.body.classList.add("scene-ready"); }, 300);
}

// Navigation data is optional and loads after the model, so a missing file never blocks viewing.
async function loadGuide() {
  const manifest = state.manifest;
  await guide.load(manifest, location.href);
  if (manifest !== state.manifest) return; // another model was opened meanwhile
  setupRoomMap();
  if (state.mode === "ready" && activeView < 0) resetCamera();
  const wanted = params.get("poi");
  guide.pendingPoi = wanted ? guide.byId(wanted) : null;
  setMode(state.mode);
  if (EDIT) {
    // ?edit: tag places in the browser (app/editor.js, loaded only when asked for).
    editor ??= (await import("./editor.js")).createEditor({
      THREE, camera, canvas: ui.canvas, guide, getSplatMesh: () => splatMesh, getManifest: () => state.manifest, toast,
    });
    editor.attach(scene);
  }
}
let editor = null;

// ---------- Open a local model file (button or drag-and-drop; nothing leaves the browser) ----------
const LOCAL_EXT = /\.(spz|ply|sog|splat|ksplat)$/i;

async function openLocalFile(file) {
  if (!file) return;
  if (!LOCAL_EXT.test(file.name)) {
    toast("Unsupported file: open a .spz, .ply, .sog, .splat or .ksplat model");
    return;
  }
  if (document.pointerLockElement) document.exitPointerLock();
  sceneToken++; // a library room still loading must not replace the local file
  sceneRequested = true;
  localOpen = true;
  state.download?.abort();
  state.keys.clear();
  state.loaded = false;
  document.body.classList.remove("scene-ready");
  $("lobby-backdrop-img").removeAttribute("src"); // no library picture for someone's own file
  if (exhibition.open) exhibition.hide();
  setMode("loading");
  showOverlay();
  ui.title.innerHTML = "Your own model,<br/><em>ready to explore.</em>";
  ui.start.innerHTML = 'Start walkthrough <span aria-hidden="true">↗</span>';
  ui.start.disabled = true;
  ui.error.hidden = true;
  setLoading(`Reading ${file.name}…`, null);

  // Mutate in place: the calibration panel keeps a reference to this object.
  const m = state.manifest;
  for (const key of Object.keys(m)) delete m[key];
  Object.assign(m, structuredClone(DEFAULTS), { name: file.name, provenance: "local", file: file.name });
  showModelInfo();
  applyTransform();

  const t0 = performance.now();
  let bytes;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch (err) {
    return fail("File could not be read", err);
  }
  if (!(await decodeModel(bytes, file.name, t0))) return;
  autoAlign();
  finishLoad();
  calibRefresh?.();
}

// Estimate floor, eye height, walking speed and bounds from the splats, the same way
// scripts/splat_info.py writes a draft manifest (assumes a nerfstudio-style z-up export).
function autoAlign() {
  const s = splatStats();
  if (!s) return;
  const m = state.manifest;
  const height = Math.max(1e-3, s.ceiling - s.floor);
  const pad = 0.05 * Math.min(s.max[0] - s.min[0], s.max[1] - s.min[1]);
  m.floorY = round(s.floor);
  m.eyeHeight = round(0.62 * height);
  m.walkSpeed = round(1.4 * height / 2.6);
  m.bounds = { min: [round(s.min[0] + pad), round(s.min[1] + pad)], max: [round(s.max[0] - pad), round(s.max[1] - pad)] };
  m.start = { position: [round((s.min[0] + s.max[0]) / 2), round((s.min[1] + s.max[1]) / 2)], yawDeg: 0 };
}

ui.btnOpen.addEventListener("click", () => ui.fileInput.click());
ui.fileInput.addEventListener("change", () => { openLocalFile(ui.fileInput.files[0]); ui.fileInput.value = ""; });
window.addEventListener("dragover", (e) => {
  if (![...(e.dataTransfer?.types || [])].includes("Files")) return;
  e.preventDefault();
  document.body.classList.add("dropping");
});
window.addEventListener("dragleave", (e) => { if (!e.relatedTarget) document.body.classList.remove("dropping"); });
window.addEventListener("drop", (e) => {
  if (!e.dataTransfer?.files?.length) return;
  e.preventDefault();
  document.body.classList.remove("dropping");
  openLocalFile(e.dataTransfer.files[0]);
});

// Streams the model with progress. When Content-Length is known (and the response is not
// content-encoded) chunks are written straight into one preallocated buffer, so peak memory is
// ~1x the file instead of chunks + a full copy. Aborts if no bytes arrive for STALL_TIMEOUT_MS,
// and when a retry starts a new download.
async function fetchWithProgress(url, onProgress) {
  state.download?.abort();
  const controller = new AbortController();
  state.download = controller;
  let stallTimer;
  const armStall = () => {
    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => controller.abort(new LoadError(`Download of ${url} stalled for ${STALL_TIMEOUT_MS / 1000} s.`)), STALL_TIMEOUT_MS);
  };
  armStall();
  try {
    let res;
    try {
      res = await fetch(url, { signal: controller.signal });
    } catch (err) {
      throw controller.signal.reason instanceof LoadError ? controller.signal.reason
        : new LoadError(`Network error while requesting ${url}: ${err.message}`);
    }
    if (!res.ok) throw new LoadError(`${url} returned HTTP ${res.status} ${res.statusText}. Check that the file exists in public/models and the path in manifest.json.`);
    const type = res.headers.get("content-type") || "";
    if (type.includes("text/html")) throw new LoadError(`${url} returned an HTML page instead of a splat file (likely a host fallback/404 page).`);
    const encoded = !!res.headers.get("content-encoding");
    const total = encoded ? 0 : Number(res.headers.get("content-length")) || 0;
    if (!res.body) return new Uint8Array(await res.arrayBuffer());

    const reader = res.body.getReader();
    let buffer = total ? new Uint8Array(total) : null;
    const chunks = [];
    let loaded = 0;
    for (;;) {
      let result;
      try {
        result = await reader.read();
      } catch (err) {
        throw controller.signal.reason instanceof LoadError ? controller.signal.reason
          : new LoadError(`Download of ${url} was interrupted: ${err.message}`);
      }
      if (result.done) break;
      armStall();
      const value = result.value;
      if (buffer && loaded + value.byteLength <= buffer.byteLength) buffer.set(value, loaded);
      else {
        if (buffer) { chunks.push(buffer.subarray(0, loaded)); buffer = null; } // length header was wrong
        chunks.push(value);
      }
      loaded += value.byteLength;
      onProgress(loaded, total);
    }
    if (buffer) return loaded === buffer.byteLength ? buffer : buffer.subarray(0, loaded);
    const out = new Uint8Array(loaded);
    let offset = 0;
    for (const c of chunks) { out.set(c, offset); offset += c.byteLength; }
    return out;
  } finally {
    clearTimeout(stallTimer);
    if (state.download === controller) state.download = null;
  }
}

class LoadError extends Error {}

function setLoading(text, fraction) {
  ui.loader.hidden = false;
  ui.status.textContent = text;
  ui.barFill.classList.toggle("indeterminate", fraction == null);
  ui.barFill.style.width = fraction == null ? "" : `${Math.round(fraction * 100)}%`;
  ui.pct.textContent = fraction == null ? "" : `${Math.round(fraction * 100)}%`;
}

function fail(title, err) {
  console.error(`[stardust] ${title}:`, err);
  state.mode = "error";
  ui.loader.hidden = true;
  ui.error.hidden = false;
  ui.errorTitle.textContent = title;
  ui.errorDetail.textContent = err?.message || String(err);
  ui.start.disabled = true;
  $("error-gallery").hidden = !spaces.length;
  if (exhibition.open) exhibition.hide();
  showOverlay();
}

function fatal(title, detail) {
  ui.loader.hidden = true;
  ui.error.hidden = false;
  ui.retry.hidden = true;
  ui.errorTitle.textContent = title;
  ui.errorDetail.textContent = detail;
  ui.start.disabled = true;
  state.mode = "error";
}

function hasWebGL2() {
  try { return !!document.createElement("canvas").getContext("webgl2"); } catch { return false; }
}

// ---------- Model transform, bounds, camera ----------
function applyTransform() {
  const m = state.manifest;
  const [rx, ry, rz] = m.rotationDeg.map(THREE.MathUtils.degToRad);
  modelRoot.rotation.set(rx, ry, rz, "XYZ");
  modelRoot.scale.setScalar(m.scale);
  modelRoot.updateMatrixWorld(true);
}

// Robust world-space extents of splat centres (percentiles ignore stray floaters).
// Uses a uniform sample of at most STATS_MAX_SAMPLES centres in preallocated typed arrays and
// sorts each axis once. Published manifests carry precomputed bounds (scripts/splat_info.py),
// so this only runs when bounds are missing or during calibration.
function splatStats() {
  if (!splatMesh) return null;
  modelRoot.updateMatrixWorld(true);
  const mat = splatMesh.matrixWorld;
  const count = splatMesh.packedSplats?.numSplats ?? splatMesh.extSplats?.numSplats ?? 0;
  const stride = Math.max(1, Math.ceil(count / STATS_MAX_SAMPLES));
  const cap = Math.ceil((count || STATS_MAX_SAMPLES) / stride) + 1;
  const xs = new Float32Array(cap), ys = new Float32Array(cap), zs = new Float32Array(cap);
  let n = 0;
  const v = new THREE.Vector3();
  splatMesh.forEachSplat((i, center, _s, _q, opacity) => {
    if (i % stride !== 0 || opacity < 0.2 || n >= cap) return;
    v.copy(center).applyMatrix4(mat);
    xs[n] = v.x; ys[n] = v.y; zs[n] = v.z; n++;
  });
  if (!n) return null;
  const sx = xs.subarray(0, n).sort(), sy = ys.subarray(0, n).sort(), sz = zs.subarray(0, n).sort();
  return {
    min: [percentileSorted(sx, 0.02), percentileSorted(sz, 0.02)],
    max: [percentileSorted(sx, 0.98), percentileSorted(sz, 0.98)],
    floor: percentileSorted(sy, 0.02), ceiling: percentileSorted(sy, 0.98), samples: n,
  };
}

function updateBounds() {
  const m = state.manifest;
  if (m.walkPolygon?.length >= 3) { state.area = { polygon: m.walkPolygon }; return; }
  if (m.bounds) { state.area = { bounds: m.bounds }; return; }
  const s = splatStats();
  const pad = 0.15;
  state.area = s ? { bounds: { min: [s.min[0] + pad, s.min[1] + pad], max: [s.max[0] - pad, s.max[1] - pad] } } : null;
}

function eyeY() {
  return state.manifest.floorY + state.manifest.eyeHeight + state.eyeOffset;
}

function resetCamera() {
  stopHighlights();
  activeView = -1;
  updateViewButtons();
  camera.fov = 60;
  camera.updateProjectionMatrix();
  const { start } = state.manifest;
  state.eyeOffset = 0;
  state.velocity.set(0, 0, 0);
  state.yaw = THREE.MathUtils.degToRad(start.yawDeg || 0);
  state.pitch = 0;
  // A start outside the walk area spawns at the nearest point inside it.
  const [x, z] = guide.snap(nearestInside(start.position, state.area));
  camera.position.set(x, eyeY(), z);
  applyLook();
  if (state.mode === "inspect") setMode("ready");
}

function applyLook() {
  camera.rotation.set(state.pitch, state.yaw, 0, "YXZ");
}

// ---------- Modes & overlay ----------
function setMode(mode) {
  state.mode = mode;
  ui.mode.textContent = state.fly ? `${mode} · fly` : mode;
  document.body.classList.toggle("walking", mode === "walk" || mode === "drag");
  const walking = mode === "walk" || mode === "drag";
  $("walk-hint").hidden = !walking;
  $("touch-move").hidden = !walking || !TOUCH_ONLY;
  $("view-caption").hidden = mode !== "inspect";
  $("scene-browser").hidden = !hasRoomViews() || mode !== "inspect";
  $("room-map").hidden = !state.loaded || (mode !== "inspect" && !walking);
  document.body.dataset.mode = mode;
  guide?.setVisible(state.loaded && (walking || mode === "inspect"));
  if (walking && guide?.pendingPoi) { const poi = guide.pendingPoi; guide.pendingPoi = null; guide.navigateTo(poi); }
}

function showOverlay(paused = false) {
  stopHighlights();
  document.body.classList.add("landing");
  ui.overlay.inert = false;
  ui.overlay.classList.remove("hidden");
  ui.overlay.removeAttribute("aria-hidden");
  if (state.loaded) {
    const space = currentSpace();
    // Fixed strings only: the highlighted phrase is markup, never user data (setRoomTitle uses text nodes).
    if (paused) ui.title.innerHTML = "Take your time.<br/><em>The room can wait.</em>";
    else if (space) setRoomTitle(space);
    else ui.title.innerHTML = "Some spaces deserve<br/>a <em>closer look.</em>";
    ui.start.innerHTML = `${paused ? "Continue exploring" : "Step inside"} <span aria-hidden="true">↗</span>`;
    if (!exhibition.open) ui.start.focus({ preventScroll: true });
  }
}

function hideOverlay() {
  document.body.classList.remove("landing");
  ui.overlay.inert = true;
  ui.overlay.classList.add("hidden");
  ui.overlay.setAttribute("aria-hidden", "true");
}

function startWalk() {
  if (!state.loaded) return;
  stopHighlights();
  const [x, z] = guide.snap(nearestInside([camera.position.x, camera.position.z], state.area));
  camera.position.x = x;
  camera.position.z = z;
  state.eyeOffset = THREE.MathUtils.clamp(camera.position.y - state.manifest.floorY - state.manifest.eyeHeight, ...eyeRange());
  camera.position.y = eyeY();
  camera.fov = 60;
  camera.updateProjectionMatrix();
  $("help-dialog").close();
  // The place editor needs a free mouse for its panel and for clicking objects: drag to look there.
  if (TOUCH_ONLY || EDIT) return enterDragMode();
  hideOverlay();
  ui.canvas.focus({ preventScroll: true });
  // requestPointerLock returns a promise in modern browsers and undefined in older ones.
  try {
    const p = ui.canvas.requestPointerLock?.({ unadjustedMovement: true });
    if (p?.catch) p.catch(() => ui.canvas.requestPointerLock()?.catch?.(enterDragMode));
    else if (!ui.canvas.requestPointerLock) enterDragMode();
  } catch {
    enterDragMode();
  }
}

// Fallback for embedded frames or browsers that refuse pointer lock: drag to look.
function enterDragMode() {
  if (document.pointerLockElement) return;
  setMode("drag");
  hideOverlay();
  if (!TOUCH_ONLY) toast("Drag to look · WASD to move");
}

function exitWalk(paused = false) {
  if (document.pointerLockElement) document.exitPointerLock();
  state.keys.clear();
  state.dragging = false;
  setMode("ready");
  showOverlay(paused);
}

document.addEventListener("pointerlockchange", () => {
  if (document.pointerLockElement === ui.canvas) {
    setMode("walk");
    hideOverlay();
  } else if (state.mode === "walk") {
    exitWalk(true); // Esc or focus loss released the mouse
  }
});
document.addEventListener("pointerlockerror", () => {
  // Chrome blocks re-locking for ~1 s after Esc; fall back instead of silently failing.
  if (state.mode !== "walk") enterDragMode();
});

// ---------- Input ----------
const MOVE_KEYS = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "KeyQ", "KeyE", "ShiftLeft", "ShiftRight", "Space", "KeyC"]);

window.addEventListener("keydown", (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement || $("help-dialog").open) return;
  if (exhibition.open) return; // the gallery scrolls with the keyboard; viewer shortcuts wait for a room
  const active = state.mode === "walk" || state.mode === "drag";
  if (MOVE_KEYS.has(e.code) && active) {
    state.keys.add(e.code);
    e.preventDefault();
  }
  if (e.repeat) return;
  switch (e.code) {
    case "KeyR": if (state.loaded) { resetCamera(); toast("Camera reset to start point"); } break;
    case "KeyF": toggleFullscreen(); break;
    case "KeyI": toggleHud(); break;
    case "Escape": if (state.mode === "drag" || state.mode === "walk") exitWalk(true); break;
    case "Enter": if (state.mode === "ready" && e.target === document.body) startWalk(); break;
  }
});
window.addEventListener("keyup", (e) => state.keys.delete(e.code));
window.addEventListener("blur", () => { state.keys.clear(); state.dragging = false; });

document.addEventListener("mousemove", (e) => {
  const locked = document.pointerLockElement === ui.canvas;
  if (!locked && !(state.mode === "drag" && state.dragging)) return;
  // Ignore occasional huge spikes some browsers emit right after locking.
  if (Math.abs(e.movementX) > 300 || Math.abs(e.movementY) > 300) return;
  state.yaw -= e.movementX * LOOK_SENSITIVITY;
  state.pitch = THREE.MathUtils.clamp(state.pitch - e.movementY * LOOK_SENSITIVITY, -PITCH_LIMIT, PITCH_LIMIT);
  applyLook();
});
ui.canvas.addEventListener("mousedown", () => { if (state.mode === "drag") state.dragging = true; });
window.addEventListener("mouseup", () => { state.dragging = false; });

// Touch screens: drag to look only. Walking needs a keyboard (desktop is the Round 1 target).
let lastTouch = null;
ui.canvas.addEventListener("touchstart", (e) => { if (e.touches.length === 1) lastTouch = [e.touches[0].clientX, e.touches[0].clientY]; }, { passive: true });
ui.canvas.addEventListener("touchmove", (e) => {
  if (state.mode !== "drag" || !lastTouch || e.touches.length !== 1) return;
  const t = e.touches[0];
  state.yaw -= (t.clientX - lastTouch[0]) * LOOK_SENSITIVITY * 1.5;
  state.pitch = THREE.MathUtils.clamp(state.pitch - (t.clientY - lastTouch[1]) * LOOK_SENSITIVITY * 1.5, -PITCH_LIMIT, PITCH_LIMIT);
  lastTouch = [t.clientX, t.clientY];
  applyLook();
}, { passive: true });
ui.canvas.addEventListener("touchend", () => { lastTouch = null; });

ui.start.addEventListener("click", startWalk);
ui.retry.addEventListener("click", () => { ui.error.hidden = true; boot(); });
ui.btnReset.addEventListener("click", () => { if (state.loaded) { resetCamera(); toast("Camera reset to start point"); } });
ui.btnExit.addEventListener("click", () => exitWalk(false));
ui.btnFull.addEventListener("click", toggleFullscreen);
ui.btnHud.addEventListener("click", toggleHud);

function toggleFullscreen() {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => toast("Fullscreen was blocked by the browser"));
  else document.exitFullscreen?.();
}
function toggleHud() {
  ui.hud.hidden = !ui.hud.hidden;
  ui.btnHud.setAttribute("aria-pressed", String(!ui.hud.hidden));
}

let toastTimer;
function toast(msg) {
  ui.toast.textContent = msg;
  ui.toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ui.toast.classList.remove("show"), 2200);
}

// ---------- Resize ----------
function onResize() {
  const w = window.innerWidth, h = Math.max(1, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, maxDpr));
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", onResize);

// ---------- Simulation ----------
const forward = new THREE.Vector3();
const right = new THREE.Vector3();
const wish = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

function step(dt) {
  if (state.mode !== "walk" && state.mode !== "drag") {
    state.velocity.multiplyScalar(Math.exp(-dt * 12));
    return;
  }
  if (guide.isAutoWalking()) { state.velocity.set(0, 0, 0); return; } // the guide is walking the route
  const k = state.keys;
  const m = state.manifest;
  forward.set(-Math.sin(state.yaw), 0, -Math.cos(state.yaw));
  right.crossVectors(forward, UP);
  wish.set(0, 0, 0);
  if (k.has("KeyW") || k.has("ArrowUp")) wish.add(forward);
  if (k.has("KeyS") || k.has("ArrowDown")) wish.sub(forward);
  if (k.has("KeyD") || k.has("ArrowRight")) wish.add(right);
  if (k.has("KeyA") || k.has("ArrowLeft")) wish.sub(right);
  if (wish.lengthSq() > 0) wish.normalize();
  const sprint = k.has("ShiftLeft") || k.has("ShiftRight") ? m.sprintMultiplier : 1;
  wish.multiplyScalar(m.walkSpeed * sprint);
  // Exponential smoothing gives gentle acceleration without overshoot.
  state.velocity.lerp(wish, 1 - Math.exp(-dt * 10));
  const from = [camera.position.x, camera.position.z];
  camera.position.addScaledVector(state.velocity, dt);

  const vertical = (k.has("KeyE") || k.has("Space") ? 1 : 0) - (k.has("KeyQ") || k.has("KeyC") ? 1 : 0);
  if (state.fly) {
    camera.position.y += vertical * m.walkSpeed * sprint * dt;
  } else {
    state.eyeOffset = THREE.MathUtils.clamp(state.eyeOffset + vertical * 0.8 * dt, ...eyeRange());
    camera.position.y = eyeY();
    // With a floor grid (scripts/build_navgrid.py) movement collides with walls and furniture.
    // Without one, the calibrated outline (or rectangle) only keeps the visitor inside the room.
    const area = state.draftPolygon ? null : state.area;
    const target = [camera.position.x, camera.position.z];
    const [x, z] = (!CALIBRATE && guide.constrain(from, target)) || constrainMove(from, target, area);
    camera.position.x = x;
    camera.position.z = z;
  }
}

// ---------- Loop ----------
let lastTime = performance.now();
let fpsFrames = 0, fpsTime = 0, hudTime = 0;
renderer.setAnimationLoop((now) => {
  if (exhibition.open || state.arActive) { lastTime = now; return; } // the gallery or AR covers the canvas: keep the GPU idle
  const rawDt = Math.max((now - lastTime) / 1000, 0);
  const dt = Math.min(rawDt, 0.05);
  lastTime = now;
  step(dt);
  guide.update(dt, now);
  renderer.render(scene, camera);
  fpsFrames++; fpsTime += rawDt; hudTime += rawDt;
  if (fpsTime >= 0.5) {
    ui.fps.textContent = Math.round(fpsFrames / fpsTime);
    fpsFrames = 0; fpsTime = 0;
  }
  if (hudTime >= 0.1) {
    hudTime = 0;
    const p = camera.position;
    ui.pos.textContent = `${p.x.toFixed(2)}, ${p.z.toFixed(2)} @ ${p.y.toFixed(2)}`;
    updateRoomMap();
  }
});

window.addEventListener("unhandledrejection", (e) => console.error("[stardust] unhandled:", e.reason));

// ---------- Calibration panel (?calibrate) ----------
let calibRefresh = null; // re-syncs panel inputs after a different model is opened
function initCalibration() {
  if (calibRefresh) { calibRefresh(); return; }
  const panel = $("calib");
  panel.hidden = false;
  const m = state.manifest;
  // Calibration-only console hook for scripted inspection (never exposed in normal viewing).
  window.__stardust = { camera, state, applyLook, applyTransform, updateBounds, eyeY, splatStats, renderJson };
  const fields = [
    ["c-rx", "o-rx", () => m.rotationDeg[0], (v) => (m.rotationDeg[0] = v), "°"],
    ["c-ry", "o-ry", () => m.rotationDeg[1], (v) => (m.rotationDeg[1] = v), "°"],
    ["c-rz", "o-rz", () => m.rotationDeg[2], (v) => (m.rotationDeg[2] = v), "°"],
    ["c-scale", "o-scale", () => m.scale, (v) => (m.scale = v), "×"],
    ["c-floor", "o-floor", () => m.floorY, (v) => (m.floorY = v), " m"],
    ["c-eye", "o-eye", () => m.eyeHeight, (v) => (m.eyeHeight = v), " m"],
  ];
  m.rotationDeg = [...m.rotationDeg];
  for (const [inputId, outId, get, set, unit] of fields) {
    const input = $(inputId), out = $(outId);
    input.value = get();
    out.textContent = `${get()}${unit}`;
    input.addEventListener("input", () => {
      set(Number(input.value));
      out.textContent = `${input.value}${unit}`;
      applyTransform();
      if (!state.fly) camera.position.y = eyeY();
      renderJson();
    });
  }
  $("c-fly").addEventListener("change", (e) => { state.fly = e.target.checked; setMode(state.mode); });
  $("c-start").addEventListener("click", () => {
    m.start = { position: [round(camera.position.x), round(camera.position.z)], yawDeg: round(THREE.MathUtils.radToDeg(state.yaw)) };
    renderJson(); toast("Start point set to current camera");
  });
  $("c-bounds").addEventListener("click", () => {
    const s = splatStats();
    if (!s) return;
    m.bounds = { min: s.min.map((v) => round(v + 0.15)), max: s.max.map((v) => round(v - 0.15)) };
    m.floorY = round(s.floor);
    $("c-floor").value = m.floorY; $("o-floor").textContent = `${m.floorY} m`;
    updateBounds(); camera.position.y = eyeY(); renderJson();
    toast(`Floor ${m.floorY} m, ceiling ${round(s.ceiling)} m (2nd/98th percentile of ${s.samples.toLocaleString()} samples)`);
  });
  // Outline drafting: corners are collected with the boundary switched off, so every corner can be
  // reached; the outline only becomes active after "Finish outline".
  const polyUi = () => {
    const n = state.draftPolygon?.length ?? 0;
    $("c-poly-n").textContent = n;
    $("c-poly-finish").disabled = n < 3;
    $("c-poly-state").textContent = state.draftPolygon ? `drafting: ${n} corner(s), boundary off`
      : m.walkPolygon ? `active: ${m.walkPolygon.length} corners` : "none (rectangle bounds)";
  };
  $("c-poly-add").addEventListener("click", () => {
    state.draftPolygon = [...(state.draftPolygon || []), [round(camera.position.x), round(camera.position.z)]];
    polyUi();
    toast(`Corner ${state.draftPolygon.length} recorded${state.draftPolygon.length < 3 ? " (need at least 3)" : ""}`);
  });
  $("c-poly-finish").addEventListener("click", () => {
    const draft = state.draftPolygon;
    const check = validateManifest({ ...manifestForExport(), walkPolygon: draft });
    const polyErr = check.errors.find((e) => e.startsWith("walkPolygon"));
    if (polyErr) { toast(polyErr); return; }
    m.walkPolygon = draft;
    state.draftPolygon = null;
    updateBounds();
    const [x, z] = nearestInside([camera.position.x, camera.position.z], state.area);
    camera.position.x = x; camera.position.z = z;
    polyUi(); renderJson(); toast(`Walk outline active: ${m.walkPolygon.length} corners`);
  });
  $("c-poly-clear").addEventListener("click", () => {
    m.walkPolygon = null; state.draftPolygon = null; updateBounds(); polyUi(); renderJson(); toast("Walk outline cleared");
  });
  $("c-calibrated").addEventListener("change", (e) => { m.calibrated = e.target.checked; renderJson(); });
  calibRefresh = () => {
    for (const [inputId, outId, get, , unit] of fields) {
      $(inputId).value = get();
      $(outId).textContent = `${round(get())}${unit}`;
    }
    $("c-calibrated").checked = !!m.calibrated;
    state.draftPolygon = null;
    polyUi();
    renderJson();
  };
  calibRefresh();
  $("c-copy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(manifestJson()); toast("Manifest JSON copied"); }
    catch { toast("Clipboard blocked: copy from the box below"); }
  });
  renderJson();
}
const round = (v) => Math.round(v * 1000) / 1000;
// Only the finished outline is exported; an unfinished draft never reaches the manifest.
function manifestForExport() {
  const m = state.manifest;
  const out = {};
  for (const key of Object.keys(DEFAULTS)) out[key] = m[key];
  return out;
}
function manifestJson() { return JSON.stringify(manifestForExport(), null, 2); }
function renderJson() { $("c-json").textContent = manifestJson(); }

// ---------- Curated room views & experience controls ----------
function hasRoomViews() {
  return !CALIBRATE && roomViews.length > 0;
}

function configureExperience() {
  const available = hasRoomViews();
  $("btn-preview").disabled = !available;
  $("btn-views").disabled = !available;
  $("btn-preview").hidden = !available;
  // With a library the room itself is the lobby's backdrop and the gallery lists the spaces, so the
  // preview card is only used for a model opened directly with ?manifest=.
  const showVisual = !spaces.length && available;
  document.querySelector(".intro-visual").hidden = !showVisual;
  document.querySelector(".card").classList.toggle("single", !showVisual);
  renderSpaces();
  document.querySelector(".experience-tags span").textContent = state.manifest.provenance === "reconstruction" ? "✦ Real-world capture" : state.manifest.provenance === "local" ? "✦ Your own model" : "✦ Synthetic test scene";
  const list = $("view-list");
  list.replaceChildren();
  if (available) {
    roomViews.forEach((view, index) => {
      const button = document.createElement("button");
      button.className = "view-card";
      button.type = "button";
      button.setAttribute("aria-pressed", "false");
      const image = document.createElement("img");
      image.src = view.image;
      image.alt = "";
      const title = document.createElement("span");
      title.textContent = `${String(index + 1).padStart(2, "0")}  ${view.title}`;
      button.append(image, title);
      button.addEventListener("click", () => { stopHighlights(); selectView(index); });
      list.append(button);
    });
    const requested = Number(params.get("view"));
    applyView(Number.isInteger(requested) && requested >= 0 && requested < roomViews.length ? requested : 0);
  }
  setupRoomMap();
}

// ---------- Space library: room cards on the landing page and a Rooms menu in the top bar ----------
function roomTile(space, index) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "room-tile";
  button.setAttribute("aria-pressed", String(index === spaceIndex));
  if (space.cover) {
    const image = document.createElement("img");
    image.src = space.cover;
    image.alt = "";
    button.append(image);
  }
  const meta = document.createElement("span");
  meta.className = "room-meta";
  const name = document.createElement("b");
  name.textContent = space.name;
  const kind = document.createElement("small");
  kind.textContent = space.kind || "";
  meta.append(name, kind);
  const badge = document.createElement("span");
  badge.className = "room-state";
  badge.textContent = index === spaceIndex ? "Viewing" : "Open →";
  button.append(meta, badge);
  button.addEventListener("click", () => switchSpace(index));
  return button;
}

function renderSpaces() {
  const space = spaces[spaceIndex];
  const many = spaces.length > 1;
  const pad = (n) => String(n).padStart(2, "0");
  $("space-prev").hidden = $("space-next").hidden = !many;
  $("space-count").textContent = space ? `${pad(spaceIndex + 1)} / ${pad(spaces.length)}` : "01 / 01";
  document.querySelector(".intro-visual").classList.toggle("has-rooms", many);
  $("room-list").hidden = !many;
  $("room-list").replaceChildren(...(many ? spaces.map(roomTile) : []));
  $("room-menu-list").replaceChildren(...(many ? spaces.map(roomTile) : []));
  $("btn-rooms").hidden = !many;
  if (!space) return;
  $("rooms-current").textContent = space.name;
  $("hero-preview").hidden = !space.cover;
  if (space.cover) $("hero-preview").src = space.cover;
  $("hero-preview").alt = `${space.name}: preview of the reconstruction`;
  $("space-kind").textContent = space.kind || space.name;
}

// Opens a library space in the viewer, in place: the page stays, only the model, views, places
// and floor grid change. The address bar follows (?space=<id>) so a reload or a shared link opens
// the same room. `history`: "push" from the gallery (Back returns there), "replace" from the
// Rooms menu, "none" when Back/Forward got us here.
function switchSpace(index, { history: mode = "replace" } = {}) {
  if (!spaces.length) return;
  const next = (index + spaces.length) % spaces.length;
  setRoomMenu(false);
  if (exhibition.open) exhibition.hide();
  if (mode !== "none") {
    const url = new URL(location.href);
    for (const name of ["manifest", "view", "poi", "calibrate"]) url.searchParams.delete(name);
    url.searchParams.set("space", spaces[next].id);
    url.hash = "";
    history[mode === "push" ? "pushState" : "replaceState"]({ space: spaces[next].id }, "", url);
  }
  if (next === spaceIndex && sceneRequested && !localOpen) {
    // Already open or loading: show its lobby again.
    if (state.mode !== "walk" && state.mode !== "drag") showOverlay();
    renderSpaces();
    renderLobby();
    return;
  }
  spaceIndex = next;
  MANIFEST_URL = spaces[next].manifest;
  for (const name of ["manifest", "view", "poi", "calibrate"]) params.delete(name);
  if (document.pointerLockElement) document.exitPointerLock();
  stopHighlights();
  state.keys.clear();
  state.loaded = false;
  localOpen = false;
  guide.load({}, location.href); // clears the previous room's labels, route and grid
  setMode("loading");
  showOverlay();
  ui.start.innerHTML = 'Step inside <span aria-hidden="true">↗</span>';
  renderSpaces();
  renderLobby();
  setRoomTitle(spaces[next]);
  loadScene();
}

// Back to the exhibition. The open room stays loaded (re-entering it is instant) but stops
// rendering while the gallery is on screen.
function openGallery({ history: mode = "push" } = {}) {
  if (!spaces.length) return;
  if (document.pointerLockElement) document.exitPointerLock();
  if (state.mode === "walk" || state.mode === "drag" || state.mode === "inspect") {
    state.keys.clear();
    state.dragging = false;
    if (state.loaded) setMode("ready");
  }
  stopHighlights();
  setRoomMenu(false);
  if ($("help-dialog").open) $("help-dialog").close();
  showOverlay(); // the lobby waits underneath for the way back in
  if (mode !== "none") {
    const url = new URL(location.href);
    for (const name of ["space", "manifest", "view", "poi", "calibrate"]) url.searchParams.delete(name);
    url.hash = "spaces";
    history.pushState({ gallery: true }, "", url);
  }
  exhibition.show({ focusSpace: spaces[spaceIndex]?.id, toSpaces: true });
}

addEventListener("popstate", () => {
  if (!spaces.length) return;
  const id = new URLSearchParams(location.search).get("space");
  if (!id) { if (!exhibition.open) openGallery({ history: "none" }); return; }
  const index = spaces.findIndex((s) => s.id === id);
  if (index >= 0) switchSpace(index, { history: "none" });
});
for (const id of ["btn-gallery", "error-gallery", "menu-gallery", "btn-home"]) $(id).addEventListener("click", () => openGallery());
$("space-prev").addEventListener("click", () => switchSpace(spaceIndex - 1));
$("space-next").addEventListener("click", () => switchSpace(spaceIndex + 1));

function setRoomMenu(open) {
  $("room-menu").hidden = !open;
  $("btn-rooms").setAttribute("aria-expanded", String(open));
}
$("btn-rooms").addEventListener("click", (e) => {
  e.stopPropagation();
  if (document.pointerLockElement) document.exitPointerLock();
  setRoomMenu($("room-menu").hidden);
});
document.addEventListener("click", (e) => {
  if (!$("room-menu").hidden && !$("room-menu").contains(e.target)) setRoomMenu(false);
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") setRoomMenu(false); });

function applyView(index) {
  if (!hasRoomViews()) return;
  const view = roomViews[index];
  if (!view) return;
  activeView = index;
  state.velocity.set(0, 0, 0);
  state.keys.clear();
  camera.position.fromArray(view.position);
  camera.quaternion.setFromRotationMatrix(new THREE.Matrix4().fromArray(view.matrix));
  state.yaw = camera.rotation.y;
  state.pitch = camera.rotation.x;
  state.eyeOffset = camera.position.y - state.manifest.floorY - state.manifest.eyeHeight;
  camera.fov = view.fov;
  camera.updateProjectionMatrix();
  $("view-title").textContent = view.title;
  $("view-description").textContent = view.description;
  updateViewButtons();
}

function updateViewButtons() {
  [...$("view-list").children].forEach((button, index) => button.setAttribute("aria-pressed", String(index === activeView)));
}

function selectView(index) {
  if (!state.loaded || !hasRoomViews()) return;
  setMode("inspect");
  if (document.pointerLockElement) document.exitPointerLock();
  state.dragging = false;
  hideOverlay();
  applyView(index);
  if (!reducedMotion.matches) ui.canvas.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 450 });
}

function stopHighlights() {
  clearInterval(highlightsTimer);
  highlightsTimer = null;
  $("btn-tour").textContent = "▷ Play highlights";
  $("btn-tour").setAttribute("aria-pressed", "false");
}

$("btn-tour").addEventListener("click", () => {
  if (highlightsTimer) return stopHighlights();
  $("btn-tour").textContent = "Ⅱ Pause highlights";
  $("btn-tour").setAttribute("aria-pressed", "true");
  highlightsTimer = setInterval(() => selectView((activeView + 1) % roomViews.length), 6500);
});
document.addEventListener("visibilitychange", () => { if (document.hidden) stopHighlights(); });
$("btn-preview").addEventListener("click", () => selectView(Math.max(0, activeView)));
$("btn-views").addEventListener("click", () => { stopHighlights(); selectView(Math.max(0, activeView)); });
$("btn-roam").addEventListener("click", startWalk);

$("btn-share").addEventListener("click", async () => {
  if (state.manifest.provenance === "local") return toast("Local files stay on your device and cannot be shared by link");
  const url = new URL(location.href);
  for (const name of ["calibrate", "view", "poi"]) url.searchParams.delete(name);
  if (guide.selected) url.searchParams.set("poi", guide.selected.id);
  if (hasRoomViews() && activeView >= 0) url.searchParams.set("view", activeView);
  try { await navigator.clipboard.writeText(url.href); toast("Space link copied. Invite someone in."); }
  catch { toast("Copy the page address from your browser to share this space"); }
});

$("btn-help").addEventListener("click", () => {
  stopHighlights();
  if (state.mode === "walk" || state.mode === "drag") exitWalk(true);
  $("help-dialog").showModal();
});
$("help-close").addEventListener("click", () => $("help-dialog").close());
$("help-dialog").addEventListener("click", (event) => { if (event.target === $("help-dialog")) { const r = event.target.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) event.target.close(); } });
$("quality").value = String([1, 1.5, 2].includes(maxDpr) ? maxDpr : 1.5);
$("quality").addEventListener("change", (event) => { maxDpr = Number(event.target.value); onResize(); toast("Display quality updated"); });

for (const button of document.querySelectorAll("[data-move]")) {
  button.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    if (state.mode !== "drag") return;
    button.setPointerCapture(event.pointerId);
    state.keys.add(button.dataset.move);
  });
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) button.addEventListener(name, () => state.keys.delete(button.dataset.move));
}

function setupRoomMap() {
  const m = state.manifest;
  const b = m.bounds;
  const ext = guide.mapExtent(); // floor grid and POIs, when the model has them
  const box = ext || b;
  const points = (!ext && m.walkPolygon) || (box ? [[box.min[0], box.min[1]], [box.max[0], box.min[1]], [box.max[0], box.max[1]], [box.min[0], box.max[1]]] : null);
  $("map-title").textContent = ext ? "FLOOR MAP" : "ROOM OUTLINE";
  if (!points?.length) { mapProject = null; guide.setMapProjection(null, 1); return; }
  const xs = points.map(p => p[0]), zs = points.map(p => p[1]);
  const minX = Math.min(...xs), minZ = Math.min(...zs);
  const width = Math.max(...xs) - minX, depth = Math.max(...zs) - minZ;
  const scale = Math.min(130 / Math.max(width, 0.01), 80 / Math.max(depth, 0.01));
  const left = (160 - width * scale) / 2, top = (110 - depth * scale) / 2;
  mapProject = (x, z) => [left + (x - minX) * scale, top + (z - minZ) * scale];
  guide.setMapProjection(mapProject, scale);
  $("map-area").setAttribute("d", points.map(([x, z], i) => `${i ? "L" : "M"}${mapProject(x, z).join(" ")}`).join(" ") + " Z");
  updateRoomMap();
}

function updateRoomMap() {
  if (!mapProject || $("room-map").hidden) return;
  const [x, z] = mapProject(camera.position.x, camera.position.z);
  $("map-camera").setAttribute("transform", `translate(${x} ${z}) rotate(${-THREE.MathUtils.radToDeg(state.yaw)})`);
  $("map-heading").textContent = "↑";
}

guide = createGuide({
  THREE, scene, camera, canvas: ui.canvas, state, toast, applyLook, eyeY,
  isRoaming: () => state.mode === "walk" || state.mode === "drag",
});

// AR directions: offered on phones that support WebXR AR (Android Chrome), or with ?arsim to check
// the alignment on a desktop. The module is fetched up front so the tap can start AR at once.
const AR_SIM = params.has("arsim");
(async () => {
  if (!AR_SIM && !navigator.xr) return;
  const ar = await import("./ar.js");
  if (!AR_SIM && !(await ar.arSupported())) return;
  const btn = $("poi-ar");
  btn.hidden = false;
  btn.addEventListener("click", () => {
    const goal = guide.selected;
    if (!goal || !guide.grid) return toast("Pick a place in a room with a floor map first");
    ar.startAR({
      THREE, camera, state, guide, goal, toast, simulate: AR_SIM,
      // The 3D view is hidden behind the camera feed in AR: stop drawing it (simulation keeps it).
      onStart: () => { if (!AR_SIM) state.arActive = true; },
      onEnd: () => { state.arActive = false; },
    });
  });
})();

boot();
