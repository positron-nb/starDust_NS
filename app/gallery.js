// The StarDust exhibition: the scrolling front page with the hero, the gallery of every space in
// the library (public/models/spaces.json), the technology story and the about section.
//
// It is plain DOM and CSS, loads before the 3D viewer bundle (see boot.js) and never touches
// WebGL. A space's model is downloaded only when someone opens that space (main.js), and while the
// exhibition is open the viewer stops rendering, so the GPU stays idle.
import Lenis from "lenis";
import { filterSpaces, formatDate, formatGaussians, formatMegabytes, isSpace } from "./library.js";

const LIBRARY_URL = "models/spaces.json";
const LAYOUTS = ["wide", "tall", "banner"]; // editorial rhythm of the grid, by visible position
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, "0");
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};

// ---------- Library (shared with main.js) ----------
let libraryPromise = null;
export function loadLibrary() {
  if (!libraryPromise) {
    libraryPromise = fetch(LIBRARY_URL, { cache: "no-cache" })
      .then(async (res) => {
        if (!res.ok || (res.headers.get("content-type") || "").includes("text/html")) return [];
        return ((await res.json()).spaces || []).filter(isSpace);
      })
      .catch((err) => { console.warn(`[stardust] space library unavailable: ${err.message}`); return []; })
      .then((list) => { if (!list.length) libraryPromise = null; return list; }); // let a retry fetch again
  }
  return libraryPromise;
}

// ---------- Exhibition ----------
const root = $("exhibition");
const scroller = $("ex-scroll");
let spaces = [];
const details = new Map(); // space id -> { places, views: [{ image, title }], nav }
const cards = [];
const filter = { query: "", category: "all", sort: "collection" };
let lenis = null;
let rafId = 0;
let entering = false;
let resolveViewer;
const viewerReady = new Promise((resolve) => { resolveViewer = resolve; });

export const exhibition = {
  get open() { return !!root && root.classList.contains("is-open"); },
  get available() { return spaces.length > 0; },
  show,
  hide,
  // main.js registers how a space is opened: (index) => void. Clicks that happen before the
  // viewer bundle has arrived wait for it.
  connectViewer(handler) { this.onEnter = handler; resolveViewer(); },
  onEnter: null,
};

// While the exhibition covers the page, everything behind it (lobby, viewer controls) is inert so
// keyboard and screen-reader users stay in the gallery. Only what this module made inert is restored.
function setBackgroundInert(on) {
  for (const node of document.body.children) {
    if (node === root || node.tagName === "SCRIPT" || node.classList.contains("ex-zoom") || node.classList.contains("cursor-ring")) continue;
    if (on && !node.inert) { node.inert = true; node.dataset.exInert = ""; }
    else if (!on && "exInert" in node.dataset) { node.inert = false; delete node.dataset.exInert; }
  }
}

function show({ focusSpace, toSpaces = false } = {}) {
  if (!root) return;
  root.classList.remove("is-leaving");
  root.classList.add("is-open");
  document.documentElement.classList.remove("ex-boot");
  document.body.classList.add("exhibition-open");
  root.inert = false;
  root.removeAttribute("aria-hidden");
  setBackgroundInert(true);
  lenis?.start();
  if (!rafId && lenis) rafId = requestAnimationFrame(frame);
  // Coming back from a room opened by a direct link: land on the collection, not the hero.
  const gallery = $("spaces");
  if (toSpaces && gallery && scroller.scrollTop < 10) {
    if (lenis) lenis.scrollTo(gallery, { offset: -64, immediate: true, force: true });
    else scroller.scrollTop = gallery.offsetTop - 64;
  }
  onScroll();
  const card = focusSpace != null ? cards.find((c) => c.dataset.id === focusSpace) : null;
  (card?.querySelector(".ex-card-link") || scroller).focus({ preventScroll: true });
}

function hide() {
  if (!root) return;
  root.classList.remove("is-open");
  document.documentElement.classList.remove("ex-boot");
  document.body.classList.remove("exhibition-open");
  root.inert = true;
  root.setAttribute("aria-hidden", "true");
  setBackgroundInert(false);
  lenis?.stop();
  if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
}

function frame(time) {
  rafId = 0;
  if (!exhibition.open || !lenis) return;
  lenis.raf(time);
  rafId = requestAnimationFrame(frame);
}

// Progress bar, nav state and hero parallax follow the scroll position (native or Lenis-driven).
function onScroll() {
  if (!scroller) return;
  const y = scroller.scrollTop;
  const max = Math.max(1, scroller.scrollHeight - scroller.clientHeight);
  root.style.setProperty("--progress", (y / max).toFixed(4));
  root.classList.toggle("is-scrolled", y > 24);
  if (!reducedMotion.matches) root.style.setProperty("--sy", String(Math.round(Math.min(y, 1400))));
  const steps = $("ex-steps");
  if (steps) {
    const r = steps.getBoundingClientRect();
    const t = (innerHeight * 0.62 - r.top) / Math.max(1, r.height);
    steps.style.setProperty("--tp", Math.min(1, Math.max(0, t)).toFixed(4));
  }
}

function scrollToTarget(target) {
  if (!target) return;
  if (lenis) lenis.scrollTo(target, { offset: target.id === "home" ? 0 : -64, duration: 1.3 });
  else target.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block: "start" });
}

// ---------- Text and reveal motion ----------
// Splits a heading into words that slide up from a mask. Screen readers get the plain text.
function splitWords(heading) {
  if (heading.dataset.splitDone) return;
  heading.dataset.splitDone = "1";
  const plain = el("span", "sr-only", heading.textContent.replace(/\s+/g, " ").trim());
  const visual = el("span", "split-visual");
  visual.setAttribute("aria-hidden", "true");
  let index = 0;
  const walk = (from, into) => {
    for (const node of [...from.childNodes]) {
      if (node.nodeType === Node.TEXT_NODE) {
        for (const part of node.textContent.split(/(\s+)/)) {
          if (!part) continue;
          if (/^\s+$/.test(part)) { into.append(" "); continue; }
          const mask = el("span", "sw");
          const word = el("span", null, part);
          word.style.setProperty("--w", String(index++));
          mask.append(word);
          into.append(mask);
        }
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.tagName === "BR") { into.append(document.createElement("br")); continue; }
        const copy = document.createElement(node.tagName.toLowerCase());
        copy.className = node.className;
        walk(node, copy);
        into.append(copy);
      }
    }
  };
  walk(heading, visual);
  heading.replaceChildren(plain, visual);
}

let revealer = null;
function observeReveal(node) {
  if (!revealer) node.classList.add("is-in");
  else revealer.observe(node);
}

// ---------- Rendering ----------
function coverImage(space, className) {
  if (!space.cover) {
    // No render yet: a typographic placeholder built from the space's own name, never a stock photo.
    const ph = el("span", `${className} ex-placeholder`);
    ph.append(el("b", null, space.name), el("small", null, space.kind || ""));
    return ph;
  }
  const img = new Image();
  img.className = className;
  img.src = space.cover;
  img.alt = `${space.name}: rendered view of the 3D reconstruction`;
  img.decoding = "async";
  img.loading = "lazy";
  img.width = 960;
  img.height = 540;
  return img;
}

function renderHero() {
  const lead = spaces.find((s) => s.cover);
  if (lead) {
    const bg = $("ex-hero-bg");
    bg.src = lead.cover;
    bg.hidden = false;
  }
  const stack = $("ex-stack");
  stack.replaceChildren();
  spaces.slice(0, 3).forEach((space, i) => {
    const button = el("button", "ex-stack-card");
    button.type = "button";
    button.style.setProperty("--i", String(i));
    button.setAttribute("aria-label", `Open ${space.name}`);
    const img = coverImage(space, "ex-stack-img");
    if (img instanceof HTMLImageElement) img.loading = "eager";
    const label = el("span", "ex-stack-label");
    label.append(el("span", null, `No. ${pad(i + 1)}`), el("b", null, space.name));
    button.append(img, label);
    button.addEventListener("click", () => enter(i, button));
    stack.append(button);
  });
  stack.hidden = !spaces.length;
  renderStats();
}

function renderStats() {
  const stats = $("ex-stats");
  const items = [[pad(spaces.length), spaces.length === 1 ? "Space" : "Spaces"]];
  const gaussians = spaces.reduce((sum, s) => sum + (Number.isFinite(s.gaussians) ? s.gaussians : 0), 0);
  if (gaussians) items.push([formatGaussians(gaussians), "Gaussians"]);
  const places = [...details.values()].reduce((sum, d) => sum + (d.places || 0), 0);
  if (places) items.push([String(places), "Labelled places"]);
  items.push(["0", "Installs needed"]);
  stats.replaceChildren(...items.map(([value, label]) => {
    const item = el("div");
    item.append(el("dt", null, label), el("dd", null, value));
    return item;
  }));
}

function metaItem(label, value, key) {
  const li = el("li");
  if (key) li.dataset.meta = key;
  li.append(el("span", null, label), el("b", null, value));
  return li;
}

function buildCard(space, index) {
  const card = el("article", "ex-card");
  card.dataset.id = space.id;
  const link = el("a", "ex-card-link");
  link.href = `?space=${encodeURIComponent(space.id)}`;
  link.setAttribute("aria-label", `Open ${space.name}${space.category ? `, ${space.category}` : ""}`);

  const media = el("div", "ex-card-media");
  media.dataset.spot = ""; // fx.js feeds the pointer position for the hover light
  const cover = coverImage(space, "ex-card-img is-active");
  media.append(cover, el("span", "ex-card-index", `No. ${pad(index + 1)}`));
  const dots = el("span", "ex-card-dots");
  dots.setAttribute("aria-hidden", "true");
  media.append(dots);
  const explore = el("span", "ex-card-explore");
  explore.append("Explore space", el("i", null, "↗"));
  media.append(explore);

  const body = el("div", "ex-card-body");
  if (space.category) body.append(el("p", "ex-card-cat", space.category));
  const title = el("h3", null, space.name);
  if (space.tagline) title.append(el("em", null, space.tagline));
  body.append(title);
  if (space.description) body.append(el("p", "ex-card-desc", space.description));
  const meta = el("ul", "ex-card-meta");
  const captured = formatDate(space.captured);
  if (captured) meta.append(metaItem("Captured", captured));
  const g = formatGaussians(space.gaussians);
  if (g) meta.append(metaItem("Gaussians", g));
  const mb = formatMegabytes(space.modelBytes);
  if (mb) meta.append(metaItem("Model", mb));
  if (space.capture) meta.append(metaItem("Source", space.capture));
  body.append(meta);

  link.append(media, body);
  card.append(link);
  link.addEventListener("click", (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return; // new tab still works
    e.preventDefault();
    stopCycle(card);
    enter(index, media);
  });
  if (!reducedMotion.matches) {
    link.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") startCycle(card, space); });
    link.addEventListener("pointerleave", () => stopCycle(card));
  }
  return card;
}

// Hovering a card plays through its saved viewpoints: real renders of the same space.
function startCycle(card, space) {
  if (!details.has(space.id)) return; // the space's viewpoints have not arrived yet
  const views = details.get(space.id).views;
  const media = card.querySelector(".ex-card-media");
  if (!card._frames) {
    const first = media.querySelector(".ex-card-img");
    card._frames = [first, ...views.filter((v) => v.image && v.image !== space.cover).map((v) => {
      const img = new Image();
      img.className = "ex-card-img";
      img.src = v.image;
      img.alt = "";
      img.decoding = "async";
      media.insertBefore(img, media.querySelector(".ex-card-index"));
      return img;
    })];
  }
  if (card._frames.length < 2) return;
  clearTimeout(card._delay);
  clearInterval(card._timer);
  card._delay = setTimeout(() => {
    let i = 0;
    card._timer = setInterval(() => {
      card._frames[i].classList.remove("is-active");
      i = (i + 1) % card._frames.length;
      card._frames[i].classList.add("is-active");
      setDots(card, i);
    }, 1400);
  }, 500);
}

function stopCycle(card) {
  clearTimeout(card._delay);
  clearInterval(card._timer);
  card._frames?.forEach((img, i) => img.classList.toggle("is-active", i === 0));
  setDots(card, 0);
}

function setDots(card, active) {
  const dots = card.querySelector(".ex-card-dots");
  [...dots.children].forEach((d, i) => d.classList.toggle("is-on", i === active));
}

function renderFilters() {
  const box = $("ex-filters");
  const categories = [...new Set(spaces.map((s) => s.category).filter(Boolean))];
  const make = (value, label, count) => {
    const b = el("button", "ex-chip");
    b.type = "button";
    b.dataset.category = value;
    b.setAttribute("aria-pressed", String(filter.category === value));
    b.append(label, el("span", null, String(count)));
    b.addEventListener("click", () => { filter.category = value; applyFilters(); });
    return b;
  };
  box.replaceChildren(make("all", "All", spaces.length), ...categories.map((c) => make(c, c, spaces.filter((s) => s.category === c).length)));
  box.hidden = categories.length < 2;
}

function applyFilters() {
  const list = filterSpaces(spaces, filter);
  const shown = new Set(list.map((x) => x.index));
  const grid = $("ex-grid");
  cards.forEach((card, i) => { card.hidden = !shown.has(i); });
  list.forEach(({ index }, order) => {
    const card = cards[index];
    card.dataset.layout = LAYOUTS[order % LAYOUTS.length];
    card.style.setProperty("--d", `${Math.min(order, 4) * 90}ms`);
    grid.append(card);
  });
  for (const chip of $("ex-filters").children) chip.setAttribute("aria-pressed", String(chip.dataset.category === filter.category));
  const total = spaces.length;
  $("ex-count").textContent = list.length === total ? `${pad(total)} ${total === 1 ? "space" : "spaces"}` : `${list.length} of ${total} spaces`;
  $("ex-empty").hidden = list.length > 0;
}

async function getJSON(path) {
  const res = await fetch(path, { cache: "no-cache" });
  if (!res.ok || (res.headers.get("content-type") || "").includes("text/html")) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

// Adds what each space's own files say: labelled places and saved viewpoints.
async function enrich(space, card) {
  try {
    const manifest = await getJSON(space.manifest);
    const [views, pois] = await Promise.all([
      manifest.views ? getJSON(manifest.views).catch(() => null) : null,
      manifest.pois ? getJSON(manifest.pois).catch(() => null) : null,
    ]);
    const info = {
      views: (views?.views || []).filter((v) => typeof v.image === "string"),
      places: Array.isArray(pois?.pois) ? pois.pois.length : 0,
      nav: !!manifest.nav,
    };
    details.set(space.id, info);
    const meta = card.querySelector(".ex-card-meta");
    if (info.places) meta.append(metaItem("Places", String(info.places), "places"));
    if (info.views.length) meta.append(metaItem("Viewpoints", String(info.views.length), "views"));
    meta.append(metaItem("Guide", info.nav && info.places ? "Search · routes" : "Free roam", "guide"));
    const dots = card.querySelector(".ex-card-dots");
    const frames = 1 + info.views.filter((v) => v.image !== space.cover).length;
    if (frames > 1 && !reducedMotion.matches) {
      dots.replaceChildren(...Array.from({ length: frames }, (_, i) => el("i", i === 0 ? "is-on" : null)));
    }
  } catch (err) {
    console.warn(`[stardust] ${space.id}: ${err.message}`);
  }
}

// ---------- Entering a space ----------
async function enter(index, source) {
  if (entering || !spaces[index]) return;
  entering = true;
  const space = spaces[index];
  let layer = null;
  try {
    if (source && space.cover && !reducedMotion.matches) layer = await zoomFrom(source, space.cover);
    // If the viewer bundle never arrives (offline, blocked), open the space as a normal page load.
    const connected = await Promise.race([viewerReady.then(() => true), new Promise((r) => setTimeout(() => r(false), 20000))]);
    if (!connected) { location.href = `?space=${encodeURIComponent(space.id)}`; return; }
    exhibition.onEnter?.(index);
  } finally {
    entering = false;
    if (layer) {
      const fade = layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 420, easing: "ease-out", fill: "forwards" });
      fade.finished.finally(() => layer.remove());
    }
  }
}

// The chosen picture grows to fill the screen; the room's lobby then opens on the same picture.
async function zoomFrom(source, src) {
  const r = source.getBoundingClientRect();
  const layer = el("div", "ex-zoom");
  layer.setAttribute("aria-hidden", "true");
  const img = new Image();
  img.src = src;
  img.alt = "";
  layer.append(img);
  document.body.append(layer);
  root.classList.add("is-leaving");
  const radius = getComputedStyle(source).borderRadius || "20px";
  const grow = layer.animate([
    { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, borderRadius: radius },
    { left: "0px", top: "0px", width: `${innerWidth}px`, height: `${innerHeight}px`, borderRadius: "0px" },
  ], { duration: 820, easing: "cubic-bezier(0.77, 0, 0.18, 1)", fill: "forwards" });
  await grow.finished.catch(() => {});
  return layer;
}

// ---------- Setup ----------
function setupControls() {
  $("ex-search").addEventListener("input", (e) => { filter.query = e.target.value; applyFilters(); });
  $("ex-sort").addEventListener("change", (e) => { filter.sort = e.target.value; applyFilters(); });
  $("ex-clear").addEventListener("click", () => {
    filter.query = ""; filter.category = "all";
    $("ex-search").value = "";
    applyFilters();
  });
  root.addEventListener("click", (e) => {
    const a = e.target.closest?.('a[href^="#"]');
    if (!a || !root.contains(a)) return;
    const target = $(a.getAttribute("href").slice(1));
    if (!target) return;
    e.preventDefault();
    scrollToTarget(target);
    history.replaceState(history.state, "", a.getAttribute("href") === "#home" ? location.pathname + location.search : a.getAttribute("href"));
  });
  $("ex-open-file")?.addEventListener("click", () => $("file-input")?.click());
  scroller.addEventListener("scroll", onScroll, { passive: true });
  addEventListener("resize", onScroll, { passive: true });

  // The nav marks the section in view.
  const links = [...root.querySelectorAll(".ex-links a")];
  const sections = links.map((a) => $(a.getAttribute("href").slice(1))).filter(Boolean);
  if ("IntersectionObserver" in window) {
    const spy = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        for (const a of links) a.setAttribute("aria-current", String(a.getAttribute("href") === `#${entry.target.id}`));
      }
    }, { root: scroller, rootMargin: "-45% 0px -50% 0px" });
    sections.forEach((s) => spy.observe(s));
    revealer = reducedMotion.matches ? null : new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) { entry.target.classList.add("is-in"); revealer.unobserve(entry.target); }
      }
    }, { root: scroller, threshold: 0.12, rootMargin: "0px 0px -6% 0px" });
  }
  if (revealer) document.documentElement.classList.add("ex-motion");
  root.querySelectorAll("[data-split]").forEach((h) => { splitWords(h); observeReveal(h); });
  root.querySelectorAll("[data-reveal], .ex-step").forEach(observeReveal);

  if (!reducedMotion.matches) {
    lenis = new Lenis({
      wrapper: scroller,
      content: $("ex-content"),
      lerp: 0.085,
      smoothWheel: true,
      syncTouch: false,
      autoRaf: false,
      prevent: (node) => !!node.closest?.("[data-lenis-prevent]"),
    });
    if (!exhibition.open) lenis.stop();
  }
}

async function init() {
  if (!root) return;
  setupControls();
  if (document.documentElement.classList.contains("ex-boot")) show();
  spaces = await loadLibrary();
  if (!spaces.length) {
    // Without a library the viewer opens the default manifest exactly as before.
    hide();
    return;
  }
  renderHero();
  spaces.forEach((space, i) => cards.push(buildCard(space, i)));
  renderFilters();
  applyFilters();
  cards.forEach((card) => observeReveal(card));
  $("ex-total").textContent = pad(spaces.length);
  root.classList.add("is-ready");
  await Promise.all(spaces.map((space, i) => enrich(space, cards[i])));
  renderStats();
  if (location.hash && exhibition.open) scrollToTarget($(location.hash.slice(1)));
}

init();
