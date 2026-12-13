# Migration waivers (spec #14, Q1/Q3)

Temporary strictness waivers taken during the TypeScript migration.
Each entry records why the end-state rule cannot hold yet and how it
exits. The running count must reach **zero** before Gate A
(Phase 10, #29) — application code merges with no waivers.

**Running waiver count: 1**

## Waiver 1 — server project overrides `verbatimModuleSyntax`

- **Where:** `app/server/tsconfig.json` sets
  `"verbatimModuleSyntax": false` (base remains `true` in
  `tsconfig.base.json`; the frontend and test projects keep it).
- **Why:** TypeScript 6 rejects ESM `import`/`export` syntax in
  CommonJS files under `verbatimModuleSyntax` (TS1295/TS1287). The
  server compiles to CommonJS per Q8/Q9 (`module: commonjs`, and
  `app/server/package.json` is `"type": "commonjs"`), so converted
  server modules cannot use value imports/exports while the flag is
  on. This is a TS6 + CommonJS interaction, not a code-style choice:
  sources still write explicit `import type` for every type-only
  import, preserving the flag's intent where the compiler allows it.
- **Impact:** a future server file could value-import a type-only
  symbol without a compile error (it would still fail at runtime /
  lint review). No runtime behavior change.
- **Exit:** revisit when the server artifact changes (Phase 4, #23):
  if the end state keeps CommonJS output from CommonJS packages, this
  override is permanent for the server project only and must be
  closed either by a recorded Q19 amendment on spec #14 at Gate A or
  by restructuring (out of scope while #12 keeps ESM conversion
  post-migration). Tracked by a standalone Q15 issue filed with the
  Phase 1 PR.
- **Related lint configuration (not a Q1/Q3 waiver):** the
  `@typescript-eslint/no-require-imports` rule is disabled for
  `app/server/**/*.ts` in `eslint.config.js` (Phase 2). The server
  compiles to CommonJS without `esModuleInterop`, and pino/`./logger`
  use `export =` types, so `import = require(...)` is the correct
  interop idiom there. This suppresses a style rule only — no type
  checking is weakened — and exits together with this waiver.
