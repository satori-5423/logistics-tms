# ADR 0006: Development, CI and local operations

Status: accepted, 2026-12-09

## Context

The whole project runs on one workstation: Forgejo, its Actions runner, Postgres, the API, the worker and two Vite apps.
The setup must be reproducible without turning the machine into a snowflake.

## Decision

### Developer environment

- `flake.nix` pins Node 24, Postgres 18 client, Playwright browsers and common tools. `nix develop` is the entry point.
- Dependencies are installed with `npm ci` / `npm install` at the repository root (npm workspaces).
- The API and two web apps run as local processes (`npm run dev:*`); nothing needs Docker for normal development.

### Infrastructure

- Forgejo 17 and `forgejo-runner` v12 live in `~/Dockers/Forgejo/docker-compose.yml`.
- The runner shares the compose network so job containers can resolve `forgejo:3000`; the service container for CI is
  created per job on that network.
- **Runner capacity is 1.** With a shared network, two concurrent jobs would register the same `postgres` service alias
  and could connect to each other's database. Serialising jobs removes that class of flakiness; local CI latency is
  acceptable.
- The application database is the existing `pgsql` container, database `logistics`, role `logistics_app`. The project
  does not create another database server.

### Ports

| Service | Port |
| --- | --- |
| Forgejo web / SSH | 8420 / 8422 |
| Postgres | 5432 |
| API | 18082 |
| Admin console (Vite) | 18080 |
| Customer portal (Vite) | 18081 |
| Mailpit | 18025 |

### Secrets

- Forgejo accounts and tokens live in `~/.config/logistics-agents/credentials.env` (0600), never in the repository.
- JWT secret defaults to a development value and must be overridden outside local use.
- Agents obtain their token through `~/.config/logistics-agents/bin/forgejo.sh`, which reads the file based on the clone's git identity.

### Data and backups

- Forgejo data is the `forgejo-data` volume.
- Application data is the `pgsql` volume. A logical backup is `pg_dump -U satori logistics`.

## Consequences

- CI jobs queue behind each other. If parallelism matters later, give the runner a dedicated network and expose Forgejo
  through a resolvable hostname instead of sharing `forgejo_default`.
- A fresh machine needs: Docker, Nix, the compose file, the credentials file and this repository.

## Amendment: maintenance phase (2026-12-16)

- There are now three Vite apps: admin console (`18080`), customer portal (`18081`) and
  driver PWA (`18083`); the API remains on `18082`.
- Operational scripts, credentials and automation state live under
  `/var/tmp/GitHub/logistics-tms/ops/` (`bin/`, `credentials.env`, `state/`), not under
  `~/.config/logistics-agents/`. Agent tokens are resolved by login from that credentials
  file.
- CI runs the full `npm run check` gate (including secret scan and route inventory),
  frontend build budgets, dependency audit and the migration/seed smoke test.
- The Docker demo stack (`docker compose up --build`) serves all three web apps behind one
  nginx container and seeds the same dataset as `npm run db:seed`.
- Maintenance-phase automation is limited to housekeeping and mirroring; see
  [../maintenance.md](../maintenance.md) and [../workflow.md](../workflow.md).
