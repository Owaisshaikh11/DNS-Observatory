# ADR 0001 — Server TypeScript compiles to CommonJS, mirroring into `app/server-dist/`

- **Status:** Accepted (spec #14, decisions Q8/Q9/Q17; implemented Phase 4, #23)
- **Date:** 2026-12-15

## Context

The server ran as plain JavaScript under `node app/server/index.js`, with
`__dirname`-relative paths (`../dist` for the frontend build,
`data/geoip/` for the MaxMind databases) resolved from the source
layout. Converting the server to TypeScript had to preserve the runtime
model exactly: same entry behavior, same relative-path resolution, same
Docker/Render deployment — with no ESM conversion and no runtime
TypeScript loaders (no `tsx`, no Node type-stripping) in production.

## Decision

- `tsc` compiles server TypeScript to **CommonJS** JS
  (`module: commonjs`, target ES2022; `app/server/tsconfig.json`).
- `rootDir` is `app/`, so output mirrors the source layout into the
  gitignored `app/server-dist/`: the production/dev entry is
  `app/server-dist/server/index.js`, and `../dist` / `data/geoip`
  resolve identically to the JavaScript layout. `app/shared/` is part
  of the server project for the same reason (type-only import).
- A CommonJS marker `package.json` is written into `server-dist/`
  (`scripts/write-server-dist-package-json.js`) so emitted JS is never
  treated as ESM under `app/`'s `"type": "module"`. The dev wrapper
  (`scripts/dev-server.js`) re-asserts the marker before loading the
  artifact, so a mid-session clean cannot strand fresh emits.
- Dev runs the exact production artifact: `tsc --watch` recompiles,
  `node --watch` runs the compiled entry (Q17).
- The Docker builder stage runs `tsc`; the runner copies
  `app/server-dist/` plus the frontend `app/dist/` and starts
  `node app/server-dist/server/index.js`. No compiled artifacts are
  committed.
- Because the server compiles to CommonJS without `esModuleInterop`,
  libraries with `export =` declarations (`express`, `cors`, `pino`,
  `pino-http`) are consumed with `import = require(...)`. ESLint
  permits this idiom for `app/server/**` only (see `eslint.config.js`
  and `MIGRATION_WAIVERS.md`).
- TS 6 with `verbatimModuleSyntax` (base `true`) rejects ESM
  `import`/`export` syntax in CommonJS files, so the server project
  is exempt from that one flag under the recorded Q19 amendment
  (Phase 8, #27). Sources still write explicit `import type` for every
  type-only import. Tracked by #36.

## Consequences

- Production, Docker, and dev all execute the same compiled artifact;
  what `npm run verify` smokes is what Render runs.
- Server ESM conversion is explicitly out of scope for the migration
  and tracked separately (#12). If it is ever adopted, this ADR and
  the `verbatimModuleSyntax` exemption are revisited together.
- `app/server-dist/` is a pure build product: always regenerable via
  `npm run build:server`, never edited by hand, always gitignored
  (kept in sync between `.gitignore` and `eslint.config.js`).
