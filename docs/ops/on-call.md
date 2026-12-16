# On-call runbook

Operational guide for the logistics TMS single-host Docker deployment and the
local development stack. Keep changes small, verify health checks, and record
incidents in the platform audit trail where possible. Maintenance-phase triage,
automation and release steps are in [../maintenance.md](../maintenance.md).

## Service topology

- `api` - Fastify HTTP API (`API_PORT`, default `18082` locally); exposes
  `/health`, `/metrics`, and module routes under `/api/v1`.
- `worker` - outbox dispatcher and background jobs; shares the same image and
  `DATABASE_URL` as the API.
- `web` - Nginx serving admin (`18080`), customer (`18081`) and driver
  (`18083`) frontends.
- `db` - PostgreSQL 18 with schemas owned by each module.
- `migrate` - one-shot migration and seed job; it must complete successfully
  before `api` and `worker` start.

## First checks

```sh
docker compose ps
curl -fsS http://127.0.0.1:18082/health
curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:18080/
docker compose logs --tail=200 api worker
```

Useful authenticated dependency health snapshot:

```sh
curl -fsS "$BASE_URL/api/v1/platform/health" \
  -H "Authorization: Bearer $ADMIN_TOKEN"
```

`GET /health` only verifies the API can query the database. A degraded outbox
or storage warning appears in the platform health endpoint and in worker logs.

## Common incidents

### API unhealthy or 5xx spike

1. Check `docker compose ps` and `docker compose logs --tail=200 api`.
2. Confirm `db` is healthy: `docker compose exec db pg_isready -U logistics_app -d logistics`.
3. Check recent deploys and migrations; an unfinished `migrate` container keeps
   the API unavailable.
4. Restart only the failing service: `docker compose restart api` (or `worker`).
5. If a migration failed, stop traffic to the API, inspect the migration log,
   and roll back with a forward-fix migration; never edit applied migrations.

### Outbox backlog or webhook failures

1. Inspect worker logs and the platform health snapshot (`outbox.pending`,
   `oldestAgeSeconds`).
2. Confirm the worker container is running and shares `DATABASE_URL`.
3. Webhook delivery errors are visible in
   `GET /api/v1/platform/webhooks/:id/deliveries`; secrets are never returned.
4. Failed deliveries can be retried by the worker dispatch loop; avoid manual
   row deletion unless directed by the incident owner.

### Login throttling or lockouts

- Login has per-IP and per-account sliding windows plus 5-failure lockout and
  TOTP support. Check `Retry-After` and API logs before unlocking accounts.
- For a test/demo stack, restarting the API clears in-memory rate-limit state.
  Do not disable limits in production; tune `AUTH_*_LIMIT` environment
  variables if needed.

### Storage or upload failures

- Check the `uploads` volume and `MAX_UPLOAD_BYTES` (default 10 MB).
- Signed URLs expire after 5 minutes; regenerate them instead of sharing
  bearer tokens.
- Verify `UPLOAD_DIR` is writable inside both `api` and `worker`.

### Frontend unavailable

- The web container serves static builds for all three portals. Check Nginx
  logs and confirm the image tag matches the running API version.
- Clear a bad PWA cache by unregistering the service worker or redeploying the
  web image; API calls must always hit the network.

## Backup and restore drill

Run backups from the host, not inside the API container:

```sh
docker compose exec -T db pg_dump -U logistics_app -d logistics > backup.sql
```

Restore into a temporary database and compare key table counts before touching
production:

```sh
docker compose exec -T db createdb -U logistics_app logistics_restore
docker compose exec -T db psql -U logistics_app -d logistics_restore < backup.sql
```

For a repeatable drill (dump -> restore into a temporary database -> compare
key table row counts -> drop temporary database), run:

```sh
TMPDIR=/var/tmp/nix-shell nix develop -c npm run db:backup-drill
```

The script requires `DATABASE_URL` (the dev shell default is used otherwise),
a database role allowed to create/drop temporary databases, and `pg_dump`/`psql`
from the flake; it exits non-zero on any count mismatch or tool failure.

The application does not run destructive tenant deletion automatically;
retention cleanup is dry-run by default and requires explicit `dryRun: false`
with `platform:admin`.

## Deploy and rollback

- All changes must pass `TMPDIR=/var/tmp/nix-shell nix develop -c npm run check`
  (typecheck, boundaries, i18n, ASCII, secret scan, route inventory, tests).
- Build and start: `docker compose up -d --build`; verify `migrate` exited 0
  and all three portals plus `/health` return 200.
- Rollback uses the previous known-good image/tag plus a forward migration if
  the new release added schema; never rewrite migration history on main.
- Feature flags can disable risky tenant features without a redeploy via
  `GET/PUT /api/v1/feature-flags` (tenant admin) or SQL-managed globals.

## Escalation and handoff

Record for the next on-call:

- impact and start time;
- failing service, request path and correlation/request id if present;
- recent deploys or migrations;
- mitigation applied and current health status;
- follow-up issue for root cause and monitoring gaps.
