# Module: Master data

Owner: `logistics-agent-mdm`

## Purpose

Customers, warehouses, carriers and items. Reference data consumed by orders, inbound,
transport and billing.

## Data

- `mdm.customer`, `mdm.address`, `mdm.customer_contact`
- `mdm.warehouse`, `mdm.carrier`, `mdm.item`
- `mdm.carrier_rate`, `mdm.carrier_contract`, `mdm.carrier_qualification`,
  `mdm.service_area`
- `mdm.driver`, `mdm.vehicle_type`, `mdm.holiday`
- `mdm.item_package`, `mdm.item_attachment`

No cross-schema foreign keys. Other modules store ids only.

## Contracts

Provides `MdmPort`: customer/warehouse/item/carrier lookups, active carrier contracts,
carrier rate quotes and batched name maps.

## Events

None yet.

## HTTP API

- Customers: CRUD/archive, contacts, addresses, `duplicates`, `credit-limit`
- Customer self-service addresses: `/api/v1/customer/addresses`
- Warehouses, carriers, rates, contracts, qualifications, service areas
- Items: CRUD/archive, packages, attachments
- Drivers, vehicle types, holidays

## Non-goals

Anything outside this module's schema. Blocking needs in another module become issues.

## Next steps

Effective-dated master-data snapshots beyond the current versioning, master-data approval
rules, merging customers that already have transactional references, external address
validation.
