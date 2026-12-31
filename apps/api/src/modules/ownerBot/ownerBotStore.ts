import { query, withTransaction } from '../../db/pool.js';
import { openBotToken } from '../publishing/botCipher.js';
import { normalizeArabic } from '../publishing/smartFunnel.js';
import { recordAudit } from '../../lib/audit.js';

export interface OwnerBot { userId: string; token: string }
export interface AccountSnapshot { id:string; user_id:string; phone_last_digits:string; status:string; last_error_code:string|null }
export interface BotSnapshot {
  databaseBytes:number; captured:number; rejected:number; repeated:number; exactDuplicates:number;
  programming:number; student:number; aiCalls:number; aiKeep:number; aiReject:number; aiFailClosed:number;
  activeSources:number; lastCaptureAt:Date|null; oldestActiveAt:Date|null;
  accounts:AccountSnapshot[]; sources:{title:string;published:number;spam:number}[];
}
export class PgOwnerBotStore {
  async bot():Promise<OwnerBot|null> {
    const r=await query<{id:string;user_id:string;token_ciphertext:Buffer}>(`select b.id,b.user_id,b.token_ciphertext from publish_bots b join users u on u.id=b.user_id
      where b.status='active' and lower(b.username)='tagrebanasherbot' and u.status='active' limit 2`);
    if (r.rows.length!==1) return null;
    const b=r.rows[0]!;return {userId:b.user_id,token:openBotToken(b.id,b.token_ciphertext).token};
  }
  async installationTime():Promise<Date> {
    const r=await query<{installed_at:Date}>('select installed_at from admin_bot_installation where singleton=true');
    if (!r.rows[0]) throw new Error('owner_bot_not_installed');return r.rows[0].installed_at;
  }
  async claimNotification(key:string,cooldownMinutes:number|null):Promise<boolean> {
    const r=await query(`insert into admin_bot_notifications(notification_key,reserved_at) values($1,now())
      on conflict(notification_key) do update set reserved_at=excluded.reserved_at
      where $2::int is not null and admin_bot_notifications.reserved_at <= now()-make_interval(mins=>$2::int)
      returning notification_key`,[key,cooldownMinutes]);return !!r.rowCount;
  }
  async cleanup():Promise<void> {
    await withTransaction(async c=>{
      await c.query("delete from admin_bot_updates where received_at < now()-interval '14 days'");
      await c.query("delete from admin_bot_notifications where reserved_at < now()-interval '14 days'");
      await c.query("delete from admin_bot_metrics where occurred_at < now()-interval '7 days'");
    });
  }
  async snapshot(userId:string):Promise<BotSnapshot> {
    const [totals,accounts,sources] = await Promise.all([
      query<any>(`select pg_database_size(current_database())::bigint as database_bytes,
        (select count(*)::int from message_identity where user_id=$1 and first_seen_at>=now()-interval '24 hours') captured,
        (select count(*)::int from message_identity where user_id=$1 and first_seen_at>=now()-interval '24 hours' and (state='ignored' or publish_state='rejected_by_ai')) rejected,
        (select count(*)::int from message_identity where user_id=$1 and first_seen_at>=now()-interval '24 hours' and is_repeat) repeated,
        (select coalesce(sum(value),0)::bigint from admin_bot_metrics where user_id=$1 and metric='exact_duplicate' and occurred_at>=now()-interval '24 hours') exact_duplicates,
        (select count(*)::int from deliveries d join service_category_config c on c.user_id=d.user_id where d.user_id=$1 and d.destination_id=c.programming_destination_id and d.status='published' and d.published_at>=now()-interval '24 hours') programming,
        (select count(*)::int from deliveries d join service_category_config c on c.user_id=d.user_id where d.user_id=$1 and d.destination_id=c.student_destination_id and d.status='published' and d.published_at>=now()-interval '24 hours') student,
        (select coalesce(sum(value),0)::bigint from admin_bot_metrics where user_id=$1 and metric='ai_provider_call' and occurred_at>=now()-interval '24 hours') ai_calls,
        (select count(*)::int from message_identity where user_id=$1 and first_seen_at>=now()-interval '24 hours' and ai_decision='keep' and ai_provider in ('gemini','cloudflare','cache')) ai_keep,
        (select count(*)::int from message_identity where user_id=$1 and first_seen_at>=now()-interval '24 hours' and ai_decision='reject' and ai_provider in ('gemini','cloudflare','cache')) ai_reject,
        (select count(*)::int from message_identity where user_id=$1 and first_seen_at>=now()-interval '24 hours' and ai_decision='reject' and ai_provider='none' and ai_reason like 'ai:%') ai_fail_closed,
        (select count(*)::int from telegram_sources where user_id=$1 and status='active') active_sources,
        (select max(first_seen_at) from message_identity where user_id=$1) last_capture_at,
        (select min(coalesce((select max(p.started_at) from telegram_source_periods p where p.source_id=s.id and p.ended_at is null),s.monitoring_started_at,s.created_at)) from telegram_sources s where s.user_id=$1 and s.status='active') oldest_active_at`,[userId]),
      query<AccountSnapshot>(`select id,user_id,phone_last_digits,status::text,last_error_code from telegram_accounts where user_id=$1 and phone_last_digits in ('79','04') order by phone_last_digits`,[userId]),
      query<{title:string;published:number;spam:number}>(`select s.title,
        (select count(distinct i.id)::int from message_identity i join deliveries d on d.identity_id=i.id and d.status='published' and d.published_at>=now()-interval '24 hours' where i.source_id=s.id) published,
        ((select count(*)::int from message_identity i where i.source_id=s.id and i.first_seen_at>=now()-interval '24 hours' and (i.state='ignored' or i.publish_state='rejected_by_ai' or i.is_repeat)) +
         (select coalesce(sum(m.value),0)::int from admin_bot_metrics m where m.user_id=s.user_id and m.metric='exact_duplicate' and m.dimension=s.id::text and m.occurred_at>=now()-interval '24 hours')) spam
        from telegram_sources s where s.user_id=$1 order by s.id`,[userId])
    ]);const x=totals.rows[0];return {databaseBytes:Number(x.database_bytes),captured:Number(x.captured),rejected:Number(x.rejected),repeated:Number(x.repeated),exactDuplicates:Number(x.exact_duplicates),programming:Number(x.programming),student:Number(x.student),aiCalls:Number(x.ai_calls),aiKeep:Number(x.ai_keep),aiReject:Number(x.ai_reject),aiFailClosed:Number(x.ai_fail_closed),activeSources:Number(x.active_sources),lastCaptureAt:x.last_capture_at,oldestActiveAt:x.oldest_active_at,accounts:accounts.rows,sources:sources.rows};
  }
  /** Owner identity is already checked; reservation and mutations share one transaction. */
  async command(userId:string,updateId:string,text:string):Promise<string|null> {
    return withTransaction(async c=>{
      const inserted=await c.query('insert into admin_bot_updates(update_id) values ($1::bigint) on conflict do nothing returning update_id',[updateId]);
      if (!inserted.rowCount) return null;
      const [raw,...rest]=text.trim().split(/\s+/u), cmd=(raw??'').toLowerCase().replace(/@tagrebanasherbot$/,'');const arg=rest.join(' ').trim();
      if (cmd==='/start'||cmd==='/help') return 'الأوامر: /status، /mute_source @username، /block_word عبارة، /unblock_word عبارة، /list_blocked';
      if (cmd==='/status') return '__STATUS__';
      if (cmd==='/mute_source') {
        if (!/^@[A-Za-z][A-Za-z0-9_]{3,31}$/.test(arg)) return 'استخدم: /mute_source @username';
        const r=await c.query<{id:string;status:string}>('select id,status::text from telegram_sources where user_id=$1 and lower(username)=lower($2) for update',[userId,arg.slice(1)]);
        if (!r.rows.length)return 'المصدر غير موجود.';if(r.rows.length!==1)return 'يوجد أكثر من مصدر بهذا الاسم؛ لم يُغيّر شيء.';
        const s=r.rows[0]!;if(s.status!=='active')return 'المصدر معطّل مسبقاً.';
        await c.query("update telegram_sources set status='paused' where id=$1 and user_id=$2",[s.id,userId]);
        await c.query("update telegram_source_periods set ended_at=greatest(now(),started_at+interval '1 microsecond'),reason=coalesce(reason,'owner_bot_paused') where source_id=$1 and ended_at is null",[s.id]);
        await recordAudit({action:'telegram.source_paused',actorUserId:userId,targetType:'telegram_source',targetId:s.id,outcome:'success',metadata:{via:'owner_bot'}},c);return `تم تعطيل المصدر ${arg}.`;
      }
      if(cmd==='/block_word'||cmd==='/unblock_word') {
        const word=normalizeArabic(arg);if(word.length<2||word.length>120)return 'أرسل كلمة أو عبارة بين حرفين و120 حرفاً.';
        if(cmd==='/block_word') {
          await c.query("select pg_advisory_xact_lock(hashtextextended('blocked:' || $1::text,0))",[userId]);
          const n=await c.query<{n:number}>('select count(*)::int n from admin_blocked_words where user_id=$1',[userId]);if(n.rows[0]!.n>=200)return 'بلغت قائمة الحظر حدّها (200).';
          const x=await c.query('insert into admin_blocked_words(user_id,normalized) values($1,$2) on conflict do nothing returning normalized',[userId,word]);
          if(x.rowCount)await recordAudit({action:'telegram.owner_bot_word_blocked',actorUserId:userId,outcome:'success'},c);return x.rowCount?'أُضيفت العبارة إلى الحظر.':'العبارة محظورة مسبقاً.';
        }
        const x=await c.query('delete from admin_blocked_words where user_id=$1 and normalized=$2 returning normalized',[userId,word]);if(x.rowCount)await recordAudit({action:'telegram.owner_bot_word_unblocked',actorUserId:userId,outcome:'success'},c);return x.rowCount?'أُزيلت العبارة من الحظر.':'العبارة ليست في قائمة الحظر.';
      }
      if(cmd==='/list_blocked') {
        const r=await c.query<{normalized:string}>('select normalized from admin_blocked_words where user_id=$1 order by normalized',[userId]);
        if(!r.rows.length)return 'قائمة الحظر فارغة.';
        let output='الكلمات المحظورة:';let shown=0;
        for(const item of r.rows){if(output.length+item.normalized.length+1>3000)break;output+=`\n${item.normalized}`;shown++;}
        if(shown<r.rows.length)output+=`\n... وعناصر إضافية: ${r.rows.length-shown}`;return output;
      }
      return null;
    });
  }
}
