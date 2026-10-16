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

### Files

- `POST /api/v1/files` (multipart field `file`, optional `ownerEntity`/`ownerId` query) stores a file for the caller's tenant and returns a `FileObject`. Requires `files:write`.
- `GET /api/v1/files/:id` streams the file back to callers with `files:read`; customer accounts have no file permissions and must go through a tracking POD route once object-level ACL lands.
- Storage is a local directory (`UPLOAD_DIR`, default `var/uploads`), one subdirectory per tenant; files are addressed by generated id so user filenames never touch the path.
- Size limit: `MAX_UPLOAD_BYTES` (default 10 MiB).
- Object-level ACL (POD visible to the owning customer only) is still open; track it in issue #48. Do not expose these URLs publicly yet.

## Non-goals

Anything outside this module's schema. Blocking needs in another module become issues.

## Next steps

Password reset, refresh tokens, fine-grained permission management, file upload/download, audit viewer.
