import { defineConfig } from "vite";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PUBLIC = fileURLToPath(new URL("./public/", import.meta.url));

// Dev server only: lets the place editor (?edit, app/editor.js) save straight into
// public/models/<name>.pois.json. Only that file pattern can be written; the production build
// has no such endpoint, so the editor downloads the file there instead.
const savePlaces = {
  name: "stardust-save-places",
  apply: "serve",
  configureServer(server) {
    server.middlewares.use("/__save-pois", (req, res) => {
      const reply = (code, body) => { res.statusCode = code; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(body)); };
      if (req.method !== "POST") return reply(405, { ok: false, error: "POST only" });
      let body = "";
      req.on("data", (chunk) => { body += chunk; if (body.length > 2_000_000) req.destroy(); });
      req.on("end", () => {
        try {
          const { path, pois } = JSON.parse(body);
          if (typeof path !== "string" || !/^models\/[A-Za-z0-9._-]+\.pois\.json$/.test(path)) throw new Error("path must be models/<name>.pois.json");
          if (!Array.isArray(pois)) throw new Error("pois must be a list");
          for (const p of pois) {
            const ok = p && typeof p.id === "string" && p.id && typeof p.name === "string" && p.name
              && Array.isArray(p.anchor) && p.anchor.length === 3 && p.anchor.every(Number.isFinite);
            if (!ok) throw new Error(`invalid place: ${JSON.stringify(p).slice(0, 80)}`);
          }
          const file = PUBLIC + path;
          const old = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
          writeFileSync(file, JSON.stringify({ ...old, version: old.version ?? 1, pois }, null, 2) + "\n");
          reply(200, { ok: true, file: `public/${path}`, count: pois.length });
        } catch (err) {
          reply(400, { ok: false, error: err.message });
        }
      });
    });
  },
};

export default defineConfig({
  root: "app",
  publicDir: "../public",
  base: "./",
  plugins: [savePlaces],
  build: {
    outDir: "../dist",
    emptyOutDir: true,
    target: "es2022",
    chunkSizeWarningLimit: 4096,
  },
  server: { port: 5173 },
});
