# Module: Platform (kernel)

Owner: `logistics-architect`

## Purpose

Tenancy, authentication, roles and permissions, audit trail, document sequences, transactional outbox and file metadata. This is the only module other modules may import.

## Data

platform.tenant, platform.app_user, platform.user_role, platform.outbox, platform.audit_log, platform.sequence, platform.file_object

No cross-schema foreign keys. Other modules store ids only.

## Contracts

Provides `reference` (sequence numbers) and `audit` (audit trail).

## Events

Publishes nothing itself; owns the outbox table used by every producer.

## HTTP API

POST /auth/register, POST /auth/login, GET /auth/me, GET /platform/users, POST /platform/users/:id/bind-customer, POST /platform/users/:id/roles

## Non-goals

Anything outside this module's schema. Blocking needs in another module become issues.

## Next steps

Password reset, refresh tokens, fine-grained permission management, file upload/download, audit viewer.
