// Pointer-driven polish: a trailing cursor ring, a highlight spotlight on large surfaces, glass
// panels and cards whose edges light up near the pointer, tilting pictures and magnetic
// call-to-action buttons. Only for a fine pointer (mouse or trackpad). With prefers-reduced-motion
// only the instant glows remain; the ring, tilt and magnets (all eased motion) are skipped.
// While the walkthrough holds pointer lock the mouse turns the head, so every effect pauses.
//
// Elements are looked up live on every frame, so content added later (gallery cards, room menus)
// joins in without registration:
//   [data-spotlight]  gets --mx / --my, the pointer in viewport pixels
//   .glass, [data-spot]  gets --gx / --gy, the pointer relative to the element
//   [data-tilt]  gets --rx / --ry, eased tilt angles
//   [data-magnetic]  is pulled towards the pointer with the `translate` property

const INTERACTIVE = "a, button:not(:disabled), input, select, summary, [role='option'], .poi-label, #search-results li";
const TILT_DEG = { x: 5, y: 7 };   // maximum tilt
const MAGNET_REACH = 28;           // px around a magnetic button where it starts to follow
const MAGNET_PULL = { x: 0.2, y: 0.32, max: 9 };
const CLOSED_LAYER = ".exhibition:not(.is-open), .overlay.hidden, [hidden]";

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

let started = false;

export function initPointerFx() {
  if (started || !matchMedia("(hover: hover) and (pointer: fine)").matches) return;
  started = true;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const tilts = new WeakMap();
  const magnets = new WeakMap();

  const ring = document.createElement("div");
  ring.className = "cursor-ring";
  ring.setAttribute("aria-hidden", "true");
  if (!reduced) document.body.append(ring);

  const pointer = { x: innerWidth / 2, y: innerHeight / 2, inside: false, moved: false };
  const ringAt = { x: pointer.x, y: pointer.y };
  let frame = 0;

  const locked = () => !!document.pointerLockElement;
  const request = () => { if (!frame) frame = requestAnimationFrame(tick); };
  const live = (el) => el.getClientRects().length > 0 && !el.closest(CLOSED_LAYER);

  addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
    if (locked()) return; // walking: the mouse turns the head, not a cursor
    if (!pointer.inside) { ringAt.x = e.clientX; ringAt.y = e.clientY; }
    pointer.x = e.clientX; pointer.y = e.clientY; pointer.inside = true; pointer.moved = true;
    const target = e.target instanceof Element ? e.target.closest(INTERACTIVE) : null;
    ring.classList.toggle("hover", !!target);
    request();
  }, { passive: true });
  document.documentElement.addEventListener("pointerleave", () => { pointer.inside = false; request(); });
  addEventListener("blur", () => { pointer.inside = false; request(); });
  addEventListener("pointerdown", () => ring.classList.add("down"), { passive: true });
  addEventListener("pointerup", () => ring.classList.remove("down"), { passive: true });
  document.addEventListener("pointerlockchange", request);
  // Scrolling moves content under a still pointer, so the glows need a refresh too.
  addEventListener("scroll", () => { pointer.moved = true; request(); }, { passive: true, capture: true });

  function tick() {
    frame = 0;
    let busy = false;
    const active = pointer.inside && !locked();
    ring.classList.toggle("on", active && !document.querySelector("dialog[open]"));

    if (pointer.moved) {
      pointer.moved = false;
      for (const host of document.querySelectorAll("[data-spotlight]")) {
        if (!live(host)) continue;
        host.style.setProperty("--mx", `${pointer.x}px`);
        host.style.setProperty("--my", `${pointer.y}px`);
      }
      for (const el of document.querySelectorAll(".glass, [data-spot]")) {
        if (!live(el)) continue;
        const r = el.getBoundingClientRect();
        el.style.setProperty("--gx", `${(pointer.x - r.left).toFixed(1)}px`);
        el.style.setProperty("--gy", `${(pointer.y - r.top).toFixed(1)}px`);
      }
    }
    if (reduced) return;

    ringAt.x = lerp(ringAt.x, pointer.x, 0.24);
    ringAt.y = lerp(ringAt.y, pointer.y, 0.24);
    ring.style.transform = `translate3d(${ringAt.x.toFixed(1)}px, ${ringAt.y.toFixed(1)}px, 0)`;
    busy ||= Math.abs(ringAt.x - pointer.x) + Math.abs(ringAt.y - pointer.y) > 0.3;

    for (const el of document.querySelectorAll("[data-tilt]")) {
      const t = tilts.get(el) || { x: 0, y: 0 };
      let tx = 0, ty = 0;
      if (active && live(el)) {
        const r = el.getBoundingClientRect();
        tx = -clamp((pointer.y - (r.top + r.height / 2)) / (innerHeight / 2), -1, 1) * TILT_DEG.x;
        ty = clamp((pointer.x - (r.left + r.width / 2)) / (innerWidth / 2), -1, 1) * TILT_DEG.y;
      }
      t.x = lerp(t.x, tx, 0.08); t.y = lerp(t.y, ty, 0.08);
      tilts.set(el, t);
      el.style.setProperty("--rx", `${t.x.toFixed(2)}deg`);
      el.style.setProperty("--ry", `${t.y.toFixed(2)}deg`);
      busy ||= Math.abs(t.x - tx) + Math.abs(t.y - ty) > 0.02;
    }

    for (const el of document.querySelectorAll("[data-magnetic]")) {
      const m = magnets.get(el) || { x: 0, y: 0 };
      let mx = 0, my = 0;
      if (active && !el.disabled && live(el)) {
        const r = el.getBoundingClientRect(); // includes the current pull, so subtract it
        const cx = r.left - m.x + r.width / 2, cy = r.top - m.y + r.height / 2;
        const near = Math.abs(pointer.x - cx) < r.width / 2 + MAGNET_REACH && Math.abs(pointer.y - cy) < r.height / 2 + MAGNET_REACH;
        if (near) {
          mx = clamp((pointer.x - cx) * MAGNET_PULL.x, -MAGNET_PULL.max, MAGNET_PULL.max);
          my = clamp((pointer.y - cy) * MAGNET_PULL.y, -MAGNET_PULL.max, MAGNET_PULL.max);
        }
      }
      m.x = lerp(m.x, mx, 0.18); m.y = lerp(m.y, my, 0.18);
      magnets.set(el, m);
      el.style.translate = `${m.x.toFixed(2)}px ${m.y.toFixed(2)}px`;
      busy ||= Math.abs(m.x - mx) + Math.abs(m.y - my) > 0.05;
    }
    if (busy) request();
  }
}
