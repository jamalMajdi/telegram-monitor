import { before, after, it } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, type TestServer } from './harness.js';
import { FakeGateway } from './telegram-fakes.js';
import { FakeBotApiClient, fakeBotToken } from './publish-fakes.js';
import { PublishScenario, type ScenarioHarness } from './publish-scenario.js';

let server: TestServer;
let scenario: PublishScenario;
let h: ScenarioHarness;
let softwareId: string;
let studentId: string;
let studentDestination: string;
let softwareRoute: string;
let studentRoute: string;
const gateway = new FakeGateway();
const bot = new FakeBotApiClient();

async function makeRoute(destinationId: string, classificationId: string): Promise<string> {
  const response = await h.api.post('/api/v1/telegram/publish/routes', {
    name: `category-${classificationId}`, destinationId, scopes: [{ kind: 'classification', targetId: classificationId }],
  });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  const id = (response.body as any).route.id as string;
  const activated = await h.api.post(`/api/v1/telegram/publish/routes/${id}/activate`);
  assert.equal(activated.status, 200, JSON.stringify(activated.body));
  return id;
}

async function emit(text: string): Promise<string> {
  const id = await scenario.emit(h, text);
  for (let i = 0; i < 200; i++) {
    const result = await server.sql(`select state::text, publish_state from message_identity where id=$1`, [id]);
    if (result.rows[0]?.state === 'processed' && result.rows[0]?.publish_state !== 'not_routed') return id;
    await new Promise((r) => setTimeout(r, 25));
  }
  return id;
}

before(async () => {
  server = await startTestServer({ telegramGateway: gateway, botApiClient: bot, logLevel: 'error' });
  scenario = new PublishScenario({ server, gateway, botApi: bot, makeToken: fakeBotToken });
  h = await scenario.create();
  // Fake destinations use the actual intended numeric mapping, never Telegram network.
  await server.sql('update destinations set chat_id=$2 where id=$1', [h.destinationId, '-1005646087304']);
  const ids = await server.sql(`insert into rule_sets(user_id,kind,name,enabled) values
     ($1,'classification','خدمات برمجية اختبار',true), ($1,'classification','خدمات طلابية اختبار',true)
     returning id,name`, [h.userId]);
  softwareId = ids.rows.find((r) => r.name === 'خدمات برمجية اختبار')!.id as string;
  studentId = ids.rows.find((r) => r.name === 'خدمات طلابية اختبار')!.id as string;
  await server.sql('update user_config_state set processing_version=processing_version+1 where user_id=$1', [h.userId]);
  bot.addChat('@student_test', { chatId: '-1006054264707', kind: 'channel', title: 'طلاب', username: 'student_test' });
  bot.setMember('-1006054264707', h.botTelegramId, { status: 'administrator', canPostMessages: true, canEditMessages: false });
  const destination = await h.api.post('/api/v1/telegram/publish/destinations', { identifier: '@student_test' });
  assert.equal(destination.status, 201, JSON.stringify(destination.body));
  studentDestination = (destination.body as any).destination.id;
  await server.sql(`insert into service_category_config(user_id, programming_classification_id, student_classification_id,
    programming_destination_id,student_destination_id) values ($1,$2,$3,$4,$5)`,
    [h.userId, softwareId, studentId, h.destinationId, studentDestination]);
  softwareRoute = await makeRoute(h.destinationId, softwareId);
  studentRoute = await makeRoute(studentDestination, studentId);
});
after(async () => { if (server) await server.close(); });

it('يعالج طلبات التقنية والتعليم حتى دون مطابقة فلتر ويوجه كل رسالة لوجهة واحدة', async () => {
  for (const [text, destination] of [
    ['مطلوب بحث عن برمجة موقع', studentDestination], ['أحتاج تقرير عن بايثون', studentDestination],
    ['أبغى برمجة موقع', h.destinationId], ['مطلوب مبرمج مشروع تخرج تطبيق جوال', h.destinationId],
    ['احتاج برمجة موقع وتطويره للواجب', h.destinationId],
  ]) {
    const id = await emit(text!);
    const row = await server.sql('select d.destination_id,t.chat_id::text from deliveries d join destinations t on t.id=d.destination_id where d.identity_id=$1', [id]);
    assert.deepEqual(row.rows.map((r) => r.destination_id), [destination], text);
    assert.equal(row.rows[0]?.chat_id, destination === h.destinationId ? '-1005646087304' : '-1006054264707');
  }
});

it('الملتبس بلا تسليم حتى يختار الإنسان التصنيف، ثم يتطلب موافقة صريحة', async () => {
  const id = await emit('مطلوب موقع');
  let row = await server.sql('select publish_state,review_state::text,matched_count,service_category_match from message_identity where id=$1', [id]);
  assert.equal(row.rows[0]?.publish_state, 'awaiting_review');
  assert.equal(row.rows[0]?.matched_count, 0);
  assert.equal(row.rows[0]?.service_category_match, true);
  assert.equal((await server.sql('select * from deliveries where identity_id=$1', [id])).rowCount, 0);
  const result = await h.api.post(`/api/v1/telegram/results/${id}/classification`, { classificationId: softwareId });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  row = await server.sql('select destination_id,status::text from deliveries where identity_id=$1', [id]);
  assert.equal(row.rows[0]?.destination_id, h.destinationId);
  assert.equal(row.rows[0]?.status, 'awaiting_review');
});

it('إعادة التوجيه المتزامنة محمية حتى مع فشل بوابة AI، وقيد القاعدة يرفض وجهة أخرى', async () => {
  await h.api.post(`/api/v1/telegram/publish/routes/${softwareRoute}/deactivate`);
  await h.api.post(`/api/v1/telegram/publish/routes/${studentRoute}/deactivate`);
  const id = await scenario.emit(h, 'أبغى برمجة موقع لمشروع خاص');
  for (let i = 0; i < 200; i++) {
    const state = await server.sql('select state::text from message_identity where id=$1', [id]);
    if (state.rows[0]?.state === 'processed') break;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.equal((await h.api.post(`/api/v1/telegram/publish/routes/${softwareRoute}/activate`)).status, 200);
  assert.equal((await h.api.post(`/api/v1/telegram/publish/routes/${studentRoute}/activate`)).status, 200);
  const { RoutingService } = await import('../src/modules/publishing/routingService.js');
  const { PgPublishStore } = await import('../src/modules/publishing/publishRepository.js');
  const { AiGate } = await import('../src/modules/publishing/aiGate.js');
  const { getServiceCategoryConfig } = await import('../src/modules/processing/serviceCategoryConfig.js');
  let calls = 0;
  const gate = new AiGate({ enabled: true, apiKey: 'fake', model: 'test', timeoutMs: 100, failMode: 'allow', fetch: async () => { calls++; throw new Error('offline'); } });
  const routing = new RoutingService({ store: new PgPublishStore(), enabled: true, aiGate: gate, categoryConfig: getServiceCategoryConfig });
  const input = { userId: h.userId, identityId: id, sourceId: h.sourceId, matchedFilterIds: [] };
  await Promise.all(Array.from({ length: 12 }, () => routing.routeMessage(input)));
  const rows = await server.sql('select destination_id from deliveries where identity_id=$1', [id]);
  assert.deepEqual(rows.rows.map((r) => r.destination_id), [h.destinationId]);
  assert.ok(calls > 0, 'اختُبر فشل مزود الذكاء الاصطناعي فعلياً');
  const ai = await server.sql('select ai_decision from message_identity where id=$1', [id]);
  assert.equal(ai.rows[0]?.ai_decision, 'fallback_allow');
  await assert.rejects(server.sql(`insert into deliveries(user_id,identity_id,destination_id,route_id,status,review)
    values($1,$2,$3,$4,'queued','not_required')`, [h.userId, id, studentDestination, studentRoute]), /service_category_one_destination_only/);
});

it('اختلاف بوابة AI حول نية الرسالة لا ينشرها تلقائياً ولا يلغيها', async () => {
  assert.equal((await h.api.post(`/api/v1/telegram/publish/routes/${softwareRoute}/deactivate`)).status, 200);
  const id = await scenario.emit(h, 'أبغى برمجة موقع خاص للمتجر');
  for (let i = 0; i < 200; i++) {
    if ((await server.sql('select state::text from message_identity where id=$1', [id])).rows[0]?.state === 'processed') break;
    await new Promise((r) => setTimeout(r, 25));
  }
  await server.sql("update message_identity set review_state='none' where id=$1", [id]);
  assert.equal((await h.api.post(`/api/v1/telegram/publish/routes/${softwareRoute}/activate`)).status, 200);
  const { RoutingService } = await import('../src/modules/publishing/routingService.js');
  const { PgPublishStore } = await import('../src/modules/publishing/publishRepository.js');
  const { AiGate } = await import('../src/modules/publishing/aiGate.js');
  const { getServiceCategoryConfig } = await import('../src/modules/processing/serviceCategoryConfig.js');
  const gate = new AiGate({ enabled: true, apiKey: 'fake', model: 'test', timeoutMs: 100, failMode: 'allow', fetch: async () =>
    new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ keep: false, category: 'advertiser', confidence: 0.9, reason: 'إعلان' }) }] } }] })) });
  const routing = new RoutingService({ store: new PgPublishStore(), enabled: true, aiGate: gate, categoryConfig: getServiceCategoryConfig });
  await routing.routeMessage({ userId: h.userId, identityId: id, sourceId: h.sourceId, matchedFilterIds: [] });
  const row = await server.sql('select destination_id,status::text from deliveries where identity_id=$1', [id]);
  assert.equal(row.rows[0]?.destination_id, h.destinationId);
  assert.equal(row.rows[0]?.status, 'awaiting_review');
});


it('يرفض التسريبات الحقيقية والعروض والدورات بلا نشر أو تكديس مراجعة', async () => {
  const { RoutingService } = await import('../src/modules/publishing/routingService.js');
  const { PgPublishStore } = await import('../src/modules/publishing/publishRepository.js');
  const { getServiceCategoryConfig } = await import('../src/modules/processing/serviceCategoryConfig.js');
  const routing = new RoutingService({store:new PgPublishStore(),enabled:true,categoryConfig:getServiceCategoryConfig});
  const examples = [
    `LIVE STOCK 0-SECOND AUTO-DELIVERY BOT Instant Bot TODAY'S FLASH DEALS ChatGPT Plus Gemini Pro script create`,
    `مرحبا معكم المدرب BackendDeveloper مدرب بمجال BackendDevelopment باستخدام Laravel ومدرب قواعد بيانات بنزل محتوى برمجي تعليمي وأي سؤال بمجال IT أنا جاهز أجاوبكم`,
    `دورة تعلم احتراف MySQL مجانا اليوم دوال النوافذ وفي هذا الدرس نحسب الإجمالي ونقارن المبيعات باستخدام LAG و LEAD ونعرض النتائج في تقرير PHP`,
    `خلص وقت المعمل وأنت لسا ما خلصت تطبيقك؟ مشروع تخرجنا معمل افتراضي للشبكات وأمنها شوفوا الفيديو وشاركونا رأيكم`,
    `نقدم خدمات طلابية لحل واجبات بأسعار للتواصل واتساب`,
  ];
  assert.equal((await h.api.post(`/api/v1/telegram/publish/routes/${softwareRoute}/deactivate`)).status,200);
  for (let n=0;n<examples.length;n++) {
    const id = await scenario.emit(h, `أبغى برمجة موقع خاص تجريبي رقم ${n}`);
    for (let i=0;i<100;i++) {
      if ((await server.sql('select state::text from message_identity where id=$1',[id])).rows[0]?.state==='processed') break;
      await new Promise(r=>setTimeout(r,25));
    }
    // Exercise routing even when an independent keyword filter admitted the ad.
    await server.sql('update message_content set message_text=$2,text_length=char_length($2::text) where identity_id=$1',[id,examples[n]]);
    const out = await routing.routeMessage({userId:h.userId,identityId:id,sourceId:h.sourceId,matchedFilterIds:[]});
    assert.notEqual(out.publishState,'awaiting_review', `example ${n}`);
    assert.equal((await server.sql('select 1 from deliveries where identity_id=$1',[id])).rowCount,0);
    const state=(await server.sql('select publish_state from message_identity where id=$1',[id])).rows[0]?.publish_state;
    assert.notEqual(state,'awaiting_review');
    if(n===0 || n===4) assert.equal(state,'rejected_by_ai');
  }
  assert.equal((await h.api.post(`/api/v1/telegram/publish/routes/${softwareRoute}/activate`)).status,200);
});

it('تمنع نسخة مطابقة من النشر الثاني وتقاوم استدعاء التوجيه المباشر', async () => {
  const text='أبغى برمجة موقع لمتجر قطع غيار منفصل';
  const first=await emit(text);
  const second=await scenario.emit(h,text);
  for(let i=0;i<100;i++){
    if((await server.sql('select state::text from message_identity where id=$1',[second])).rows[0]?.state==='processed') break;
    await new Promise(r=>setTimeout(r,25));
  }
  const flag=await server.sql('select is_repeat from message_identity where id=$1',[second]);
  assert.equal(flag.rows[0]?.is_repeat,true);
  assert.equal((await server.sql('select 1 from deliveries where identity_id=$1',[first])).rowCount,1);
  assert.equal((await server.sql('select 1 from deliveries where identity_id=$1',[second])).rowCount,0);
  const { RoutingService } = await import('../src/modules/publishing/routingService.js');
  const { PgPublishStore } = await import('../src/modules/publishing/publishRepository.js');
  const { getServiceCategoryConfig } = await import('../src/modules/processing/serviceCategoryConfig.js');
  await new RoutingService({store:new PgPublishStore(),enabled:true,categoryConfig:getServiceCategoryConfig}).routeMessage({userId:h.userId,identityId:second,sourceId:h.sourceId,matchedFilterIds:[]});
  assert.equal((await server.sql('select 1 from deliveries where identity_id=$1',[second])).rowCount,0);
});

it('قفل البصمة يمنع تسليم نسختين عند السباق بين هويتين', async () => {
  assert.equal((await h.api.post(`/api/v1/telegram/publish/routes/${softwareRoute}/deactivate`)).status,200);
  const text='أبغى برمجة موقع لمنظمة السباق التجريبية';
  const ids=[await scenario.emit(h,text),await scenario.emit(h,text)];
  for(let i=0;i<100;i++){
    if((await server.sql("select count(*)::int n from message_identity where id=any($1::uuid[]) and state='processed'",[ids])).rows[0]?.n===2)break;
    await new Promise(r=>setTimeout(r,25));
  }
  // Simulate both processors having observed no prior fingerprint before either commit.
  await server.sql('update message_identity set is_repeat=false where id=any($1::uuid[])',[ids]);
  assert.equal((await h.api.post(`/api/v1/telegram/publish/routes/${softwareRoute}/activate`)).status,200);
  const { RoutingService }=await import('../src/modules/publishing/routingService.js');
  const { PgPublishStore }=await import('../src/modules/publishing/publishRepository.js');
  const { getServiceCategoryConfig }=await import('../src/modules/processing/serviceCategoryConfig.js');
  const routing=new RoutingService({store:new PgPublishStore(),enabled:true,categoryConfig:getServiceCategoryConfig});
  await Promise.all(ids.map(identityId=>routing.routeMessage({userId:h.userId,identityId,sourceId:h.sourceId,matchedFilterIds:[]})));
  const deliveries=await server.sql('select identity_id from deliveries where identity_id=any($1::uuid[])',[ids]);
  assert.equal(deliveries.rowCount,1);
});
