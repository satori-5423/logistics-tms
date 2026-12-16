# Module: Platform (kernel)

Tenancy, users, roles, authentication, audit log, document sequences, transactional outbox and file storage. This is
the only module other modules import.

## Auth endpoints

All endpoints are under `POST /api/v1/auth` unless noted.

| Endpoint | Body | Result |
| --- | --- | --- |
| `/register` | `username, email, password, displayName?` | `201 { token, refreshToken, principal }` |
| `/login` | `login, password` | `200 { token, refreshToken, principal }` |
| `/refresh` | `refreshToken` | `200 { token, refreshToken, principal }` |
| `/logout` | `refreshToken` | `204`, revokes the refresh token family |
| `/password-reset/request` | `email` | `202 { ok: true }`, always generic |
| `/password-reset/confirm` | `token, password` | `200 { ok: true }` |
| `/me` | - | `200 { principal, customer }` |

Login is limited per client IP and per account; registration, refresh, logout and password-reset confirmation are
limited per client IP; password-reset requests are limited per client IP and per normalized email. Throttled auth
requests return `403 FORBIDDEN` with `Retry-After`. The full route audit, guard matrix and residual risks are in
[SECURITY.md](./SECURITY.md).

### API rate limiting

Every `/api/v1/` request is guarded by an in-process fixed-minute limit, default 600 requests per minute. The key is
the authenticated principal (`tenantId + userId`/API key); unauthenticated requests use a SHA-256 hash of the
`Authorization` header, falling back to the client IP. A configured tenant `maxRequestsPerMinute` takes priority over
`RATE_LIMIT_PER_MINUTE`; `RATE_LIMIT_PER_MINUTE=0` disables the fallback. Exceeding the limit returns `429` with
`{ "error": { "code": "RATE_LIMITED" } }` and `Retry-After`. Health checks and large downloads (`GET /api/v1/files/:id`, signed file downloads, tracking POD files)
are excluded.

### Refresh tokens

Access tokens are 12h HS256 JWTs. Refresh tokens are opaque random values, stored only as SHA-256 hashes in
`platform.refresh_token` with a 30 day lifetime. Every successful refresh revokes the presented token and issues a new
one in the same family. Reusing a rotated token revokes the whole family. The access token carries the refresh family
id (`sid`), and authentication requires that family to still have an active token, so logout and password reset also
invalidate outstanding access tokens for that session.

### Sessions and devices

`GET /api/v1/auth/sessions` lists the current user's active refresh sessions (`id`, `createdAt`, `expiresAt`,
`userAgent`), never the token itself. `DELETE /api/v1/auth/sessions/:id` revokes one owned session; another user's or
an unknown id returns `404`. `DELETE /api/v1/auth/sessions` revokes the other sessions for the caller; send
`{ refreshToken }` to keep that session's family, or omit it to revoke every session and force a fresh login. The
login/register/refresh routes store the truncated request user agent for device display.

### Password reset

A reset request stores a hashed token in `platform.password_reset_token` with a 30 minute lifetime and invalidates any
previous unused token for the user. In non-production environments the API logs a development delivery record with the
token and a `/login?resetToken=...` URL; no email provider is wired yet. Completing a reset updates the password,
single-uses the token and revokes every refresh token of that user.

### Account lockout

Five consecutive wrong passwords set `platform.app_user.failed_attempts` and lock the account for 15 minutes through
`locked_until`. While locked, login returns the same `UNAUTHORIZED` response even when the password is correct. A
successful login clears both columns, and a completed password reset also unlocks the account. Reaching the threshold
writes one `auth.lockout` audit entry with the failure count and lock expiry.

### Audit export

`GET /api/v1/platform/audit-logs/export?format=csv|json` requires `platform:admin` and accepts the same
`action`/`entity`/`entityId`/`actorUserId`/`limit`/`offset` filters as the list endpoint. The default and maximum
export size is 5000 rows; a larger `limit` returns `422 UNPROCESSABLE`. CSV is UTF-8 with a stable header, quotes
commas/quotes/newlines, and prefixes cells beginning with `=`, `+`, `-` or `@` with an apostrophe to block spreadsheet
formula injection. JSON returns `{ items }` with the same shape as the list endpoint.

The UI-facing `GET /api/v1/audit/export?format=csv|json&from=&to=&actor=&action=&limit=` also requires
`platform:admin`. `from`/`to` accept date-only or ISO timestamps; a date-only `to` includes the whole UTC day. `actor`
accepts an actor user id or username, and `action` uses the same case-insensitive substring matching as the list.
CSV is RFC 4180 with English headers; JSON returns a bare array. `limit` defaults to and cannot exceed 10000, and a
filtered result above 10000 rows returns `422 UNPROCESSABLE` with a request to narrow the range.

### TOTP two-factor authentication

Admin and finance accounts can enable TOTP with `POST /api/v1/auth/totp/setup`, which returns a base32 secret and an
`otpauth://` provisioning URI. `POST /api/v1/auth/totp/confirm` verifies a six digit code and enables the factor;
`POST /api/v1/auth/totp/disable` verifies the current code and clears it. Codes are HMAC-SHA1 with a 30 second period
and accept the current step plus one step either side. When TOTP is enabled, `POST /api/v1/auth/login` requires a
`totpCode` field; missing or invalid codes return the same `401 UNAUTHORIZED` response as bad credentials. Enabling and
disabling write `auth.totp.enable` / `auth.totp.disable` audit entries.

### API keys

`platform:admin` accounts manage tenant-scoped API keys with `GET /api/v1/platform/api-keys`,
`POST /api/v1/platform/api-keys` (`{ name, roles?, customerId? }`) and `DELETE /api/v1/platform/api-keys/:id`.
Creation returns the plaintext token once; only the SHA-256 hash of the secret is stored. Tokens use
`ltms_<prefix>_<secret>`; Bearer authentication first tries the JWT path and then looks the key up by prefix and
verifies the secret. A key authenticates with its own roles and optional customer id, so a customer key is limited to
that customer's records. Revoking a key takes effect immediately. Bound customer users can rotate a key atomically at
`POST /api/v1/customer/api-keys/:id/rotate`: the old key is revoked and a replacement with the same name and
`roles=["customer"]` is created in one transaction, the new plaintext token is returned only in that response, and an
`api_key.rotate` audit entry records the old/new ids and prefixes. Bound customer users can self-manage keys at
`GET/POST/DELETE /api/v1/customer/api-keys`; those endpoints force `roles=["customer"]` and the caller's `customer_id`,
and only list or revoke keys for that customer. Unbound accounts receive `403`.

**Partner API keys.** A `platform:admin` can create a tenant-scoped key with `roles=["partner"]` through
`POST /api/v1/platform/api-keys`. Partner keys carry only `tracking:read` and `tracking:write`: they can call
`POST /api/v1/tracking/events` and `GET /api/v1/tracking/:waybillNo` for waybills in the key's tenant, while orders,
billing and platform administration routes return `403`. Authenticate with `Authorization: Bearer <token>`; the API
shell does not currently accept `X-API-Key`. The key is valid until revoked, so rotate by creating a replacement and
revoking the old key with `DELETE /api/v1/platform/api-keys/:id`.

### Customer team users

Customer accounts can be grouped into a team under one customer. A team member whose
`platform.app_user.customer_admin` flag is true, who has the `customer` role and is bound to an active customer, can
manage the team with `GET/POST /api/v1/customer/users` and `PATCH/DELETE /api/v1/customer/users/:id`. Listing is
scoped to the caller's tenant and customer. Creation accepts `{ username, email, password, displayName?,
customerAdmin? }`, hashes the password with the same scrypt helper as login, assigns the `customer` role, and stores
`customer_status = 'active'`. PATCH toggles `customerAdmin` and `active`; DELETE sets `active = false` instead of
removing the row. Duplicate usernames or emails return `409`. Deleting (deactivating) the current user through DELETE and
any change that would leave no active customer admin return `409`. Customer API keys cannot manage team users because
they are not backed by a `platform.app_user` row. Mutations write `customer_user.create`, `customer_user.update` and
`customer_user.deactivate` audit entries.

### User invitations

`platform:admin` accounts create, list and revoke internal user invitations. `POST /api/v1/platform/invites` accepts
`{ email, roles }` where `roles` is a non-empty subset of `staff`, `warehouse`, `finance`, `admin` and `driver`; the
email is normalized to lower case and the invite expires after 7 days. The raw high-entropy token is returned only
once, as an `inviteUrl` (`/accept-invite?token=...`) in non-production environments; production responses omit it
until email delivery is wired. Only the SHA-256 hash of the token is stored in `platform.user_invite`.
`GET /api/v1/platform/invites` returns the caller tenant's latest 100 invites with
`id/email/roles/status/expiresAt/createdAt/acceptedAt`, where status is `PENDING`, `ACCEPTED`, `REVOKED` or
`EXPIRED`, and never returns tokens or hashes. `DELETE /api/v1/platform/invites/:id` revokes a pending invite and
returns `409` for already accepted, revoked or expired invites; unknown or cross-tenant ids return `404`.

`POST /api/v1/auth/accept-invite` is public, shares the registration per-IP limiter, and accepts
`{ token, username, password }`. It validates the hashed one-time token atomically inside a transaction, creates the
user with the invited email and roles using the existing scrypt password hash, and marks the invite accepted.
Invalid, expired, revoked or already-used tokens share one `400` response; username or email conflicts return `409`
without consuming the invite. `GET /api/v1/auth/invites/:token/validate` is public and returns `{ valid: true }` only
when the trimmed token hashes to a pending, unexpired invite, otherwise `{ valid: false }` with HTTP `200`; it returns
no email, roles or other invite details, writes no audit entry, and shares the registration per-IP limiter. Mutations
write `invite.create`, `invite.revoke` and `invite.accept` audit entries.

### Driver users

`GET /api/v1/driver-users` (`transport:write`) returns the active users with the `driver` role in the caller's tenant as
`{ items: [{ id, username, email }] }`, sorted by username. It is used by dispatch to assign a driver to a waybill and
never returns password hashes or other sensitive fields. Inactive users, non-driver users and other tenants are
excluded.

### Dispatch messages

Drivers and dispatch exchange waybill-scoped plain-text messages. Driver routes require `driver:read` /
`driver:write` and check `ctx.ports.transport.getDriverUserId(tenantId, waybillNo)` against the caller's user id;
missing capability, unknown waybill, unassigned waybill and waybills assigned to another driver all return the same
`404`. Dispatch routes require `transport:read` / `transport:write` and verify `getByWaybillNo` for the caller's
tenant. `GET /api/v1/driver/waybills/:waybillNo/messages` and `GET /api/v1/waybills/:waybillNo/messages` return
`{ items }` ordered by `created_at`, then `id`; `POST` accepts `{ body }` (trimmed 1..1000 characters), records
`fromDriver` from the route side and returns `201`. Each message is
`{ id, waybillNo, body, fromDriver, senderUserId, senderUsername, createdAt }`; the username is looked up in
`platform.app_user` and falls back to the sender id when the user is missing.

### Support tickets

Customer accounts submit and follow their own support tickets. `POST /api/v1/customer/support-tickets` accepts
`{ subject, body }` (trimmed 1..200 and 1..4000), creates an `OPEN` ticket with the first customer message and returns
the ticket with `messages`; `GET /api/v1/customer/support-tickets` lists the caller customer's tickets by `updatedAt`
descending; `GET /api/v1/customer/support-tickets/:id` returns the ticket and ascending messages; `POST
/api/v1/customer/support-tickets/:id/messages` appends a customer reply. Customer routes require an authenticated,
bound customer account and force `customer_id` from the principal; other customers and other tenants receive `404`,
and replying to a `CLOSED` ticket returns `409`.

Support staff use `support:read` / `support:write` with `GET /api/v1/platform/support-tickets?status=&customerId=` (up
to 200 newest tickets), `GET /api/v1/platform/support-tickets/:id`, `POST
/api/v1/platform/support-tickets/:id/messages` and `PATCH /api/v1/platform/support-tickets/:id` (`{ status }` with
`OPEN`, `RESOLVED` or `CLOSED`). Staff replies are `fromCustomer=false`; replies to closed tickets return `409`; all
platform lookups are tenant scoped. Mutations write `support_ticket.create`, `support_ticket.reply` and
`support_ticket.status` audit entries.

### In-app notifications

`GET /api/v1/notifications` returns the current user's latest 100 notifications. `PATCH
/api/v1/notifications/:id/read` marks one notification read, and `POST /api/v1/notifications/read-all` marks all
unread notifications for the caller. `shipment.delivered` creates one notification for each active user bound to the
delivered customer. `order.shipped` and `order.cancelled` resolve the owning customer through
`ctx.ports.orders.getOrderCustomer` and notify every active user bound to that customer; the shipped message includes
the order reference and waybill number, and the cancelled message includes the order reference plus an optional
reason. All handlers honor `notification_preference.in_app`, use the `(tenant, user, type, body)` conflict key so
outbox retries do not duplicate notifications, and skip events whose order has no customer. Titles and bodies
currently use English text for the frontend to localize.

### Notification preferences

`GET /api/v1/notifications/preferences` returns the known notification types with the current user's `in_app` and
`email` settings; missing rows default both to `true`. `PUT /api/v1/notifications/preferences/:type` accepts
`{ in_app, email }` and upserts that user's preference. The `shipment.delivered` handler skips users whose `in_app`
preference is false. Preferences are per user, not per tenant.

### Metrics

`GET /metrics` returns Prometheus text (`text/plain; version=0.0.4`) and is not authenticated or covered by the
`/api/v1/` rate limiter. It exports `http_requests_total{method,route,status}` using Fastify route patterns to avoid
high-cardinality ids, `http_request_duration_seconds` histogram buckets, the process-wide `outbox_pending` gauge, and
`process_uptime_seconds`. Restrict access at the network/proxy layer in production.

### Feature flags

`GET /api/v1/feature-flags` returns effective values for the caller's tenant: a tenant override wins over the global
value, and a key with neither resolves to `false`. Global flags are deployment configuration maintained through
SQL/seed. `PUT /api/v1/feature-flags/:key` (`platform:admin`) upserts a tenant override for the caller; the optional
`tenantId` must be omitted or equal the caller's tenant, otherwise the request returns `403`.
`DELETE /api/v1/feature-flags/:key` (`platform:admin`) removes the caller's tenant override only; global rows cannot be
changed over HTTP. Mutations write `feature_flag.set` / `feature_flag.delete` audit entries.

### Tenant quotas

`platform:admin` accounts manage their tenant's caps with `GET/PUT /api/v1/platform/tenant-quota`. An optional
`tenantId` must be omitted or equal the caller's tenant; another tenant returns `403`. The body accepts
`maxStorageBytes` and `maxRequestsPerMinute`; null or a missing row means unlimited. File uploads check the tenant's
current `platform.file_object.size_bytes` total and return `413 QUOTA_EXCEEDED` when the new file would exceed the
storage cap. The API request limiter prefers the tenant's `maxRequestsPerMinute` over `RATE_LIMIT_PER_MINUTE` and caches
the resolved limit for 30 seconds; quota updates invalidate that cache.

### Tenant settings

`platform:admin` accounts read and update the current tenant with `GET/PATCH /api/v1/platform/tenant`. The response is
`{ id, slug, name, timezone, currency, locale, brandName, logoUrl, primaryColor, supportNote }`; `slug` is read-only
and branding fields default to `null`. New and existing tenants default to `Asia/Shanghai`, `CNY` and `zh-CN`. PATCH
accepts any subset of `name`, `timezone`, `currency`, `locale` and the nullable branding fields, returning the updated
settings; passing `null` for a branding field clears it. Names must be non-empty, timezones must be accepted by
`Intl.DateTimeFormat`, currency must be three uppercase letters, locale must be `en`, `zh-CN` or `ja`, `brandName` is
trimmed 1..100 characters, `logoUrl` is trimmed max 500 characters and must be a `/` relative path (not `//`) or an
`http://`/`https://` URL, `primaryColor` must match `#RRGGBB` and is normalized to uppercase, and `supportNote` is
trimmed max 500 characters. Updates write a `tenant.settings.update` audit entry containing the full settings shape.
`GET /api/v1/public/branding` is public and returns only
`{ tenantSlug, brandName, logoUrl, primaryColor, supportNote }` for `ctx.config.defaultTenantId`, with `brandName`
falling back to the tenant name; it sets `Cache-Control: public, max-age=60` and returns `404` when that tenant is
missing.

### User impersonation

`POST /api/v1/platform/users/:id/impersonate` (`platform:admin`) lets an administrator act as another active user in
the same tenant. Targets that are missing, inactive or in another tenant return `404`; impersonating yourself or any
user with the `admin` role returns `409` (`cannot impersonate an admin`). A successful call creates a short-lived
refresh-family record for authentication checks and returns only `{ token, expiresAt, principal }` with a 15-minute
access token; no refresh token is issued or returned. The token authenticates through the normal `authenticate()` path
with the target user's roles and permissions. Each successful call writes a `user.impersonate` audit entry whose data
contains only the target username and expiry time.

### Tenant data export

`GET /api/v1/platform/tenants/current/export` (`platform:admin`) returns a JSON archive as an attachment
(`tenant-export-<slug>.json`). It contains `version: 1`, `exportedAt`, the tenant profile
(`id/slug/name/timezone/currency/locale`), users (`id/username/email/active/customerId/customerStatus/roles/createdAt`),
invites with computed status (`id/email/roles/status/expiresAt/createdAt/acceptedAt`), API key metadata
(`id/name/prefix/customerId/roles/createdAt/lastUsedAt/revokedAt`), the tenant's feature-flag override rows, its quota,
and the latest 5000 audit log entries (`id/actorUserId/action/entity/entityId/data/createdAt`, newest first). Password
hashes, invite token hashes and API key secret hashes are never included. The response is strictly scoped to the
caller's tenant and writes a `tenant.export` audit entry with `exportedAt` and section counts.

### Tenant deletion

`platform:admin` accounts manage dual-control tenant erasure with
`POST/GET /api/v1/platform/tenant-deletion-requests` and
`GET /api/v1/platform/tenant-deletion-requests/:id`. Creating a request accepts `{ reason }` (trimmed 1..500
characters) and returns `201` with `{ id, tenantId, status, reason, requestedBy, requestedAt, reviewedBy,
reviewedAt, reviewNote, result }`; only one `PENDING` or `APPROVED` request may exist per tenant (`409` otherwise).
`GET` supports an optional `status` filter (`PENDING`, `APPROVED`, `REJECTED`, `COMPLETED`) and returns
`{ items }` newest first. Every lookup is scoped to the caller's tenant; another tenant's request returns `404`.

`POST /api/v1/platform/tenant-deletion-requests/:id/review` accepts `{ decision: "APPROVE" | "REJECT", note? }`
(case-insensitive, `approve: true|false` is also accepted) and requires a second platform admin: the requester
reviewing their own request receives `403` with `a second platform admin must review the request`. Only `PENDING`
requests can be reviewed (`409` otherwise). `POST .../:id/preview` is a non-destructive dry run returning
`{ requestId, tenantId, status, dryRun: true, totalRows, tables: [{ table, rows }] }`; it performs no writes.

`POST /api/v1/platform/tenant-deletion-requests/:id/execute` requires an `APPROVED` request (`409` otherwise). In
one database transaction it discovers base tables in the `platform`, `mdm`, `orders`, `inbound`, `outbound`,
`transport`, `tracking`, `billing` and `reporting` schemas, deletes every table carrying `tenant_id` plus explicit
no-tenant child-table handlers (`orders.sales_order_line`, `outbound.pick_wave_shipment`,
`platform.notification_preference`, `platform.user_role`, `platform.webhook_delivery`), deletes dependent tables
before parents and `platform.tenant` last, then marks the request `COMPLETED` with
`result: { totalRows, tables, deletedAt }`. The plan fails closed if a monitored schema gains an unknown
no-tenant table. `platform.audit_log` and `platform.tenant_deletion_request` are deliberately excluded and retained
as evidence after the tenant is erased; the request row has no foreign key to `platform.tenant`. Mutations write
`tenant.deletion.request`, `tenant.deletion.approve`, `tenant.deletion.reject` and `tenant.deletion.execute` audit
entries.

### Retention policies

`platform:admin` accounts manage per-tenant cleanup windows with `GET /api/v1/platform/retention-policies` and
`PUT /api/v1/platform/retention-policies/:entity` (`{ retainDays }`, integer 1..36500). Supported entities are
`audit_logs` and `notifications` by `created_at`, `outbox` by `occurred_at` (processed rows only), `dispatch_messages`
by `created_at`, `support_tickets` by `updated_at` (only `CLOSED`/`RESOLVED` tickets; messages cascade), and
`webhook_deliveries` by `created_at` through the tenant's subscriptions. `GET /api/v1/platform/retention/report` is a
dry-run that returns each configured policy's cutoff and matching row count. `POST /api/v1/platform/retention/run`
accepts `{ dryRun?: boolean }`; `dryRun` defaults to `true` and performs a non-destructive scan returning
`{ dryRun: true, generatedAt, items: [{ entity, retainDays, cutoff, count }], total }` (the same structure as the
report). Only `dryRun: false` deletes matching rows for the caller tenant in one transaction and returns
`{ dryRun: false, generatedAt, items: [{ entity, retainDays, cutoff, deleted }], totalDeleted }`. Both run variants
write a `retention.run` audit entry containing `dryRun` and the counts; policy updates write
`retention_policy.update`. Cleanup permanently deletes rows; there is no archive backend.

### Webhooks

`platform:admin` accounts manage tenant-scoped webhook subscriptions with `GET/POST /api/v1/platform/webhooks`,
`PATCH/DELETE /api/v1/platform/webhooks/:id` and `GET /api/v1/platform/webhooks/:id/deliveries`. A subscription has an
absolute `http`/`https` `url`, at least one `events` entry from the domain event catalogue, and an `active` flag. The
`secret` is generated when omitted and is returned only in the create response; list, update and delivery responses
never include it. The delivery log endpoint returns the most recent 100 rows per subscription.

`POST /api/v1/platform/webhooks/dispatch-due` is called by the external scheduler. It is tenant scoped, so the
scheduler calls it once per tenant. Each call queues events produced since the subscription was created that match its
`events` and have no delivery row yet, then attempts due deliveries in batches of 20. A delivery is an HTTP `POST` with
a JSON event envelope (`id`, `name`, `version`, `tenantId`, `occurredAt`, optional `correlationId`, `payload`),
`Content-Type: application/json`, `X-Webhook-Event: <name>` and `X-Webhook-Signature: sha256=<hex>`, where the
signature is an HMAC-SHA256 of the exact request body using the subscription secret. Before each attempt the
dispatcher resolves the target host and rejects loopback, private, shared, link-local, multicast, reserved,
unspecified and IPv4-compatible/mapped/NAT64/6to4 addresses for both IPv4 and IPv6. Literal IP URLs are checked
directly. The HTTP transport repeats the check in its connection-time `lookup` hook and rejects a socket whose remote
address is blocked, so a DNS answer that changes between resolution and connection is refused. Requests time out after
5 seconds, do not follow redirects, and any `2xx` response marks the delivery `delivered`.

Failed attempts are retried with exponential backoff: one minute after the first failure, doubling each time and capped
at one hour, up to eight attempts. After that the delivery becomes `failed`. Deactivating or deleting the subscription
stops future attempts. A receiver can recompute the HMAC to authenticate the payload and should treat duplicate event
ids as idempotent.

### System health

`GET /api/v1/platform/health` (`platform:admin`) reports database latency, unprocessed outbox count and oldest age,
file storage bytes/count for the caller's tenant, and process uptime. Any pending outbox event marks the report
`degraded`; a failed outbox or storage query also degrades it while returning `200`. A failed `select 1` returns `503`
with `status: "unhealthy"`. Each report includes an `issues` array naming failed or degraded components.

## Persistence

`platform.tenant`, `platform.app_user`, `platform.user_role`, `platform.refresh_token`,
`platform.password_reset_token`, `platform.api_key`, `platform.notification`, `platform.notification_preference`,
`platform.feature_flag`, `platform.tenant_quota`, `platform.webhook_subscription`, `platform.webhook_delivery`,
`platform.outbox`, `platform.audit_log`, `platform.sequence`, `platform.file_object`,
`platform.retention_policy`, `platform.tenant_deletion_request`.

No cross-schema foreign keys. Other modules store ids only.

## Ports and events

Provides the `reference` (sequence numbers), `audit` (audit trail) and `files` (binary storage) ports, plus the
optional `platform` port (`PlatformPort`). `platform.hasCustomerReferences(tenantId, customerId)` returns `true` when
the tenant has any `platform.app_user`, `platform.api_key` or `platform.support_ticket` row with that `customer_id`,
and `false` otherwise. Publishes no
domain events; it owns the outbox table used by every producer and consumes `shipment.delivered` to create in-app
notifications.

## Files

- `POST /api/v1/files` (multipart field `file`, optional `ownerEntity`/`ownerId` query) stores a file for the caller's
  tenant and returns a `FileObject`. Requires `files:write`.
- `GET /api/v1/files/:id` streams the file back to callers with `files:read`; customer accounts have no file
  permissions and must go through a tracking POD route once object-level ACL lands.
- Storage is a local directory (`UPLOAD_DIR`, default `var/uploads`), one subdirectory per tenant; files are addressed
  by generated id so user filenames never touch the path.
- Size limit: `MAX_UPLOAD_BYTES` (default 10 MiB). Allowed content types are JPEG, PNG, WebP, GIF and PDF; other
  declared MIME types return `422 UNPROCESSABLE`.
- Signed downloads: `POST /api/v1/files/:id/signed-url` (`files:read`) returns a relative
  `/api/v1/files/signed/<token>` URL valid for 5 minutes. The token is an HMAC over tenant id, file id and expiry using
  `JWT_SECRET`; `GET /api/v1/files/signed/:token` is public and returns the file only when the signature, tenant and
  file still match. Invalid/tampered tokens return 404 and expired tokens 410. There is no per-token revocation yet;
  deleting the underlying file removes access.
- Optional scanning: when `FILE_SCAN_COMMAND` is set, the service runs that trusted command with the uploaded file path
  as a positional argument. A non-zero exit or timeout deletes the file and returns `422`. Without the variable,
  scanning is skipped.
- Generic downloads set `X-Content-Type-Options: nosniff`.
- POD images must be read through the tracking POD routes, which enforce customer ownership. The generic file route is
  for staff with `files:read` and is not a public download surface except through a signed URL.

## Test data factories

`modules/platform/src/test-factories.ts` provides test-only insert helpers for platform tables:
`createTenantFixture`, `createUserFixture` (with roles, customer binding, password hash and auth flags),
`createApiKeyFixture`, `createInviteFixture` (token/tokenHash/expiry/accept/revoke overrides),
`createNotificationFixture`, `createFeatureFlagFixture` (global or tenant) and `createAuditLogFixture`. Each accepts
any `Db` (`Pool`, `Client` or transaction client), allows deterministic `id`/unique suffix or field overrides, and
defaults to random UUIDs with unique suffixes to avoid collisions. They insert rows directly without writing audit
entries, return typed fixtures, and the resulting tenant data is cleaned by `cleanupPlatformTenants`. Production code
must not import this test-only module.

## Fault injection

`@logistics/module-platform` exports a small, opt-in fault-injection helper for tests and drills. `FAULT_INJECTION`
is an optional JSON array of rules:

```json
[
  { "point": "outbox.handler", "match": "order.created", "failCount": 2, "message": "boom" }
]
```

`parseFaultInjection(raw)` parses `raw` (normally `process.env.FAULT_INJECTION`), trims strings, defaults
`failCount` to `1`, and ignores invalid JSON/fields fail-safe by returning `[]` without blocking startup. An empty or
unset variable disables injection. `createFaultInjector(rules)` creates an isolated instance with its own counters;
`consume(point, context?)` checks matching rules in order, where `match` is optional and must equal `context`, and
decrements the first matching rule with remaining `failCount > 0`, returning `{ inject: true, message }` (default
message `injected fault at <point>`) or `{ inject: false, message: "" }`. Rules are not mutated and separate injector
instances do not share state. This is for tests/drills only and is off by default.

## Non-goals

Anything outside this module's schema. Blocking needs in another module become issues.
