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

## Non-goals

Anything outside this module's schema. Blocking needs in another module become issues.

## Next steps

POD upload, exception workflow, notification fan-out, driver reporting endpoint, rate limiting on the public page.
