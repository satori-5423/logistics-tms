-- Customs and export documents attached to a waybill. Files themselves are
-- uploaded through the platform file service; this table only stores the link.

create table if not exists transport.customs_document (
  id uuid primary key,
  tenant_id uuid not null,
  waybill_no text not null,
  kind text not null,
  file_id uuid not null,
  reference_no text,
  created_at timestamptz not null default now(),
  constraint customs_document_kind_check check (
    kind in ('EXPORT_DECLARATION', 'PACKING_LIST', 'CERTIFICATE', 'OTHER')
  ),
  constraint customs_document_file_key unique (tenant_id, waybill_no, file_id)
);

create index if not exists customs_document_waybill_idx
  on transport.customs_document (tenant_id, waybill_no, created_at desc);
