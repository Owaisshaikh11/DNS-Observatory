# Migration waivers (spec #14, Q1/Q3)

Temporary strictness waivers taken during the TypeScript migration.
Each entry records why the end-state rule cannot hold yet and how it
exits. The running count must reach **zero** before Gate A
(Phase 10, #29) — application code merges with no waivers.

**Running waiver count: 0**

No active waivers. Application code (frontend, server, shared
contracts) merges with zero implicit/explicit `any` waivers and zero
compiler/lint waivers.

## Closed Waiver 1 — server project `verbatimModuleSyntax` override

- **Was:** `app/server/tsconfig.json` set `"verbatimModuleSyntax": false`
  (base remains `true` in `tsconfig.base.json`; the frontend and test
  projects keep it) because TypeScript 6 rejects ESM
  `import`/`export` syntax in CommonJS files under the flag
  (TS1295/TS1287), and the server compiles to CommonJS per Q8/Q9.
- **Exit (Phase 8, #27):** closed by a recorded Q19 amendment on
  spec #14 (https://github.com/Owaisshaikh11/DNS-Observatory/issues/14#issuecomment-7677291166)
  exempting the server project from `verbatimModuleSyntax` for as
  long as it compiles to CommonJS — converting the temporary waiver
  into a sanctioned exemption, so the count reaches zero. The
  override itself stays in `app/server/tsconfig.json`. Sources still
  write explicit `import type` for every type-only import,
  preserving the flag's intent where the compiler allows it.
  Revisit only if #12 (server ESM conversion) is ever adopted.
  Tracked by standalone Q15 issue #36.
- **Impact:** a future server file could value-import a type-only
  symbol without a compile error (it would still fail at runtime /
  lint review). No runtime behavior change.
- **Related lint configuration (sanctioned, not a waiver):**
  `@typescript-eslint/no-require-imports` is off for
  `app/server/**/*.ts` only in `eslint.config.js`. The server
  compiles to CommonJS without `esModuleInterop`, and
  express/cors/pino/pino-http/`./logger` use `export =` types, so
  `import = require(...)` is the correct interop idiom there. This
  suppresses a style rule only — no type checking is weakened.
