# Module: Transport

Owner: `logistics-agent-transport`

## Purpose

Waybills, carrier assignment, multi-stop delivery, delivery windows, pickup proof and
customs documents. Generates waybill numbers from the platform sequence.

## Data

`transport.waybill`, `transport.carrier_policy`, `transport.delivery_window`,
`transport.waybill_stop`, `transport.pickup_code`, `transport.pickup_proof`,
`transport.customs_document`.

No cross-schema foreign keys. Other modules store ids only.

## Contracts

Provides `TransportPort`: create, update status, look up by waybill number (tenant scoped
and global).

## Events

Publishes `waybill.created`.

## HTTP API

- Waybills: `/api/v1/waybills`, `/:waybillNo`, stops and stop status
- Carrier policy and scorecard: `/api/v1/transport/carrier-policy`,
  `/api/v1/carriers/:id/scorecard`
- Planning: `/api/v1/transport/routes/optimize`, `/load-plans/evaluate`
- Delivery: `/api/v1/waybills/:waybillNo/delivery-windows`,
  `/api/v1/transport/delivery-windows/late`
- Pickup: `/api/v1/transport/waybills/:waybillNo/pickup-code`, `/pickup-proof`
- Customs: `/api/v1/transport/waybills/:waybillNo/customs-documents`

## Non-goals

Anything outside this module's schema. Blocking needs in another module become issues.

## Next steps

Consolidation planning, distance matrix integration (deferred external map service), customs
templates and cold-chain telemetry.
