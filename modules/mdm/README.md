# Master data module (mdm)

Owns customers, customer contacts and credit limits, warehouses, carriers, carrier
rates, carrier contracts, carrier qualifications, service areas, holidays, addresses,
vehicle types, drivers, items, item packaging, item attachments and change requests in
schema `mdm`. Other modules store master-data ids only and read records through
`MdmPort`; they never query `mdm.*` tables.

## HTTP API

| Method | Path | Permission | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/mdm/customers` | `mdm:read` | Paged customer search |
| GET | `/api/v1/mdm/customers/:id` | `mdm:read` | Read the current customer or version at `asOf` |
| POST | `/api/v1/mdm/customers` | `mdm:write` | Create a customer |
| PATCH | `/api/v1/mdm/customers/:id` | `mdm:write` | Update customer fields |
| POST | `/api/v1/mdm/customers/:id/archive` | `mdm:write` | Archive a customer |
| POST | `/api/v1/mdm/customers/:id/merge` | `mdm:write` | Merge an unreferenced source customer into a target |
| GET | `/api/v1/mdm/customers/duplicates` | `mdm:read` | Detect duplicate customers by name/email/phone |
| GET | `/api/v1/mdm/customers/:id/credit-limit` | `mdm:read` | Read a customer's credit limit |
| PATCH | `/api/v1/mdm/customers/:id/credit-limit` | `mdm:write` | Set or clear a customer's credit limit |
| GET | `/api/v1/mdm/customers/:id/contacts` | `mdm:read` | List customer contacts |
| POST | `/api/v1/mdm/customers/:id/contacts` | `mdm:write` | Create a customer contact |
| PATCH | `/api/v1/mdm/customers/:id/contacts/:contactId` | `mdm:write` | Update a customer contact |
| DELETE | `/api/v1/mdm/customers/:id/contacts/:contactId` | `mdm:write` | Delete a customer contact |
| POST | `/api/v1/mdm/change-requests` | `mdm:write` | Propose a customer/item/carrier change |
| GET | `/api/v1/mdm/change-requests` | `mdm:read` | List change requests with optional status filter |
| POST | `/api/v1/mdm/change-requests/:id/approve` | `platform:admin` | Approve and apply a pending change request |
| POST | `/api/v1/mdm/change-requests/:id/reject` | `platform:admin` | Reject a pending change request |
| GET | `/api/v1/mdm/warehouses` | `mdm:read` | List warehouses |
| GET | `/api/v1/mdm/warehouses/:id` | `mdm:read` | Read the current warehouse or version at `asOf` |
| POST | `/api/v1/mdm/warehouses` | `mdm:write` | Create a warehouse |
| PATCH | `/api/v1/mdm/warehouses/:id` | `mdm:write` | Update warehouse fields |
| POST | `/api/v1/mdm/warehouses/:id/archive` | `mdm:write` | Archive a warehouse |
| GET | `/api/v1/mdm/carriers` | `mdm:read` | List carriers |
| POST | `/api/v1/mdm/carriers` | `mdm:write` | Create a carrier |
| PATCH | `/api/v1/mdm/carriers/:id` | `mdm:write` | Update carrier fields |
| POST | `/api/v1/mdm/carriers/:id/archive` | `mdm:write` | Archive a carrier |
| GET | `/api/v1/mdm/carriers/:id/service-areas` | `mdm:read` | List a carrier's service areas |
| POST | `/api/v1/mdm/carriers/:id/service-areas` | `mdm:write` | Create a service area |
| PATCH | `/api/v1/mdm/carriers/:id/service-areas/:areaId` | `mdm:write` | Update a service area |
| DELETE | `/api/v1/mdm/carriers/:id/service-areas/:areaId` | `mdm:write` | Delete a service area |
| GET | `/api/v1/mdm/holidays` | `mdm:read` | List holidays by region and date range |
| POST | `/api/v1/mdm/holidays` | `mdm:write` | Create a holiday |
| PATCH | `/api/v1/mdm/holidays/:id` | `mdm:write` | Update a holiday |
| DELETE | `/api/v1/mdm/holidays/:id` | `mdm:write` | Delete a holiday |
| GET | `/api/v1/mdm/carrier-rates` | `mdm:read` | List carrier rates with filters |
| POST | `/api/v1/mdm/carrier-rates` | `mdm:write` | Create a carrier rate |
| PATCH | `/api/v1/mdm/carrier-rates/:id` | `mdm:write` | Update a carrier rate |
| POST | `/api/v1/mdm/carrier-rates/:id/archive` | `mdm:write` | Archive a carrier rate |
| GET | `/api/v1/mdm/carrier-contracts` | `mdm:read` | List carrier contracts with filters |
| POST | `/api/v1/mdm/carrier-contracts` | `mdm:write` | Create a carrier contract |
| PATCH | `/api/v1/mdm/carrier-contracts/:id/archive` | `mdm:write` | Archive a carrier contract |
| GET | `/api/v1/mdm/carrier-qualifications` | `mdm:read` | List carrier qualifications with filters |
| POST | `/api/v1/mdm/carrier-qualifications` | `mdm:write` | Create a carrier qualification |
| PATCH | `/api/v1/mdm/carrier-qualifications/:id/archive` | `mdm:write` | Archive a carrier qualification |
| GET | `/api/v1/mdm/addresses` | `mdm:read` | List addresses by owner |
| POST | `/api/v1/mdm/addresses` | `mdm:write` | Create an address |
| PATCH | `/api/v1/mdm/addresses/:id` | `mdm:write` | Update an address |
| DELETE | `/api/v1/mdm/addresses/:id` | `mdm:write` | Delete an address |
| GET | `/api/v1/customer/addresses` | customer auth | List the logged-in customer's addresses |
| POST | `/api/v1/customer/addresses` | customer auth | Create an address for the logged-in customer |
| PATCH | `/api/v1/customer/addresses/:id` | customer auth | Update the logged-in customer's address |
| DELETE | `/api/v1/customer/addresses/:id` | customer auth | Delete the logged-in customer's address |
| GET | `/api/v1/customer/catalog` | customer role | Read active warehouses/items for self-service ordering |
| GET | `/api/v1/mdm/vehicle-types` | `mdm:read` | List vehicle types with active filter |
| POST | `/api/v1/mdm/vehicle-types` | `mdm:write` | Create a vehicle type |
| PATCH | `/api/v1/mdm/vehicle-types/:id` | `mdm:write` | Update a vehicle type |
| PATCH | `/api/v1/mdm/vehicle-types/:id/archive` | `mdm:write` | Archive a vehicle type |
| GET | `/api/v1/mdm/drivers` | `mdm:read` | List drivers with active/expiry filters |
| POST | `/api/v1/mdm/drivers` | `mdm:write` | Create a driver |
| PATCH | `/api/v1/mdm/drivers/:id` | `mdm:write` | Update a driver |
| PATCH | `/api/v1/mdm/drivers/:id/archive` | `mdm:write` | Archive a driver |
| POST | `/api/v1/mdm/driver-schedules` | `mdm:write` | Create a driver schedule |
| GET | `/api/v1/mdm/driver-schedules` | `mdm:read` | List driver schedules with driver/time filters |
| PATCH | `/api/v1/mdm/driver-schedules/:id` | `mdm:write` | Update a driver schedule |
| DELETE | `/api/v1/mdm/driver-schedules/:id` | `mdm:write` | Delete a driver schedule |
| GET | `/api/v1/mdm/items/:id/packages` | `mdm:read` | List item packages |
| POST | `/api/v1/mdm/items/:id/packages` | `mdm:write` | Create an item package |
| PATCH | `/api/v1/mdm/items/:id/packages/:packageId` | `mdm:write` | Update an item package |
| DELETE | `/api/v1/mdm/items/:id/packages/:packageId` | `mdm:write` | Delete an item package |
| GET | `/api/v1/mdm/items/:id/attachments` | `mdm:read` | List item attachments |
| POST | `/api/v1/mdm/items/:id/attachments` | `mdm:write` | Attach an uploaded file to an item |
| DELETE | `/api/v1/mdm/items/:id/attachments/:attachmentId` | `mdm:write` | Remove an item attachment |
| GET | `/api/v1/mdm/items` | `mdm:read` | Paged item search |
| GET | `/api/v1/mdm/items/:id` | `mdm:read` | Read the current item or version at `asOf` |
| POST | `/api/v1/mdm/items` | `mdm:write` | Create an item |
| PATCH | `/api/v1/mdm/items/:id` | `mdm:write` | Update item fields |
| POST | `/api/v1/mdm/items/:id/archive` | `mdm:write` | Archive an item |

## Update semantics

- `PATCH` takes a partial body. At least one recognised field is required; unknown
  fields are rejected with `VALIDATION_FAILED` (400).
- Optional text fields accept `null` to clear the stored value.
- Path ids must be UUIDs. An unknown id returns `NOT_FOUND` (404).
- Updating `code` (customer, warehouse, carrier) or `sku` (item) to an existing value
  returns `CONFLICT` (409).
- Successful updates write an audit entry through `ctx.ports.audit` with action
  `<entity>.update` and the changed field names.

## Customer versioning (SCD2)

`mdm.customer_version` stores immutable customer master snapshots with half-open
validity windows `[effective_from, effective_to)`. Existing customers are backfilled
with version 1 effective from `1970-01-01`; creating a customer writes version 1
effective from the current business date (`ctx.clock.now()` as `YYYY-MM-DD`).

Customer updates - direct `PATCH /api/v1/mdm/customers/:id` and approved customer
change requests - run in one transaction and only touch versions when a master field
(`code`, `name`, `contactName`, `contactPhone`, `email`, `city`) actually changes:

- if the new business date is after the open version's `effective_from`, the open
  version is closed with `effective_to = new date` and a new `version + 1` snapshot is
  opened from that date;
- if the new business date is on or before the open version's `effective_from`, the
  open version's fields are overwritten (same-day updates keep one version).

`GET /api/v1/mdm/customers/:id` returns the current customer. With
`?asOf=YYYY-MM-DD` it validates a real calendar date and returns the version matching
`effective_from <= asOf AND (effective_to IS NULL OR asOf < effective_to)`, mapped to
the `Customer` shape; unknown customers or dates without a version return 404.
Tenant scoping applies to both current and historical reads.

## Item and warehouse versioning (SCD2)

`mdm.item_version` and `mdm.warehouse_version` mirror the customer versioning rules
with half-open `[effective_from, effective_to)` windows, uniqueness on
`(tenant_id, entity_id, effective_from)` and `(tenant_id, entity_id, version)`, and
version history indexes. Existing items and warehouses are backfilled with version 1
effective from `1970-01-01`; item snapshots include SKU, unit, dimensions, tracking
flags and dangerous-goods fields, while warehouse snapshots include code, name, city,
address and active state.

Item create/update, warehouse create/update, warehouse archive and approved item
change requests run in a transaction and write versions only when tracked fields
change. Same-day or earlier business dates overwrite the open version; later business
dates close the open version with `effective_to = new date` and insert `version + 1`.
Item archive changes `active` only and does not alter the item version snapshot.

`GET /api/v1/mdm/items/:id?asOf=YYYY-MM-DD` and
`GET /api/v1/mdm/warehouses/:id?asOf=YYYY-MM-DD` reuse the customer as-of query and
calendar date validation. Without `asOf`, they return the current live record as
before; with `asOf`, they return the matching version mapped to the `Item` or
`Warehouse` shape. Unknown ids, malformed ids, unknown dates or cross-tenant rows
return 404; invalid `asOf` dates return 400.

## Safe customer merge

`POST /api/v1/mdm/customers/:id/merge` treats `:id` as the source customer and
accepts a strict body `{ targetCustomerId }`. The source and target must both exist in
the caller's tenant and differ from each other: self-merge returns 400, while unknown,
cross-tenant or malformed ids return 404.

Before deleting anything, the endpoint checks references:

- internal mdm references in `customer_contact`, `change_request` (any status, entity
  type `customer`) and `address` (owner type `customer`) return 409 with
  `details.references`; `customer_version` rows are not a blocker because they cascade
  with the source deletion;
- external `hasCustomerReferences` checks on the `orders`, `billing`, `stock`,
  `transport`, `tracking` and `platform` ports are invoked concurrently for the source.
  Every port method must be available; if any is missing or fails, the request returns
  422 `UNPROCESSABLE` with message `customer reference check unavailable` instead of
  assuming no references. If any port reports references, the response is 409 with the
  module names in `details.references`.

When all checks pass, the source is deleted in a transaction (cascading its customer
versions), the target is re-read and returned as a `Customer`, and an audit entry with
action `customer.merge`, entity `customer`, source id as `entityId` and
`data.targetCustomerId` is recorded.

## Change request approval flow

`mdm.change_request` stores pending changes for customers, items and carriers. A
proposal is validated against the existing update schemas and an explicit field
whitelist:

- customer: `name`, `contactName`, `contactPhone`, `email`, `city`
- item: `name`, `unit`, `weightKg`, `volumeM3`, `batchTracked`, `expiryTracked`,
  `dangerousGoods`, `hazardClass`, `unNumber`
- carrier: `name`, `serviceLevel`

Unknown, empty or disallowed fields (for example `code` / `sku`) return
`VALIDATION_FAILED` (400). The target entity must exist in the caller's tenant
(otherwise 404). Proposals are created as `PENDING` by callers with `mdm:write`; the
`change_request.create` audit entry records only entity ids and field names, never the
proposed values.

`GET /api/v1/mdm/change-requests` requires `mdm:read` and accepts an optional
`status=PENDING|APPROVED|REJECTED` filter; results are ordered newest first.

Approval and rejection require `platform:admin`:

- `POST /:id/approve` runs in a transaction, locks the request with `FOR UPDATE`,
  re-checks that it is still `PENDING`, validates the stored changes again and
  re-checks the target entity. It applies the fields through the same repository
  update methods as the direct PATCH endpoints, marks the request `APPROVED`, and sets
  `reviewedBy` / `reviewedAt`. It writes both the entity `<type>.update` audit entry
  and `change_request.approve`. A non-pending request returns 409; a missing entity
  returns 404 and leaves the request pending.
- `POST /:id/reject` accepts optional `{ note? }`, locks the request the same way,
  marks it `REJECTED` with reviewer metadata, and never modifies the entity.

All requests are tenant-scoped: cross-tenant requests return 404. A second approval or
rejection (including concurrent attempts) returns 409.

## Duplicate customer detection

`GET /api/v1/mdm/customers/duplicates` is a read-only helper for finding potential
duplicates in the current tenant. It groups customers by normalized name, email and
phone:

- name / email: trim and lowercase
- phone: keep digits only
- empty normalized values do not participate in matching

The response is `{ items: [{ key, matchType, customers }] }`; each group contains at
least two customers with `{ id, code, name, email, phone }`. `matchType` is `name`,
`email` or `phone`, and the endpoint returns at most 100 groups. This endpoint does not
merge records or change customer data.

## Customer credit limits

Customers can have an optional credit limit in minor units plus a three-letter
uppercase currency. Existing customers default to `CNY` with no limit. The limit must
be a non-negative integer or `null`; clearing is done by sending `creditLimit: null`.

`GET /api/v1/mdm/customers/:id/credit-limit` returns `{ creditLimit, currency }`.
`PATCH` accepts `{ creditLimit, currency? }`; when `currency` is omitted the stored
currency is kept. Updates write an audit entry with action
`customer.credit_limit.update`.

`MdmPort.getCustomerCredit(tenantId, customerId)` returns `{ limit, currency }` for a
configured limit, or `null` when the customer has no limit set. The lookup is
tenant-scoped, so a customer from another tenant returns `null`. Credit checks during
order placement are handled separately in the orders module.

## Customer contacts

`mdm.customer_contact` stores multiple contacts per customer. Each contact has a
required `name` and optional `email`, `phone` and `title`. Email values are validated
when present. At most one contact per customer can have `is_primary=true`, enforced by
a partial unique index.

`GET /api/v1/mdm/customers/:id/contacts` returns `{ items }` with the primary contact
first. If the customer has legacy `contact_name` / `contact_phone` values but no
primary contact yet, the read backfills a primary contact from those fields. The
`0011_customer_contact_backfill.sql` migration performs the same backfill for existing
rows at deploy time.

`POST` creates a contact; `PATCH /:contactId` updates fields and `DELETE /:contactId`
removes the contact. Setting `isPrimary=true` on create or update clears the previous
primary contact for that customer inside a transaction. Whenever a primary contact is
created, updated, unset or deleted, the customer's `contact_name` and `contact_phone`
are synchronized (cleared when no primary remains). Create, update and delete write
audit entries with action `customer_contact.create`, `customer_contact.update` and
`customer_contact.delete`.

## Archive semantics

`POST /:id/archive` sets `active = false`. It never deletes the row and never cascades:
orders, shipments and other aggregates that reference the id keep working and remain
readable. Archiving is idempotent and writes an audit entry with action
`<entity>.archive`.

`MdmPort` lookups intentionally keep returning archived records so historical
references can still be resolved. `getDefaultCarrier` selects only active carriers.

Warehouse and carrier DTOs expose `active`. Customer and item DTOs do not expose it
yet; adding it is an additive contract change and should be proposed separately if
the API needs to surface archive state for those two entities.

## Carrier rate maintenance

`mdm.carrier_rate` stores lane prices consumed by `MdmPort.quoteCarrierRates`. The
maintenance API creates, updates, lists and archives rate rows. Creating or moving a
rate to a carrier requires an existing active carrier.

`GET /api/v1/mdm/carrier-rates` supports these optional filters:

- `carrierId`, `originCity`, `destinationCity`, `serviceLevel`
- `active=true|false`
- `validFrom` / `validTo` as an ISO date window; a rate is included when its validity
  overlaps the window (null bounds are open-ended)
- `page` / `pageSize` (defaults 1 / 20, maximum page size 200)

The response is `{ items, page, pageSize, total }`. `amount` is a `Money` object in
minor units plus the ISO currency code. `PATCH` requires at least one field and
validates that `validFrom` is not after `validTo` after merging with the stored row.
Archive sets `active=false` only. All create, update and archive calls write an audit
entry with action `carrier_rate.create`, `carrier_rate.update` or
`carrier_rate.archive`.

## Carrier contracts

`mdm.carrier_contract` stores contract numbers, validity windows and notes per
carrier. `contract_no` is unique per tenant and `valid_from` must not be after
`valid_to`; both dates are required. Creating a contract requires an existing carrier
in the same tenant.

`GET /api/v1/mdm/carrier-contracts` supports optional `carrierId` and `active`
(`true` / `false`) filters and returns `{ items }`. `POST` creates a contract with
`carrierId`, `contractNo`, `validFrom`, `validTo` and optional `notes`.

`PATCH /:id/archive` sets `archived_at` to the current time without deleting the row.
Archiving is idempotent: a second call keeps the original timestamp. Create and
archive calls write audit entries with action `carrier_contract.create` and
`carrier_contract.archive`.

## Carrier qualifications

`mdm.carrier_qualification` stores carrier admission documents such as licences,
insurance policies and certificates. `type` is `LICENSE`, `INSURANCE`, `CERTIFICATE`
or `HAZMAT`; `type` plus `reference_no` is unique per carrier and tenant. Both
validity dates are required and `valid_from` must not be after `valid_to`. Creating a
qualification requires an existing carrier in the same tenant.

`GET /api/v1/mdm/carrier-qualifications` supports optional `carrierId` and `active`
(`true` / `false`) filters and returns `{ items }`. `POST` creates a qualification with
`carrierId`, `type`, `referenceNo`, `validFrom`, `validTo` and optional `notes`.
`PATCH /:id/archive` sets `archived_at` without deleting the row; repeated archive calls
keep the original timestamp. Create and archive write audit entries with action
`carrier_qualification.create` and `carrier_qualification.archive`.

`MdmPort.hasActiveCarrierQualification` checks whether a carrier in the caller's
tenant has a non-archived qualification of the requested type whose inclusive
`[valid_from, valid_to]` window contains the UTC business date (`on`, default today).
It is exposed for transport dangerous-goods checks.

## Service areas

`mdm.service_area` stores the cities/regions a carrier covers, with an optional
coverage radius and active flag. `city` + `region` is unique per carrier and tenant.
Creating an area requires an existing carrier in the same tenant; `radius_km` must be
positive.

`GET /api/v1/mdm/carriers/:id/service-areas` accepts an optional `active=true|false`
filter and returns `{ items }`. `POST` creates an area, `PATCH /:areaId` updates city,
region, radius or active state, and `DELETE /:areaId` removes it. Create, update and
delete write audit entries with action `service_area.create`,
`service_area.update` and `service_area.delete`.

## Holidays

`mdm.holiday` stores holiday calendars by region (country code or city) and date.
`region` + `date` is unique per tenant. Dates must be valid calendar dates and
`region` / `name` are required.

`GET /api/v1/mdm/holidays` accepts optional `region`, `from` and `to` filters, returns
`{ items }` ordered by date ascending, and rejects `from > to`. `POST` creates a
holiday, `PATCH /:id` updates region, date or name, and `DELETE /:id` removes it.
Duplicate region/date returns `CONFLICT` (409). Create, update and delete write audit
entries with action `holiday.create`, `holiday.update` and `holiday.delete`.

## Address book

`mdm.address` stores addresses for customers and warehouses, including optional
geocoding results and manual corrections. `owner_type` is `customer` or `warehouse`;
the owner must exist in the same tenant. `label` is unique per owner.

`GET /api/v1/mdm/addresses` accepts optional `ownerType` and `ownerId` filters and
returns `{ items }`. `POST` requires `ownerType`, `ownerId`, `label`, `line1`, `city`
and `country`; `line2`, `postalCode`, `latitude` and `longitude` are optional.
`latitude` must be within -90..90 and `longitude` within -180..180.

`PATCH /:id` updates the address fields but not the owner; at least one recognised
field is required and nullable fields can be cleared with `null`. `DELETE /:id`
removes the address because addresses are not referenced by other aggregates.
Create, update and delete write audit entries with action `address.create`,
`address.update` and `address.delete`.

## Customer-scoped addresses

Customer portal accounts use `/api/v1/customer/addresses` with normal bearer
authentication. The principal must be bound to a customer; otherwise the API returns
`FORBIDDEN` (403). The routes force `owner_type=customer` and `owner_id` to the
principal's `customerId`, so a customer can never read or modify another customer's
address. Cross-customer reads and writes return `NOT_FOUND` (404) rather than leaking
existence.

The customer routes reuse the same address repository as the admin routes and accept
the same address fields except `ownerType` / `ownerId`; those fields are rejected if
sent. Create, update and delete still write the `address.create`, `address.update` and
`address.delete` audit entries.

## Customer catalog

`GET /api/v1/customer/catalog` is a read-only catalog for authenticated customer
accounts used by self-service ordering. The principal must have the `customer` role
and be bound to a customer, otherwise the API returns `FORBIDDEN` (403).

The response contains active warehouses as `{ id, code, name, city }` and active items
as `{ id, sku, name, unit }`, scoped to the principal's tenant. Internal fields such as
costs, stock and suppliers are not exposed. Results are unpaginated and capped at 500
rows per list for the demo-scale data set.

## Vehicle types

`mdm.vehicle_type` is the vehicle dictionary used by load planning. `code` is unique
per tenant; `max_weight_kg` and `max_volume_m3` are required and must be positive.
Archiving sets `active=false` without deleting the row.

`GET /api/v1/mdm/vehicle-types` accepts an optional `active=true|false` filter and
returns `{ items }`. `POST` creates a vehicle type, `PATCH /:id` updates code, name or
capacities, and `PATCH /:id/archive` archives it. Create, update and archive write
audit entries with action `vehicle_type.create`, `vehicle_type.update` and
`vehicle_type.archive`.

## Drivers

`mdm.driver` stores driver profiles, licence numbers and licence expiry dates.
`code` is unique per tenant. Archiving sets `active=false` without deleting the row.

`GET /api/v1/mdm/drivers` supports optional `active=true|false` and `expiringBefore`
(ISO date) filters. `expiringBefore` returns drivers whose `license_expires_on` is on
or before that date, which supports expiry reminders. `POST` creates a driver with
`code`, `name`, `licenseNo` and `licenseExpiresOn`; `phone` is optional. `PATCH /:id`
updates profile fields, and `PATCH /:id/archive` archives the driver. Create, update
and archive write audit entries with action `driver.create`, `driver.update` and
`driver.archive`.

## Driver schedules

`mdm.driver_schedule` stores driver shifts with `starts_at` / `ends_at` timestamps,
an optional `note` (max 200 characters), `created_by`, and creation/update timestamps.
`driver_id` references `mdm.driver(id)` with `ON DELETE CASCADE`, and `ends_at` must
be after `starts_at`.

`POST /api/v1/mdm/driver-schedules` requires an active driver in the caller's tenant:
a missing driver returns 404, an archived driver returns 409. Overlapping schedules
for the same driver (`starts_at < other.ends_at AND ends_at > other.starts_at`) return
409; touching boundaries are allowed. Each driver's row is locked during creation and
update so overlap checks are serialized.

`GET /api/v1/mdm/driver-schedules` accepts optional `driverId`, `from` and `to`
timestamps, returning schedules intersecting `[from, to]` ordered by driver then start
time. `from > to` returns 400. `PATCH /:id` can change `startsAt`, `endsAt` and `note`
with the merged window revalidated for ordering and overlap; `DELETE /:id` removes the
schedule. Create, update and delete write audit entries with action
`driver_schedule.create`, `driver_schedule.update` and `driver_schedule.delete`.

## Dangerous goods

`mdm.item` stores optional dangerous-goods metadata: `dangerous_goods` (default
`false`), `hazard_class` and `un_number`. Existing rows default to
`dangerousGoods=false`, `hazardClass=null`, `unNumber=null`; item create/update,
list, port lookups and change-request approval all expose these fields.

When `dangerousGoods=true`, both `hazardClass` (trimmed, 1-20 characters) and
`unNumber` (format `UN` plus four digits, e.g. `UN1234`) are required. Creation rejects
missing or malformed values with 400; updates validate the merged final state against
the stored row with 400 `VALIDATION_FAILED`. Setting `dangerousGoods=false` allows
clearing both fields with `null`. The database enforces the same required-fields
constraint when `dangerous_goods` is true.

## Item packages

`mdm.item_package` defines packaging units for an item. `factor` is the number of
base units in the package and must be positive; `unit` is unique per item. At most one
package per item can have `is_default=true`, enforced by a partial unique index.

`GET /api/v1/mdm/items/:id/packages` returns `{ items }` with the default package
first. `POST` creates a package, `PATCH /:packageId` updates unit, factor, barcode or
default flag, and `DELETE /:packageId` removes the package. Creating or updating to a
second default returns `CONFLICT`; callers must clear the existing default first.
Create, update and delete write audit entries with action `item_package.create`,
`item_package.update` and `item_package.delete`.

## Item attachments

`mdm.item_attachment` links uploaded files to items. Files are uploaded through the
existing `POST /api/v1/files` endpoint; this module only stores the returned `fileId`
and does not duplicate file storage. `kind` is `IMAGE`, `SPEC` or `OTHER` and defaults
to `OTHER`. The same file can only be attached to an item once.

`GET /api/v1/mdm/items/:id/attachments` returns `{ items }`. `POST` requires `fileId`
and optional `kind`; the item must exist and the file must belong to the current
tenant (checked through the `FilePort`). `DELETE /:attachmentId` removes the link but
does not delete the underlying file. Create and delete write audit entries with action
`item_attachment.create` and `item_attachment.delete`.

## Migrations

- `0001_mdm.sql` creates the four master-data tables.
- `0002_mdm_active.sql` adds `active` to customers and items.
- `0003_carrier_rate.sql` creates `mdm.carrier_rate` and its lane index.
- `0004_carrier_contract.sql` creates `mdm.carrier_contract` and its carrier index.
- `0005_address.sql` creates `mdm.address` and its owner index.
- `0006_vehicle_type.sql` creates `mdm.vehicle_type` and its active index.
- `0007_driver.sql` creates `mdm.driver` and its expiry index.
- `0008_item_package.sql` creates `mdm.item_package`, its unit uniqueness and single-default index.
- `0009_carrier_qualification.sql` creates `mdm.carrier_qualification` and its carrier index.
- `0010_customer_contact.sql` creates `mdm.customer_contact`, its single-primary index and customer index.
- `0011_customer_contact_backfill.sql` backfills primary contacts from legacy customer contact fields.
- `0012_service_area.sql` creates `mdm.service_area` and its carrier/active index.
- `0013_holiday.sql` creates `mdm.holiday`, its region/date uniqueness and date index.
- `0014_item_attachment.sql` creates `mdm.item_attachment`, its item/file uniqueness and item index.
- `0015_customer_credit_limit.sql` adds customer credit limit/currency columns and constraints.
- `0016_change_request.sql` creates `mdm.change_request`, its non-empty JSON constraint, status index and status/entity checks.
- `0017_driver_schedule.sql` creates `mdm.driver_schedule`, its driver FK, time/note checks and driver/start index.
- `0018_customer_version.sql` creates `mdm.customer_version`, its validity/uniqueness constraints and backfills existing customers.
- `0019_dangerous_goods.sql` adds item dangerous-goods columns/check and allows `HAZMAT` carrier qualifications.
- `0020_item_warehouse_version.sql` creates item/warehouse version tables, constraints, indexes and backfills existing rows.

## Tests

- `src/schemas.test.ts` covers update, dangerous-goods item, change-request, driver-schedule, customer as-of query, customer-credit-limit, customer-contact, service-area, holiday, item-attachment, carrier-rate, carrier-contract, carrier-qualification, address, vehicle-type, driver and item-package validation.
- `src/repository.test.ts` covers row mapping, including dangerous-goods items, customer/item/warehouse versions, change requests, driver schedules, customer credit limits, customer contacts, service areas, holidays, item attachments, carrier rates, contracts, qualifications, addresses, vehicle types, drivers and item packages.
- `src/duplicates.test.ts` covers duplicate-customer normalization, grouping and group limits.
- Integration tests cover dangerous-goods item defaults/create/update/validation/change-request approval and HAZMAT qualifications, active carrier qualification lookup (date boundaries, archived/type/tenant filtering, default today and port exposure), safe customer merge (successful deletion/audit, self/404 validation, internal and external reference blocking, fail-closed missing ports, permissions), customer/item/warehouse SCD2 version backfill/create/update/archive/history/asOf/tenant checks, change-request proposal/approval/rejection, whitelist validation, entity and tenant scoping, admin permissions, concurrent approval conflicts, driver schedule CRUD/overlap/active-driver/filter/tenant checks, lazy read backfill, the data migration backfill, customer contact field synchronization when the primary contact is created, updated, switched, unset or deleted, customer-scoped address CRUD/isolation, customer catalog role/tenant filtering, service-area CRUD, holiday CRUD/filtering/tenant isolation, item attachment add/list/delete/tenant checks, customer credit-limit set/clear/validation/isolation and MdmPort credit lookup, and duplicate-customer detection/tenant isolation.
- Integration suites use the shared `src/test-database.ts` harness (advisory-lock migrations, random tenants and cleanup).
