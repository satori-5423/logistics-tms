# Module: Outbound

Owner: `logistics-agent-outbound`

## Purpose

Shipment records created from allocated orders, pick/pack confirmation, dispatch and
handover, plus delivery state derived from events.

## Data

`outbound.shipment`, `outbound.shipment_line`.

No cross-schema foreign keys. Other modules store ids only.

## Contracts

Provides `OutboundPort`: create, dispatch, deliver, list, lines, pick/pack and handover.

## Events

Consumes `shipment.delivered` to mark shipments delivered.

## HTTP API

- `GET /api/v1/shipments`, `GET /api/v1/shipments/:id`
- `POST /api/v1/shipments/:id/dispatch`, `/pick`, `/pack`, `/handover`
- `GET/PUT /api/v1/shipments/:id/lines`
- `GET /api/v1/shipments/:id/handover.csv`
- `POST /api/v1/outbound/cross-dock-plan`

## Non-goals

Anything outside this module's schema. Blocking needs in another module become issues.

## Next steps

Wave planning, packing optimisation, returns integration, mobile scan flow, carrier label
formats.
