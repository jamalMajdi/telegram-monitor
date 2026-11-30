-- Additive metadata only. Existing rows and content remain unchanged.
alter table message_identity
  add column ai_decision text,
  add column ai_category text,
  add column ai_provider text,
  add column ai_reason text,
  add column ai_latency_ms integer,
  add column ai_confidence numeric,
  add constraint message_ai_decision_allowed check (ai_decision is null or ai_decision in ('keep','reject','fallback_allow','fallback_review','skipped')),
  add constraint message_ai_category_allowed check (ai_category is null or ai_category in ('student_request','tech_request','advertiser','chatter','other')),
  add constraint message_ai_provider_allowed check (ai_provider is null or ai_provider in ('gemini','cache','none')),
  add constraint message_ai_latency_allowed check (ai_latency_ms is null or ai_latency_ms >= 0),
  add constraint message_ai_confidence_allowed check (ai_confidence is null or ai_confidence between 0 and 1),
  add constraint message_ai_reason_length check (ai_reason is null or char_length(ai_reason) <= 300);
alter table message_identity drop constraint message_identity_publish_state_allowed;
alter table message_identity add constraint message_identity_publish_state_allowed
  check (publish_state in ('not_routed','routed','awaiting_review','rejected_by_ai'));
create index message_ai_decision_idx on message_identity (user_id, ai_decision, first_seen_at desc) where ai_decision is not null;
