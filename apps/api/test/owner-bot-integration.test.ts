import {after,before,it} from 'node:test';import assert from 'node:assert/strict';
import {startTestServer,type TestServer} from './harness.js';import {FakeGateway} from './telegram-fakes.js';import {FakeBotApiClient,fakeBotToken} from './publish-fakes.js';import {PublishScenario,type ScenarioHarness} from './publish-scenario.js';
let server:TestServer,scenario:PublishScenario,h:ScenarioHarness;
before(async()=>{const gateway=new FakeGateway(),bot=new FakeBotApiClient();server=await startTestServer({telegramGateway:gateway,botApiClient:bot,logLevel:'silent'});scenario=new PublishScenario({server,gateway,botApi:bot,makeToken:fakeBotToken});h=await scenario.create();await scenario.route(h);});
after(async()=>{if(server)await server.close()});
const owner=7490507720;const update=(id:number,from:number,text:string,chat=owner)=>({update_id:id,message:{date:Math.floor(Date.now()/1000)+1,text,chat:{id:chat,type:'private'},from:{id:from}}});
it('الأوامر للمالك فقط، والحظر يصل فعلياً لمسار المعالجة والتعطيل يدوم',async()=>{
 const [{PgOwnerBotStore},{OwnerBotService}]=await Promise.all([import('../src/modules/ownerBot/ownerBotStore.js'),import('../src/modules/ownerBot/ownerBotService.js')]);const pg=new PgOwnerBotStore();
 const store=Object.create(pg);store.bot=async()=>({userId:h.userId,token:'test-only'});const sent:string[]=[];
 const svc=new OwnerBotService({store,connections:{getState:()=>null},sender:{sendMessage:async(_t,v)=>{sent.push(v.text)}},adminChatId:String(owner),secret:'abcdefghijklmnopqrstuvwxyz0123456789',summaryHour:19,silenceHours:6,cooldownMinutes:180,dbWarningMiB:350});
 const username=String((await server.sql('select username from telegram_sources where id=$1',[h.sourceId])).rows[0]!.username);
 const {createApp}=await import('../src/app.js');const app=createApp({ownerBot:svc});const http=await new Promise<import('node:http').Server>(resolve=>{const x=app.listen(0,'127.0.0.1',()=>resolve(x));});
 try {
  const port=(http.address() as import('node:net').AddressInfo).port;const post=async(secret:string,payload:unknown)=>fetch(`http://127.0.0.1:${port}/api/v1/telegram/owner-bot-webhook`,{method:'POST',headers:{'content-type':'application/json','X-Telegram-Bot-Api-Secret-Token':secret},body:JSON.stringify(payload)});
  assert.equal((await post('wrong',update(90,owner,'/block_word خطير'))).status,204);
  assert.equal((await post('abcdefghijklmnopqrstuvwxyz0123456789',update(91,123,'/block_word خطير'))).status,204);
  assert.equal(sent.length,0);assert.equal((await server.sql('select 1 from admin_bot_updates')).rowCount,0);
  assert.equal((await post('abcdefghijklmnopqrstuvwxyz0123456789',update(92,owner,'/help'))).status,204);assert.equal(sent.length,1);sent.length=0;
  await server.sql('delete from admin_bot_updates where update_id=92');
 } finally {await new Promise<void>(resolve=>http.close(()=>resolve()));}
 await svc.handleUpdate(update(1,12345,'/block_word حل واجبات فوري'));await svc.handleUpdate(update(2,12345,`/mute_source @${username}`));
 assert.equal(sent.length,0);assert.equal((await server.sql('select 1 from admin_bot_updates')).rowCount,0);assert.equal((await server.sql('select 1 from admin_blocked_words')).rowCount,0);
 await svc.handleUpdate(update(3,owner,'/block_word حل واجبات فوري'));assert.equal((await server.sql('select 1 from admin_blocked_words where user_id=$1',[h.userId])).rowCount,1);
 await svc.handleUpdate(update(3,owner,'/block_word حل واجبات فوري'));assert.equal(sent.length,1);
 const id=await scenario.emit(h,'مطلوب مبرمج لتطوير موقع ويحتاج حل واجبات فوري بمقابل اليوم');let row:any;
 for(let i=0;i<200;i++){row=(await server.sql('select state::text,ignore_reason::text,attempts from message_identity where id=$1',[id])).rows[0];if(Number(row?.attempts)>0)break;await new Promise(r=>setTimeout(r,25));}
 assert.equal(row.state,'ignored');assert.equal(row.ignore_reason,'blocked_word');assert.equal((await server.sql('select 1 from deliveries where identity_id=$1',[id])).rowCount,0);
 await svc.handleUpdate(update(4,owner,'/status'));assert.match(sent.at(-1)??'',/حالة الخدمة/);
 await svc.handleUpdate(update(5,owner,`/mute_source @${username}`));assert.equal((await server.sql('select status::text from telegram_sources where id=$1',[h.sourceId])).rows[0]?.status,'paused');
 assert.equal((await server.sql('select 1 from telegram_source_periods where source_id=$1 and ended_at is null',[h.sourceId])).rowCount,0);
 await svc.handleUpdate(update(6,owner,`/mute_source @${username}`));assert.match(sent.at(-1)??'',/معطّل مسبقاً/);
 await svc.handleUpdate(update(7,owner,'/unblock_word حل واجبات فوري'));assert.equal((await server.sql('select 1 from admin_blocked_words where user_id=$1',[h.userId])).rowCount,0);
});
it('حجز التنبيه والملخص ذري ويبقى بعد إنشاء مخزن جديد',async()=>{const {PgOwnerBotStore}=await import('../src/modules/ownerBot/ownerBotStore.js');const a=new PgOwnerBotStore(),b=new PgOwnerBotStore();const results=await Promise.all([a.claimNotification('summary:2026-01-01',null),b.claimNotification('summary:2026-01-01',null)]);assert.deepEqual(results.sort(),[false,true]);assert.equal(await new PgOwnerBotStore().claimNotification('summary:2026-01-01',null),false);assert.equal(await a.claimNotification('alert:test',180),true);assert.equal(await b.claimNotification('alert:test',180),false);});

it('تكرار معرف الرسالة يُحسب زمنياً في ملخص الجودة',async()=>{
 const {PgIngestStore}=await import('../src/modules/telegram/ingestRepository.js');const store=new PgIngestStore();
 const source=await store.findMonitoredSource({userId:h.userId,accountId:h.accountId,peerId:h.peerId});assert.ok(source);
 const input={userId:h.userId,accountId:h.accountId,source:source!,telegramMessageId:999998,sentAt:new Date()};
 assert.equal((await store.recordMessage(input)).outcome,'inserted');assert.equal((await store.recordMessage(input)).outcome,'duplicate');
 const metric=await server.sql("select count(*)::int n from admin_bot_metrics where user_id=$1 and metric='exact_duplicate' and dimension=$2",[h.userId,h.sourceId]);assert.equal(metric.rows[0]?.n,1);
 const {PgOwnerBotStore}=await import('../src/modules/ownerBot/ownerBotStore.js');const snap=await new PgOwnerBotStore().snapshot(h.userId);assert.equal(snap.exactDuplicates,1);
});
