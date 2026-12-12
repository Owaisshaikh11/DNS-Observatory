/**
 * index.js — Visualizer Backend entry point
 *
 * Single Node.js process that runs the Express API server on port 4000.
 * The application itself lives in ./app.js (extracted in Phase 0, spec
 * #14, with zero behavior change); this module owns process lifecycle:
 * listen, and graceful shutdown on SIGINT.
 *
 * API routes:
 *   POST /api/dns/trace      — full iterative trace for a domain/type
 *   POST /api/dns/benchmark  — Cloudflare vs Google latency comparison
 */

const http = require('http');
const createApp = require('./app');
const logger = require('./logger');

const API_PORT = process.env.API_PORT || 4000;

async function start() {
  const app = createApp();
  const httpServer = http.createServer(app);

  // ── Start listening ────────────────────────────────────────────────────────
  httpServer.listen(API_PORT, () => {
    logger.info(`Visualizer backend running at http://localhost:${API_PORT}`);
  });

  // ── Graceful shutdown ──────────────────────────────────────────────────────
  process.on('SIGINT', () => {
    logger.info('Closing server...');
    httpServer.close(() => {
      logger.info('Server closed. Goodbye!');
      process.exit(0);
    });
  });
}

start().catch((err) => {
  logger.fatal({ err }, 'Failed to start Visualizer backend');
  process.exit(1);
});
