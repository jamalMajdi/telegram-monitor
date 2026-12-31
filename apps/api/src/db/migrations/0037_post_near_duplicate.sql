-- Markup is part of the immutable, retention-bounded planned part.
alter table delivery_parts add column reply_markup jsonb;
alter table delivery_parts add constraint delivery_parts_reply_markup_object
  check (reply_markup is null or jsonb_typeof(reply_markup) = 'object');

-- Signatures contain only bounded 32-bit token fingerprints, never message text.
create table near_duplicate_signatures (
  identity_id uuid primary key references message_identity(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  tokens integer[] not null,
  expires_at timestamptz not null,
  constraint near_duplicate_tokens_bounds check (cardinality(tokens) between 10 and 128)
);
create index near_duplicate_owner_expiry_idx on near_duplicate_signatures(user_id,expires_at);
create index near_duplicate_expiry_idx on near_duplicate_signatures(expires_at);
create index near_duplicate_tokens_gin_idx on near_duplicate_signatures using gin(tokens);
