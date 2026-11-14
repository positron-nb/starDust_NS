// Pointer-driven polish: a trailing cursor ring, a highlight spotlight on the landing background,
// glass panels whose edges light up near the pointer, a tilting preview card and magnetic
// call-to-action buttons. Only for a fine pointer (mouse or trackpad). With prefers-reduced-motion
// only the instant glows remain; the ring, tilt and magnets (all eased motion) are skipped.
// While the walkthrough holds pointer lock the mouse turns the head, so every effect pauses.

const INTERACTIVE = "a, button:not(:disabled), input, select, summary, [role='option'], .poi-label, #search-results li";
const TILT_DEG = { x: 5, y: 7 };   // maximum preview-card tilt
const MAGNET_REACH = 28;           // px around a magnetic button where it starts to follow
const MAGNET_PULL = { x: 0.2, y: 0.32, max: 9 };

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function initPointerFx() {
  if (!matchMedia("(hover: hover) and (pointer: fine)").matches) return;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const overlay = document.getElementById("overlay");
  const glass = [...document.querySelectorAll(".glass")];
  const tilts = [...document.querySelectorAll("[data-tilt]")].map((el) => ({ el, x: 0, y: 0 }));
  const magnets = [...document.querySelectorAll("[data-magnetic]")].map((el) => ({ el, x: 0, y: 0 }));

  const ring = document.createElement("div");
  ring.className = "cursor-ring";
  ring.setAttribute("aria-hidden", "true");
  if (!reduced) document.body.append(ring);

  const pointer = { x: innerWidth / 2, y: innerHeight / 2, inside: false, moved: false };
  const ringAt = { x: pointer.x, y: pointer.y };
  let frame = 0;

  const locked = () => !!document.pointerLockElement;
  const request = () => { if (!frame) frame = requestAnimationFrame(tick); };
  const shown = (el) => el.getClientRects().length > 0;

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

  function tick() {
    frame = 0;
    let busy = false;
    const active = pointer.inside && !locked();
    ring.classList.toggle("on", active && !document.querySelector("dialog[open]"));

    if (pointer.moved) {
      pointer.moved = false;
      if (overlay && !overlay.classList.contains("hidden")) {
        overlay.style.setProperty("--mx", `${pointer.x}px`);
        overlay.style.setProperty("--my", `${pointer.y}px`);
      }
      for (const el of glass) {
        if (!shown(el)) continue;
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

    for (const t of tilts) {
      let tx = 0, ty = 0;
      if (active && shown(t.el)) {
        const r = t.el.getBoundingClientRect();
        tx = -clamp((pointer.y - (r.top + r.height / 2)) / (innerHeight / 2), -1, 1) * TILT_DEG.x;
        ty = clamp((pointer.x - (r.left + r.width / 2)) / (innerWidth / 2), -1, 1) * TILT_DEG.y;
      }
      t.x = lerp(t.x, tx, 0.08); t.y = lerp(t.y, ty, 0.08);
      t.el.style.setProperty("--rx", `${t.x.toFixed(2)}deg`);
      t.el.style.setProperty("--ry", `${t.y.toFixed(2)}deg`);
      busy ||= Math.abs(t.x - tx) + Math.abs(t.y - ty) > 0.02;
    }

    for (const m of magnets) {
      let mx = 0, my = 0;
      if (active && !m.el.disabled && shown(m.el)) {
        const r = m.el.getBoundingClientRect(); // includes the current pull, so subtract it
        const cx = r.left - m.x + r.width / 2, cy = r.top - m.y + r.height / 2;
        const near = Math.abs(pointer.x - cx) < r.width / 2 + MAGNET_REACH && Math.abs(pointer.y - cy) < r.height / 2 + MAGNET_REACH;
        if (near) {
          mx = clamp((pointer.x - cx) * MAGNET_PULL.x, -MAGNET_PULL.max, MAGNET_PULL.max);
          my = clamp((pointer.y - cy) * MAGNET_PULL.y, -MAGNET_PULL.max, MAGNET_PULL.max);
        }
      }
      m.x = lerp(m.x, mx, 0.18); m.y = lerp(m.y, my, 0.18);
      m.el.style.translate = `${m.x.toFixed(2)}px ${m.y.toFixed(2)}px`;
      busy ||= Math.abs(m.x - mx) + Math.abs(m.y - my) > 0.05;
    }
    if (busy) request();
  }
}
