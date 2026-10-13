alter table mdm.customer add column if not exists active boolean not null default true;

alter table mdm.item add column if not exists active boolean not null default true;
