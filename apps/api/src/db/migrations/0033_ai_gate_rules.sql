-- Extend the provider metadata without changing historical decisions.
alter table message_identity drop constraint message_ai_provider_allowed;
alter table message_identity add constraint message_ai_provider_allowed
  check (ai_provider is null or ai_provider in ('gemini','cloudflare','cache','none','rules'));
