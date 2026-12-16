# Module: Platform

Owner: `logistics-architect`

## Purpose

Tenancy, authentication, roles and permissions, audit trail, document sequences,
transactional outbox, file metadata, API keys, notifications, feature flags and tenant
quotas. This is the only module other modules may import.

## Data

`platform.tenant`, `platform.app_user`, `platform.user_role`, `platform.refresh_session`,
`platform.totp_secret`, `platform.api_key`, `platform.outbox`, `platform.audit_log`,
`platform.sequence`, `platform.file_object`, `platform.notification`,
`platform.notification_preference`, `platform.feature_flag`, `platform.tenant_quota`.

No cross-schema foreign keys. Other modules store ids only.

## Contracts

Provides `reference` (sequence numbers), `audit`, `files`, notification event handlers and
the optional `PlatformPort.hasCustomerReferences` check used before customer merges.
Consumes `shipment.delivered` to fan out customer notifications.

## Events

Publishes nothing itself; owns the outbox table used by every producer.

## HTTP API

- Auth: register/login/logout/refresh/me, password reset, TOTP setup/confirm/disable,
  current-user sessions (`/api/v1/auth/sessions`)
- Users/tenants: `/api/v1/platform/users`, bind-customer, roles, current tenant settings
- API keys: `/api/v1/platform/api-keys` and customer self-service
  `/api/v1/customer/api-keys`
- Notifications: `/api/v1/notifications`, preferences, mark-read
- Audit: `/api/v1/platform/audit-logs`, `/api/v1/platform/audit-logs/export`
- Files: `/api/v1/files` (upload), `/:id` (download), `/:id/signed-url`,
  `/api/v1/files/signed/:token` (short-lived public link)
- Operations: `/api/v1/platform/health`, `/api/v1/platform/tenant-quota`,
  `/api/v1/feature-flags`, `/metrics`
- Tenant administration: `/api/v1/platform/tenant`, `/tenants/current/export`,
  invites, branding, retention policies/report/run, tenant deletion requests
  (preview/review/execute)
- Webhooks: `/api/v1/platform/webhooks`, deliveries, `dispatch-due`

File storage is local (`UPLOAD_DIR`, default `var/uploads`), one directory per tenant;
file ids are generated so user filenames never touch the path. Uploads enforce a MIME
allowlist, size limit, optional `FILE_SCAN_COMMAND` and tenant storage quota.

## Non-goals

Anything outside this module's schema. Blocking needs in another module become issues.

## Next steps

Deferred external infrastructure only: OIDC/SSO, S3-compatible object storage and
OpenTelemetry/Prometheus dashboards.
