-- Track consecutive password failures and temporary account lockouts.
-- Five consecutive failures lock the account for 15 minutes; a successful
-- login or a password reset clears the counters.
alter table platform.app_user
  add column if not exists failed_attempts integer not null default 0;

alter table platform.app_user
  add column if not exists locked_until timestamptz;
