// The app's server: the page and its API on the port ai-space gives it, loopback only. Bun only,
// no dependencies to install: `space app build` packs these files as they are.
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import page from "./public/index.html";
import { apiRoutes } from "./src/api.ts";
import { Runner } from "./src/runner.ts";
import { spaceClient } from "./src/space.ts";
import { Store } from "./src/store.ts";

const port = Number(process.env.PORT) || 8711;
const dataDir = process.env.SPACE_APP_DATA_DIR || join(import.meta.dir, "data");
await mkdir(join(dataDir, "items"), { recursive: true });

const store = new Store(join(dataDir, "humanize.db"));
const api = process.env.SPACE_API_URL;
const token = process.env.SPACE_APP_TOKEN;
const space = api && token ? spaceClient(api, token, process.env.SPACE_APP || "humanize") : null;
const runner = new Runner(store, dataDir, space, "editor");
runner.refreshDiffs();
const resumed = runner.resume();

const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  // Bun closes a request idle for 10 s by default; the event stream can be quiet longer.
  idleTimeout: 255,
  // Without this Bun serves the page in development mode, whose hot-reload socket stays open while
  // the page is; the Space counts that as use and refuses to upgrade or stop the app.
  development: false,
  maxRequestBodySize: 2 * 1024 * 1024,
  routes: {
    "/": page,
    "/healthz": new Response("ok"),
    // The page links ../icon.svg (the Space serves it); this answers the same file when the server runs on its own.
    "/icon.svg": () => new Response(Bun.file(join(import.meta.dir, "icon.svg")), { headers: { "content-type": "image/svg+xml" } }),
    ...apiRoutes(runner),
  },
  fetch() {
    return new Response("Not found", { status: 404 });
  },
});

console.log(`humanize listening on http://127.0.0.1:${port}${space ? "" : " (no Space: edits cannot be made)"}${resumed ? `, attached again to ${resumed} run(s)` : ""}`);

const shutdown = async () => {
  server.stop(true);
  store.close();
  process.exit(0);
};
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
