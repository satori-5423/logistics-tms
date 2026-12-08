# Module: Transport

Owner: `logistics-agent-transport`

## Purpose

Waybills, carrier assignment and transport status. Generates waybill numbers from the platform sequence.

## Data

transport.waybill

No cross-schema foreign keys. Other modules store ids only.

## Contracts

Provides `TransportPort`: create, update status, look up by waybill number (tenant scoped and global).

## Events

Publishes waybill.created.

## HTTP API

GET /waybills, GET /waybills/:waybillNo

## Non-goals

Anything outside this module's schema. Blocking needs in another module become issues.

## Next steps

Carrier selection and rate comparison, load planning, route and distance, driver assignment, pickup scheduling.
