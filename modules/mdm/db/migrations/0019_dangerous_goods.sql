alter table mdm.item add column if not exists dangerous_goods boolean not null default false;
alter table mdm.item add column if not exists hazard_class text;
alter table mdm.item add column if not exists un_number text;

alter table mdm.item drop constraint if exists item_dangerous_goods_required;
alter table mdm.item add constraint item_dangerous_goods_required
  check (
    not dangerous_goods
    or (
      nullif(btrim(hazard_class), '') is not null
      and nullif(btrim(un_number), '') is not null
    )
  );

alter table mdm.carrier_qualification
  drop constraint if exists carrier_qualification_type_check;

alter table mdm.carrier_qualification
  add constraint carrier_qualification_type_check
  check (type in ('LICENSE', 'INSURANCE', 'CERTIFICATE', 'HAZMAT'));
