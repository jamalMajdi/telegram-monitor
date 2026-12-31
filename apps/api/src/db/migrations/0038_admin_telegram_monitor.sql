-- Owner bot controls and bounded operational counters. No message text or tokens.
alter type message_ignore_reason add value if not exists 'blocked_word';

create table admin_bot_installation (
  singleton boolean primary key default true check (singleton),
  installed_at timestamptz not null default now()
);
insert into admin_bot_installation(singleton) values (true);

create table admin_bot_updates (
  update_id bigint primary key,
  received_at timestamptz not null default now()
);
create index admin_bot_updates_received_idx on admin_bot_updates(received_at);

create table admin_bot_notifications (
  notification_key text primary key check (length(notification_key) between 1 and 100),
  reserved_at timestamptz not null default now()
);
create index admin_bot_notifications_reserved_idx on admin_bot_notifications(reserved_at);

create table admin_blocked_words (
  user_id uuid not null references users(id) on delete cascade,
  normalized text not null check (char_length(normalized) between 2 and 120),
  created_at timestamptz not null default now(),
  primary key(user_id, normalized)
);

create table admin_bot_metrics (
  id bigserial primary key,
  occurred_at timestamptz not null default now(),
  user_id uuid not null references users(id) on delete cascade,
  metric text not null check (metric in ('exact_duplicate', 'ai_provider_call')),
  dimension text not null default '' check (length(dimension) <= 64),
  value bigint not null default 1 check (value >= 0)
);
create index admin_bot_metrics_occurred_idx on admin_bot_metrics(occurred_at);
create index admin_bot_metrics_owner_time_idx on admin_bot_metrics(user_id,metric,occurred_at);
