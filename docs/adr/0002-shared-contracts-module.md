# ADR 0002 — One type-only shared contracts module for frontend and server

- **Status:** Accepted (spec #14, decisions Q11/Q22/Q31; photographed Phases 1–4, #20–#23)
- **Date:** 2026-12-15

## Context

The migration's equivalence contract (spec #14) covers wire shapes:
DNS packets, trace hops, cache entries, GeoIP results, and benchmark
results are produced by the server and consumed, often field-by-field,
by the frontend. The two tsconfigs (frontend bundler resolution,
server CommonJS) must agree on those shapes exactly — including
historical warts — or "zero behavior change" cannot be type-checked.

## Decision

- A single **type-only** module, `app/shared/contracts.ts`, is the
  home for every cross-boundary shape: the five packet variants, the
  hop union (`CLIENT`/`LOCAL`/`ROOT`/`TLD`/`AUTH`/`CNAME_REDIRECT`),
  `TraceResult | CacheHitTraceResult` (`AnyTraceResult`), per-type
  resource-record `value` unions, and the distinct GeoIP shapes
  (`HopGeo`, `GeoIpResult`, `CnameHopGeo`). Both tsconfigs include
  `app/shared/**`; the module emits nothing at runtime.
- Types **photograph today's wire/consumption exactly, warts
  included**: present-but-undefined keys, absent-key variants
  (`EdnsInfo`'s `{ present: false }`), name-vs-number opcode/rcode
  fields, and partial SOA shapes are all represented as observed and
  are pinned by the Phase 0 characterization fixtures. Terms are
  defined in `GLOSSARY.md`.
- **No TypeScript `enum`s anywhere.** Enumerations are literal unions
  (`as const` objects where a value is needed), per Q31.
- `ALL` is an **HTTP/frontend pseudo-type** (`HttpRecordTypeName`),
  never a wire type. `WireRecordTypeName` (`Exclude<..., 'ALL'>`) is
  what packets and parallel queries carry.
- A change to a shape in `contracts.ts` is a contract change: it needs
  fixture evidence and, if it alters behavior, a recorded amendment
  on spec #14 first (abort/escalation rule) — never a silent fix.

## Consequences

- Drift between producer and consumer is a compile error in one of
  the two projects, caught by `npm run typecheck`.
- Historical quirks stay visible and typed rather than being
  "cleaned up" as a side effect of conversion; deliberate cleanup is
  post-migration work with its own issues (e.g. #33).
- New cross-boundary shapes belong in `contracts.ts` from the start;
  duplicating a shape in frontend or server code is a review defect.
