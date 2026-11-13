alter table mdm.customer add column if not exists credit_limit bigint;

alter table mdm.customer add column if not exists credit_currency text not null default 'CNY';

alter table mdm.customer drop constraint if exists customer_credit_limit_nonnegative;
alter table mdm.customer add constraint customer_credit_limit_nonnegative
  check (credit_limit is null or credit_limit >= 0);

alter table mdm.customer drop constraint if exists customer_credit_currency_format;
alter table mdm.customer add constraint customer_credit_currency_format
  check (credit_currency ~ '^[A-Z]{3}$');
