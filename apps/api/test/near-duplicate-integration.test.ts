import { after, before, it } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, type TestServer } from './harness.js';
import { FakeGateway } from './telegram-fakes.js';
import { FakeBotApiClient, fakeBotToken } from './publish-fakes.js';
import { PublishScenario, type ScenarioHarness } from './publish-scenario.js';

const firstText='مطلوب مبرمج لبناء موقع خدمات متجر الكتروني يتضمن تسجيل مستخدمين ادارة منتجات دفع فواتير تقارير شحن وتتبع طلبات تسليم سريع امن';
const secondText='مطلوب مبرمج لبناء موقع خدمات متجر الكتروني يتضمن تسجيل مستخدمين ادارة منتجات دفع فواتير تقارير شحن وتتبع طلبات تسليم مضمون مرن 🔥';
let server:TestServer, scenario:PublishScenario, h:ScenarioHarness;
before(async()=>{const gateway=new FakeGateway(),bot=new FakeBotApiClient();server=await startTestServer({telegramGateway:gateway,botApiClient:bot,logLevel:'silent'});scenario=new PublishScenario({server,gateway,botApi:bot,makeToken:fakeBotToken});h=await scenario.create();await scenario.route(h)});
after(async()=>{if(server)await server.close()});
async function processed(id:string){for(let i=0;i<200;i++){const r=await server.sql('select state::text from message_identity where id=$1',[id]);if(r.rows[0]?.state==='processed')return;await new Promise(r=>setTimeout(r,25))}throw Error('processing_timeout')}
it('يحجب النسخة المشابهة قبل AI والنشر، وتنتهي البصمة بعد النافذة',async()=>{
 const one=await scenario.emit(h,firstText);await processed(one);
 const two=await scenario.emit(h,secondText);await processed(two);
 const result=await server.sql('select is_repeat,ai_provider from message_identity where id=$1',[two]);
 assert.equal(result.rows[0]?.is_repeat,true);assert.equal(result.rows[0]?.ai_provider,null);
 assert.equal((await server.sql('select id from deliveries where identity_id=$1',[two])).rowCount,0);
 const {PgMessageProcessingStore}=await import('../src/modules/processing/messageProcessingRepository.js');
 await server.sql('update near_duplicate_signatures set expires_at=now()-interval \'1 second\' where user_id=$1',[h.userId]);
 const found=await new PgMessageProcessingStore().isNearRepeat({userId:h.userId,identityId:two,text:secondText,caption:''});
 assert.equal(found,false);
});
it('يقفل مقارنة البصمات المتزامنة فلا تمر النسختان معاً',async()=>{
 const one=await scenario.emit(h,firstText+' للمتجر الاول');await processed(one);
 const two=await scenario.emit(h,secondText+' للمتجر الاول');await processed(two);
 await server.sql('delete from near_duplicate_signatures where user_id=$1',[h.userId]);
 const {PgMessageProcessingStore}=await import('../src/modules/processing/messageProcessingRepository.js');const store=new PgMessageProcessingStore();
 const results=await Promise.all([store.isNearRepeat({userId:h.userId,identityId:one,text:firstText,caption:''}),store.isNearRepeat({userId:h.userId,identityId:two,text:secondText,caption:''})]);
 assert.deepEqual(results.sort(),[false,true]);
});
it('تتراجع البصمة إذا فشل حفظ المطابقة، ويزيل الاحتفاظ البصمات المنتهية',async()=>{
 const id=await scenario.emit(h,'مطلوب مبرمج لمهمة اختبار قصيرة');await processed(id);
 await server.sql('delete from near_duplicate_signatures where identity_id=$1',[id]);
 const {PgMessageProcessingStore}=await import('../src/modules/processing/messageProcessingRepository.js');const store=new PgMessageProcessingStore();
 await assert.rejects(store.saveMatch({userId:h.userId,identityId:id,sourceId:h.sourceId,content:{text:firstText,caption:'',textLength:firstText.length,captionLength:0,contentHash:'0'.repeat(64)},matches:[],processingVersion:'1',normalizationVersion:1,isRepeat:false,retentionHours:48,serviceCategoryMatch:false}));
 assert.equal((await server.sql('select 1 from near_duplicate_signatures where identity_id=$1',[id])).rowCount,0);
 await server.sql("update near_duplicate_signatures set expires_at=now()-interval '1 second' where user_id=$1",[h.userId]);
 await store.purgeExpiredContent();
 assert.equal((await server.sql('select 1 from near_duplicate_signatures where user_id=$1 and expires_at<now()',[h.userId])).rowCount,0);
});

it('المطابقتان المتزامنتان تحفظان أصلاً واحداً وتعلّمان الأخرى مكررة',async()=>{
 const one=await scenario.emit(h,firstText+' مزامنة واحدة'); await processed(one);
 const two=await scenario.emit(h,secondText+' مزامنة واحدة'); await processed(two);
 await server.sql('delete from near_duplicate_signatures where user_id=$1',[h.userId]);
 const {PgMessageProcessingStore}=await import('../src/modules/processing/messageProcessingRepository.js');const store=new PgMessageProcessingStore();
 const input=(identityId:string,text:string)=>({userId:h.userId,identityId,sourceId:h.sourceId,
   content:{text,caption:'',textLength:[...text].length,captionLength:0,contentHash:'f'.repeat(64)},
   matches:[],processingVersion:'1',normalizationVersion:1,isRepeat:false,retentionHours:48,serviceCategoryMatch:true});
 const result=await Promise.all([store.saveMatch(input(one,firstText)),store.saveMatch(input(two,secondText))]);
 assert.deepEqual(result.map(x=>x.isRepeat).sort(),[false,true]);
 assert.equal((await server.sql('select 1 from near_duplicate_signatures where user_id=$1',[h.userId])).rowCount,1);
 const rows=await server.sql('select is_repeat from message_identity where id=any($1::uuid[])',[[one,two]]);
 assert.deepEqual(rows.rows.map(x=>x.is_repeat).sort(),[false,true]);
});
