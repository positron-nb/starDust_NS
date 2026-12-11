// AR directions on a phone (WebXR immersive-ar: Android Chrome with ARCore).
//
// The visitor stands where the 3D view stands and points the phone the way it looks, then starts
// AR: that single matched pose aligns the phone's AR space with the model (app/ar-math.js). In
// the camera view they see glowing arrows on the real floor along the planned route, the
// destination beacon, and every labelled place floating on its real object (a check that the
// alignment is right; ⟲ ⟳ turn it by 3° if it is a little off). The route is replanned from
// where the phone is twice a second, with the next turn spelled out.
//
// ?arsim on a desktop runs the same scene over the splat view, with a deliberately turned and
// shifted AR space, so the alignment can be checked without a phone.
import { nextInstruction, pathLength, planRoute, pointAlong } from "./nav.js";
import { alignFromPoses, arToModel, modelToAr, modelToAr3, rotateAlignment } from "./ar-math.js";

const RADII = [0.06, 0.03, 0];
const ARROW_GAP = 0.45;   // metres between floor arrows
const ARROW_RANGE = 14;   // metres of route drawn ahead
const ARRIVED = 0.6;      // metres from the goal that count as arrived
const GOLD = 0xffc24b;

export async function arSupported() {
  try { return !!(navigator.xr && (await navigator.xr.isSessionSupported("immersive-ar"))); } catch { return false; }
}

/** Text label as a camera-facing sprite of a fixed size on screen (`width` = share of the screen height). */
function labelSprite(THREE, text, { width = 0.26, gold = false } = {}) {
  const canvas = document.createElement("canvas");
  canvas.width = 640; canvas.height = 150;
  const g = canvas.getContext("2d");
  g.font = "600 56px Inter, system-ui, sans-serif";
  const w = Math.min(620, g.measureText(text).width + 70);
  const x = (640 - w) / 2;
  g.fillStyle = gold ? "rgba(255,194,75,0.95)" : "rgba(12,13,18,0.78)";
  g.beginPath(); g.roundRect(x, 20, w, 110, 55); g.fill();
  g.lineWidth = 4; g.strokeStyle = gold ? "rgba(255,255,255,0.9)" : "rgba(255,194,75,0.9)"; g.stroke();
  g.fillStyle = gold ? "#14110a" : "#f4f1ea";
  g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText(text, 320, 77, 600);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, sizeAttenuation: false }));
  sprite.scale.set(width, (width * 150) / 640, 1);
  sprite.renderOrder = 10;
  return sprite;
}

function chevronGeometry(THREE) {
  const s = new THREE.Shape();
  s.moveTo(0, 0.13); s.lineTo(0.16, -0.03); s.lineTo(0.09, -0.03); s.lineTo(0, 0.06);
  s.lineTo(-0.09, -0.03); s.lineTo(-0.16, -0.03); s.closePath();
  const geo = new THREE.ShapeGeometry(s);
  geo.rotateX(-Math.PI / 2); // lie flat, pointing along -z (yaw 0)
  return geo;
}

function overlay(goalName) {
  const ui = document.createElement("div");
  ui.className = "ar-ui";
  ui.innerHTML = `
    <div class="ar-card glass">
      <span class="eyebrow">AR DIRECTIONS · STARDUST</span>
      <b class="ar-goal"></b>
      <span class="ar-next">Aligning…</span>
      <span class="ar-dist mono"></span>
    </div>
    <p class="ar-hint">Labels should sit on the real objects. If they are off, turn with ⟲ ⟳.</p>
    <div class="ar-bar">
      <button type="button" class="btn ghost ar-left" aria-label="Turn the overlay left">⟲</button>
      <button type="button" class="btn primary ar-exit">Exit AR</button>
      <button type="button" class="btn ghost ar-right" aria-label="Turn the overlay right">⟳</button>
    </div>`;
  ui.querySelector(".ar-goal").textContent = goalName;
  document.body.append(ui);
  return ui;
}

/**
 * Start AR directions to `goal` (a place). Must be called from a click (WebXR needs the gesture).
 * Returns a function that ends the session.
 */
export async function startAR({ THREE, camera, state, guide, goal, toast, onStart, onEnd, simulate = false }) {
  const ui = overlay(goal.name);
  let session = null;
  if (!simulate) {
    try {
      session = await navigator.xr.requestSession("immersive-ar", {
        requiredFeatures: ["local-floor"], optionalFeatures: ["dom-overlay"], domOverlay: { root: ui },
      });
    } catch (err) {
      ui.remove();
      toast(`AR could not start: ${err.message || err}`);
      return () => {};
    }
  }
  document.body.classList.add("ar-on");
  onStart?.();

  const m = state.manifest;
  const canvas = document.createElement("canvas");
  canvas.className = "ar-canvas";
  document.body.append(canvas);
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight, false);
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  const arCamera = new THREE.PerspectiveCamera(camera.fov, innerWidth / innerHeight, 0.05, 60);

  // Route arrows (reused), goal beacon, place labels.
  const arrowGeo = chevronGeometry(THREE);
  const arrows = [];
  for (let i = 0; i < Math.ceil(ARROW_RANGE / ARROW_GAP); i++) {
    const a = new THREE.Mesh(arrowGeo, new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, depthWrite: false }));
    a.visible = false; a.renderOrder = 5;
    scene.add(a); arrows.push(a);
  }
  const beacon = new THREE.Group();
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.4, 16, 1, true),
    new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: 0.45, depthWrite: false }));
  beam.position.y = 1.2;
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.36, 48),
    new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.01;
  beacon.add(beam, ring);
  scene.add(beacon);
  const labels = guide.pois.map((poi) => {
    const sprite = labelSprite(THREE, `${poi.icon || ""} ${poi.name}`.trim(), poi === goal ? { width: 0.36, gold: true } : {});
    scene.add(sprite);
    return { poi, sprite };
  });

  let T = null;          // model → AR alignment
  let route = null;      // { points (AR), model }
  let replanAt = 0;
  let arrived = false;
  const goalXZ = [goal.anchor[0], goal.anchor[2]];
  const ui$ = (s) => ui.querySelector(s);

  function placeLabels() {
    for (const { poi, sprite } of labels) {
      const [x, y, z] = modelToAr3(T, poi.anchor);
      sprite.position.set(x, y + (poi === goal ? 0.45 : 0.18), z);
    }
    const [gx, gz] = modelToAr(T, route?.model.snappedGoal || goalXZ);
    beacon.position.set(gx, 0, gz);
  }

  function replan(posAr) {
    const here = guide.snap(arToModel(T, posAr));
    const result = guide.grid ? planRoute(guide.grid, here, goalXZ, { radii: RADII }) : null;
    if (!result) { route = null; ui$(".ar-next").textContent = "No route from here"; return; }
    route = { model: result, points: result.points.map((p) => modelToAr(T, p)) };
    const left = pathLength(result.points);
    ui$(".ar-next").textContent = facingHint(route.points) || nextInstruction(result.points, goal.name, guide.pois);
    ui$(".ar-dist").textContent = `${left < 10 ? left.toFixed(1) : Math.round(left)} m · ≈ ${Math.max(1, Math.round(left / (m.walkSpeed || 1.4)))} s`;
    if (left < ARRIVED && !arrived) {
      arrived = true;
      navigator.vibrate?.(180);
      toast(`You have arrived: ${goal.name}`);
    }
    placeLabels();
  }

  // Directions are relative to the route; when the phone faces elsewhere, say which way to turn first.
  let lastFwd = [0, -1];
  function facingHint(pts) {
    if (pts.length < 2 || pathLength(pts) < ARRIVED) return "";
    const { point } = pointAlong(pts, Math.min(0.8, pathLength(pts)));
    const seg = [point[0] - pts[0][0], point[1] - pts[0][1]];
    const f = lastFwd;
    const deg = (Math.atan2(f[0] * seg[1] - f[1] * seg[0], f[0] * seg[0] + f[1] * seg[1]) * 180) / Math.PI;
    if (Math.abs(deg) > 120) return "Turn around";
    if (Math.abs(deg) > 50) return `Turn ${deg > 0 ? "right" : "left"}`;
    return "";
  }

  function drawArrows(now) {
    const pts = route?.points;
    const total = pts && pts.length > 1 ? Math.min(pathLength(pts), ARROW_RANGE) : 0;
    arrows.forEach((a, i) => {
      const d = 0.6 + i * ARROW_GAP;
      a.visible = d < total - 0.2;
      if (!a.visible) return;
      const { point, yaw } = pointAlong(pts, d);
      a.position.set(point[0], 0.015, point[1]);
      a.rotation.y = yaw;
      // A bright pulse runs along the arrows towards the goal.
      const wave = ((d - now / 1000 * 1.6) % 2.4 + 2.4) % 2.4;
      a.material.opacity = 0.35 + 0.65 * Math.max(0, 1 - wave / 0.6);
    });
  }

  function align(posAr, forwardAr) {
    const dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    T = alignFromPoses([camera.position.x, camera.position.z], [dir.x, dir.z], posAr, forwardAr, m.floorY);
    ui.classList.add("aligned");
    replan(posAr);
  }

  const turn = (deg) => {
    if (!T) return;
    T = rotateAlignment(T, (deg * Math.PI) / 180, lastPos);
    replanAt = 0;
  };
  let lastPos = [0, 0];
  ui$(".ar-left").addEventListener("click", () => turn(-3));
  ui$(".ar-right").addEventListener("click", () => turn(3));

  const fwd = new THREE.Vector3();
  function frameUpdate(now, posAr, quat) {
    fwd.set(0, 0, -1).applyQuaternion(quat);
    lastPos = posAr;
    if (Math.hypot(fwd.x, fwd.z) > 0.2) lastFwd = [fwd.x, fwd.z];
    if (!T) {
      // Wait until the phone looks roughly ahead (not at the floor) so its heading is reliable.
      if (Math.hypot(fwd.x, fwd.z) < 0.5) { ui$(".ar-next").textContent = "Hold the phone upright"; return; }
      align(posAr, [fwd.x, fwd.z]);
    }
    if (now > replanAt) { replan(posAr); replanAt = now + 500; }
    drawArrows(now);
    beam.material.opacity = 0.3 + 0.2 * Math.sin(now / 300);
  }

  let ended = false;
  function end() {
    if (ended) return;
    ended = true;
    renderer.setAnimationLoop(null);
    if (session) session.end().catch(() => {});
    renderer.dispose();
    canvas.remove(); ui.remove();
    document.body.classList.remove("ar-on");
    onEnd?.();
  }
  ui$(".ar-exit").addEventListener("click", end);

  if (session) {
    renderer.xr.enabled = true;
    renderer.xr.setReferenceSpaceType("local-floor");
    await renderer.xr.setSession(session);
    session.addEventListener("end", () => { session = null; end(); });
    renderer.setAnimationLoop((now, frame) => {
      const pose = frame?.getViewerPose(renderer.xr.getReferenceSpace());
      if (pose) {
        const { position: p, orientation: o } = pose.transform;
        frameUpdate(now, [p.x, p.z], new THREE.Quaternion(o.x, o.y, o.z, o.w));
      }
      renderer.render(scene, arCamera);
    });
  } else {
    // Simulation: a phone whose AR space is turned 63° and shifted from the model, riding on the
    // 3D view's camera. If the math is right, arrows lie on the splat floor and labels on objects.
    const fake = alignFromPoses([camera.position.x, camera.position.z], [0, -1], [0.7, -0.4], [Math.sin(1.1), -Math.cos(1.1)], m.floorY);
    const qTurn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -fake.theta);
    renderer.setAnimationLoop((now) => {
      const [x, z] = modelToAr(fake, [camera.position.x, camera.position.z]);
      arCamera.position.set(x, camera.position.y - m.floorY, z);
      arCamera.quaternion.copy(qTurn).multiply(camera.quaternion);
      arCamera.fov = camera.fov; arCamera.aspect = innerWidth / innerHeight; arCamera.updateProjectionMatrix();
      frameUpdate(now, [x, z], arCamera.quaternion);
      renderer.render(scene, arCamera);
    });
  }
  return end;
}
