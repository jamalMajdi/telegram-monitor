-- Track entry into review independently of message age. Existing review items
-- get a fresh grace period because their actual entry time was not recorded.
alter table message_identity add column review_started_at timestamptz;
update message_identity set review_started_at = now() where publish_state = 'awaiting_review';

create function message_identity_track_review_start() returns trigger language plpgsql as $$
begin
  if new.publish_state = 'awaiting_review' then
    if tg_op = 'INSERT' then
      new.review_started_at := now();
    elsif old.publish_state is distinct from new.publish_state then
      new.review_started_at := now();
    end if;
  else
    new.review_started_at := null;
  end if;
  return new;
end $$;
create trigger message_identity_track_review_start
  before insert or update of publish_state on message_identity
  for each row execute function message_identity_track_review_start();
create index message_identity_review_expiry_idx on message_identity (review_started_at)
  where publish_state = 'awaiting_review';
