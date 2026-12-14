# ADR 0003 — Staged promotion `chore/typescript-migration` → `dev` → `main`

- **Status:** Accepted (spec #14 branch model, amended Dec 2026; first executed Phase 10, #29)
- **Date:** 2026-12-15

## Context

`main` is production: Vercel deploys the frontend from `main`, Render
deploys the backend from `main` via the repo `Dockerfile`. The
TypeScript migration (spec #14) is a zero-behavior-change conversion
whose risk is dominated by build/deployment mechanics, so it must not
reach production in one step. Separately, `dev` carried one unique
commit (`446df44`, Dec 2026) rewriting 52 files' line endings to CRLF;
merging the migration into un-reset `dev` would conflict everywhere
and spray EOL churn into the eventual `main` merge.

## Decision

- Promotion is staged with a full gate at each step (Gate A on #14):
  `chore/typescript-migration` → (Gate A) → `dev` → (soak Gate B) →
  `main` (Gate C). Nothing reaches `main` until the migration is
  complete and battle-tested through both gates.
- `main` stays frozen and deployable throughout. Urgent `main` fixes
  are cherry-picked **into** `dev` and `chore/typescript-migration`,
  never the reverse.
- All migration work lands on `chore/typescript-migration` via phase
  PRs targeting it (never `main`), each phase leaving a checkpoint
  tag `ts-phase-<n>` on its green commit. Agents open PRs with
  verification evidence; **maintainers merge** — agents never merge.
- Promotions themselves merge with **merge commits** (not squash), so
  the full phase history and tags remain reachable from `dev`/`main`.
- `dev` hygiene before first promotion: reset `dev` to current
  `main` with explicit maintainer approval (done for Phase 10 after
  auditing `446df44` to its two semantic hunks), so the promotion
  diff contains only migration files and no EOL churn.
- CI (`verify.yml` runs `npm run verify`) triggers on the migration
  branch, `dev`, and `main`, so each gate step is machine-checked,
  not just manually evidenced.
- Rollback ladder: phase → reset to checkpoint tag · Gate A/soak
  failure → revert the merge on `dev` (or reset `dev` to last-good
  `main`/tag) · production issue → revert the merge commit on `main`.
  Abort before Phase 12 = delete `chore/typescript-migration`;
  `main` never moved.

## Consequences

- Production sees the migration only after a full local gate plus a
  `dev` soak (Vercel Preview for the frontend; Docker smoke from the
  `dev` checkout for the backend).
- Promotion PRs are long-lived visibility artifacts: the
  `migration → dev` PR opens at Phase 10 and `dev → main` at
  Phase 12; each merges once, only when its gate passes.
- The migration branch is temporary infrastructure: it is deleted at
  Gate C once `dev` and `main` carry the merged history.
