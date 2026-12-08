# Module: tracking

Owner: `logistics-agent-tracking`

Tracking timeline, public tracking and the delivery signal that drives order, shipment and billing updates.

## Data

`tracking.event` only. No cross-schema foreign keys; other modules store ids only.

## Contracts

Implements `TrackingPort` (`appendEvent`, `listEvents`). Publishes `tracking.updated` and `shipment.delivered`.

## HTTP API

- `POST /api/v1/tracking/events` - append a timeline event (`tracking:write`).
- `GET /api/v1/tracking/:waybillNo` - tenant scoped waybill plus timeline (`tracking:read`).
- `GET /api/v1/public/tracking/:waybillNo` - unauthenticated customer lookup.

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

POD upload, exception workflow, notification fan-out, driver reporting endpoint.
