# Module: Tracking

Owner: `logistics-agent-tracking`

## Purpose

Tracking event timeline, public tracking, ETA/SLA, exceptions, geofences, delivery
attempts and the delivery signal that drives order, shipment and billing updates.

## Data

`tracking.event`, `tracking.pod`, `tracking.pod_policy`, `tracking.exception`,
`tracking.exception_action`, `tracking.geofence`, `tracking.geofence_event`,
`tracking.delivery_attempt`, `tracking.temperature_policy`, `tracking.temperature_reading`,
`tracking.claim`.

No cross-schema foreign keys. Other modules store ids only.

## Contracts

Provides `TrackingPort`: append event, list events and the optional
`hasCustomerReferences` check used before customer merges.

## Events

Publishes `tracking.updated` and `shipment.delivered`.

## HTTP API

- Events: `POST /api/v1/tracking/events`, `GET /api/v1/tracking/:waybillNo`,
  `GET /api/v1/public/tracking/:waybillNo`
- SLA/ETA/delivery: `GET /:waybillNo/sla`, `/eta`, `/delivery-attempts`, `POST` delivery
  attempts
- POD: `POST/GET /:waybillNo/pods`, `GET /:waybillNo/pods/:fileId`, POD policy
- Exceptions: `/api/v1/tracking/exceptions`, `/:id/actions`, `/:id/claim`
- Geofences: `/api/v1/tracking/geofences`, `/check`

POD downloads are available to staff with `tracking:read`, or to a bound customer whose
order owns the waybill.

## Non-goals

Anything outside this module's schema. Blocking needs in another module become issues.

## Next steps

Deferred external integrations: route-deviation detection with external geometry, POD OCR,
provider webhook ingestion; remaining internal items are a driver offline queue,
notification fan-out and public page rate limiting.
