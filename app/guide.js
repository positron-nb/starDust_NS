// Round 2 guide layer: Points of Interest, search, obstacle-aware routes and guided walking.
// Uses the floor grid from scripts/build_navgrid.py (app/nav.js) and a POI file listed in the
// scene manifest. Everything here is optional: a model without nav/pois simply has no guide.
import {
  constrainToGrid, decodeNavGrid, nearestWalkable, nextInstruction, pathLength, routeDirections, planRoute, pointAlong, searchPois, walkableAt,
} from "./nav.js";

const BODY_RADIUS = 0.06;        // world units; clearance a walking visitor needs
const ROUTE_RADII = [BODY_RADIUS, BODY_RADIUS / 2, 0]; // relaxed only when the full clearance cannot arrive
const REPLAN_SECONDS = 0.3;      // route is recomputed from the current position this often
const ARRIVE_DISTANCE = 0.14;
const PICK_MARGIN = (4 * Math.PI) / 180; // extra aiming tolerance around a POI zone
const TURN_SECONDS = 0.6;        // eased camera turn towards a chosen place
const AUTO_WALK_FACTOR = 0.55;   // guided walking pace, as a fraction of the manifest walk speed
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const glideSeconds = (length) => Math.min(2, Math.max(0.8, 0.6 + length * 0.5));

export function createGuide({ THREE, scene, camera, canvas, state, toast, applyLook, eyeY, isRoaming }) {
  const $ = (id) => document.getElementById(id);
  const el = {
    layer: $("poi-layer"), search: $("search"), input: $("search-input"), results: $("search-results"),
    card: $("poi-card"), cardIcon: $("poi-icon"), cardName: $("poi-name"), cardCat: $("poi-category"),
    cardDesc: $("poi-description"), cardPhoto: $("poi-photo"), cardRoute: $("poi-route"), btnGuide: $("poi-guide"), btnJump: $("poi-jump"),
    btnClose: $("poi-close"), banner: $("nav-banner"), bannerText: $("nav-text"), bannerMeta: $("nav-meta"),
    btnAuto: $("nav-auto"), btnSteps: $("nav-steps-btn"), steps: $("nav-steps"), btnStop: $("nav-stop"), aim: $("aim-label"),
    mapFloor: $("map-floor"), mapPath: $("map-path"), mapPois: $("map-pois"), mapGoal: $("map-goal"),
  };

  const guide = {
    grid: null,
    pois: [],
    selected: null,   // POI shown in the card
    target: null,     // POI being navigated to
    route: null,      // latest planRoute result
    auto: null,       // { points, length, travelled, glide? } while the camera follows the route by itself
    pendingPoi: null, // ?poi=<id> deep link, applied on first entry
    visible: false,
  };
  let labels = [];          // { poi, node }
  let replanTimer = 0;
  let activeResult = 0;
  let shownResults = [];
  let mapProject = null;
  let dragStart = null;
  let turn = null;          // eased look transition: { yaw0, dyaw, pitch0, dpitch, t }
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  // ---------- 3D route ribbon and destination marker ----------
  // Same highlight colour as the interface (--hl in style.css), so the route reads as "go here".
  const highlight = getComputedStyle(document.documentElement).getPropertyValue("--hl").trim() || "#ffc24d";
  const gemColour = new THREE.Color(highlight).lerp(new THREE.Color("#ffffff"), 0.45);
  const routeMaterial = new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(highlight) } },
    vertexShader: "attribute vec2 route; varying vec2 vRoute; void main(){ vRoute = route; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `uniform float uTime; uniform vec3 uColor; varying vec2 vRoute;
      void main(){
        float across = abs(vRoute.y);
        float chevron = fract((vRoute.x - across * 0.05) / 0.16 - uTime * 1.6);   // arrows flow towards the goal
        float arrow = smoothstep(0.0, 0.08, chevron) * (1.0 - smoothstep(0.45, 0.6, chevron));
        float edge = 1.0 - smoothstep(0.75, 1.0, across);
        gl_FragColor = vec4(uColor, edge * (0.28 + 0.6 * arrow));
      }`,
  });
  const routeMesh = new THREE.Mesh(new THREE.BufferGeometry(), routeMaterial);
  routeMesh.renderOrder = 900; routeMesh.frustumCulled = false; routeMesh.visible = false;
  const goalRing = new THREE.Mesh(
    new THREE.RingGeometry(0.07, 0.1, 40),
    new THREE.MeshBasicMaterial({ color: highlight, transparent: true, opacity: 0.9, depthTest: false, side: THREE.DoubleSide }),
  );
  goalRing.rotation.x = -Math.PI / 2; goalRing.renderOrder = 901; goalRing.visible = false;
  const goalGem = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.045),
    new THREE.MeshBasicMaterial({ color: gemColour, transparent: true, opacity: 0.95, depthTest: false }),
  );
  goalGem.renderOrder = 902; goalGem.visible = false;
  // Light beam from the floor goal up to the gem, so the destination is visible across the room.
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.008, 0.008, 1, 8, 1, true),
    new THREE.MeshBasicMaterial({ color: highlight, transparent: true, opacity: 0.55, depthTest: false }),
  );
  beam.renderOrder = 900; beam.visible = false;
  goalGem.userData.beam = beam;
  scene.add(routeMesh, goalRing, goalGem, beam);
  const BEACON_HEIGHT = 1.05; // world units above the floor
  const setBeaconVisible = (on) => { goalRing.visible = goalGem.visible = beam.visible = on; };

  function buildRibbon(points) {
    const y = state.manifest.floorY + 0.015, half = 0.06;
    const pos = [], rt = [], idx = [];
    let along = 0;
    for (let i = 0; i < points.length; i++) {
      const prev = points[Math.max(0, i - 1)], next = points[Math.min(points.length - 1, i + 1)];
      let dx = next[0] - prev[0], dz = next[1] - prev[1];
      const len = Math.hypot(dx, dz) || 1; dx /= len; dz /= len;
      if (i > 0) along += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
      pos.push(points[i][0] - dz * half, y, points[i][1] + dx * half, points[i][0] + dz * half, y, points[i][1] - dx * half);
      rt.push(along, -1, along, 1);
      if (i > 0) { const b = 2 * i; idx.push(b - 2, b - 1, b, b - 1, b + 1, b); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("route", new THREE.Float32BufferAttribute(rt, 2));
    geo.setIndex(idx);
    routeMesh.geometry.dispose();
    routeMesh.geometry = geo;
  }

  // ---------- Loading ----------
  let loadToken = 0; // a newer load (another room picked meanwhile) wins over an older one
  async function load(manifest, baseUrl) {
    const token = ++loadToken;
    clear();
    if (!manifest.nav && !manifest.pois) return;
    const get = async (path) => {
      const res = await fetch(new URL(path, baseUrl), { cache: "no-cache" });
      if (!res.ok || (res.headers.get("content-type") || "").includes("text/html")) throw new Error(`${path}: HTTP ${res.status}`);
      return res.json();
    };
    let grid = null, pois = [];
    try {
      if (manifest.nav) grid = decodeNavGrid(await get(manifest.nav));
    } catch (err) { console.warn("[stardust] navigation grid unavailable:", err.message); }
    try {
      if (manifest.pois) pois = (await get(manifest.pois)).pois.filter((p) => p.id && p.name && Array.isArray(p.anchor) && p.anchor.length === 3);
    } catch (err) { console.warn("[stardust] points of interest unavailable:", err.message); }
    if (token !== loadToken) return;
    guide.grid = grid; guide.pois = pois;
    buildLabels();
    renderResults("");
    document.body.classList.toggle("has-guide", guide.pois.length > 0);
    document.body.classList.toggle("has-nav", !!guide.grid);
    console.info(`[stardust] guide: ${guide.pois.length} POIs, nav grid ${guide.grid ? `${guide.grid.cols}x${guide.grid.rows}` : "none"}`);
  }

  function clear() {
    stopNavigation(false);
    select(null);
    guide.grid = null; guide.pois = [];
    for (const { node } of labels) node.remove();
    labels = [];
    document.body.classList.remove("has-guide", "has-nav");
  }

  function buildLabels() {
    for (const poi of guide.pois) {
      const node = document.createElement("button");
      node.type = "button";
      node.className = "poi-label";
      node.innerHTML = '<i aria-hidden="true"></i><span></span>';
      node.querySelector("i").textContent = poi.icon || "•";
      node.querySelector("span").textContent = poi.name;
      node.setAttribute("aria-label", `${poi.name}: show details`);
      node.addEventListener("click", (e) => { e.stopPropagation(); select(poi); });
      el.layer.append(node);
      labels.push({ poi, node });
    }
  }

  // ---------- Selection, routes ----------
  const here = () => [camera.position.x, camera.position.z];
  const routeTo = (poi, from = here()) => (guide.grid ? planRoute(guide.grid, from, [poi.anchor[0], poi.anchor[2]], { radii: ROUTE_RADII }) : null);
  const fmtDist = (d) => `${d < 10 ? d.toFixed(1) : Math.round(d)} m`;
  const fmtTime = (d) => (d < 0.35 ? "right here" : `≈ ${Math.max(1, Math.round(d / state.manifest.walkSpeed))} s walk`);

  function select(poi) {
    guide.selected = poi;
    el.card.hidden = !poi;
    for (const { poi: p, node } of labels) node.classList.toggle("selected", p === poi);
    if (!poi) return;
    el.cardIcon.textContent = poi.icon || "•";
    el.cardName.textContent = poi.name;
    el.cardCat.textContent = poi.category || "Point of interest";
    el.cardDesc.textContent = poi.description || "";
    // A real photo from the capture, so a visitor recognises the place before walking there.
    el.cardPhoto.hidden = !poi.photo;
    if (poi.photo) { el.cardPhoto.src = new URL(poi.photo, location.href).href; el.cardPhoto.alt = `Photo of ${poi.name}`; }
    else el.cardPhoto.removeAttribute("src");
    const route = routeTo(poi);
    el.cardRoute.textContent = route ? `${fmtDist(route.length)} · ${fmtTime(route.length)}${route.reached ? "" : " · nearest reachable spot"}` : "No floor map for this model";
    el.btnGuide.disabled = !route;
    el.btnJump.disabled = !route;
    el.btnGuide.textContent = guide.target === poi ? "Guiding…" : "Guide me there";
    drawMap();
  }

  function navigateTo(poi, announce = true) {
    if (!guide.grid) return toast("This model has no floor map for navigation");
    guide.target = poi;
    setAuto(null);
    replanTimer = 0;
    replan();
    select(poi);
    el.banner.hidden = false;
    document.body.classList.add("navigating");
    if (announce) toast(`Route to ${poi.name}: follow the floor arrows`);
  }

  function replan() {
    if (!guide.target) return;
    guide.route = routeTo(guide.target);
    if (!guide.route) return stopNavigation(false);
    const { points, length, snappedGoal } = guide.route;
    buildRibbon(points.length > 1 ? points : [points[0], points[0]]);
    routeMesh.visible = guide.visible;
    const floor = state.manifest.floorY;
    goalRing.position.set(snappedGoal[0], floor + 0.02, snappedGoal[1]);
    goalGem.position.set(snappedGoal[0], floor + BEACON_HEIGHT, snappedGoal[1]);
    beam.position.set(snappedGoal[0], floor + BEACON_HEIGHT / 2, snappedGoal[1]);
    beam.scale.y = BEACON_HEIGHT;
    setBeaconVisible(guide.visible);
    el.bannerText.textContent = guide.target.name;
    el.bannerMeta.textContent = `${fmtDist(length)} · ${fmtTime(length)} · ${nextInstruction(points, "", guide.pois)}`;
    renderSteps(points);
    drawMap();
  }

  // Google-Maps-style list of every step from where you stand; the first row is the next move.
  const TURN_ICON = { start: "↑", "slight-left": "↖", left: "←", "sharp-left": "↙", "slight-right": "↗", right: "→", "sharp-right": "↘", arrive: "◎" };
  let stepsKey = "";
  function renderSteps(points) {
    el.steps.hidden = !stepsOpen || !guide.target;
    if (el.steps.hidden) return;
    const dirs = routeDirections(points, { pois: guide.pois, goal: guide.target });
    const key = dirs.map((d) => `${d.text}|${d.at.toFixed(1)}`).join(";");
    if (key === stepsKey) return; // replanned every 0.3 s: only touch the page when something changed
    stepsKey = key;
    el.steps.replaceChildren(...dirs.map((d, i) => {
      const li = document.createElement("li");
      li.className = i === 0 ? "now" : "";
      const icon = document.createElement("i"); icon.textContent = TURN_ICON[d.turn] || "•";
      const body = document.createElement("div");
      const t = document.createElement("b"); t.textContent = d.text;
      const sub = document.createElement("span");
      sub.textContent = i === 0 ? (d.detail || "") : `in ${fmtDist(d.at)}${d.detail ? ` · ${d.detail}` : ""}`;
      body.append(t, sub);
      li.append(icon, body);
      return li;
    }));
  }
  let stepsOpen = false;
  function toggleSteps(open = !stepsOpen) {
    stepsOpen = open;
    el.btnSteps.setAttribute("aria-pressed", String(open));
    stepsKey = "";
    if (guide.route) renderSteps(guide.route.points);
    else el.steps.hidden = true;
  }

  function stopNavigation(announce = true) {
    const had = guide.target;
    guide.target = null; guide.route = null;
    setAuto(null);
    routeMesh.visible = false;
    setBeaconVisible(false);
    el.banner.hidden = true;
    el.steps.hidden = true;
    document.body.classList.remove("navigating");
    if (guide.selected) el.btnGuide.textContent = "Guide me there";
    drawMap();
    if (had && announce) toast("Navigation ended");
  }

  function arrive() {
    const poi = guide.target;
    facePoi(poi);
    stopNavigation(false);
    toast(`You have arrived: ${poi.name}`);
  }

  /** Turn the view towards a place: an eased transition, or instant with reduced motion. */
  function facePoi(poi, smooth = !reducedMotion.matches) {
    const dx = poi.anchor[0] - camera.position.x, dz = poi.anchor[2] - camera.position.z;
    if (Math.hypot(dx, dz) < 1e-3) return;
    const yaw = Math.atan2(-dx, -dz);
    // Look towards the object but keep the horizon in view, even when standing right next to it.
    const pitch = Math.max(-0.4, Math.min(0.3, Math.atan2(poi.anchor[1] - camera.position.y, Math.max(0.8, Math.hypot(dx, dz)))));
    if (!smooth) { turn = null; state.yaw = yaw; state.pitch = pitch; applyLook(); return; }
    const dyaw = Math.atan2(Math.sin(yaw - state.yaw), Math.cos(yaw - state.yaw)); // shortest way round
    turn = { yaw0: state.yaw, dyaw, pitch0: state.pitch, dpitch: pitch - state.pitch, t: 0 };
  }

  /** Move to a place along its floor route: a short eased glide (or a cut with reduced motion). */
  function jumpTo(poi) {
    const route = routeTo(poi);
    if (!route) return;
    if (reducedMotion.matches || route.length < 0.05) {
      stopNavigation(false);
      state.velocity.set(0, 0, 0);
      camera.position.set(route.snappedGoal[0], eyeY(), route.snappedGoal[1]);
      facePoi(poi, false);
      select(poi);
      toast(`Moved to ${poi.name}`);
      return;
    }
    navigateTo(poi, false);
    turn = null;
    setAuto({ glide: { t: 0, seconds: glideSeconds(guide.route.length) } });
    toast(`Gliding to ${poi.name}`);
  }

  /** Start (options object) or stop (null) following the current route automatically. */
  function setAuto(options) {
    guide.auto = options && guide.route
      ? { travelled: 0, points: guide.route.points.map((p) => p.slice()), length: guide.route.length, ...options }
      : null;
    if (guide.auto) { turn = null; state.velocity.set(0, 0, 0); }
    el.btnAuto.setAttribute("aria-pressed", String(!!guide.auto));
    el.btnAuto.textContent = guide.auto ? "Ⅱ Take over" : "▶ Walk me there";
  }

  function toggleAuto() {
    if (!guide.target || !guide.route) return;
    setAuto(guide.auto ? null : {});
    replanTimer = 0;
  }

  // ---------- Per-frame update ----------
  const projected = new THREE.Vector3();
  function update(dt, now) {
    if (!guide.visible) return;
    routeMaterial.uniforms.uTime.value = now / 1000;
    if (goalGem.visible) {
      goalGem.rotation.y += dt * 1.8;
      goalGem.position.y = state.manifest.floorY + BEACON_HEIGHT + Math.sin(now / 350) * 0.02;
      goalRing.scale.setScalar(1 + 0.12 * Math.sin(now / 260));
    }
    if (turn) {
      turn.t = Math.min(1, turn.t + dt / TURN_SECONDS);
      const k = easeInOut(turn.t);
      state.yaw = turn.yaw0 + turn.dyaw * k;
      state.pitch = turn.pitch0 + turn.dpitch * k;
      applyLook();
      if (turn.t >= 1) turn = null;
    }
    if (guide.target && guide.route) {
      const auto = guide.auto;
      if (auto) {
        // Follow the planned polyline exactly (nothing else moves, so no replanning is needed).
        if (auto.glide) {
          auto.glide.t = Math.min(1, auto.glide.t + dt / auto.glide.seconds);
          auto.travelled = auto.length * easeInOut(auto.glide.t);
        } else {
          auto.travelled = Math.min(auto.length, auto.travelled + state.manifest.walkSpeed * AUTO_WALK_FACTOR * dt);
        }
        const { point, yaw } = pointAlong(auto.points, auto.travelled);
        camera.position.set(point[0], eyeY(), point[1]);
        const dy = Math.atan2(Math.sin(yaw - state.yaw), Math.cos(yaw - state.yaw));
        state.yaw += dy * Math.min(1, dt * (auto.glide ? 6 : 4));
        state.pitch += (-0.18 - state.pitch) * Math.min(1, dt * 3);
        applyLook();
        if (auto.travelled >= auto.length - 1e-6) arrive();
      } else {
        const goal = guide.route.snappedGoal;
        if (Math.hypot(camera.position.x - goal[0], camera.position.z - goal[1]) < ARRIVE_DISTANCE) arrive();
        else if ((replanTimer += dt) >= REPLAN_SECONDS) { replanTimer = 0; replan(); }
      }
    }
    updateLabels();
    updateAim();
  }

  function updateLabels() {
    const w = window.innerWidth, h = window.innerHeight;
    for (const { poi, node } of labels) {
      projected.fromArray(poi.anchor).project(camera);
      const onScreen = projected.z > -1 && projected.z < 1 && Math.abs(projected.x) < 1.1 && Math.abs(projected.y) < 1.1;
      node.hidden = !onScreen;
      if (!onScreen) continue;
      const dist = Math.hypot(poi.anchor[0] - camera.position.x, poi.anchor[1] - camera.position.y, poi.anchor[2] - camera.position.z);
      node.style.transform = `translate(-50%, -100%) translate(${((projected.x + 1) / 2) * w}px, ${((1 - projected.y) / 2) * h}px)`;
      node.style.zIndex = String(1000 - Math.round(dist * 100));
      node.classList.toggle("near", dist < 0.9);
    }
  }

  // POI whose zone the ray through normalised device point (nx, ny) passes closest to.
  const ray = new THREE.Vector3(), toPoi = new THREE.Vector3();
  function pick(nx, ny) {
    ray.set(nx, ny, 0.5).unproject(camera).sub(camera.position).normalize();
    let best = null, bestAngle = Infinity;
    for (const poi of guide.pois) {
      toPoi.fromArray(poi.anchor).sub(camera.position);
      const dist = toPoi.length();
      if (dist < 1e-3) continue;
      const angle = Math.acos(Math.max(-1, Math.min(1, toPoi.dot(ray) / dist)));
      const zone = Math.atan((poi.radius || 0.4) * 0.6 / dist) + PICK_MARGIN;
      if (angle < zone && angle < bestAngle) { best = poi; bestAngle = angle; }
    }
    return best;
  }

  function updateAim() {
    const locked = document.pointerLockElement === canvas;
    const poi = locked ? pick(0, 0) : null;
    el.aim.hidden = !poi;
    if (poi) el.aim.textContent = `${poi.name} · click for details`;
  }

  // ---------- Search ----------
  function renderResults(query) {
    shownResults = searchPois(guide.pois, query);
    activeResult = 0;
    el.results.replaceChildren();
    if (!shownResults.length) {
      const empty = document.createElement("li");
      empty.className = "search-empty";
      empty.textContent = guide.pois.length ? `Nothing in this room matches “${query.trim()}”` : "This model has no labelled places yet";
      el.results.append(empty);
      return;
    }
    shownResults.forEach((poi, index) => {
      const li = document.createElement("li");
      li.setAttribute("role", "option");
      li.dataset.index = index;
      li.innerHTML = '<i aria-hidden="true"></i><span class="r-name"></span><span class="r-meta"></span>';
      li.querySelector("i").textContent = poi.icon || "•";
      if (poi.photo) {
        const img = document.createElement("img");
        img.src = new URL(poi.photo, location.href).href; img.alt = ""; img.loading = "lazy";
        li.querySelector("i").replaceWith(img);
      }
      li.querySelector(".r-name").textContent = poi.name;
      const route = routeTo(poi);
      li.querySelector(".r-meta").textContent = `${poi.category || ""}${route ? ` · ${fmtDist(route.length)}` : ""}`;
      li.addEventListener("mousedown", (e) => { e.preventDefault(); choose(index); });
      el.results.append(li);
    });
    highlightResult();
  }
  function highlightResult() {
    [...el.results.children].forEach((li, i) => li.setAttribute("aria-selected", String(i === activeResult)));
  }
  function choose(index) {
    const poi = shownResults[index];
    if (!poi) return;
    closeSearch();
    navigateTo(poi);
    facePoi(poi); // transition: turn towards the place while its route appears
  }
  function openSearch() {
    if (!guide.pois.length) return;
    el.search.classList.add("open");
    renderResults(el.input.value);
    el.input.focus({ preventScroll: true });
    el.input.select();
  }
  function closeSearch() {
    el.search.classList.remove("open");
    el.input.blur();
    canvas.focus({ preventScroll: true });
  }
  el.input.addEventListener("focus", () => { el.search.classList.add("open"); renderResults(el.input.value); });
  el.input.addEventListener("blur", () => setTimeout(() => el.search.classList.remove("open"), 120));
  el.input.addEventListener("input", () => renderResults(el.input.value));
  el.input.addEventListener("keydown", (e) => {
    e.stopPropagation(); // typing must not move the camera
    if (e.key === "ArrowDown") { e.preventDefault(); activeResult = Math.min(shownResults.length - 1, activeResult + 1); highlightResult(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); activeResult = Math.max(0, activeResult - 1); highlightResult(); }
    else if (e.key === "Enter") { e.preventDefault(); choose(activeResult); }
    else if (e.key === "Escape") { e.preventDefault(); closeSearch(); }
  });
  el.input.addEventListener("keyup", (e) => e.stopPropagation());

  // ---------- Buttons, keys, clicks ----------
  el.btnGuide.addEventListener("click", () => guide.selected && navigateTo(guide.selected));
  el.btnJump.addEventListener("click", () => guide.selected && jumpTo(guide.selected));
  el.btnClose.addEventListener("click", () => select(null));
  el.btnStop.addEventListener("click", () => stopNavigation());
  el.btnAuto.addEventListener("click", toggleAuto);
  el.btnSteps.addEventListener("click", () => toggleSteps());

  window.addEventListener("keydown", (e) => {
    if (!guide.visible || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
    if (e.code === "Slash" || e.code === "KeyK") { e.preventDefault(); openSearch(); }
    else if (e.code === "KeyG" && guide.selected) navigateTo(guide.selected);
    else if (e.code === "KeyJ" && guide.selected) jumpTo(guide.selected);
    else if (e.code === "KeyT" && guide.target) toggleAuto();
    else if (e.code === "KeyX" && guide.target) stopNavigation();
    else if (guide.auto && ["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) toggleAuto(); // manual input takes over
  });

  // Looking around yourself cancels an eased turn instead of fighting it.
  window.addEventListener("mousemove", (e) => {
    if (turn && (document.pointerLockElement === canvas || e.buttons) && Math.abs(e.movementX) + Math.abs(e.movementY) > 2) turn = null;
  });
  canvas.addEventListener("pointerdown", (e) => { dragStart = [e.clientX, e.clientY]; });
  canvas.addEventListener("click", (e) => {
    if (!guide.visible || !guide.pois.length) return;
    let poi;
    if (document.pointerLockElement === canvas) poi = pick(0, 0);
    else {
      if (dragStart && Math.hypot(e.clientX - dragStart[0], e.clientY - dragStart[1]) > 5) return; // that was a look-drag
      poi = pick((e.clientX / window.innerWidth) * 2 - 1, 1 - (e.clientY / window.innerHeight) * 2);
    }
    if (poi) select(poi);
  });

  // ---------- Map ----------
  function mapExtent() {
    const g = guide.grid;
    if (!g) return null;
    let c0 = g.cols, c1 = -1, r0 = g.rows, r1 = -1;
    for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) if (g.walk[r * g.cols + c]) { c0 = Math.min(c0, c); c1 = Math.max(c1, c); r0 = Math.min(r0, r); r1 = Math.max(r1, r); }
    if (c1 < 0) return null;
    const xs = [g.ox + c0 * g.cell, g.ox + (c1 + 1) * g.cell], zs = [g.oz + r0 * g.cell, g.oz + (r1 + 1) * g.cell];
    for (const p of guide.pois) { xs.push(p.anchor[0]); zs.push(p.anchor[2]); }
    return { min: [Math.min(...xs), Math.min(...zs)], max: [Math.max(...xs), Math.max(...zs)] };
  }
  function setMapProjection(project, scale) {
    mapProject = project;
    const g = guide.grid;
    el.mapFloor.replaceChildren();
    if (!g || !project) return drawMap();
    const NS = "http://www.w3.org/2000/svg";
    for (let r = 0; r < g.rows; r++) {       // one rect per horizontal run of walkable cells
      let c = 0;
      while (c < g.cols) {
        if (!g.walk[r * g.cols + c]) { c++; continue; }
        let end = c;
        while (end + 1 < g.cols && g.walk[r * g.cols + end + 1]) end++;
        const [x, y] = project(g.ox + c * g.cell, g.oz + r * g.cell);
        const rect = document.createElementNS(NS, "rect");
        rect.setAttribute("x", x.toFixed(2)); rect.setAttribute("y", y.toFixed(2));
        rect.setAttribute("width", ((end - c + 1) * g.cell * scale + 0.3).toFixed(2));
        rect.setAttribute("height", (g.cell * scale + 0.3).toFixed(2));
        el.mapFloor.append(rect);
        c = end + 1;
      }
    }
    drawMap();
  }
  function drawMap() {
    if (!mapProject) return;
    const NS = "http://www.w3.org/2000/svg";
    el.mapPois.replaceChildren();
    for (const poi of guide.pois) {
      const [x, y] = mapProject(poi.anchor[0], poi.anchor[2]);
      const dot = document.createElementNS(NS, "circle");
      dot.setAttribute("cx", x.toFixed(1)); dot.setAttribute("cy", y.toFixed(1));
      dot.setAttribute("r", poi === guide.target || poi === guide.selected ? 3.6 : 2.4);
      if (poi === guide.target) dot.setAttribute("class", "target");
      else if (poi === guide.selected) dot.setAttribute("class", "selected");
      const title = document.createElementNS(NS, "title");
      title.textContent = poi.name;
      dot.append(title);
      dot.addEventListener("click", () => select(poi));
      el.mapPois.append(dot);
    }
    const pts = guide.route?.points;
    el.mapPath.setAttribute("points", pts ? pts.map(([x, z]) => mapProject(x, z).map((v) => v.toFixed(1)).join(",")).join(" ") : "");
    el.mapGoal.setAttribute("visibility", pts ? "visible" : "hidden");
    if (pts) { const [x, y] = mapProject(...guide.route.snappedGoal); el.mapGoal.setAttribute("cx", x); el.mapGoal.setAttribute("cy", y); }
  }

  // ---------- API used by main.js ----------
  guide.load = load;
  guide.clear = clear;
  guide.update = update;
  guide.select = select;
  guide.navigateTo = navigateTo;
  guide.stopNavigation = stopNavigation;
  guide.mapExtent = mapExtent;
  guide.setMapProjection = setMapProjection;
  guide.byId = (id) => guide.pois.find((p) => p.id === id) || null;
  guide.jumpTo = jumpTo;
  guide.face = (poi) => facePoi(poi);
  guide.labelFor = (poi) => labels.find((l) => l.poi === poi)?.node || null;
  /** Replace the places (used by the in-browser place editor); labels, search and map follow. */
  guide.setPois = (pois) => {
    const keep = (p) => p && pois.find((q) => q.id === p.id);
    if (guide.target && !keep(guide.target)) stopNavigation(false);
    const selected = keep(guide.selected) || null;
    for (const { node } of labels) node.remove();
    labels = [];
    guide.pois = pois;
    buildLabels();
    renderResults(el.input.value);
    document.body.classList.toggle("has-guide", pois.length > 0);
    select(selected);
    if (guide.target) { guide.target = keep(guide.target); replan(); }
    drawMap();
  };
  guide.setVisible = (visible) => {
    guide.visible = visible;
    el.layer.hidden = !visible;
    if (!visible) { el.aim.hidden = true; }
    routeMesh.visible = visible && !!guide.route;
    setBeaconVisible(visible && !!guide.route);
  };
  /** Collision against furniture and walls; null when the model has no floor grid. */
  guide.constrain = (from, to) => (guide.grid ? constrainToGrid(guide.grid, from, to, BODY_RADIUS) : null);
  /** Nearest standable point, or the input when there is no grid. */
  guide.snap = (p) => (guide.grid ? nearestWalkable(guide.grid, p[0], p[1], BODY_RADIUS) || p : p);
  guide.isStandable = (p) => !guide.grid || walkableAt(guide.grid, p[0], p[1], BODY_RADIUS);
  guide.isAutoWalking = () => !!guide.auto;
  guide.isRoaming = isRoaming;
  return guide;
}
