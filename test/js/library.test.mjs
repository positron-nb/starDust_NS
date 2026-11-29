// Gallery helpers: validation, formatting, search and sort (app/library.js). `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { filterSpaces, formatDate, formatGaussians, formatMegabytes, isSpace } from "../../app/library.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const { spaces } = JSON.parse(readFileSync(join(root, "public/models/spaces.json"), "utf8"));

const LIB = [
  { id: "a", name: "Room 02", category: "Hostel room", captured: "2026-10-30", gaussians: 1322884, description: "beds and study desks" },
  { id: "b", name: "Room 03", category: "Under construction", captured: "2026-11-29", gaussians: 405560, tagline: "A room in the making." },
  { id: "c", name: "Room 10", category: "Archive", captured: "2026-10-29", gaussians: 2133204 },
].map((s) => ({ ...s, manifest: `models/${s.id}.json` }));

test("every library entry passes the same check the viewer applies", () => {
  for (const space of spaces) assert.ok(isSpace(space), space.id);
  assert.equal(isSpace({ id: "x", name: "X", manifest: "models/x.txt" }), false);
  assert.equal(isSpace(null), false);
});

test("formatting of Gaussians, sizes and dates", () => {
  assert.equal(formatGaussians(1322884), "1.32 M");
  assert.equal(formatGaussians(405560), "406 K");
  assert.equal(formatGaussians(0), null);
  assert.equal(formatMegabytes(25274945), "25.3 MB");
  assert.equal(formatMegabytes(undefined), null);
  assert.equal(formatDate("2026-11-29"), "29 Nov 2026");
  assert.equal(formatDate("29/11/2026"), null);
});

test("search needs every term and looks at name, category, tagline and description", () => {
  assert.deepEqual(filterSpaces(LIB, { query: "room" }).map((x) => x.space.id), ["a", "b", "c"]);
  assert.deepEqual(filterSpaces(LIB, { query: "construction" }).map((x) => x.space.id), ["b"]);
  assert.deepEqual(filterSpaces(LIB, { query: "making room" }).map((x) => x.space.id), ["b"]);
  assert.deepEqual(filterSpaces(LIB, { query: "STUDY desks" }).map((x) => x.space.id), ["a"]);
  assert.deepEqual(filterSpaces(LIB, { query: "kitchen" }), []);
});

test("category filter and the four sort orders keep the original index", () => {
  assert.deepEqual(filterSpaces(LIB, { category: "Archive" }).map((x) => x.index), [2]);
  assert.deepEqual(filterSpaces(LIB, { sort: "newest" }).map((x) => x.space.id), ["b", "a", "c"]);
  assert.deepEqual(filterSpaces(LIB, { sort: "detail" }).map((x) => x.space.id), ["c", "a", "b"]);
  assert.deepEqual(filterSpaces(LIB, { sort: "name" }).map((x) => x.space.name), ["Room 02", "Room 03", "Room 10"]);
  assert.deepEqual(filterSpaces(LIB).map((x) => x.space.id), ["a", "b", "c"]);
});
