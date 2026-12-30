-- Opt-in routing profile: existing multi-destination users retain their behaviour.
alter table message_identity add column service_category_match boolean not null default false,
  add column service_category_destination_id uuid;
alter table message_identity drop constraint message_identity_matched_count_consistency;
alter table message_identity add constraint message_identity_matched_count_consistency
  check (state <> 'matched' or matched_count >= 1 or service_category_match);

create table service_category_config (
  user_id uuid primary key references users(id) on delete cascade,
  programming_classification_id uuid not null,
  student_classification_id uuid not null,
  programming_destination_id uuid not null,
  student_destination_id uuid not null,
  enabled boolean not null default true,
  constraint service_category_distinct_classes check (programming_classification_id <> student_classification_id),
  constraint service_category_distinct_destinations check (programming_destination_id <> student_destination_id),
  foreign key (programming_classification_id, user_id) references rule_sets(id, user_id),
  foreign key (student_classification_id, user_id) references rule_sets(id, user_id),
  foreign key (programming_destination_id, user_id) references destinations(id, user_id),
  foreign key (student_destination_id, user_id) references destinations(id, user_id)
);

-- A profile cannot be enabled over identities which already have multiple deliveries.
create function service_category_validate_config() returns trigger language plpgsql as $$
begin
  if new.enabled and exists (
    select 1 from deliveries where user_id = new.user_id group by identity_id having count(*) > 1
  ) then
    raise exception 'service_category_existing_multiple_deliveries' using errcode = '23514';
  end if;
  if new.enabled then
    update message_identity i set service_category_destination_id = d.destination_id
      from deliveries d where d.user_id = new.user_id and d.identity_id = i.id
        and i.service_category_destination_id is null;
    if exists (select 1 from deliveries d join message_identity i on i.id=d.identity_id
        where d.user_id=new.user_id and i.service_category_destination_id <> d.destination_id) then
      raise exception 'service_category_existing_destination_mismatch' using errcode = '23514';
    end if;
  end if;
  if not exists (select 1 from rule_sets where id = new.programming_classification_id and user_id = new.user_id and kind = 'classification')
     or not exists (select 1 from rule_sets where id = new.student_classification_id and user_id = new.user_id and kind = 'classification') then
    raise exception 'service_category_invalid_classification' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger service_category_validate_config before insert or update on service_category_config
  for each row execute function service_category_validate_config();

-- The identity row serializes concurrent inserts even when Telegram/AI is retried.
-- This protects ALL deliveries for an enabled profile, including direct SQL and old paths.
create function service_category_single_delivery() returns trigger language plpgsql as $$
declare selected_destination uuid;
begin
  if exists (select 1 from service_category_config where user_id = new.user_id and enabled) then
    select service_category_destination_id into selected_destination from message_identity
      where id = new.identity_id and user_id = new.user_id for update;
    if not found then raise exception 'service_category_identity_not_owned' using errcode = '23514'; end if;
    if selected_destination is not null and selected_destination <> new.destination_id then
      raise exception 'service_category_one_destination_only' using errcode = '23505';
    end if;
    if exists (select 1 from deliveries where identity_id = new.identity_id and id <> new.id) then
      raise exception 'service_category_one_destination_only' using errcode = '23505';
    end if;
    -- Survives delivery retention/deletion and records only a destination UUID, never message text.
    update message_identity set service_category_destination_id = new.destination_id
      where id = new.identity_id and service_category_destination_id is null;
  end if;
  return new;
end $$;
create trigger service_category_single_delivery before insert or update of identity_id, destination_id, user_id on deliveries
  for each row execute function service_category_single_delivery();
