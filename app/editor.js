// Place editor (?edit): tag the venue's places in the browser right after reconstruction.
// Click on an object in the room (or aim the crosshair and press P while walking) to drop a
// place exactly there: the click ray is cast into the Gaussian splats (Spark raycast), so the
// label sits on the real surface. Names, categories, search words and size are edited in the
// panel; labels, search, minimap and routes update at once. Save writes the places file straight
// into public/models when the dev server runs (vite.config.js), otherwise it downloads it.

const CATEGORIES = ["Room", "Entrance", "Exit", "Stairs", "Lift", "Washroom", "Seating", "Desk", "Stage",
  "Projector", "Board", "Water", "Storage", "Window", "Fire safety", "Feature"];
const ICONS = { Room: "▢", Entrance: "⇥", Exit: "⇤", Stairs: "⌇", Lift: "⇅", Washroom: "✦", Seating: "▤", Desk: "▭",
  Stage: "◭", Projector: "◩", Board: "▦", Water: "◍", Storage: "▥", Window: "☀", "Fire safety": "▲", Feature: "◆" };

const slug = (s) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "place";
const round3 = (v) => Math.round(v * 1000) / 1000;

export function createEditor({ THREE, camera, canvas, guide, getSplatMesh, getManifest, toast }) {
  let pois = [];          // working copy (same objects as guide.pois after each apply)
  let selected = null;
  let armed = null;       // "add" | "move" while waiting for a click in the room
  let dirty = false;
  let storeKey = "";

  // ---------- Panel ----------
  const panel = document.createElement("aside");
  panel.className = "editor glass";
  panel.innerHTML = `
    <div class="ed-head"><span class="eyebrow">PLACE EDITOR</span><b class="ed-count"></b></div>
    <p class="ed-hint"></p>
    <div class="ed-row"><button class="btn primary ed-add" type="button">＋ Add place</button><button class="btn ghost ed-save" type="button">Save</button><button class="btn ghost ed-copy" type="button" title="Copy the places JSON">Copy</button></div>
    <ol class="ed-list"></ol>
    <section class="ed-sugg" hidden>
      <div class="ed-head"><span class="eyebrow">DETECTED · SUGGESTED</span><button class="text-btn ed-all" type="button">Accept all</button></div>
      <ol class="ed-sugg-list"></ol>
    </section>
    <form class="ed-form" hidden autocomplete="off">
      <label>Name<input name="name" required maxlength="60" /></label>
      <div class="ed-two"><label>Category<input name="category" list="ed-cats" maxlength="30" /></label><label>Icon<input name="icon" maxlength="2" /></label></div>
      <label>Description<textarea name="description" rows="2" maxlength="240"></textarea></label>
      <label>Search words <small>comma separated</small><input name="keywords" maxlength="240" /></label>
      <label>Size <small class="ed-radius"></small><input name="radius" type="range" min="0.15" max="1.5" step="0.05" /></label>
      <div class="ed-row"><button class="btn ghost ed-move" type="button">Move: click new spot</button><button class="btn ghost ed-go" type="button">Glide there</button><button class="btn ghost ed-del" type="button">Delete</button></div>
    </form>
    <datalist id="ed-cats">${CATEGORIES.map((c) => `<option value="${c}"></option>`).join("")}</datalist>`;
  document.body.append(panel);
  document.body.classList.add("editing");
  const $ = (sel) => panel.querySelector(sel);
  const form = $(".ed-form");

  // ---------- Beacon: shows exactly where a place is (floor ring, beam, pulsing dot) ----------
  const gold = getComputedStyle(document.documentElement).getPropertyValue("--hl").trim() || "#ffc24d";
  const mat = (opacity) => new THREE.MeshBasicMaterial({ color: gold, transparent: true, opacity, depthTest: false, side: THREE.DoubleSide });
  const marker = new THREE.Group();
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.035, 20, 14), mat(0.95));
  const halo = new THREE.Mesh(new THREE.RingGeometry(0.06, 0.08, 40), mat(0.8));
  const floorRing = new THREE.Mesh(new THREE.RingGeometry(0.14, 0.18, 48), mat(0.7));
  floorRing.rotation.x = -Math.PI / 2;
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 1, 8, 1, true), mat(0.6));
  marker.add(dot, halo, floorRing, beam);
  marker.traverse((o) => { o.renderOrder = 960; });
  marker.visible = false;
  let beaconUntil = 0;
  function beacon(anchor, seconds = 3.5) {
    const floor = getManifest()?.floorY ?? anchor[1] - 1;
    marker.position.set(anchor[0], anchor[1], anchor[2]);
    const h = Math.max(0.05, anchor[1] - floor);
    floorRing.position.y = -h; beam.scale.y = h; beam.position.y = -h / 2;
    marker.visible = true;
    beaconUntil = performance.now() + seconds * 1000;
  }

  // ---------- Ghost labels: detected suggestions shown in the room, dashed, until accepted ----------
  const ghostLayer = document.createElement("div");
  ghostLayer.className = "ghost-layer";
  document.body.append(ghostLayer);
  let ghosts = [];          // { s, node }
  const v3 = new THREE.Vector3();
  function tick(now) {
    if (marker.visible) {
      // Same apparent size near and far: a close object must not be hidden behind its own marker.
      const size = Math.min(1.4, Math.max(0.2, camera.position.distanceTo(marker.position) / 3.5));
      const k = 1 + 0.35 * Math.sin(now / 160);
      dot.scale.setScalar(size); halo.scale.setScalar(size * k);
      floorRing.scale.setScalar(1 + 0.25 * Math.sin(now / 220));
      halo.quaternion.copy(camera.quaternion);
      if (now > beaconUntil) marker.visible = false;
    }
    const show = guide.visible !== false && document.body.dataset.mode !== "ready";
    ghostLayer.hidden = !show;
    if (show) {
      const w = innerWidth, h = innerHeight;
      for (const { s, node } of ghosts) {
        v3.set(...s.anchor).project(camera);
        const on = v3.z > -1 && v3.z < 1 && Math.abs(v3.x) < 1.1 && Math.abs(v3.y) < 1.1;
        node.hidden = !on;
        if (on) node.style.transform = `translate(-50%, -100%) translate(${((v3.x + 1) / 2) * w}px, ${((1 - v3.y) / 2) * h}px)`;
      }
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  /** Turn the view to a place or suggestion, mark it with the beacon and make its label blink. */
  function focus(target) {
    guide.face(target);
    beacon(target.anchor);
    const node = target.key ? ghosts.find((g) => g.s === target)?.node : guide.labelFor(target);
    if (node) { node.classList.remove("flash"); void node.offsetWidth; node.classList.add("flash"); }
  }

  // ---------- State ----------
  function hint() {
    $(".ed-hint").textContent = armed
      ? (document.pointerLockElement ? "Aim the crosshair at the spot and click (or press P)." : "Click the spot in the room (Esc cancels).")
      : "Drag to look, WASD to walk. Add place → click the object, or point at it and press P. Click any row to see where it is.";
    panel.classList.toggle("armed", !!armed);
    document.body.classList.toggle("ed-armed", !!armed);
  }
  function renderList() {
    $(".ed-count").textContent = `${pois.length} place${pois.length === 1 ? "" : "s"}${dirty ? " · unsaved" : ""}`;
    const list = $(".ed-list");
    list.replaceChildren(...pois.map((p) => {
      const li = document.createElement("li");
      li.className = p === selected ? "on" : "";
      const i = document.createElement("i"); i.textContent = p.icon || "•";
      const n = document.createElement("span"); n.textContent = p.name;
      const c = document.createElement("small"); c.textContent = p.category || "";
      li.append(i, n, c);
      li.addEventListener("click", () => { select(p); focus(p); });
      return li;
    }));
  }
  function fillForm() {
    form.hidden = !selected;
    if (!selected) return;
    form.name.value = selected.name;
    form.category.value = selected.category || "";
    form.icon.value = selected.icon || "";
    form.description.value = selected.description || "";
    form.keywords.value = (selected.keywords || []).join(", ");
    form.radius.value = selected.radius ?? 0.45;
    $(".ed-radius").textContent = `${Number(form.radius.value).toFixed(2)} m`;
  }
  function select(p) {
    selected = p;
    renderList(); fillForm();
    guide.select(p);
  }
  function apply({ save = true } = {}) {
    guide.setPois(pois);
    if (selected) guide.select(selected);
    if (save) {
      dirty = true;
      try { localStorage.setItem(storeKey, JSON.stringify({ at: Date.now(), pois })); } catch { /* private mode */ }
    }
    renderList();
  }
  function uniqueId(name, self) {
    const base = slug(name);
    let id = base, n = 2;
    while (pois.some((p) => p !== self && p.id === id)) id = `${base}-${n++}`;
    return id;
  }

  // ---------- Placing: cast the click ray into the splats ----------
  const raycaster = new THREE.Raycaster();
  function hitPoint(ndc) {
    raycaster.setFromCamera(ndc, camera);
    raycaster.near = 0.05; raycaster.far = 60;
    const mesh = getSplatMesh();
    const hits = mesh ? raycaster.intersectObject(mesh, false) : [];
    if (hits.length) return hits[0].point.clone();
    // Nothing solid under the ray (sky through a window, a floater-free gap): 2 m ahead instead.
    return raycaster.ray.origin.clone().addScaledVector(raycaster.ray.direction, 2);
  }
  function place(ndc) {
    const point = hitPoint(ndc);
    const anchor = [round3(point.x), round3(point.y), round3(point.z)];
    beacon(anchor, 2.5);
    if (armed === "move" && selected) {
      selected.anchor = anchor;
      delete selected.photo; // the old photo shows the old spot: run poi_photos.py again
      toast(`Moved ${selected.name}`);
    } else {
      const name = `Place ${pois.length + 1}`;
      const p = { id: uniqueId(name), name, category: "Feature", icon: ICONS.Feature, description: "", keywords: [], anchor, radius: 0.45 };
      pois.push(p);
      selected = p;
      toast("Place added: name it in the panel");
    }
    armed = null; hint();
    apply(); fillForm();
    if (!document.pointerLockElement) form.name.focus();
  }
  let mouse = null; // last pointer position over the room, so P can place under the mouse
  canvas.addEventListener("pointermove", (e) => { mouse = new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2); });
  canvas.addEventListener("pointerleave", () => { mouse = null; });
  let downAt = null;
  canvas.addEventListener("pointerdown", (e) => { downAt = [e.clientX, e.clientY]; }, true);
  canvas.addEventListener("click", (e) => {
    if (!armed) return;
    if (downAt && Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 5) return; // that was a look-drag
    e.stopImmediatePropagation(); e.preventDefault();
    const locked = document.pointerLockElement === canvas;
    place(locked ? new THREE.Vector2(0, 0)
      : new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2));
  }, true);
  window.addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.code === "KeyP" && !e.repeat) {
      e.preventDefault();
      if (!armed) armed = selected && e.shiftKey ? "move" : "add";
      place(document.pointerLockElement || !mouse ? new THREE.Vector2(0, 0) : mouse);
    } else if (e.code === "Escape" && armed) { armed = null; hint(); }
  }, true);

  // ---------- Panel actions ----------
  $(".ed-add").addEventListener("click", () => { armed = "add"; hint(); });
  $(".ed-move").addEventListener("click", () => { if (selected) { armed = "move"; hint(); } });
  $(".ed-go").addEventListener("click", () => { if (selected) guide.jumpTo(selected); });
  $(".ed-del").addEventListener("click", () => {
    if (!selected) return;
    pois = pois.filter((p) => p !== selected);
    toast(`Deleted ${selected.name}`);
    selected = null; fillForm(); apply();
  });
  form.addEventListener("submit", (e) => e.preventDefault());
  form.addEventListener("input", (e) => {
    if (!selected) return;
    const f = e.target.name;
    if (f === "name") {
      selected.name = form.name.value.trim() || "Place";
      selected.id = uniqueId(selected.name, selected);
    } else if (f === "category") {
      selected.category = form.category.value.trim();
      if (ICONS[selected.category] && (!form.icon.value || Object.values(ICONS).includes(form.icon.value))) {
        selected.icon = ICONS[selected.category]; form.icon.value = selected.icon;
      }
    } else if (f === "icon") selected.icon = form.icon.value.trim();
    else if (f === "description") selected.description = form.description.value.trim();
    else if (f === "keywords") selected.keywords = form.keywords.value.split(",").map((k) => k.trim().toLowerCase()).filter(Boolean);
    else if (f === "radius") { selected.radius = Number(form.radius.value); $(".ed-radius").textContent = `${selected.radius.toFixed(2)} m`; }
    apply();
  });
  // Typing in the panel must not walk the camera or trigger viewer shortcuts.
  panel.addEventListener("keydown", (e) => e.stopPropagation());
  panel.addEventListener("keyup", (e) => e.stopPropagation());

  function fileData() {
    return { version: 1, pois: pois.map(({ id, name, category, icon, description, keywords, anchor, radius, label, photo }) =>
      ({ id, name, category, icon, description, keywords, anchor, radius, ...(label ? { label } : {}), ...(photo ? { photo } : {}) })) };
  }
  function poisPath() {
    const m = getManifest();
    return m?.pois || `models/${(m?.file || "venue").replace(/^.*\//, "").replace(/\.[^.]+$/, "")}.pois.json`;
  }
  $(".ed-copy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(JSON.stringify(fileData(), null, 2)); toast("Places JSON copied"); }
    catch { toast("Copy was blocked by the browser"); }
  });
  $(".ed-save").addEventListener("click", async () => {
    const path = poisPath();
    try {
      const res = await fetch("/__save-pois", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path, ...fileData() }) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok || !out.ok) throw new Error(out.error || `HTTP ${res.status}`);
      dirty = false; renderList();
      try { localStorage.removeItem(storeKey); } catch { /* ignore */ }
      toast(`Saved ${pois.length} places to public/${path}`);
    } catch (err) {
      // No dev server (e.g. the live site): hand the file over instead.
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([JSON.stringify(fileData(), null, 2) + "\n"], { type: "application/json" }));
      a.download = path.replace(/^.*\//, "");
      a.click();
      toast(`Downloaded ${a.download}: put it in public/models (${err.message})`);
    }
  });

  // ---------- Detected suggestions (scripts/detect_pois.py) ----------
  let suggestions = [];
  let dismissed = new Set();
  const suggKey = () => `${storeKey}:dismissed`;
  // A suggestion is already covered when a place of the same kind (or any place) sits on that spot.
  const covered = (s) => pois.some((p) => {
    const d = Math.hypot(p.anchor[0] - s.anchor[0], p.anchor[2] - s.anchor[2]);
    return d < 0.5 && (p.label === s.label || p.category === s.category || d < 0.25);
  });
  let focusedSugg = null;
  function dismiss(s) {
    dismissed.add(s.key);
    try { localStorage.setItem(suggKey(), JSON.stringify([...dismissed])); } catch { /* ignore */ }
    renderSuggestions();
  }
  const btn = (cls, text, title, fn) => {
    const b = document.createElement("button"); b.type = "button"; b.className = `text-btn ${cls}`; b.textContent = text; b.title = title;
    b.addEventListener("click", (e) => { e.stopPropagation(); fn(); });
    return b;
  };
  function focusSuggestion(s) {
    focusedSugg = s;
    for (const li of $(".ed-sugg-list").children) li.classList.toggle("on", li.dataset.key === s.key);
    focus(s);
  }
  function renderSuggestions() {
    const open = suggestions.filter((s) => !dismissed.has(s.key) && !covered(s));
    $(".ed-sugg").hidden = !open.length;
    $(".ed-sugg-list").replaceChildren(...open.map((s) => {
      const li = document.createElement("li");
      li.dataset.key = s.key;
      li.className = s === focusedSugg ? "on" : "";
      li.title = "Show where it is";
      // The photo the detector saw: tells at a glance what was found.
      const pic = document.createElement(s.thumb ? "img" : "i");
      if (s.thumb) { pic.src = new URL(s.thumb, location.href).href; pic.alt = ""; pic.loading = "lazy"; } else pic.textContent = s.icon || "◆";
      const text = document.createElement("div");
      const n = document.createElement("span"); n.textContent = `${s.icon || ""} ${s.name}`.trim();
      const v = document.createElement("small"); v.textContent = `seen in ${s.views} frames`;
      text.append(n, v);
      li.append(pic, text,
        btn("", "↗", "Glide there", () => { focusSuggestion(s); guide.jumpTo({ id: `suggestion-${s.key}`, name: s.name, category: s.category, icon: s.icon, anchor: s.anchor, radius: s.radius }); }),
        btn("ok", "✓", "Accept as a place", () => accept([s])),
        btn("", "✕", "Dismiss", () => dismiss(s)));
      li.addEventListener("click", () => focusSuggestion(s));
      return li;
    }));
    $(".ed-sugg").dataset.open = String(open.length);
    // Dashed ghost labels in the room for every open suggestion.
    for (const { node } of ghosts) node.remove();
    ghosts = open.map((s) => {
      const node = document.createElement("button");
      node.type = "button";
      node.className = "ghost-label";
      const i = document.createElement("i"); i.textContent = s.icon || "◆";
      const t = document.createElement("span"); t.textContent = s.name;
      const q = document.createElement("small"); q.textContent = "suggested";
      node.append(i, t, q);
      node.addEventListener("click", (e) => {
        e.stopPropagation();
        focusSuggestion(s);
        $(`.ed-sugg-list li[data-key="${CSS.escape(s.key)}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      });
      ghostLayer.append(node);
      return { s, node };
    });
    return open;
  }
  function accept(list) {
    for (const s of list) {
      const p = { id: uniqueId(s.name), name: s.name, category: s.category, icon: s.icon, description: "",
        keywords: [...(s.keywords || [])], anchor: [...s.anchor], radius: s.radius ?? 0.45, label: s.label, ...(s.thumb ? { photo: s.thumb } : {}) };
      pois.push(p);
      selected = p;
    }
    apply(); fillForm(); renderSuggestions();
    if (list.length === 1) focus(selected);
    toast(list.length === 1 ? `Added ${list[0].name}` : `Added ${list.length} detected places`);
  }
  $(".ed-all").addEventListener("click", () => accept(renderSuggestions()));
  async function loadSuggestions() {
    suggestions = [];
    const path = poisPath().replace(/\.pois\.json$/, ".poi-suggestions.json");
    try {
      const res = await fetch(new URL(path, location.href), { cache: "no-cache" });
      if (res.ok && !(res.headers.get("content-type") || "").includes("text/html")) {
        suggestions = ((await res.json()).suggestions || []).map((s, k) => ({ ...s, key: `${s.label}@${s.anchor.map((v) => v.toFixed(2)).join(",")}` || String(k) }));
      }
    } catch { /* no suggestions for this space */ }
    try { dismissed = new Set(JSON.parse(localStorage.getItem(suggKey()) || "[]")); } catch { dismissed = new Set(); }
    renderSuggestions();
  }

  // ---------- Room switches ----------
  function attach(scene) {
    if (marker.parent !== scene) scene.add(marker);
    storeKey = `stardust-places:${poisPath()}`;
    pois = guide.pois.map((p) => ({ keywords: [], radius: 0.45, ...p, anchor: [...p.anchor] }));
    let draft = null;
    try { draft = JSON.parse(localStorage.getItem(storeKey) || "null"); } catch { /* ignore */ }
    if (draft?.pois?.length && confirm(`Restore ${draft.pois.length} unsaved places from ${new Date(draft.at).toLocaleString()}?`)) {
      pois = draft.pois; dirty = true;
      guide.setPois(pois);
    } else dirty = false;
    selected = null; armed = null;
    hint(); renderList(); fillForm();
    loadSuggestions();
  }
  window.addEventListener("beforeunload", (e) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });
  return { attach };
}
