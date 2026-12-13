/**
 * Dev entry for the watch-compile loop (spec #14 Q17): under
 * `npm run dev`, `node --watch` runs this file while
 * `tsc --watch` recompiles app/server into app/server-dist.
 *
 * It re-asserts the CommonJS marker (see
 * write-server-dist-package-json.js) before loading the exact
 * production entry artifact, so a mid-session clean of
 * server-dist cannot strand freshly emitted JS under app's
 * `"type": "module"` package.json. The marker write is
 * idempotent (no-op when already correct), so it cannot churn
 * node --watch into a restart loop. Production and
 * `npm run start:server` run app/server-dist/server/index.js
 * directly; this wrapper is dev-only and adds no behavior —
 * signals, logging and lifecycle stay in index.ts, same process.
 */
require('./write-server-dist-package-json.js');
require('../app/server-dist/server/index.js');
