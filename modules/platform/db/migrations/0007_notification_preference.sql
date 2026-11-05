-- Per-user, per-notification-type delivery preferences. Missing rows mean the
-- default of true for both channels.
create table if not exists platform.notification_preference (
  user_id uuid not null references platform.app_user(id) on delete cascade,
  type text not null,
  in_app boolean not null default true,
  email boolean not null default true,
  primary key (user_id, type)
);
