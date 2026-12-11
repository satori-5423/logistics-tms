insert into mdm.customer_contact (id, tenant_id, customer_id, name, phone, is_primary)
select gen_random_uuid(),
       c.tenant_id,
       c.id,
       coalesce(nullif(btrim(c.contact_name), ''), 'Primary contact'),
       nullif(btrim(c.contact_phone), ''),
       true
  from mdm.customer c
 where (nullif(btrim(c.contact_name), '') is not null
        or nullif(btrim(c.contact_phone), '') is not null)
   and not exists (
     select 1
       from mdm.customer_contact cc
      where cc.tenant_id = c.tenant_id
        and cc.customer_id = c.id
        and cc.is_primary
   );
