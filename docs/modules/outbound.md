# Module: Outbound

Owner: `logistics-agent-outbound`

## Purpose

Shipment records created when an allocated order is dispatched, plus delivery state derived from events.

## Data

outbound.shipment

No cross-schema foreign keys. Other modules store ids only.

## Contracts

Provides `OutboundPort`: create, dispatch, deliver, list.

## Events

Consumes shipment.delivered to mark shipments delivered.

## HTTP API

GET /shipments, POST /shipments/:id/dispatch

## Non-goals

Anything outside this module's schema. Blocking needs in another module become issues.

## Next steps

Shipment lines, wave planning, pick/pack confirmation, packing lists, returns.
