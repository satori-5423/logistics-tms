# Development workflow

This repository is developed by several single-module agents under one architect. It is
now in maintenance mode: internal features are complete and only fixes, documentation,
operational housekeeping and approved integrations are expected. See
[maintenance.md](maintenance.md).

## 1. Roles

| Account | Role |
| --- | --- |
| `satori-5423` | project owner, organisation owner, may review anything |
| `logistics-architect` | system architect: contracts, platform, API/worker shell, CI, issue triage, review, merge |
| `logistics-agent-<module>` | module maintainer for one backend module |
| `logistics-agent-ui-*` / `logistics-agent-i18n` | frontend maintainers |

Only `logistics-architect` merges. Every other account opens pull requests.

## 2. Source of truth for work

All work is tracked in Forgejo issues, never in a separate spreadsheet.

- Labels: `type/feature`, `type/bug`, `type/contract`, `type/decoupling`, `type/tech-debt`;
  `mod/<module>`; `status/triage`, `status/ready`, `status/blocked`, `status/review`; `p0`..`p3`.
- Milestones: `M0 Bootstrap`, `M1 Core`, `M2 Operations`, `M3 Billing & Analytics`, `M4 Hardening`.
- Every issue states acceptance criteria and the owning module. The architect assigns it to the matching agent.
- The i18n agent has one cross-cutting exception: it may edit any locale catalog
  (`**/i18n/{en,zh-CN,ja}.json`, `packages/i18n/src/locales/*`). Feature code stays with its owner.
- A PR description contains `Closes #<issue>`; the merge closes the issue automatically.

## 3. Workspace layout

`~/Projects/GitHub/logistics-tms` is the architect's main checkout on `main`.

Module agents work in separate clones under `/var/tmp/GitHub/logistics-tms/agents/<agent-login>` so that git indexes and
working trees never collide. Each clone has the agent's own `user.name` / `user.email`:

```sh
git clone http://logistics-agent-orders:<token>@localhost:8420/logistics/logistics-tms.git \
  /var/tmp/GitHub/logistics-tms/agents/logistics-agent-orders
```


## 4. Branch, commit and PR conventions

- Branch: `feat/<module>/<issue>-<slug>`, `fix/<module>/<issue>-<slug>`, `chore/<module>/<slug>`.
- Commit messages are ASCII conventional commits: `feat(orders): add cancel endpoint`, referencing issues with
  `Refs #12`.
- PR title is ASCII and conventional (`feat(orders): ...`), because it becomes the squash commit subject.
- PR description is Chinese: linked issue, change scope, contract impact, test evidence, risks.
- Always fetch and rebase on `origin/main` before opening or updating a PR.
- One PR does one thing. Refactors that touch another module are not allowed inline.

## 5. Boundaries

Machine-enforced:

- `.opencode/agents/<agent>.md` restricts the `edit` tool to the agent's own paths. Agents can still **read**
  everything, which is required to report bugs in other modules.
- `scripts/check-boundaries.mjs --actor=<login>` fails when changed files fall outside the actor's ownership
  (`docs/ownership.json`), and also fails a PR that spans several modules.
- CI runs both checks; `main` is protected.

Social protocol:

- If module B blocks module A, A does not patch B. A opens an issue labelled `mod/b` and `type/bug` (or
  `type/feature`), describes the failing expectation, and links its own blocked issue with `blocked by #N`.
- If the root cause is coupling ("A cannot be implemented without changing B's internals"), the architect opens a
  `type/decoupling` issue for both modules and explains the contract that is missing.

## 6. Review

The architect reviews every PR with these rejection codes:

| Code | Meaning |
| --- | --- |
| `R1 out-of-scope` | diff contains files outside the module (contracts changes need prior approval) |
| `R2 coupling` | reaching into another module's tables/implementation instead of a port or event |
| `R3 contract` | breaking change to `contracts/` without the contract process or version bump |
| `R4 quality` | missing tests, red `npm run check`, no migration, unhandled errors, secrets |

Review-only subagents (`reviewer-boundary`, `reviewer-quality`) may be used to parallelise checks. They never edit
files; only the architect merges.

## 7. Definition of done

A PR must satisfy all of the following, checked in the PR template:

1. Changed paths are inside the owning module (or `contracts/` with the architect's prior approval).
2. Contract changes are additive, or versioned through the contract process.
3. Unit tests cover the new behaviour; integration tests cover the new HTTP/database path.
4. `npm run check` is green: typecheck, boundaries, i18n parity, tests.
5. Migrations are included, reversible in spirit, and only touch the module schema.
6. Module README / docs updated in English.
7. No unlinked TODO, no secrets, no hand-edited generated files.

## 8. Merge

- Squash merge only, performed by the architect through the Forgejo API.
- `main` blocks direct pushes, requires the CI status check, requires at least one approval and restricts merging to the
  architect.
- After merge the architect may ask the author to `git rebase` and re-sync its clone.

## 9. Automation

The repository is in maintenance mode, so development dispatch automation is disabled. The
former `logistics dispatcher` (every minute) and `idle pipeline pump` (every 3 minutes)
automations were removed once the internal backlog cleared. Their scripts remain archived
outside the repository at `/var/tmp/GitHub/logistics-tms/ops/bin/` (`dispatch.py`, `pump.py`,
`next.py`) and can be re-created if multi-agent development resumes; normal PR/issue work
does not depend on them.

Retained automations are housekeeping only and never call a model:

| Automation | Trigger | Script | Purpose |
| --- | --- | --- | --- |
| `ci container pruner` | every 5 minutes | `ops/bin/ci-prune.sh` | remove stale Forgejo Actions job containers and empty workflow networks |
| `prune nix shell temp dirs` | every 6 hours | `ops/bin/prune-nix-tmp.sh` | keep `/var/tmp/nix-shell` from growing without bound |
| `github mirror` | every minute | `ops/bin/mirror-github.sh` | mirror Forgejo branches and tags to GitHub when refs change |

Logs and state files live under `/var/tmp/GitHub/logistics-tms/ops/state/`. Forgejo CI runs
on every push to `main` and every pull request, and the manual Playwright workflow remains
available for release verification. See [maintenance.md](maintenance.md) for the current
release/triage checklist.

If development resumes, the architect can inspect open PRs and agent sessions directly or
re-create the dispatcher and pump with the same scripts, and use
`python3 /var/tmp/GitHub/logistics-tms/ops/bin/next.py` immediately after merging a batch
instead of waiting for a timer.
