# Architecture

## 1. Goal

Build a logistics system that many agents can work on in parallel without stepping on each other. Concurrency is
achieved with hard module boundaries, a thin shared contract layer, and automated checks, not with conventions alone.

## 2. Shape

A modular monolith: one deployable API and one worker, composed at startup from modules under `modules/`. This keeps
local development, integration and CI cheap while still giving every module an explicit, enforceable boundary.

```
                    +-------------------+
                    |     contracts     |  DTOs, events, ports, permissions
                    +---------+---------+
                              |
   +-------------+------------+------------+-------------+
   |             |                         |             |
 orders       inbound                   transport      billing
   |             |                         |             |
   +------ ports (sync) + events (async) --+-------------+
                              |
                     +--------+--------+
                     |   apps/api       |  composition root
                     |   apps/worker    |  outbox consumer
                     +-----------------+
```

## 3. Module anatomy

Every module exports one `AppModule` (`contracts/src/module.ts`):

```ts
interface AppModule {
  name: ModuleName;
  migrationsDir: string;
  createPorts?(base, ports): Partial<Ports>;
  registerRoutes(app, ctx): void;
  createEventHandlers?(ctx): Record<string, EventHandler>;
}
```

The composition root discovers modules by reading `modules/`, sorts them by `MODULE_NAMES`, builds ports in that order,
then registers routes and event handlers. There is **no shared registry file**: adding a module never forces another
module to change.

### Rules

1. A module only imports `@logistics/contracts` and `@logistics/module-platform` (the shared platform package). It never imports
   another business module.
2. A module only touches its own Postgres schema. No cross-schema foreign keys.
3. Synchronous collaboration happens through ports (`contracts/src/ports.ts`). Asynchronous collaboration happens
   through domain events (`contracts/src/events.ts`).
4. A module stores the identifiers of other modules' aggregates but not their data, except deliberate snapshots such as
   an order line's item name.

## 4. Contracts

`contracts/` is owned by the architect and read-only for module agents. It contains:

- `dto.ts` - zod schemas that are the single source of truth for API payloads and generated clients,
- `events.ts` - event names, payload schemas and versions,
- `ports.ts` - the synchronous interfaces modules implement and consume,
- `auth.ts` - roles and permission codes,
- `module.ts` - the `AppModule` shape, `Db`, `Clock`, `AppConfig`.
- `common.ts` - ids, pagination, money, error codes and `AppError`.

Contract changes are additive by default. A breaking change requires a `type/contract` issue, a version bump and the
architect's approval.

## 5. Persistence

One Postgres database, one schema per module. Migrations are plain SQL under `modules/<name>/db/migrations/` and are
applied in lexical order by `scripts/db-migrate.mjs`; applied files are recorded in `public._migrations`.

Money is stored in integer minor units plus an ISO currency code. Timestamps are `timestamptz`; calendar dates are
`date`. Every aggregate carries `tenant_id`.

## 6. Events and the outbox

Producers write events into `platform.outbox` in the same transaction as the state change. `apps/worker` claims due
rows with `for update skip locked`, calls every registered handler, and records success or an exponential backoff.
Handlers must be idempotent: an event may be delivered more than once.

Current flow:

```
order.created -> (consumers: none yet)
order.allocated -> ...
order.shipped -> ...
shipment.delivered -> orders marks order DELIVERED
                    -> outbound marks shipment DELIVERED
                    -> billing creates a freight charge
```

## 7. Multi-tenancy

Single database, shared schema per module, `tenant_id` on every row. `AppConfig.defaultTenantId` is the demo tenant;
the JWT carries the tenant of the authenticated user, and handlers always receive `tenantId` explicitly. The customer
portal is scoped by `customer_id`, not by tenant, so a customer only ever sees its own orders.

## 8. Auth

`platform` owns users, roles and permissions. Passwords are scrypt hashed (`modules/platform/src/password.ts`).
`POST /api/v1/auth/login` issues a 12h HS256 JWT. The API resolves the principal on every request and modules guard
routes with `requirePermission(...)`. Customer accounts additionally require `customer_status = 'active'` and a bound
`customer_id`.

## 9. Frontend

Two independent Vite applications built from shared packages:

- `packages/ui-kit` - MUI theme, `AppShell`, `Page`, `DataTable`, `StatusChip`, language switcher,
- `packages/i18n` - i18n core, shared bundles, three locales,
- `packages/api-client` - typed fetch client.

Feature routes are auto-discovered with `import.meta.glob`, so adding a feature does not require editing a shared route
table. Locale catalogs live next to their feature (`features/<name>/i18n/{en,zh-CN,ja}.json`) and are merged at startup;
`packages/i18n` validates parity in CI.

The internal console and the customer portal are separate apps with separate ownership, so UI work never funnels
through a single agent.

## 10. API conventions

- Base path `/api/v1`, JSON only, bearer tokens.
- Errors: `{ "error": { "code", "message", "details" } }`, codes from `ApiErrorCodeSchema`.
- Pagination: `{ items, page, pageSize, total }`.
- Public endpoints are limited to `GET /api/v1/public/tracking/:waybillNo`.
- Health: `GET /health`.
