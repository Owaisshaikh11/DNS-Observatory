## Pull requests — agents never merge

Agents must **never merge pull requests** — no manual merge, no auto-merge, regardless of checks, reviews, or gate evidence passing. Agents may only create branches and open pull requests properly: correct base branch, scoped to the ticket, with verification evidence linked. Merging is maintainer-only, after the maintainer has verified the code themselves. Leave every PR open, report its link/number, and stop. Phase tickets' "merge it" done-when steps are maintainer actions, not agent actions.

Separate branches and PRs exist **only for proper ticket/issue implementations**. Trivial changes (doc/rule tweaks, small fixes) must not get their own branch or PR — land them as a single direct commit on the working branch (`chore/typescript-migration` in this repo).

## Agent skills

### Issue tracker

Issues and specs live as GitHub issues in Owaisshaikh11/DNS-Observatory (via the gh CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

Default canonical vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout: root `GLOSSARY.md` + `docs/adr/`. See `docs/agents/domain.md`.
