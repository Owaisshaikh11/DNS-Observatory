/**
 * index.ts — Visualizer Backend entry point
 *
 * Single Node.js process that runs the Express API server on port 4000.
 * The application itself lives in ./app.ts (extracted in Phase 0, spec
 * #14, with zero behavior change; converted in Phase 4, #23); this
 * module owns process lifecycle: listen, and graceful shutdown on
 * SIGINT. Compiles to app/server-dist/server/index.js (spec #14 Q8) —
 * production and dev both run the compiled artifact (`node
 * app/server-dist/server/index.js`).
 *
 * API routes:
 *   POST /api/dns/trace      — full iterative trace for a domain/type
 *   POST /api/dns/benchmark  — Cloudflare vs Google latency comparison
 */
import http from "node:http";
// app/logger use `export =` (their JS-era shapes); the server
// compiles to CommonJS without esModuleInterop (spec #14 Q8/Q19),
// so `import = require` is the correct interop form (see the
// eslint.config.js override for server TS).
import createApp = require("./app");
import logger = require("./logger");

const API_PORT = process.env.API_PORT || 4000;

async function start(): Promise<void> {
  const app = createApp();
  const httpServer = http.createServer(app);

  // ── Start listening ────────────────────────────────────────────────────────
  httpServer.listen(API_PORT, () => {
    logger.info(`Visualizer backend running at http://localhost:${API_PORT}`);
  });

  // ── Graceful shutdown ──────────────────────────────────────────────────────
  process.on("SIGINT", () => {
    logger.info("Closing server...");
    httpServer.close(() => {
      logger.info("Server closed. Goodbye!");
      process.exit(0);
    });
  });
}

start().catch((err: unknown) => {
  logger.fatal({ err }, "Failed to start Visualizer backend");
  process.exit(1);
});
