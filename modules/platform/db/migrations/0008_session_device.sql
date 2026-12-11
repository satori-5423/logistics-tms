-- Capture the client user agent for the current-user session list.
alter table platform.refresh_token
  add column if not exists user_agent text;
