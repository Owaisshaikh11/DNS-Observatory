# ADR 0004 — `exactOptionalPropertyTypes` deliberately off during migration

- **Status:** Accepted (spec #14, decision Q19; revisit tracked as #11)
- **Date:** 2026-12-15

## Context

Q19 set the end-state compiler flags: `strict` plus
`noUncheckedIndexedAccess`, `isolatedModules`,
`verbatimModuleSyntax`, and `noFallthroughCasesInSwitch` from day
one — with `exactOptionalPropertyTypes` deliberately **OFF**. The
JavaScript originals (and the wire shapes they produce) freely
interchange absent keys and present-but-`undefined` values: e.g.
engine parallel queries carry `resolvedOverTcp`/`failureReason` as
present-but-undefined on the UDP-success path, while other variants
omit keys entirely (see `app/shared/contracts.ts` and `GLOSSARY.md`).

## Decision

- `exactOptionalPropertyTypes` stays `false` in `tsconfig.base.json`
  for the whole migration. The shared contracts photograph this
  variance faithfully (required `T | undefined` fields where the key
  always exists in-process; optional fields where it may be absent)
  instead of forcing one convention mid-conversion.
- This is a deferral, not a rejection: once the migration is complete
  and the contracts are stable on `main`, enabling the flag is
  revisited as its own type-only change under #11, with every site
  judged on whether the key should be absent or explicitly
  `undefined` in the JSON the API actually serves.

## Consequences

- Optional-property mistakes that `strict` alone cannot catch remain
  possible until #11 lands; the characterization fixtures, not the
  compiler flag, are what pin today's key presence/absence behavior
  during the migration.
- Enabling the flag later must not change serialized output: JSON
  drops `undefined` values, so any normalization belongs in the
  contract review for #11, evidenced against the same fixtures.
- The sibling exemption for the server project
  (`verbatimModuleSyntax: false`, ADR 0001) is unrelated to this
  decision and is governed by the Q19 amendment on spec #14.
