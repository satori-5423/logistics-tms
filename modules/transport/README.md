# Module: transport

Waybills, carrier assignment and transport status. Provides `TransportPort`.

## Data

- `transport.waybill` - one waybill per order, with the carrier snapshot, the
  selection strategy and the selection reason.
- `transport.carrier_policy` - optional per tenant carrier selection strategy
  (`LOWEST_PRICE`, `FASTEST`, `SPECIFIED`) and the preferred carrier used by
  `SPECIFIED`.

No cross-schema foreign keys; other modules are referenced by id only.

## Carrier selection

`src/carrier-selection.ts` is a pure decision function; it never touches the
database, which keeps every strategy unit-testable.

Candidate facts (lane, transit days, price) come from `MdmPort.quoteCarrierRates`
when the tenant has a carrier policy. The caller's carrier, the policy's
preferred carrier and mdm's default carrier are still added as fallbacks (and
enriched with the quote when they have one), so a missing rate never fails a
shipment.

Rules:

- No policy: keep the caller's carrier (`CALLER`), otherwise mdm's default
  carrier (`DEFAULT`).
- `LOWEST_PRICE`: cheapest quote in its own currency, ties broken by the
  shorter transit time. Amounts in different currencies are never compared.
- `FASTEST`: shortest transit time, ties broken by the cheaper quote.
- `SPECIFIED`: the caller's carrier wins, then the configured carrier.
- When the strategy has no data to compare (no quote, no transit time) or the
  configured carrier is unavailable, the decision falls back to the caller's
  carrier and then to mdm's default carrier, and the fallback is recorded in the
  reason instead of failing the shipment.

Every waybill stores `selection_strategy` and `selection_reason` (English ASCII
text) so the choice can be explained later. `estimated_delivery` uses the chosen
transit time and defaults to three days when it is unknown.

## Carrier scorecard

`GET /api/v1/carriers/:id/scorecard?from=&to=` is a read-only performance view
for one carrier (`transport:read`). It never writes and only queries this
module's waybills plus the tracking port.

- `totalWaybills`, `deliveredWaybills` (`status = DELIVERED`) and
  `exceptionWaybills` (`status = EXCEPTION`) come from the waybill status and
  are always numbers.
- `averageTransitHours` is the mean of `waybill.created_at` to the earliest
  `tracking.delivered` event, rounded to two decimals. It is `null` (with
  `measuredDeliveries = 0`) when the carrier has no delivery events; a missing
  timeline is not an error. Negative durations from clock skew are ignored.
- `from`/`to` are inclusive UTC calendar days (`YYYY-MM-DD`); empty values mean
  no bound and a reversed range is rejected with `VALIDATION_FAILED`.
- At most `SCORECARD_SAMPLE_LIMIT` (200) delivered waybills, newest first, are
  sampled so the endpoint stays cheap; `measuredDeliveries` reports the sample
  that actually had a delivery timestamp.
- `contractNo`, `contractValidTo` and `contractActive` come from
  `MdmPort.getActiveCarrierContract`, resolved once per request (never per
  waybill, and never by reading mdm tables). The judgement day is `to` when the
  query has one, otherwise today (UTC); a carrier without a contract gets
  `contractActive = false` and null contract fields instead of an error.
  `contractValidTo` is the end of the active contract, so it always covers the
  judgement day.
- An unknown or malformed carrier id returns `NOT_FOUND`.

## Delivery windows

Each waybill can have any number of promised delivery windows, stored in
`transport.delivery_window` (`starts_at`, `ends_at`, optional `note`). They are
module local: no contract DTO or port is involved.

- `GET /api/v1/waybills/:waybillNo/delivery-windows` (`transport:read`) lists the
  windows of one waybill ordered by `starts_at`, then `created_at`.
- `POST /api/v1/waybills/:waybillNo/delivery-windows` (`transport:write`) creates
  a window and returns `201`. `startsAt`/`endsAt` are ISO-8601 timestamps with an
  offset and must satisfy `startsAt < endsAt`; the note is trimmed and capped at
  500 characters. Multiple windows per waybill are allowed (for example morning
  and evening slots).
- `DELETE /api/v1/waybills/:waybillNo/delivery-windows/:id` (`transport:write`)
  removes one window and returns `204`.

All three routes first resolve the waybill in the caller's tenant, so an unknown
waybill, a malformed window id or a window owned by another tenant is `NOT_FOUND`
instead of leaking data. The `starts_at < ends_at` rule is enforced by both the
request schema and a database check constraint.

### Late windows

`GET /api/v1/transport/delivery-windows/late?asOf=` (`transport:read`) reports
windows that have already closed while the waybill is still open. It is a read
only report: no notification is sent and no status changes.

- `asOf` is an optional ISO-8601 timestamp with an offset, defaulting to now.
- A window is late when `ends_at < asOf` and the waybill status is neither
  `DELIVERED` nor `CANCELLED`. `CANCELLED` is not part of the current
  `WaybillStatus` enum yet but is excluded defensively for callers that store it.
- Items contain `waybillNo`, `windowStart`, `windowEnd`, `status` and
  `minutesLate` (whole minutes rounded up, so a window that ended a second ago
  reports `1`). A window ending exactly at `asOf` is still on time.
- Items are ordered by `minutesLate` descending, then waybill number and window
  start, and windows whose waybill is missing are ignored.

## Multi-stop delivery

`transport.waybill_stop` holds the ordered stops of a multi-stop waybill. Each
stop has a non-negative `sequence` (unique per waybill), city, optional address,
optional planned time and a status that only moves forward:
`PLANNED -> ARRIVED -> DEPARTED` (`DEPARTED` is terminal).

- `GET /api/v1/waybills/:waybillNo/stops` (`transport:read`) lists the stops by
  sequence.
- `POST /api/v1/waybills/:waybillNo/stops` (`transport:write`) accepts either one
  stop or `{ "stops": [...] }` (up to 50) and returns `201`. A missing `sequence`
  continues after the highest existing one, skipping sequences pinned in the
  same batch, so a batch keeps the caller's order. Reusing a sequence returns
  `CONFLICT`.
- `PATCH /api/v1/waybills/:waybillNo/stops/:stopId/status` (`transport:write`)
  performs one valid transition; skipping a state (for example `PLANNED` to
  `DEPARTED`) or repeating the current state returns `UNPROCESSABLE` and a
  concurrent change returns `CONFLICT`.
- `DELETE /api/v1/waybills/:waybillNo/stops/:stopId` (`transport:write`) removes
  a stop and returns `204`.

Every route resolves the waybill in the caller's tenant first, so an unknown
waybill, a malformed stop id or another tenant's stop is `NOT_FOUND`.
`plannedAt` is an ISO-8601 timestamp with an offset and is returned in UTC.

## Route optimisation

`POST /api/v1/transport/routes/optimize` (`transport:read`) suggests a visiting
order for 2 to 50 stops. It is a pure computation: haversine distances,
nearest neighbour construction and a 2-opt improvement pass, with no dependency
and no external map service.

Request:

```json
{
  "start": { "lat": 31.2, "lon": 121.4 },
  "stops": [{ "id": "s1", "lat": 31.23, "lon": 121.47 }],
  "returnToStart": true
}
```

- `start` is optional; without it the first requested stop anchors the route and
  stays first. With it, the route may start at any stop.
- `stops` must contain 2..50 uniquely identified points; `lat` must be within
  `[-90, 90]` and `lon` within `[-180, 180]`.
- `returnToStart` adds the leg back to `start` (or, without `start`, back to the
  anchor stop).

Response: `order` (stop ids in visiting order), `legs` (one entry per leg with
`fromId`, `toId` and `distanceKm`; `null` is the optional start point) and
`totalDistanceKm`. Distances are rounded to 3 decimals. Equal distances are
broken by stop id and only strictly shorter 2-opt moves are accepted, so the
same request always returns the same route.

## Load plan feasibility

`POST /api/v1/transport/load-plans/evaluate` (`transport:read`) checks whether a
set of items fits a vehicle. It is pure arithmetic: nothing is persisted and no
map or external service is involved.

Request: `capacity` with at least one of `maxWeightKg`, `maxVolumeM3`,
`maxPieces`, and `items` (1..500 unique ids) with `weightKg`, `volumeM3` and
`pieces`. All numbers must be non-negative and `pieces`/`maxPieces` integers.

Response:

- `totals` - summed weight (kg), volume (m3) and pieces, rounded to 4 decimals
  (pieces stay integers).
- `utilization` - `total / limit` per dimension rounded to 4 decimals, or `null`
  when that limit is absent or zero.
- `feasible` - true when every limited dimension is at or below its limit; a
  total exactly equal to the limit is accepted.
- `exceeded` - the dimensions over capacity in the fixed order
  `weightKg`, `volumeM3`, `pieces`.

## Pickup credential

A waybill can be collected with a one-time six digit code and an optional photo
of the handover. Codes live in `transport.pickup_code` and the recorded proof in
`transport.pickup_proof` (one proof per waybill).

- `POST /api/v1/transport/waybills/:waybillNo/pickup-code` (`transport:write`)
  issues a code valid for `PICKUP_CODE_TTL_MINUTES` (30) and returns
  `{ code, expiresAt }` with `201`. Issuing a new code invalidates the previous
  unused one, so only the newest code can be used.
- `POST /api/v1/transport/waybills/:waybillNo/pickup-proof`
  (`transport:write`) takes `{ code, photoFileId?, receivedBy? }`, checks the
  code is the active one, not expired and matches, then records the proof and
  consumes the code in the same transaction. A wrong code returns
  `UNPROCESSABLE` without consuming it, an expired or missing code returns
  `UNPROCESSABLE`, and a second proof for the waybill returns `CONFLICT`.
  `photoFileId` is resolved through `FilePort.get` with the caller's tenant, so a
  file from another tenant is `NOT_FOUND`.
- `GET /api/v1/transport/waybills/:waybillNo/pickup-proof` (`transport:read`)
  returns the proof or `NOT_FOUND`.

Code creation and proof recording are written to the audit trail as
`pickup_code.create` and `pickup_proof.record`. Codes are compared after
trimming and must be six digits; the receiver is trimmed and capped at 120
characters.

## Customs documents

Export paperwork is attached to a waybill as a link to an existing file:
`transport.customs_document` stores `kind` (`EXPORT_DECLARATION`,
`PACKING_LIST`, `CERTIFICATE`, `OTHER`), `file_id`, an optional `reference_no`
and `created_at`, with one row per waybill and file.

Upload the binary through `POST /api/v1/files` first, then attach it:

- `GET /api/v1/transport/waybills/:waybillNo/customs-documents`
  (`transport:read`) lists the documents, newest first.
- `POST /api/v1/transport/waybills/:waybillNo/customs-documents`
  (`transport:write`) takes `{ fileId, kind, referenceNo? }` and returns `201`.
  The file is resolved through `FilePort.get` with the caller's tenant, so an
  unknown file or a file from another tenant is `NOT_FOUND`; attaching the same
  file twice to one waybill is `CONFLICT`.
- `DELETE /api/v1/transport/waybills/:waybillNo/customs-documents/:id`
  (`transport:write`) removes the link (the uploaded file is not deleted) and
  returns `204`.

Every route resolves the waybill in the caller's tenant first, so an unknown
waybill, a malformed document id or another tenant's document is `NOT_FOUND`.

## Dangerous goods

`CreateWaybillInput.dangerousGoods` marks a waybill as carrying dangerous goods
and is stored in `transport.waybill.dangerous_goods` (boolean, default `false`).
When it is `true`, transport asks
`MdmPort.hasActiveCarrierQualification(tenantId, carrierId, "HAZMAT")` after the
carrier is selected and before a waybill number is allocated or a row is
inserted. A missing port method or a `false` answer rejects the request with
`UNPROCESSABLE` (`carrier is not qualified for dangerous goods`) and writes
nothing; non-dangerous waybills skip the check. `mapWaybill` always returns
`dangerousGoods` as a boolean (rows predating the column map to `false`), and
replaying an existing order returns the stored record with its original flag.

## Driver assignment

`transport.waybill.driver_user_id` (nullable, indexed with `tenant_id`) records
the driver responsible for a waybill. The shared `Waybill` DTO stays unchanged,
so assignment has its own patch route and the driver app has a dedicated read
model.

- `PATCH /api/v1/waybills/:id/driver` (`transport:write`) takes
  `{ "driverUserId": "<uuid>" | null }` and returns the updated waybill in the
  normal `Waybill` shape (which intentionally has no driver field). Clearing the
  assignment uses `null`. Unknown, malformed and other tenants' waybill ids are
  `NOT_FOUND`. The driver user id is stored as given; user existence is owned by
  the platform module.
- `GET /api/v1/driver/waybills` (`driver:read`) returns `{ items }` with the
  waybills assigned to the signed in user inside their tenant, newest first.
  Each item has `id`, `waybillNo`, `orderId`, `customerId`, `status`,
  `originCity`, `destinationCity`, `estimatedDelivery` and `createdAt`.
- `GET /api/v1/waybills/:waybillNo/driver` (`transport:read`) returns
  `{ "driverUserId": "<uuid>" | null }` for one waybill, so a details screen can
  show or reset the current driver. Unknown and other tenants' waybills are
  `NOT_FOUND`.

The `driver` role only grants `driver:read` / `driver:write`, so drivers cannot
call the generic waybill endpoints (`transport:read` / `transport:write`).

The port also answers driver lookups for other modules:
`TransportPort.getDriverUserId(tenantId, waybillNo)` returns the assigned driver
user id or `null`. It is tenant scoped, so an unknown waybill and another
tenant's waybill both return `null`; driver-scoped tracking routes use it to
authorize a driver without widening the `Waybill` DTO.

## Consolidation planning

`POST /api/v1/transport/consolidation-plan` (`transport:read`) suggests how to
combine waybills into vehicle loads. It is pure computation: nothing is
persisted and no map or external service is involved.

- Request: `capacity` (at least one of `maxWeightKg`, `maxVolumeM3`, `maxPieces`,
  all non-negative) and `waybills` (1..200, unique trimmed `waybillNo`) with
  `destinationCity`, optional `readyAt`, `weightKg`, `volumeM3` and `pieces`.
- Only waybills with the same trimmed `destinationCity` share a load. Per
  destination they are processed by `readyAt` ascending (a missing `readyAt`
  counts as ready first), ties by `waybillNo`, and packed first-fit: append to
  the first existing load that still fits according to the load-plan capacity
  rules, otherwise open a new load. A total exactly at a limit fits.
- A waybill that alone exceeds the capacity is listed in `unassigned` with
  `reason: "capacity"` and does not block the others.
- Response: `loads` sorted by `destinationCity` (loads of one city keep their
  first-fit creation order), each with `waybills` sorted by `waybillNo`,
  `totals` and `utilization` from the load-plan rules; `unassigned` sorted by
  `waybillNo`.

## Distance matrix

`POST /api/v1/transport/distance-matrix` (`transport:read`) returns pairwise
great circle distances between 2 to 50 points. It is pure computation: it
reuses the route optimiser haversine (earth radius 6371.0088 km), reads no
database and calls no external map service.

- Request: `points` with a trimmed unique `id` (1..64 chars), `latitude`
  (-90..90) and `longitude` (-180..180), both finite numbers.
- Response: `ids` in request order and a square `km` matrix. Each pair is
  computed once and mirrored, so the matrix is exactly symmetric with a zero
  diagonal; distances are rounded to 3 decimals. Identical coordinates give 0.

## HTTP API

- `GET /api/v1/waybills`, `GET /api/v1/waybills/:waybillNo`
- `PATCH /api/v1/waybills/:id/driver` (`transport:write`)
- `GET /api/v1/waybills/:waybillNo/driver` (`transport:read`)
- `GET /api/v1/driver/waybills` (`driver:read`)
- `GET|POST /api/v1/waybills/:waybillNo/delivery-windows`, `DELETE .../:id`
- `GET /api/v1/transport/delivery-windows/late` (`transport:read`)
- `GET|POST /api/v1/waybills/:waybillNo/stops`, `PATCH .../:stopId/status`, `DELETE .../:stopId`
- `POST /api/v1/transport/routes/optimize` (`transport:read`)
- `POST /api/v1/transport/load-plans/evaluate` (`transport:read`)
- `POST /api/v1/transport/consolidation-plan` (`transport:read`)
- `POST /api/v1/transport/distance-matrix` (`transport:read`)
- `GET|POST /api/v1/transport/waybills/:waybillNo/pickup-proof`, `POST .../pickup-code`
- `GET|POST /api/v1/transport/waybills/:waybillNo/customs-documents`, `DELETE .../:id`
- `GET /api/v1/transport/carrier-policy` (`transport:read`)
- `PUT /api/v1/transport/carrier-policy` (`transport:write`)
- `GET /api/v1/carriers/:id/scorecard` (`transport:read`)

## Ports

Consumes `ReferencePort` (waybill numbers), `MdmPort` (default carrier, rate
quotes, carrier lookup, qualification checks) and `TrackingPort` (delivery
events for the scorecard), plus the event bus. Provides `TransportPort`.

The port also answers customer reference checks for mdm before merging customer
records: `TransportPort.hasCustomerReferences(tenantId, customerId)` returns
`true` when the tenant has at least one waybill with that `customer_id` and
`false` otherwise. It is tenant scoped, so waybills of another tenant never
count as a reference.

`TrackingPort` is resolved from the module context when routes are registered
rather than in `createPorts`, because transport is composed before tracking and
the port does not exist yet at that point.

## Events

Publishes `waybill.created`.

## Non-goals

Rate tables, customer pricing and invoicing belong to mdm/billing; transport only
consumes quotes. Anything outside the `transport` schema stays out of this
module.
