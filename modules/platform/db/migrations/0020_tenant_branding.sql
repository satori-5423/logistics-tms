-- Tenant branding shown by public pages and the admin settings panel.
alter table platform.tenant
  add column if not exists brand_name text
    check (brand_name is null or char_length(btrim(brand_name)) between 1 and 100);

alter table platform.tenant
  add column if not exists logo_url text
    check (logo_url is null or char_length(logo_url) <= 500);

alter table platform.tenant
  add column if not exists primary_color text
    check (primary_color is null or primary_color ~ '^#[0-9A-Fa-f]{6}$');

alter table platform.tenant
  add column if not exists support_note text
    check (support_note is null or char_length(btrim(support_note)) <= 500);
