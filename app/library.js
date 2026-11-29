// Space-library helpers with no DOM: validation, formatting and the gallery's search and sort.
// Shared by gallery.js and main.js, and imported by the node tests.

export const isSpace = (s) => !!s && typeof s.id === "string" && typeof s.name === "string"
  && typeof s.manifest === "string" && /\.json(\?.*)?$/i.test(s.manifest);

export function formatGaussians(n) {
  if (!Number.isFinite(n) || n <= 0) return null;
  return n >= 1e6 ? `${(n / 1e6).toFixed(2)} M` : `${Math.round(n / 1e3)} K`;
}

export function formatMegabytes(bytes) {
  return Number.isFinite(bytes) && bytes > 0 ? `${(bytes / 1e6).toFixed(1)} MB` : null;
}

export function formatDate(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) return null;
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

// Every search term must appear in the space's name, kind, category, tagline or description.
export function filterSpaces(spaces, { query = "", category = "all", sort = "collection" } = {}) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const list = spaces.map((space, index) => ({ space, index })).filter(({ space }) => {
    if (category !== "all" && space.category !== category) return false;
    const text = [space.name, space.kind, space.category, space.tagline, space.description].filter(Boolean).join(" ").toLowerCase();
    return terms.every((t) => text.includes(t));
  });
  const order = {
    newest: (a, b) => (b.space.captured || "").localeCompare(a.space.captured || "") || a.index - b.index,
    detail: (a, b) => (b.space.gaussians || 0) - (a.space.gaussians || 0) || a.index - b.index,
    name: (a, b) => a.space.name.localeCompare(b.space.name, "en", { numeric: true }) || a.index - b.index,
  }[sort];
  return order ? list.sort(order) : list;
}
