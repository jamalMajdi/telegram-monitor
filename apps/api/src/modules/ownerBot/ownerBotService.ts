import { timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';
import { HttpBotApiClient } from '../publishing/botApiClient.js';
import { escapeHtml } from '../publishing/publisher.js';
import type { TelegramConnectionManager } from '../telegram/connectionManager.js';
import { PgOwnerBotStore, type BotSnapshot, type OwnerBot } from './ownerBotStore.js';

interface OwnerStore {
  bot():Promise<OwnerBot|null>; installationTime():Promise<Date>; snapshot(userId:string):Promise<BotSnapshot>;
  claimNotification(key:string,cooldownMinutes:number|null):Promise<boolean>;
  command(userId:string,updateId:string,text:string):Promise<string|null>; cleanup():Promise<void>;
}
interface Dependencies {
  store:OwnerStore; connections:Pick<TelegramConnectionManager,'getState'>;
  sender:{sendMessage(token:string,input:{chatId:string;text:string}):Promise<unknown>};
  adminChatId:string|undefined; secret:string|undefined; summaryHour:number; silenceHours:number; cooldownMinutes:number;
  dbWarningMiB:number; now?:()=>Date;
}
function accounts(s:BotSnapshot, manager:Pick<TelegramConnectionManager,'getState'>):string[] {
  return ['79','04'].map(suffix=>{
    const row=s.accounts.find(x=>x.phone_last_digits===suffix);
    const phase=row?manager.getState(row.id,row.user_id)?.phase??'unknown':'missing';
    return `${suffix}: ${row?.status??'missing'} / ${phase}${row?.last_error_code?' / error':''}`;
  });
}
function summary(s:BotSnapshot,manager:Pick<TelegramConnectionManager,'getState'>,heading:string):string {
  const best=[...s.sources].filter(x=>x.published>0).sort((a,b)=>b.published-a.published||a.title.localeCompare(b.title)).slice(0,3);
  const worst=[...s.sources].filter(x=>x.spam>0).sort((a,b)=>b.spam-a.spam||a.title.localeCompare(b.title))[0];
  const lines=[`<b>${heading}</b>`,
    `آخر 24 ساعة: التقاط ${s.captured} | مرفوض ${s.rejected} | مكرر محتوى ${s.repeated} | إعادة التقاط حرفية ${s.exactDuplicates}`,
    `نشر فعلي: البرمجية ${s.programming} | الطلابية ${s.student}`,
    `AI: محاولات المزوّد ${s.aiCalls} | قبول ${s.aiKeep} | رفض ${s.aiReject} | fail-closed ${s.aiFailClosed}`,
    `مصادر نشطة: ${s.activeSources}`,
    `أكثر المصادر إنتاجاً: ${best.length?best.map(x=>`${escapeHtml(x.title.slice(0,100))} (${x.published})`).join('، '):'لا يوجد نشر'}`,
    `الأكثر رفضاً/تكراراً: ${worst?`${escapeHtml(worst.title.slice(0,100))} (${worst.spam})`:'لا يوجد'}`,
    `الحسابات: ${accounts(s,manager).map(escapeHtml).join(' | ')}`,
    `القاعدة: ${(s.databaseBytes/1048576).toFixed(1)} MiB`,
    'ملاحظة: عدّادات محاولات AI وإعادة الالتقاط الحرفية تبدأ من تفعيل المراقبة.'
  ];return lines.join('\n');
}
function eqSecret(provided:string|undefined, expected:string|undefined):boolean {
  if(!provided||!expected)return false;const a=Buffer.from(provided),b=Buffer.from(expected);return a.length===b.length&&timingSafeEqual(a,b);
}
export class OwnerBotService {
  private timer:NodeJS.Timeout|null=null;private running:Promise<void>|null=null;private readonly now:()=>Date;
  constructor(private readonly deps:Dependencies){this.now=deps.now??(()=>new Date());}
  webhookSecretValid(value:string|undefined):boolean{return eqSecret(value,this.deps.secret);}
  async handleUpdate(value:unknown):Promise<void> {
    if(!this.deps.adminChatId||!value||typeof value!=='object')return;
    const update=value as {update_id?:unknown;message?:{date?:unknown;text?:unknown;chat?:{id?:unknown;type?:unknown};from?:{id?:unknown}}};const m=update.message;
    if(!m||m.chat?.type!=='private'||String(m.chat.id)!==this.deps.adminChatId||String(m.from?.id)!==this.deps.adminChatId||typeof m.text!=='string'||!m.text.startsWith('/')||m.text.length>1024||!Number.isSafeInteger(update.update_id)||!Number.isSafeInteger(m.date))return;
    const installed=await this.deps.store.installationTime();if(Number(m.date)<Math.floor(installed.getTime()/1000))return;
    const bot=await this.deps.store.bot();if(!bot)return;
    const response=await this.deps.store.command(bot.userId,String(update.update_id),m.text);
    if(response===null)return;
    const text=response==='__STATUS__'?summary(await this.deps.store.snapshot(bot.userId),this.deps.connections,'حالة الخدمة'):escapeHtml(response);
    await this.deps.sender.sendMessage(bot.token,{chatId:this.deps.adminChatId,text});
  }
  async tick():Promise<void> {
    if(!this.deps.adminChatId)return;
    const bot=await this.deps.store.bot();if(!bot)return;
    const s=await this.deps.store.snapshot(bot.userId),now=this.now();
    const alert=async(key:string,text:string)=>{
      if(await this.deps.store.claimNotification(`alert:${key}`,this.deps.cooldownMinutes))
        await this.deps.sender.sendMessage(bot.token,{chatId:this.deps.adminChatId!,text});
    };
    const alerts:{key:string;text:string}[]=[];
    if(s.databaseBytes>=this.deps.dbWarningMiB*1048576)alerts.push({key:'database_size',text:`⚠️ حجم قاعدة البيانات ${(s.databaseBytes/1048576).toFixed(1)} MiB يتجاوز عتبة التحذير.`});
    for(const suffix of ['79','04']) {
      const a=s.accounts.find(x=>x.phone_last_digits===suffix),state=a?this.deps.connections.getState(a.id,a.user_id):null;
      if(!a||a.status!=='active'||a.last_error_code||state?.phase!=='connected'||state.lastErrorCode)
        alerts.push({key:`account:${suffix}`,text:`⚠️ الحساب ${suffix}: ${escapeHtml(a?.status??'missing')} / ${escapeHtml(state?.phase??'unknown')} — تحقق من الاتصال.`});
    }
    const limit=now.getTime()-this.deps.silenceHours*3600000;
    if(s.activeSources>0&&s.oldestActiveAt&&s.oldestActiveAt.getTime()<=limit&&(!s.lastCaptureAt||s.lastCaptureAt.getTime()<=limit))
      alerts.push({key:'silence',text:`⚠️ لم تُلتقط رسائل منذ ${this.deps.silenceHours} ساعات على الأقل رغم وجود مصادر نشطة.`});
    // A failure of one alert must not suppress the other alert types.
    for(const a of alerts)try{await alert(a.key,a.text)}catch{logger.warn({kind:a.key},'owner_bot_alert_failed');}
    if(now.getUTCHours()>=this.deps.summaryHour) {
      const day=now.toISOString().slice(0,10);
      if(await this.deps.store.claimNotification(`summary:${day}`,null)) {
        try{await this.deps.sender.sendMessage(bot.token,{chatId:this.deps.adminChatId,text:summary(s,this.deps.connections,'الملخص اليومي — آخر 24 ساعة')});}
        catch{logger.warn('owner_bot_summary_send_uncertain');}
      }
    }
    await this.deps.store.cleanup();
  }
  start():void {
    if(this.timer||!this.deps.adminChatId)return;
    const tick=()=>{if(this.running)return;this.running=this.tick().catch(()=>logger.warn('owner_bot_tick_failed')).finally(()=>{this.running=null;});};
    this.timer=setInterval(tick,60_000);this.timer.unref();
  }
  async stop():Promise<void>{if(this.timer)clearInterval(this.timer);this.timer=null;await this.running;}
}
export function createOwnerBotService(connections:TelegramConnectionManager):OwnerBotService {
  return new OwnerBotService({store:new PgOwnerBotStore(),connections,sender:new HttpBotApiClient(),adminChatId:env.ADMIN_TELEGRAM_CHAT_ID,secret:env.ADMIN_BOT_WEBHOOK_SECRET,
    summaryHour:env.DAILY_SUMMARY_HOUR_UTC,silenceHours:env.WATCHDOG_SILENCE_HOURS,cooldownMinutes:env.WATCHDOG_ALERT_COOLDOWN_MINUTES,dbWarningMiB:env.DB_SIZE_WARNING_MIB});
}
