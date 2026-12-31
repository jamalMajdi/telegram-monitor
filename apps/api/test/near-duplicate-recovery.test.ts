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
// Regression: a failure after fingerprint persistence must not suppress future work.
it('لا تحجب بصمة رسالة فشلت لاحقاً رسالة مشابهة',async()=>{
 const one=await scenario.emit(h,firstText); await processed(one);
 const two=await scenario.emit(h,secondText); await processed(two);
 await server.sql('delete from near_duplicate_signatures where user_id=$1',[h.userId]);
 const {PgMessageProcessingStore}=await import('../src/modules/processing/messageProcessingRepository.js'); const store=new PgMessageProcessingStore();
 assert.equal(await store.isNearRepeat({userId:h.userId,identityId:one,text:firstText,caption:''}),false);
 await store.markFailed({identityId:one,sourceId:h.sourceId,code:'SIMULATED_FAILURE'});
 assert.equal((await server.sql('select 1 from near_duplicate_signatures where identity_id=$1',[one])).rowCount,0);
 assert.equal(await store.isRepeatContent({userId:h.userId,identityId:two,contentHash:String((await server.sql('select content_hash from message_identity where id=$1',[one])).rows[0]?.content_hash)}),false);
 assert.equal(await store.isNearRepeat({userId:h.userId,identityId:two,text:secondText,caption:''}),false);
});

it('فشل الاستخراج بعد الحفظ يزيل البصمة دون المساس ببصمة أخرى',async()=>{
 const one=await scenario.emit(h,firstText+' ابداع اختبار تعافي فريد'); await processed(one);
 const other=await scenario.emit(h,'مطلوب مهندس لتصميم شبكة داخلية أجهزة موزعات توصيل اختبار صيانة أمن بيانات مراقبة خوادم مخطط تركيب وتشغيل الدعم الفني'); await processed(other);
 await server.sql('delete from near_duplicate_signatures where user_id=$1',[h.userId]);
 const {PgMessageProcessingStore}=await import('../src/modules/processing/messageProcessingRepository.js');
 const {MessageProcessingService}=await import('../src/modules/processing/messageProcessingService.js');
 const store=new PgMessageProcessingStore();
 assert.equal(await store.isNearRepeat({userId:h.userId,identityId:other,text:'مطلوب مهندس لتصميم شبكة داخلية أجهزة موزعات توصيل اختبار صيانة أمن بيانات مراقبة خوادم مخطط تركيب وتشغيل الدعم الفني',caption:''}),false);
 let reachedExtractionWithSignature=false;
 const svc=new MessageProcessingService({store,enabled:true,
   filters:{decide:async()=>({matched:true,reason:'matched',matches:[],evaluatedRules:1,processingVersion:'1'})},
   categoryConfig:async()=>({} as never),
   extraction:{extractAndStore:async()=>{reachedExtractionWithSignature=(await server.sql('select 1 from near_duplicate_signatures where identity_id=$1',[one])).rowCount===1; throw new Error('simulated');}}});
 const result=await svc.process({userId:h.userId,sourceId:h.sourceId,identityId:one,text:firstText+' ابداع اختبار تعافي فريد',caption:''});
 assert.equal(result.state,'failed');
 assert.equal(reachedExtractionWithSignature,true);
 assert.equal((await server.sql('select 1 from near_duplicate_signatures where identity_id=$1',[one])).rowCount,0);
 assert.equal((await server.sql('select 1 from near_duplicate_signatures where identity_id=$1',[other])).rowCount,1);
 assert.equal(await store.isNearRepeat({userId:h.userId,identityId:one,text:secondText+' ابداع اختبار تعافي فريد',caption:''}),false);
});
