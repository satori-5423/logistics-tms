# Maintenance guide

The logistics TMS is in maintenance mode. The internal product is feature-complete and
released; remaining work is limited to fixes, dependency/security upkeep, documentation,
operational housekeeping and deferred third-party integrations.

## Current baseline

- Latest release tag: `v1.16.0`.
- `main` is expected to stay green on local `npm run check` and Forgejo CI.
- Open issues are `status/blocked` external integration items only. There is no internal
  backlog and no active module dispatch pipeline.
- Root READMEs (English, Simplified Chinese, Japanese) and `docs/` are architect-owned and
  must stay in sync with the code and the demo stack.

## Maintenance rules

1. Every change goes through a feature/fix branch and a pull request; the architect reviews
   with R1-R4 and squash-merges. Do not push directly to module branches or `main` unless
   the change is an architect-owned docs/shared fix.
2. `TMPDIR=/var/tmp/nix-shell nix develop -c npm run check` must be green before merge.
   Never run the host Node/npm or install tools outside `flake.nix`.
3. One PR does one thing. Include a regression test for every bug fix. Update migrations only
   with forward-fix migrations; never edit applied migration files.
4. New or changed HTTP routes require `node scripts/check-routes.mjs --write` and an updated
   `docs/route-inventory.md`.
5. New UI text requires English, Simplified Chinese and Japanese catalogs; UI changes need a
   focused UX check and, for shared/auth pages, accessibility and visual baselines.
6. Keep code, comments, docs and commit messages ASCII English. Root README translations and
   locale catalogs are the localized exceptions. PR and issue descriptions are Chinese.
7. Never use the `question` tool or wait interactively. Record decisions as issue/PR comments.

## Deferred integrations

The remaining open issues are third-party or external-infrastructure integrations, blocked
until provider decisions, accounts or infrastructure exist. Examples include:

- identity: OIDC/SSO;
- storage and delivery: S3-compatible object storage, SMS and email providers;
- transport and tracking: GPS/maps/geocoding, static map previews, ELD, driver navigation
  handoff, route-deviation detection with external route geometry;
- commerce and documents: payment gateway, e-invoice, OCR, customs/EDI formats, label
  printing hardware, WMS hardware integration;
- enterprise: ERP connectors (SAP/Odoo), BI/warehouse exports, scheduled report delivery,
  WeChat/DingTalk notifications;
- observability: OpenTelemetry tracing and dashboards.

When a provider is selected, unblock the corresponding `#N` issue, record credentials and
environment requirements there, assign the owning module agent and restart the normal
PR workflow. Do not add ad-hoc partial integrations without an associated issue.

## Triage and fixes

- Reproduce locally against the Docker demo stack or a seeded dev database.
- Open or reuse an issue with module label, severity and reproduction steps; link it from the
  fix PR with `Closes #N` (or `Part of #N` for multi-module work).
- For multi-module changes, split by module ownership and have each module agent open its
  own PR; the architect merges in dependency order and regenerates the route inventory if
  needed.
- After merge, confirm Forgejo CI is green and the main checkout is synced.

## Release and post-release checklist

Use an annotated tag on a clean `main` commit whose CI and local checks are green:

```sh
git fetch origin
git rebase origin/main
TMPDIR=/var/tmp/nix-shell nix develop -c npm run check
git tag -a v1.16.1 -m "v1.16.1: short scope summary"
git push origin v1.16.1
```

Then:

1. Rebuild and start the demo stack: `docker compose up -d --build`.
2. Verify migration completion and health: admin `:18080`, customer `:18081`, driver
   `:18083`, API `:18082` and `GET /health`.
3. For user-visible changes, run a focused UX audit reusing `#811` (or a new issue if `#811`
   is closed) and record findings there.
4. Update `docs/releases.md` or module docs if the release changes documented behaviour.

## Routine operations

- Health: `curl -fsS http://127.0.0.1:18082/health`; authenticated dependency snapshot:
  `GET /api/v1/platform/health`; metrics: `GET /metrics`.
- Logs: `docker compose logs --tail=200 api worker`; platform health shows outbox backlog and
  storage warnings.
- Backup drill: `TMPDIR=/var/tmp/nix-shell nix develop -c npm run db:backup-drill`.
- Incident procedures and escalation notes live in [docs/ops/on-call.md](ops/on-call.md).
- Demo data reset: `docker compose down -v && docker compose up -d --build`.

### Retained automations

The development dispatcher and idle pipeline pump were removed when the pipeline entered
maintenance mode. Retained housekeeping automations (Asia/Shanghai):

| Automation | Interval | Purpose |
| --- | --- | --- |
| `ci container pruner` | 5 minutes | remove stale Forgejo Actions job containers and empty workflow networks |
| `prune nix shell temp dirs` | 6 hours | keep `/var/tmp/nix-shell` from filling the disk |
| `github mirror` | 1 minute | keep the external GitHub mirror in sync when refs change |

Logs and state for these scripts and the archived development scripts live outside the
repository under `/var/tmp/GitHub/logistics-tms/ops/` (`bin/`, `state/`). The Forgejo CI
workflow and manual Playwright workflow remain active for pull requests and releases.

## Security and dependencies

- CI runs `npm audit --omit=dev --audit-level=high`; patch high/critical production
  advisories promptly and keep `flake.lock` updated deliberately.
- `npm run check:secrets` scans tracked files; never commit credentials, tokens or `.env`
  files. Runtime secrets belong in the deploy environment, and Forgejo tokens stay in the
  external ops credentials file.
- Keep demo credentials documented only for the local demo stack; production deployments
  must override `JWT_SECRET`, database credentials and CORS origins.
- Tenant deletion and retention operations require explicit `dryRun: false` and
  `platform:admin`; never run destructive deletion against the demo tenant.

## Exiting maintenance mode

Maintenance ends when an external integration is approved. Unblock its issue, confirm
environment/provider access, re-enable development dispatch automation if multi-agent
parallel work resumes, and return to the workflow in [docs/workflow.md](workflow.md) and
release cadence in [docs/releases.md](releases.md).
