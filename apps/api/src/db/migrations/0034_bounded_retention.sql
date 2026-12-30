-- سياسات تنظيف جديدة دون تغيير ترحيل سبق تطبيقه.
alter table retention_runs drop constraint retention_runs_policy_allowed;
alter table retention_runs add constraint retention_runs_policy_allowed
  check (policy in ('content', 'identities', 'deliveries', 'error_events', 'audit_events', 'outbox', 'retention_runs'));

-- الافتراضي للحسابات الجديدة؛ تبقى إعدادات المستخدمين القائمة دون إعادة كتابة.
alter table user_settings alter column delivery_retention_days set default 14;
create index notification_outbox_created_at_idx on notification_outbox (created_at);
