-- Tenant defaults shown by the admin settings page. Existing tenants inherit
-- the same defaults and can change them through PATCH /platform/tenant.
alter table platform.tenant
  add column if not exists timezone text not null default 'Asia/Shanghai';

alter table platform.tenant
  add column if not exists currency text not null default 'CNY';

alter table platform.tenant
  add column if not exists locale text not null default 'zh-CN';
