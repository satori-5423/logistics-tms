# Module: Tracking

Owner: `logistics-agent-tracking`

## Purpose

Tracking event timeline, public tracking, and the delivery signal that drives order, shipment and billing updates.

## Data

tracking.event

No cross-schema foreign keys. Other modules store ids only.

## Contracts

Provides `TrackingPort`: append event, list events.

## Events

Publishes tracking.updated and shipment.delivered.

## HTTP API

POST /tracking/events, GET /tracking/:waybillNo, GET /public/tracking/:waybillNo

POD:

- `POST /api/v1/tracking/:waybillNo/pods` (multipart) stores the file through the platform files port.
- `GET /api/v1/tracking/:waybillNo/pods` lists POD metadata (staff, `tracking:read`).
- `GET /api/v1/tracking/:waybillNo/pods/:fileId` streams the file to staff with `tracking:read`, or to a bound customer whose order owns the waybill. This is the only customer-accessible file path.

## Non-goals

Anything outside this module's schema. Blocking needs in another module become issues.

## Next steps

POD upload, exception workflow, notification fan-out, driver reporting endpoint, rate limiting on the public page.
