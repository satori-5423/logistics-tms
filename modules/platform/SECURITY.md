# Platform security audit

Audited for issue #22 on 2026-12-09. Scope: every HTTP route registered by
`modules/*/src/routes.ts`, `modules/platform/src/file-routes.ts`, and the API
shell. The audit checks authentication, permission guards, tenant scoping and
customer ownership.

## Auth primitives

- `principalOf()` rejects requests without a resolved bearer principal.
- `requirePermission(code)` rejects authenticated callers without one permission.
- `tenantOf()` returns the JWT tenant; all module queries must use it.
- Bearer authentication tries JWT first, then `ltms_<prefix>_<secret>` API keys.
  API keys carry their own roles and optional customer id; only the secret hash
  is stored.
- Customer accounts are tenant members with `customerId` and no internal
  permissions. Customer-scoped routes compare the record's `customer_id` with
  that id before returning data.
- Public endpoints are limited to auth entry points, public tracking and health.

## Route inventory

The generated canonical route list (method + path + module) lives in
`docs/route-inventory.md` and is checked by `npm run check:routes`. This table
documents the platform/auth guards in detail.

Legend: `perm` means `requirePermission`, `auth` means `requireAuth`,
`customer` means the handler restricts a bound customer to its own records.

### Public

| Method | Path | Guard |
| --- | --- | --- |
| GET | `/health` | Public |
| GET | `/metrics` | Public Prometheus text; restrict at network/proxy layer |
| GET | `/api/v1/public/tracking/:waybillNo` | Public, per-IP sliding window, uniform 404 |
| GET | `/api/v1/public/branding` | Public, default tenant branding only, cache-control 60s |
| POST | `/api/v1/auth/register` | Public, per-IP registration limit |
| POST | `/api/v1/auth/login` | Public, per-IP and per-account login limits, 5-failure 15-minute lockout, TOTP when enabled |
| POST | `/api/v1/auth/refresh` | Public, opaque rotating refresh token, per-IP window |
| POST | `/api/v1/auth/logout` | Public, refresh token family revocation, per-IP window |
| POST | `/api/v1/auth/password-reset/request` | Public, always 202, per-IP and per-email windows, hashed single-use token |
| POST | `/api/v1/auth/password-reset/confirm` | Public, per-IP window, hashed single-use token |
| GET | `/api/v1/auth/invites/:token/validate` | Public, registration per-IP window, returns only `{ valid }` HTTP 200 |
| POST | `/api/v1/auth/accept-invite` | Public, registration per-IP window, hashed single-use invite token |

### Authenticated, tenant scoped

| Method | Path | Guard |
| --- | --- | --- |
| GET | `/api/v1/auth/me` | `principalOf`, tenant scoped |
| GET | `/api/v1/auth/sessions` | `auth`, current user only |
| DELETE | `/api/v1/auth/sessions/:id` | `auth`, own session only |
| DELETE | `/api/v1/auth/sessions` | `auth`, current user only, optional refresh token to keep current |
| GET | `/api/v1/notifications` | `auth`, current user only |
| PATCH | `/api/v1/notifications/:id/read` | `auth`, current user only |
| POST | `/api/v1/notifications/read-all` | `auth`, current user only |
| GET | `/api/v1/notifications/preferences` | `auth`, current user only |
| PUT | `/api/v1/notifications/preferences/:type` | `auth`, current user only |
| GET | `/api/v1/feature-flags` | `auth`, effective values for caller tenant |
| GET | `/api/v1/customer/api-keys` | `auth`, bound customer only |
| POST | `/api/v1/customer/api-keys` | `auth`, bound customer only, roles forced to customer |
| DELETE | `/api/v1/customer/api-keys/:id` | `auth`, bound customer only, own keys only |
| POST | `/api/v1/customer/api-keys/:id/rotate` | `auth`, bound customer only, own active key only, atomic revoke + create |
| GET | `/api/v1/customer/users` | `auth`, bound customer admin, caller customer only |
| POST | `/api/v1/customer/users` | `auth`, bound customer admin, caller customer only |
| PATCH | `/api/v1/customer/users/:id` | `auth`, bound customer admin, target checked in caller customer |
| DELETE | `/api/v1/customer/users/:id` | `auth`, bound customer admin, target checked in caller customer |
| GET | `/api/v1/driver-users` | `transport:write`, caller tenant only, active driver-role users |
| GET | `/api/v1/driver/waybills/:waybillNo/messages` | `driver:read`, assigned driver only, uniform 404 |
| POST | `/api/v1/driver/waybills/:waybillNo/messages` | `driver:write`, assigned driver only, uniform 404 |
| GET | `/api/v1/waybills/:waybillNo/messages` | `transport:read`, caller tenant waybill only |
| POST | `/api/v1/waybills/:waybillNo/messages` | `transport:write`, caller tenant waybill only |
| GET | `/api/v1/customer/support-tickets` | `auth` + `customer`, caller customer only |
| POST | `/api/v1/customer/support-tickets` | `auth` + `customer`, caller customer only |
| GET | `/api/v1/customer/support-tickets/:id` | `auth` + `customer`, caller customer only, 404 otherwise |
| POST | `/api/v1/customer/support-tickets/:id/messages` | `auth` + `customer`, caller customer only, closed 409 |
| GET | `/api/v1/platform/support-tickets` | `support:read`, caller tenant only, limit 200 |
| GET | `/api/v1/platform/support-tickets/:id` | `support:read`, caller tenant only |
| POST | `/api/v1/platform/support-tickets/:id/messages` | `support:write`, caller tenant only, closed 409 |
| PATCH | `/api/v1/platform/support-tickets/:id` | `support:write`, caller tenant only |
| POST | `/api/v1/auth/totp/setup` | `auth`, admin or finance role |
| POST | `/api/v1/auth/totp/confirm` | `auth`, admin or finance role |
| POST | `/api/v1/auth/totp/disable` | `auth`, admin or finance role |
| GET | `/api/v1/platform/tenants/current` | `principalOf`, tenant scoped |

### Platform administration

| Method | Path | Guard |
| --- | --- | --- |
| GET | `/api/v1/platform/users` | `platform:admin`, caller tenant only |
| POST | `/api/v1/platform/users/:id/bind-customer` | `platform:admin`, caller tenant only |
| POST | `/api/v1/platform/users/:id/roles` | `platform:admin`, target user checked in caller tenant |
| POST | `/api/v1/platform/users/:id/impersonate` | `platform:admin`, active non-admin same-tenant target, 15-minute access-only token, audited |
| GET | `/api/v1/platform/api-keys` | `platform:admin`, caller tenant only |
| POST | `/api/v1/platform/api-keys` | `platform:admin`, customer validated in caller tenant |
| DELETE | `/api/v1/platform/api-keys/:id` | `platform:admin`, caller tenant only |
| GET | `/api/v1/platform/audit-logs` | `platform:admin`, caller tenant only |
| GET | `/api/v1/platform/audit-logs/export` | `platform:admin`, caller tenant only, max 5000 rows |
| GET | `/api/v1/audit/export` | `platform:admin`, caller tenant only, max 10000 rows |
| PUT | `/api/v1/feature-flags/:key` | `platform:admin`, caller tenant only; globals are SQL/seed managed |
| DELETE | `/api/v1/feature-flags/:key` | `platform:admin`, caller tenant only; globals are SQL/seed managed |
| GET | `/api/v1/platform/tenant-quota` | `platform:admin`, caller tenant only |
| PUT | `/api/v1/platform/tenant-quota` | `platform:admin`, caller tenant only |
| GET | `/api/v1/platform/health` | `platform:admin`, dependency status |
| GET | `/api/v1/platform/tenant` | `platform:admin`, caller tenant only |
| PATCH | `/api/v1/platform/tenant` | `platform:admin`, caller tenant only, validated settings and branding |
| GET | `/api/v1/platform/tenants/current/export` | `platform:admin`, caller tenant only, JSON attachment, hashes/keys omitted |
| GET | `/api/v1/platform/tenant-deletion-requests` | `platform:admin`, caller tenant only, optional status filter |
| POST | `/api/v1/platform/tenant-deletion-requests` | `platform:admin`, caller tenant only, one active PENDING/APPROVED request per tenant |
| GET | `/api/v1/platform/tenant-deletion-requests/:id` | `platform:admin`, caller tenant only, 404 cross-tenant |
| POST | `/api/v1/platform/tenant-deletion-requests/:id/review` | `platform:admin`, caller tenant only, requester cannot review own request (403) |
| POST | `/api/v1/platform/tenant-deletion-requests/:id/preview` | `platform:admin`, caller tenant only, read-only dry run |
| POST | `/api/v1/platform/tenant-deletion-requests/:id/execute` | `platform:admin`, caller tenant only, APPROVED requests only, transactional cross-schema erasure |
| GET | `/api/v1/platform/retention-policies` | `platform:admin`, caller tenant only |
| PUT | `/api/v1/platform/retention-policies/:entity` | `platform:admin`, caller tenant only, allowlisted entity and retainDays |
| GET | `/api/v1/platform/retention/report` | `platform:admin`, caller tenant only, dry-run counts |
| POST | `/api/v1/platform/retention/run` | `platform:admin`, caller tenant only, defaults to dry-run; deletes only when `dryRun: false` |
| GET | `/api/v1/platform/invites` | `platform:admin`, caller tenant only, tokens/hashes omitted |
| POST | `/api/v1/platform/invites` | `platform:admin`, caller tenant only, inviteUrl non-production only |
| DELETE | `/api/v1/platform/invites/:id` | `platform:admin`, caller tenant only, pending invites only |
| GET | `/api/v1/platform/webhooks` | `platform:admin`, caller tenant only |
| POST | `/api/v1/platform/webhooks` | `platform:admin`, caller tenant only, public target enforced at dispatch |
| PATCH | `/api/v1/platform/webhooks/:id` | `platform:admin`, caller tenant only |
| DELETE | `/api/v1/platform/webhooks/:id` | `platform:admin`, caller tenant only |
| GET | `/api/v1/platform/webhooks/:id/deliveries` | `platform:admin`, caller tenant only, secret omitted |
| POST | `/api/v1/platform/webhooks/dispatch-due` | `platform:admin`, caller tenant only, outbound HTTP POST |

### Files

| Method | Path | Guard |
| --- | --- | --- |
| POST | `/api/v1/files` | `files:write`, tenant scoped |
| GET | `/api/v1/files/:id` | `files:read`, tenant scoped |
| POST | `/api/v1/files/:id/signed-url` | `files:read`, tenant scoped, 5-minute HMAC URL |
| GET | `/api/v1/files/signed/:token` | Public, HMAC + expiry + tenant/file binding |

### Orders

| Method | Path | Guard |
| --- | --- | --- |
| POST | `/api/v1/orders` | `orders:write` |
| POST | `/api/v1/orders/import` | `orders:write` |
| GET | `/api/v1/orders` | `auth`, tenant + customer scope |
| GET | `/api/v1/orders/:id` | `auth`, tenant + customer scope |
| POST | `/api/v1/orders/:id/allocate` | `orders:write`, tenant scoped |
| POST | `/api/v1/orders/:id/ship` | `orders:write`, tenant scoped |
| POST | `/api/v1/orders/:id/cancel` | `orders:write`, tenant scoped |

### Billing

| Method | Path | Guard |
| --- | --- | --- |
| GET | `/api/v1/charges` | `auth`, customer scope or `billing:read` |
| POST | `/api/v1/charges/quote` | `billing:read` |
| GET | `/api/v1/rate-cards` | `billing:read` |
| POST | `/api/v1/rate-cards` | `billing:write` |
| PATCH | `/api/v1/rate-cards/:id` | `billing:write` |
| GET | `/api/v1/rate-cards/:id/rules` | `billing:read` |
| POST | `/api/v1/rate-rules` | `billing:write` |
| PATCH | `/api/v1/rate-rules/:id` | `billing:write` |
| GET | `/api/v1/statements` | `auth`, customer scope or `billing:read` |
| POST | `/api/v1/statements` | `billing:write` |
| GET | `/api/v1/statements/:id` | `auth`, customer ownership or `billing:read` |
| POST | `/api/v1/statements/:id/lock` | `billing:write` |
| GET | `/api/v1/statements/:id/export` | `auth`, customer ownership or `billing:read` |
| POST | `/api/v1/invoices` | `billing:write` |
| GET | `/api/v1/invoices` | `auth`, customer scope or `billing:read` |
| GET | `/api/v1/invoices/:id` | `auth`, customer ownership or `billing:read` |
| GET | `/api/v1/invoices/:id/export` | `auth`, customer ownership or `billing:read` |
| POST | `/api/v1/carrier-costs` | `billing:write` |
| GET | `/api/v1/carrier-costs` | `billing:read` |
| GET | `/api/v1/margins` | `billing:read` |
| POST | `/api/v1/margins/rebuild` | `billing:write` |

### Master data

| Method | Path | Guard |
| --- | --- | --- |
| GET | `/api/v1/mdm/customers` | `mdm:read` |
| POST | `/api/v1/mdm/customers` | `mdm:write` |
| PATCH | `/api/v1/mdm/customers/:id` | `mdm:write` |
| POST | `/api/v1/mdm/customers/:id/archive` | `mdm:write` |
| GET | `/api/v1/mdm/warehouses` | `mdm:read` |
| POST | `/api/v1/mdm/warehouses` | `mdm:write` |
| PATCH | `/api/v1/mdm/warehouses/:id` | `mdm:write` |
| POST | `/api/v1/mdm/warehouses/:id/archive` | `mdm:write` |
| GET | `/api/v1/mdm/carriers` | `mdm:read` |
| POST | `/api/v1/mdm/carriers` | `mdm:write` |
| PATCH | `/api/v1/mdm/carriers/:id` | `mdm:write` |
| POST | `/api/v1/mdm/carriers/:id/archive` | `mdm:write` |
| GET | `/api/v1/mdm/carrier-rates` | `mdm:read` |
| POST | `/api/v1/mdm/carrier-rates` | `mdm:write` |
| PATCH | `/api/v1/mdm/carrier-rates/:id` | `mdm:write` |
| POST | `/api/v1/mdm/carrier-rates/:id/archive` | `mdm:write` |
| GET | `/api/v1/mdm/items` | `mdm:read` |
| POST | `/api/v1/mdm/items` | `mdm:write` |
| PATCH | `/api/v1/mdm/items/:id` | `mdm:write` |
| POST | `/api/v1/mdm/items/:id/archive` | `mdm:write` |

### Warehouse and transport

| Method | Path | Guard |
| --- | --- | --- |
| GET | `/api/v1/stock` | `warehouse:read` |
| POST | `/api/v1/stock/receive` | `warehouse:write` |
| GET | `/api/v1/shipments` | `warehouse:read` |
| GET | `/api/v1/shipments/:id` | `warehouse:read` |
| GET | `/api/v1/shipments/:id/lines` | `warehouse:read` |
| PUT | `/api/v1/shipments/:id/lines` | `warehouse:write` |
| POST | `/api/v1/shipments/:id/pick` | `warehouse:write` |
| POST | `/api/v1/shipments/:id/pack` | `warehouse:write` |
| POST | `/api/v1/shipments/:id/dispatch` | `warehouse:write` |
| GET | `/api/v1/waybills` | `transport:read` |
| GET | `/api/v1/waybills/:waybillNo` | `transport:read` |
| GET | `/api/v1/transport/carrier-policy` | `transport:read` |
| PUT | `/api/v1/transport/carrier-policy` | `transport:write` |

### Tracking

| Method | Path | Guard |
| --- | --- | --- |
| POST | `/api/v1/tracking/events` | `tracking:write` |
| GET | `/api/v1/tracking/:waybillNo` | `tracking:read` |
| POST | `/api/v1/tracking/:waybillNo/pods` | `tracking:write` |
| GET | `/api/v1/tracking/:waybillNo/pods` | `auth`, customer ownership or `tracking:read` |
| GET | `/api/v1/tracking/:waybillNo/pods/:fileId` | `auth`, customer ownership or `tracking:read` |
| GET | `/api/v1/tracking/pod-policy` | `tracking:read` |
| PUT | `/api/v1/tracking/pod-policy` | `tracking:write` |
| GET | `/api/v1/tracking/exceptions` | `tracking:read` |
| GET | `/api/v1/tracking/exceptions/:id` | `tracking:read` |
| POST | `/api/v1/tracking/exceptions/:id/actions` | `tracking:write` |

### Reporting

| Method | Path | Guard |
| --- | --- | --- |
| GET | `/api/v1/reporting/summary` | `reporting:read` |

## Fixed in this change

- `GET /api/v1/platform/users` now queries the caller's tenant instead of
  `AppConfig.defaultTenantId`.
- `POST /api/v1/platform/users/:id/bind-customer` now resolves the customer in
  the caller's tenant before updating the user.
- `POST /api/v1/platform/users/:id/roles` now locks and verifies the target
  user belongs to the caller's tenant before replacing roles.
- `POST /api/v1/auth/login` is limited per client IP and per normalized login
  value across IPs.
- `POST /api/v1/auth/register` is limited per client IP.

Rate limits are in-process sliding windows. Auth throttling returns
`403 FORBIDDEN` with `Retry-After` because `ApiErrorCodeSchema` has no 429 code.

## Cross-module findings

- #334: orders order lists hydrate customer/warehouse names using the default
  tenant instead of the caller tenant.
- #335: tracking POD endpoints return 403 for another customer's existing
  waybill and 404 for a missing waybill, leaking waybill existence.

Neither module is modified here; they are assigned to their owners.

## 2026-12-13 re-audit

Scope: platform JWT configuration, refresh-session binding, feature flags and
tenant quotas.

- F1: `loadConfigFromEnv` now refuses to start in `NODE_ENV=production` when
  `JWT_SECRET` is missing, equals the public development default, or is shorter
  than 32 characters. Development and test keep the default.
- F2: access tokens are bound to the refresh-token family's `user_id` and
  `tenant_id` as well as its `family_id`, so a token with a stolen family id but
  another subject is rejected.
- F3: HTTP feature-flag and tenant-quota mutations are limited to the caller's
  tenant. Passing another `tenantId` returns `403`. Global feature flags are
  deployment configuration maintained through SQL/seed and cannot be written or
  deleted over HTTP.
- F4: `GET /api/v1/feature-flags` reads only global rows and the caller's tenant
  rows, so keys that exist only for another tenant are not exposed.
- F5: `/api/v1/platform/health` filters outbox and file counters by the caller's
  tenant. `/metrics` intentionally remains process-wide; restrict it to internal
  scraping or the reverse-proxy network.
- F8: refresh, logout and password-reset confirmation now have per-IP sliding
  windows; password-reset requests have per-IP and per-normalized-email windows.
  Exceeding a window returns `403 FORBIDDEN` with `Retry-After`.

## Residual risks

- Auth and API rate limiters are process local fixed/sliding windows. A
  multi-instance deployment needs a shared store or per-instance limits
  deliberately accepted. API limiting keys on the principal, hashed
  Authorization header, or IP and returns `429 RATE_LIMITED` with
  `Retry-After`.
- Tenant request quotas are cached in-process for 30 seconds and invalidated by
  quota updates on the same instance; other instances may briefly use the old
  value. Storage quota checks are read-then-write, so concurrent uploads can
  overshoot a cap by at most the in-flight file sizes.
- The health endpoint treats any unprocessed outbox row as degraded. Busy
  deployments may later prefer an age/count threshold instead of reporting on
  every transient pending event.
- The limiter keys on `request.ip`; deployments behind a proxy must configure
  Fastify `trustProxy` correctly.
- Password reset requests always return 202 and only log the development token.
  Per-IP and per-email windows bound abuse, but a shared email provider will
  still need its own throttle and delivery monitoring.
- Account lockout can be used to deny a known account for 15 minutes. The rate
  limits, uniform login errors and `auth.lockout` audit trail bound and expose
  that abuse; a successful login or password reset clears the lock.
- TOTP secrets are stored as base32 text in `platform.app_user`. The minimal
  scope has no recovery codes or admin reset flow yet; losing the authenticator
  requires an operator-assisted database reset.
- API keys have no automatic expiry. Customer keys can be rotated atomically
  through `POST /api/v1/customer/api-keys/:id/rotate`, which revokes the old key
  and returns the replacement token once; platform-admin keys must still be
  rotated by creating a replacement and revoking the old key. A leaked key
  remains valid until it is revoked or rotated.
- File uploads are limited to raster image and PDF MIME types, but the type is
  the declared multipart MIME type. `FILE_SCAN_COMMAND` provides optional
  fail-closed scanning; without it no antivirus engine runs.
- Signed file URLs are stateless HMAC tokens valid until expiry (5 minutes by
  default). There is no per-token revocation endpoint; deleting the file or
  rotating `JWT_SECRET` invalidates outstanding links.
- Webhook subscription secrets are stored in plaintext because the dispatcher
  must recompute HMAC signatures, and they are not returned by read endpoints.
  The URL is admin supplied; the dispatcher resolves it before every attempt and
  rejects loopback, private, shared, link-local, multicast, reserved,
  unspecified and IPv4-compatible/mapped/NAT64/6to4 addresses for IPv4 and
  IPv6. The HTTP transport re-validates the address in a connection-time
  `lookup` hook and checks the socket remote address, which mitigates DNS
  rebinding between resolution and connect. The block list covers the common
  special-purpose ranges but not every provider-specific internal range, so
  webhook administration should stay limited to trusted tenant admins. Delivery
  retries continue for up to eight attempts unless the subscription is
  deactivated or deleted. The dispatch endpoint is tenant scoped and must be
  called once per tenant by the external scheduler.
- Customer team administration is limited to an explicitly flagged
  `customer_admin` user and all target lookups include the caller's tenant and
  customer, so a customer admin cannot read or change another customer's team.
  Deactivation takes effect on the next request because authentication reloads
  the user row and rejects inactive accounts, but it does not wipe existing
  refresh-token rows. Customer admins set initial passwords directly; there is
  no email invitation, email verification or MFA requirement yet, and the last
  active admin guard prevents accidentally locking a customer out of team
  management.
- User invites store only a SHA-256 token hash, expire after 7 days and are
  single-use; non-production create responses expose `inviteUrl` for manual
  delivery because no email provider is wired yet. Production relies on the
  future delivery integration to transport the raw token.
- Impersonation sessions are access-only 15-minute JWTs backed by a short-lived
  refresh-family row; no refresh token is returned. Admin and self targets are
  rejected and every successful call is recorded as `user.impersonate`.
- Retention cleanup permanently deletes matching rows in a single transaction
  and has no archive backend; `POST /api/v1/platform/retention/run` defaults to
  `dryRun: true` and only deletes with explicit `dryRun: false`, so run the
  dry-run report first and schedule destructive runs externally. `outbox`
  cleanup only removes already processed events, and `support_tickets` cleanup
  only removes `CLOSED`/`RESOLVED` tickets.
- Tenant deletion is irreversible and cross-schema: execution discovers tenant
  tables from the nine monitored schemas, requires two distinct `platform:admin`
  users to request and approve it, rejects unknown no-tenant tables fail-closed,
  and runs all deletes in one transaction. `platform.audit_log` and
  `platform.tenant_deletion_request` tombstones are retained for compliance;
  external backups, file storage directories and any schema not listed in
  `TENANT_DELETION_SCHEMAS` are not part of the transaction and need separate
  operational handling.
- Public tracking intentionally spans tenants. It uses a per-IP limiter and a
  uniform response so a caller cannot tell unknown waybills from disabled or
  foreign-tenant lookups.
- `/metrics` is intentionally unauthenticated and outside the `/api/v1/` rate
  limiter so Prometheus can scrape it. It reports process-wide counters, not
  per-tenant values; production deployments must restrict the endpoint to the
  internal network or reverse-proxy layer.
