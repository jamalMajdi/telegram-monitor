-- Broaden provider metadata without modifying existing rows. Atomic within migration transaction.
alter table message_identity drop constraint message_ai_provider_allowed;
alter table message_identity add constraint message_ai_provider_allowed
  check (ai_provider is null or ai_provider in ('gemini','cloudflare','cache','none'));
