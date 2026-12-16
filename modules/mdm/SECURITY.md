# MDM security notes

Security review notes for the master data module. All routes require an authenticated
principal; tenant-scoped queries use the JWT tenant and never trust client-supplied
tenant ids. Mutating routes require `mdm:write`, reads require `mdm:read`, and change
request approval/rejection requires `platform:admin`.

Customer portal routes additionally require a bound customer id: customer addresses
force `owner_type=customer` and `owner_id` to the caller, and the customer catalog
returns only active warehouses/items in the caller's tenant. Change-request audit
entries record only entity ids and field names, never proposed values.

Safe customer merge requires `mdm:write`, enforces tenant scoping on source and
target, blocks internal and cross-module customer references, and fails closed with
422 when any external reference-check port method is unavailable.

## Route inventory

| Method | Path | Guard |
| --- | --- | --- |
| GET | `/api/v1/mdm/customers` | `mdm:read` |
| GET | `/api/v1/mdm/customers/:id` | `mdm:read` |
| POST | `/api/v1/mdm/customers` | `mdm:write` |
| PATCH | `/api/v1/mdm/customers/:id` | `mdm:write` |
| POST | `/api/v1/mdm/customers/:id/archive` | `mdm:write` |
| POST | `/api/v1/mdm/customers/:id/merge` | `mdm:write` |
| GET | `/api/v1/mdm/customers/duplicates` | `mdm:read` |
| GET | `/api/v1/mdm/customers/:id/credit-limit` | `mdm:read` |
| PATCH | `/api/v1/mdm/customers/:id/credit-limit` | `mdm:write` |
| GET | `/api/v1/mdm/customers/:id/contacts` | `mdm:read` |
| POST | `/api/v1/mdm/customers/:id/contacts` | `mdm:write` |
| PATCH | `/api/v1/mdm/customers/:id/contacts/:contactId` | `mdm:write` |
| DELETE | `/api/v1/mdm/customers/:id/contacts/:contactId` | `mdm:write` |
| POST | `/api/v1/mdm/change-requests` | `mdm:write` |
| GET | `/api/v1/mdm/change-requests` | `mdm:read` |
| POST | `/api/v1/mdm/change-requests/:id/approve` | `platform:admin` |
| POST | `/api/v1/mdm/change-requests/:id/reject` | `platform:admin` |
| GET | `/api/v1/mdm/warehouses` | `mdm:read` |
| GET | `/api/v1/mdm/warehouses/:id` | `mdm:read` |
| POST | `/api/v1/mdm/warehouses` | `mdm:write` |
| PATCH | `/api/v1/mdm/warehouses/:id` | `mdm:write` |
| POST | `/api/v1/mdm/warehouses/:id/archive` | `mdm:write` |
| GET | `/api/v1/mdm/carriers` | `mdm:read` |
| POST | `/api/v1/mdm/carriers` | `mdm:write` |
| PATCH | `/api/v1/mdm/carriers/:id` | `mdm:write` |
| POST | `/api/v1/mdm/carriers/:id/archive` | `mdm:write` |
| GET | `/api/v1/mdm/carriers/:id/service-areas` | `mdm:read` |
| POST | `/api/v1/mdm/carriers/:id/service-areas` | `mdm:write` |
| PATCH | `/api/v1/mdm/carriers/:id/service-areas/:areaId` | `mdm:write` |
| DELETE | `/api/v1/mdm/carriers/:id/service-areas/:areaId` | `mdm:write` |
| GET | `/api/v1/mdm/holidays` | `mdm:read` |
| POST | `/api/v1/mdm/holidays` | `mdm:write` |
| PATCH | `/api/v1/mdm/holidays/:id` | `mdm:write` |
| DELETE | `/api/v1/mdm/holidays/:id` | `mdm:write` |
| GET | `/api/v1/mdm/carrier-rates` | `mdm:read` |
| POST | `/api/v1/mdm/carrier-rates` | `mdm:write` |
| PATCH | `/api/v1/mdm/carrier-rates/:id` | `mdm:write` |
| POST | `/api/v1/mdm/carrier-rates/:id/archive` | `mdm:write` |
| GET | `/api/v1/mdm/carrier-contracts` | `mdm:read` |
| POST | `/api/v1/mdm/carrier-contracts` | `mdm:write` |
| PATCH | `/api/v1/mdm/carrier-contracts/:id/archive` | `mdm:write` |
| GET | `/api/v1/mdm/carrier-qualifications` | `mdm:read` |
| POST | `/api/v1/mdm/carrier-qualifications` | `mdm:write` |
| PATCH | `/api/v1/mdm/carrier-qualifications/:id/archive` | `mdm:write` |
| GET | `/api/v1/mdm/addresses` | `mdm:read` |
| POST | `/api/v1/mdm/addresses` | `mdm:write` |
| PATCH | `/api/v1/mdm/addresses/:id` | `mdm:write` |
| DELETE | `/api/v1/mdm/addresses/:id` | `mdm:write` |
| GET | `/api/v1/customer/addresses` | `auth`, bound customer, own records |
| POST | `/api/v1/customer/addresses` | `auth`, bound customer, own records |
| PATCH | `/api/v1/customer/addresses/:id` | `auth`, bound customer, own records |
| DELETE | `/api/v1/customer/addresses/:id` | `auth`, bound customer, own records |
| GET | `/api/v1/customer/catalog` | `auth`, customer role, bound customer, active tenant data |
| GET | `/api/v1/mdm/vehicle-types` | `mdm:read` |
| POST | `/api/v1/mdm/vehicle-types` | `mdm:write` |
| PATCH | `/api/v1/mdm/vehicle-types/:id` | `mdm:write` |
| PATCH | `/api/v1/mdm/vehicle-types/:id/archive` | `mdm:write` |
| GET | `/api/v1/mdm/drivers` | `mdm:read` |
| POST | `/api/v1/mdm/drivers` | `mdm:write` |
| PATCH | `/api/v1/mdm/drivers/:id` | `mdm:write` |
| PATCH | `/api/v1/mdm/drivers/:id/archive` | `mdm:write` |
| POST | `/api/v1/mdm/driver-schedules` | `mdm:write` |
| GET | `/api/v1/mdm/driver-schedules` | `mdm:read` |
| PATCH | `/api/v1/mdm/driver-schedules/:id` | `mdm:write` |
| DELETE | `/api/v1/mdm/driver-schedules/:id` | `mdm:write` |
| GET | `/api/v1/mdm/items/:id/packages` | `mdm:read` |
| POST | `/api/v1/mdm/items/:id/packages` | `mdm:write` |
| PATCH | `/api/v1/mdm/items/:id/packages/:packageId` | `mdm:write` |
| DELETE | `/api/v1/mdm/items/:id/packages/:packageId` | `mdm:write` |
| GET | `/api/v1/mdm/items/:id/attachments` | `mdm:read` |
| POST | `/api/v1/mdm/items/:id/attachments` | `mdm:write` |
| DELETE | `/api/v1/mdm/items/:id/attachments/:attachmentId` | `mdm:write` |
| GET | `/api/v1/mdm/items` | `mdm:read` |
| GET | `/api/v1/mdm/items/:id` | `mdm:read` |
| POST | `/api/v1/mdm/items` | `mdm:write` |
| PATCH | `/api/v1/mdm/items/:id` | `mdm:write` |
| POST | `/api/v1/mdm/items/:id/archive` | `mdm:write` |
