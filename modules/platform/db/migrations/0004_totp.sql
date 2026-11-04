-- Optional TOTP second factor for admin and finance accounts.
-- The secret is stored as a base32 string and remains null until setup.
alter table platform.app_user
  add column if not exists totp_secret text;

alter table platform.app_user
  add column if not exists totp_enabled boolean not null default false;
