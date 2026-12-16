# Module: tracking

Owner: `logistics-agent-tracking`

Tracking timeline, public tracking and the delivery signal that drives order, shipment and billing updates.

## Data

`tracking.event`, `tracking.pod`, `tracking.pod_policy`, `tracking.exception`, `tracking.exception_action`,
`tracking.geofence`, `tracking.geofence_event`, `tracking.delivery_attempt`, `tracking.temperature_policy`,
`tracking.temperature_reading` and `tracking.claim`.
No cross-schema foreign keys; other modules and files are referenced by id only.

## Contracts

Implements `TrackingPort` (`appendEvent`, `listEvents`, and `hasCustomerReferences` based on
`tracking.claim.customer_id` for safe customer merges). Publishes `tracking.updated` and `shipment.delivered`.

## HTTP API

- `POST /api/v1/tracking/events` - append a timeline event (`tracking:write`).
- `GET /api/v1/tracking/:waybillNo` - tenant scoped waybill plus timeline (`tracking:read`).
- `GET /api/v1/tracking/:waybillNo/eta` - ETA forecast (`tracking:read`).
- `GET /api/v1/tracking/:waybillNo/sla` - SLA breach report (`tracking:read`).
- `GET /api/v1/tracking/alerts` - stale and dwell alerts, parameters `staleHours`, `dwellHours`, `asOf`
  (`tracking:read`).
- `GET|PUT /api/v1/tracking/temperature-policy` - per tenant cold chain bounds `{minC,maxC}`
  (`tracking:read` / `tracking:write`).
- `POST /api/v1/tracking/:waybillNo/temperatures` - record a reading, body `{ celsius, recordedAt?, location? }`
  (`tracking:write`).
- `GET /api/v1/tracking/:waybillNo/temperatures` - readings newest first (`tracking:read`).
- `GET /api/v1/tracking/temperature-alerts?from=&to=` - readings outside the policy with direction
  `HIGH`/`LOW` (`tracking:read`).
- `POST /api/v1/customer/claims` - bound customer submits a claim (`requireAuth` + `requireCustomer`).
- `GET /api/v1/customer/claims` - the caller customer's claims, newest first.
- `GET /api/v1/tracking/claims?status=&waybillNo=` - staff claim list, capped at 200 rows (`tracking:read`).
- `POST /api/v1/tracking/claims/:id/resolve` - accept or reject an open claim, body `{ status, note? }`
  (`tracking:write`).
- `GET /api/v1/driver/waybills/:waybillNo` - driver waybill detail with chronological events and PODs
  (`driver:read`).
- `POST /api/v1/driver/waybills/:waybillNo/events` - driver timeline event, body without `waybillNo`
  (`driver:write`).
- `POST /api/v1/driver/waybills/:waybillNo/pods` - driver POD capture, multipart field `file`
  (`driver:write`).
- The detail endpoint returns `{ waybill, events, pods }` with a project subset of the waybill fields
  (`id`, `waybillNo`, `orderId`, `customerId`, `status`, `originCity`, `destinationCity`, `estimatedDelivery`,
  `createdAt`), events in chronological order and POD records without file bytes.
- `GET /api/v1/tracking/:waybillNo/delivery-attempts` - last mile attempts, newest first (`tracking:read`).
- `POST /api/v1/tracking/:waybillNo/delivery-attempts` - record an attempt, body
  `{ outcome, attemptedAt?, reason?, note? }` (`tracking:write`).
- `GET /api/v1/public/tracking/:waybillNo` - unauthenticated customer lookup.
- `POST /api/v1/tracking/:waybillNo/pods` - multipart POD capture, field `file`; optional query `kind`
  (`PHOTO` default, `SIGNATURE`, `DOCUMENT`), `note`, `receivedBy`, `capturedAt` (`tracking:write`).
- `GET /api/v1/tracking/:waybillNo/pods` - POD list for a waybill. Staff need `tracking:read`; a bound customer
  only sees PODs of waybills whose order belongs to that customer (same object level ACL as the download route).
- `GET /api/v1/tracking/:waybillNo/pods/:fileId` - single POD download with the same ACL; the bytes come from the
  platform file service.
- `GET|PUT /api/v1/tracking/pod-policy` - per tenant `requirePodOnDelivery` flag (`tracking:read` / `tracking:write`).
- `GET /api/v1/tracking/exceptions` - exception list, filters `status`, `waybillNo`, `limit` (`tracking:read`).
- `GET /api/v1/tracking/exceptions/report` - exception counts grouped by `groupBy` (`reason` default, `customer`,
  `carrier`), optional business-day range `from`/`to` (`tracking:read`).
- `GET /api/v1/tracking/exceptions/:id` - exception plus its action history (`tracking:read`).
- `POST /api/v1/tracking/exceptions/:id/actions` - `REDELIVER`, `RETURN`, `CLAIM` or `NOTE` (`tracking:write`).
- `POST /api/v1/tracking/exceptions/:id/claim` - compensation claim state machine, body `{ status, note? }`
  (`tracking:write`).
- `POST /api/v1/tracking/geofences` - create a geofence (`tracking:write`).
- `GET /api/v1/tracking/geofences` - list the tenant geofences (`tracking:read`).
- `DELETE /api/v1/tracking/geofences/:id` - delete a geofence and its detections (`tracking:write`).
- `POST /api/v1/tracking/geofences/check` - evaluate a waybill position against every fence
  (`tracking:write`).

Malformed uuid path parameters (`:id`, `:fileId`) are checked with `IdSchema.safeParse` before any query and return
the same `404 NOT_FOUND` as missing resources, never a database error.

## Proof of delivery and exceptions

- **POD storage.** Images are written through the platform `FilePort` (`ctx.ports.files.save`) with
  `ownerEntity=tracking.waybill`; tracking only stores the returned `fileId`. Tracking serves POD bytes through the
  authenticated download route, which applies the same object level ACL as the list route. No public URL is derived
  from a file id: object level ACLs are tracked separately (#50), so the public tracking response never exposes POD
  data.
- **Customer access.** A principal with `customerId` may list and download PODs only when
  `ctx.ports.orders.getOrderCustomer(tenantId, waybill.orderId)` matches their customer. For customer accounts an
  unknown waybill, a waybill owned by another customer and a missing POD all return the same
  `404 NOT_FOUND` body (`pod not found`), so sequential waybill numbers are not an existence oracle. Staff without
  `tracking:read` still get `403` because that is a permission failure, not an existence signal.
- **Configurable delivery gate.** `tracking.pod_policy.require_pod_on_delivery` (default `false`, per tenant) makes
  `appendEvent(DELIVERED)` fail with `422 UNPROCESSABLE` when the waybill has no POD. The check runs before the event
  row is written, so a rejected delivery leaves no timeline entry.
- **Exception lifecycle.** A tracking event with status `EXCEPTION` opens at most one `OPEN` exception per waybill
  (partial unique index). Actions are append-only:
  `REDELIVER` moves the exception to `IN_PROGRESS`, `RETURN` and `CLAIM` resolve it with that resolution, `NOTE` only
  records a comment. Resolved exceptions reject further actions with `409 CONFLICT`. A later `DELIVERED` event resolves
  any remaining open exception with resolution `DELIVERED`.
- **Claim lifecycle.** Each exception carries `claimStatus` (`NONE`, `OPEN`, `APPROVED`, `REJECTED`) plus
  `claimNote` / `claimUpdatedAt`; `null` in the database is read as `NONE`. The claim endpoint allows
  `NONE -> OPEN` and `OPEN -> APPROVED | REJECTED`; any other transition returns `409 CONFLICT`, unknown exceptions
  `404`, and invalid bodies `400`. Every successful transition writes an `AuditPort` entry
  (`tracking.exception.claim` with `from`/`to`/`note`).
- **Claims are records only.** Compensation for `CLAIM` belongs to billing; tracking does not create charges.
- **Event coordinates.** Timeline events accept optional `latitude` / `longitude` (validated by the contracts DTO to
  -90..90 and -180..180). Authenticated reads return them or `null` when absent, including rows written before
  migration `0003_event_coordinates.sql`. The public tracking response allowlists event fields, so coordinates are
  never exposed there.

## ETA forecast

`GET /api/v1/tracking/:waybillNo/eta` returns `{ waybillNo, eta, basis }` using the first applicable rule:

1. `DELIVERED` - the waybill is delivered and has a `DELIVERED` timeline event; `eta` is the latest such event
   timestamp (ISO).
2. `ESTIMATE` - the transport waybill carries `estimatedDelivery`; `eta` is that calendar date (`YYYY-MM-DD`).
3. `UNKNOWN` - `eta: null`.

The waybill is read through `TransportPort.getByWaybillNo`, so the module never touches transport tables; the response
is module local and no contract change is required. Unknown or other-tenant waybills return `404`.

## Driver endpoints

Driver routes are scoped by the transport assignment rather than by the waybill tenant alone:

- `assertAssignedDriver` requires the optional `TransportPort.getDriverUserId` capability and checks that it returns
  the caller `userId`; the waybill is then re-read through `TransportPort.getByWaybillNo` for defence in depth.
- Unknown waybills, unassigned waybills, waybills assigned to another driver, cross-tenant waybills and a transport
  port without driver lookup all return the same `404 NOT_FOUND` (`waybill not found`). Body validation happens after
  the assignment check, so a foreign driver cannot probe waybill existence with malformed payloads.
- `POST /api/v1/driver/waybills/:waybillNo/events` reuses `appendEvent`, so POD policy, timeline updates and
  `shipment.delivered` behave like the staff route. A `waybillNo` in the body is ignored.
- `POST /api/v1/driver/waybills/:waybillNo/pods` reuses the POD storage path through the files port with the same
  query parameters (`kind`, `note`, `receivedBy`, `capturedAt`) and records `uploadedBy` as the driver.

## Cold chain temperatures

- `tracking.temperature_policy` holds one `{minC, maxC}` pair per tenant (validated to -100..100 with
  `minC < maxC`); `tracking.temperature_reading` stores `celsius`, `recorded_at` and an optional `location` per
  waybill.
- Readings verify the waybill through `TransportPort` (unknown or other tenant -> `404`), and both policy updates and
  readings write an `AuditPort` entry.
- `GET /api/v1/tracking/temperature-alerts` derives alerts at read time: readings below `minC` are `LOW`, above `maxC`
  are `HIGH`, optionally filtered by `from` / `to` on `recorded_at`. Without a policy the result is empty rather than
  an error, and everything stays tenant scoped.

## Exception report

`GET /api/v1/tracking/exceptions/report` aggregates all exceptions of the caller tenant:

- `groupBy` is `reason` (default), `customer` or `carrier`. Reason groups on `tracking.exception.reason`; customer and
  carrier resolve each waybill through `TransportPort.getByWaybillNo` using the `customerId` / `carrierName` snapshot.
  Exceptions whose waybill cannot be resolved fall into a `null` key bucket.
- `from` and `to` are optional inclusive calendar dates interpreted as Asia/Shanghai business days (the deadline style
  used elsewhere); `from` after `to` or an invalid calendar date returns `400`.
- The response is `{ from, to, groupBy, total, rows: [{ key, count }] }`. Rows are deterministic: count descending, then
  key by code-unit ascending, with the `null` bucket last.
- Totals are always scoped to the authenticated tenant; there is no tenant query parameter.

## Customer claims

- `tracking.claim` stores `claim_type` (`DAMAGE` / `LOSS` / `DELAY` / `OTHER`), a trimmed `description`
  (1..2000 chars), optional integer `amount >= 0` paired with a 3-letter `currency`, and `status`
  (`OPEN` / `ACCEPTED` / `REJECTED`) plus reviewer fields. The pair and range rules are enforced by the route
  schema and by table check constraints.
- Customer routes resolve the waybill through `TransportPort.getByWaybillNo` and require
  `waybill.customerId === principal.customerId`; unknown, foreign-customer and cross-tenant waybills all return the
  same `404`. New claims start `OPEN` with `customer_id` and `submitted_by` taken from the session.
- Staff list supports `status` and `waybillNo` filters within the tenant; resolving requires an `OPEN` claim, returns
  `409 CONFLICT` otherwise, stamps `reviewed_by` / `review_note` / `reviewed_at`, and validates the target status to
  `ACCEPTED` or `REJECTED`.
- Successful submissions and resolutions write `AuditPort` entries `claim.create` and `claim.resolve`.
- Evidence attachments and the customer UI are out of scope for this stage.

## Stale and dwell alerts

`GET /api/v1/tracking/alerts` is read only and evaluates the trailing run of identical `(status, location)` events per
waybill:

- `STALE` when the latest event is older than `staleHours` (default 24) and the waybill is not delivered; `since` is
  the latest event time.
- `DWELL` when that trailing run started more than `dwellHours` ago (default 12); `since` is the run start.
- Delivered waybills never alert. Strict `>` comparisons mean exactly `staleHours` / `dwellHours` is not yet an alert.
- Each alert is `{ waybillNo, kind, lastStatus, lastLocation, since, hours }`; `hours` is the elapsed time at `asOf`
  (ISO timestamp, defaults to the current clock) rounded to two decimals, and results are sorted by `hours` descending.
- `staleHours` and `dwellHours` are validated to 1..720; everything stays tenant scoped.
- Route deviation detection is intentionally out of scope; it will be a separate change.

## Delivery attempts

- `tracking.delivery_attempt` stores `attempted_at`, `outcome` (`DELIVERED` / `FAILED`), `reason` and `note` per
  waybill. Unknown waybills return `404` and the timestamps/outcome are validated by the route schema.
- A `DELIVERED` attempt reuses `appendEvent`, so POD policy, the timeline row and the `shipment.delivered` signal behave
  exactly like a manual delivery event. The attempt row is only written after that succeeds, so a `422` from the POD
  policy leaves no successful attempt behind.
- `FAILED` attempts never touch the timeline and publish no domain events.

## SLA report

`GET /api/v1/tracking/:waybillNo/sla` returns `{ waybillNo, expectedDate, deliveredAt, breached, hoursLate }`:

- `expectedDate` is the transport waybill `estimatedDelivery`; `deliveredAt` is the latest `DELIVERED` timeline event
  (both are returned as stored, `null` when missing).
- The deadline is the end of the expected business day in Asia/Shanghai (UTC+8, no DST), i.e. `15:59:59.999Z` on
  that date; this matches the project wide business date convention. A delivery after it, or the current time once
  the day has passed for an undelivered waybill, sets `breached: true`.
- `hoursLate` is the number of hours past the deadline rounded to two decimals, `0` when on time and `null` when the
  waybill has no usable expected date (missing or not `YYYY-MM-DD`).
- The waybill is read through `TransportPort.getByWaybillNo`; the response shape is module local, so no contract change
  is needed. Unknown and other-tenant waybills return `404`.

## Geofences

- **Fences.** `tracking.geofence` stores a center (`latitude`, `longitude`) and `radius_m` per tenant; requests are
  validated to -90..90 / -180..180 and a positive radius up to 1000 km.
- **Detection.** `POST /api/v1/tracking/geofences/check` evaluates every tenant fence with a great circle
  (haversine) distance and treats the radius as inclusive. It records a `tracking.geofence_event` row with direction
  `IN` or `OUT` only when the state differs from the last recorded event for that waybill and fence (events newer
  than the supplied `occurredAt` are ignored). A waybill without history counts as outside, so the first detection
  inside opens with `IN`. The response lists every fence with `inside` and the triggered `direction` (or `null`).
- **No domain events yet.** Geofence detection only writes module records; emitting `tracking.updated` or a new
  domain event is deliberately out of scope for this iteration.
- Deleting a fence cascades its detections, so fences are treated as configuration rather than immutable history.

## Public tracking hardening

The public endpoint is the only unauthenticated route, so waybill numbers must not become enumerable.

- **Per-IP sliding window.** `SlidingWindowRateLimiter` keeps the timestamps of allowed requests per client IP
  (default 30 requests per 60 s, process local). Every request is counted before any lookup, so the limiter is never an
  oracle that only triggers for existing waybills. Rejected requests are not recorded, so a blocked client does not
  extend its own window.
- **Uniform failures.** An unknown waybill and a disabled public tracking feature both return the same
  `404 NOT_FOUND` body with the message `tracking information is not available`. Throttled requests reuse the same
  body (contracts has no `RATE_LIMITED` code), with a `Retry-After` header in seconds.
- **Anomaly logging.** Throttled requests log `reason=rate_limited` at `warn`; failed lookups and requests rejected
  because public tracking is disabled log `reason=unknown_waybill` / `reason=disabled`. Waybill numbers are truncated
  to 64 characters in log fields.

Limits are compile time constants (`DEFAULT_PUBLIC_TRACKING_LIMITS`). Making them configurable needs an `AppConfig`
field, which is owned by the architect and would need a `type/contract` issue.

## Non-goals

Anything outside this module's schema. Blocking needs in another module become issues.

## Next steps

Notification fan-out, driver reporting endpoint, billing side of claim compensation.
