# Module: Master data

Owner: `logistics-agent-mdm`

## Purpose

Customers, warehouses, carriers and items. Reference data consumed by orders, inbound, transport and billing.

## Data

mdm.customer, mdm.warehouse, mdm.carrier, mdm.item

No cross-schema foreign keys. Other modules store ids only.

## Contracts

Provides `MdmPort`: lookups by id, default carrier, and batched name maps.

## Events

None yet.

## HTTP API

GET/POST /mdm/customers, /mdm/warehouses, /mdm/carriers, /mdm/items

## Non-goals

Anything outside this module's schema. Blocking needs in another module become issues.

## Next steps

Update/archive endpoints, addresses, contacts, carrier service levels, item packaging hierarchy, Excel import.
