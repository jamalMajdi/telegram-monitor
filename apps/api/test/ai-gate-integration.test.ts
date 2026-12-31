/** Isolated test Postgres and fake Telegram/Bot API; Gemini is mocked, no external calls. */
import { before, after, it } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, type TestServer } from './harness.js';
import { FakeGateway } from './telegram-fakes.js';
import { FakeBotApiClient, fakeBotToken } from './publish-fakes.js';
import { PublishScenario } from './publish-scenario.js';
import type { RoutingService } from '../src/modules/publishing/routingService.js';

let server: TestServer;
let scenario: PublishScenario;
let Routing: typeof import('../src/modules/publishing/routingService.js').RoutingService;
let Store: typeof import('../src/modules/publishing/publishRepository.js').PgPublishStore;
let Gate: typeof import('../src/modules/publishing/aiGate.js').AiGate;
const botApi = new FakeBotApiClient();
before(async () => {
  const gateway = new FakeGateway();
  server = await startTestServer({ telegramGateway: gateway, botApiClient: botApi });
  scenario = new PublishScenario({ server, gateway, botApi, makeToken: fakeBotToken });
  Routing = (await import('../src/modules/publishing/routingService.js')).RoutingService;
  Store = (await import('../src/modules/publishing/publishRepository.js')).PgPublishStore;
  Gate = (await import('../src/modules/publishing/aiGate.js')).AiGate;
});
after(async () => { if (server) await server.close(); });

async function setup(text: string) {
  const h = await scenario.create();
  const id = await scenario.emit(h, text);
  // Routing has no candidates yet. Wait for the existing keyword/processing pipeline.
  for (let i = 0; i < 100; i++) {
    const r = await server.sql('select state::text from message_identity where id=$1', [id]);
    if (r.rows[0]?.state === 'processed') break;
    await new Promise(r => setTimeout(r, 40));
  }
  const state = await server.sql('select state::text from message_identity where id=$1', [id]);
  assert.equal(state.rows[0]?.state, 'processed');
  await scenario.route(h);
  return { h, id };
}
function service(fetcher: typeof fetch, failMode: 'allow', enabled = true): RoutingService {
  return new Routing({ store: new Store(), enabled: true, aiGate: new Gate({ enabled, apiKey: 'test', model: 'gemini-2.5-flash-lite', timeoutMs: 100, failMode, fetch: fetcher }) });
}
const reject: typeof fetch = async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ keep: false, category: 'advertiser', confidence: 0.9, reason: 'إعلان خدمة' }) }] } }] }));
const error: typeof fetch = async () => new Response('', { status: 429 });

it('الرفض يُحفظ بلا تسليم، وتبقى الرسالة الأصلية ويمنع تجاوزه حتى عند تعطيل البوابة', async () => {
  const text = 'مبرمج لخدمة خاصة جديدة';
  const { h, id } = await setup(text);
  const svc = service(reject, 'allow');
  const out = await svc.routeMessage({ userId: h.userId, identityId: id, sourceId: h.sourceId, matchedFilterIds: [] });
  assert.equal(out.publishState, 'rejected_by_ai');
  const row = await server.sql(`select i.publish_state, i.ai_decision, i.ai_provider, i.ai_category, c.message_text, (select count(*)::int from deliveries where identity_id=i.id) as deliveries from message_identity i join message_content c on c.identity_id=i.id where i.id=$1`, [id]);
  assert.equal(row.rows[0]?.ai_decision, 'reject'); assert.equal(row.rows[0]?.ai_provider, 'gemini');
  assert.equal(row.rows[0]?.message_text, text); assert.equal(row.rows[0]?.deliveries, 0);
  await service(reject, 'allow', false).routeMessage({ userId: h.userId, identityId: id, sourceId: h.sourceId, matchedFilterIds: [] });
  const d = await server.sql('select count(*)::int as n from deliveries where identity_id=$1', [id]); assert.equal(d.rows[0]?.n, 0);
  const detail = await h.api.get(`/api/v1/telegram/results/${id}`);
  assert.equal(detail.status, 200); assert.equal((detail.body as any).message.aiDecision, 'reject');
  const list = await h.api.get('/api/v1/telegram/results?publishState=rejected_by_ai');
  assert.ok((list.body as any).results.some((r: any) => r.identityId === id));
  const stats = await h.api.get('/api/v1/telegram/results/ai-stats'); assert.equal((stats.body as any).stats.rejected, 1);
});

it('فشل Gemini في allow يسلك المسار العادي بلا مراجعة بوابة', async () => {
  const { h, id } = await setup('أبغى برمجة موقع لخدمة خاصة جديدة');
  const out = await service(error, 'allow').routeMessage({ userId: h.userId, identityId: id, sourceId: h.sourceId, matchedFilterIds: [] });
  assert.equal(out.publishState, 'routed');
  const d = await server.sql('select status::text, review::text from deliveries where identity_id=$1', [id]);
  assert.equal(d.rows[0]?.status, 'queued'); assert.equal(d.rows[0]?.review, 'not_required');
});

it('فشل Gemini في allow يستخدم المسار المعتاد دون تخطي المراجعة السابقة', async () => {
  const { h, id } = await setup('أبغى برمجة موقع لخدمة خاصة جديدة');
  await server.sql("update message_identity set review_state='needs_review' where id=$1", [id]);
  const out = await service(error, 'allow').routeMessage({ userId: h.userId, identityId: id, sourceId: h.sourceId, matchedFilterIds: [] });
  assert.equal(out.publishState, 'awaiting_review');
  const d = await server.sql('select status::text from deliveries where identity_id=$1', [id]); assert.equal(d.rows[0]?.status, 'awaiting_review');
});

it('تعطيل البوابة يتبع التوجيه الحالي دون أي طلب Gemini', async () => {
  const { h, id } = await setup('مطلوب مبرمج لتنفيذ خدمة جديدة');
  let calls = 0;
  const out = await service(async () => { calls++; throw new Error('unexpected'); }, 'allow', false).routeMessage({ userId: h.userId, identityId: id, sourceId: h.sourceId, matchedFilterIds: [] });
  assert.equal(out.deliveries, 1); assert.equal(calls, 0);
  const row = await server.sql('select ai_decision from message_identity where id=$1', [id]); assert.equal(row.rows[0]?.ai_decision, null);
});

it('لا يرسل الرسالة التي لم تصبح مؤهلة للنشر بسبب عدم وجود مسار', async () => {
  const h = await scenario.create();
  const id = await scenario.emit(h, 'مطلوب مبرمج لمشروع إضافي');
  for (let i = 0; i < 100; i++) {
    const r = await server.sql('select state::text from message_identity where id=$1', [id]);
    if (r.rows[0]?.state === 'processed') break;
    await new Promise(r => setTimeout(r, 40));
  }
  let calls = 0;
  const out = await service(async () => { calls++; return reject('', {}); }, 'allow').routeMessage({ userId: h.userId, identityId: id, sourceId: h.sourceId, matchedFilterIds: [] });
  assert.equal(out.destinations, 0); assert.equal(calls, 0);
});

it('فشل Gemini في allow يسمح بالنشر فقط عندما لا توجد مراجعة لازمة', async () => {
  const { h, id } = await setup('أبغى برمجة موقع لخدمة خاصة جديدة');
  await server.sql("update message_identity set review_state='none' where id=$1", [id]);
  const out = await service(error, 'allow').routeMessage({ userId: h.userId, identityId: id, sourceId: h.sourceId, matchedFilterIds: [] });
  assert.equal(out.publishState, 'routed');
  const d = await server.sql('select status::text, review::text from deliveries where identity_id=$1', [id]);
  assert.equal(d.rows[0]?.status, 'queued'); assert.equal(d.rows[0]?.review, 'not_required');
});

it('يسجل cloudflare في قاعدة البيانات عند فشل Gemini بحد الطلبات', async () => {
  const { h, id } = await setup('مبرمج لخدمة خاصة جديدة');
  const fetcher: typeof fetch = async url => String(url).includes('generativelanguage')
    ? new Response('', { status: 429 })
    : new Response(JSON.stringify({ success: true, result: { response: { keep: false, category: 'chatter', confidence: .9, reason: 'سؤال إداري' } } }));
  const svc = new Routing({ store: new Store(), enabled: true, aiGate: new Gate({ enabled: true, apiKey: 'test', model: 'gemini-3.5-flash-lite', timeoutMs: 100, failMode: 'allow', cloudflareAccountId: 'account', cloudflareApiToken: 'token', cloudflareModel: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', fetch: fetcher }) });
  const out = await svc.routeMessage({ userId: h.userId, identityId: id, sourceId: h.sourceId, matchedFilterIds: [] });
  assert.equal(out.publishState, 'rejected_by_ai');
  const row = await server.sql('select ai_provider, ai_decision from message_identity where id=$1', [id]);
  assert.equal(row.rows[0]?.ai_provider, 'cloudflare'); assert.equal(row.rows[0]?.ai_decision, 'reject');
});

it('فشل Gemini وCloudflare في allow لا يطلب المراجعة', async () => {
  const { h, id } = await setup('أبي شخص فوتوشوب لمشروع محل تجاري');
  await server.sql("update message_identity set review_state='none' where id=$1", [id]);
  const svc = new Routing({ store: new Store(), enabled:true, aiGate:new Gate({enabled:true,apiKey:'test',model:'gemini-3.5-flash-lite',timeoutMs:100,failMode:'allow',cloudflareAccountId:'account',cloudflareApiToken:'token',cloudflareModel:'@cf/meta/llama-3.3-70b-instruct-fp8-fast',fetch:async () => new Response('',{status:429})})});
  const out = await svc.routeMessage({userId:h.userId,identityId:id,sourceId:h.sourceId,matchedFilterIds:[]});
  assert.equal(out.publishState,'routed');
  const d=await server.sql('select status::text,review::text from deliveries where identity_id=$1',[id]);
  assert.equal(d.rows[0]?.status,'queued'); assert.equal(d.rows[0]?.review,'not_required');
  const i=await server.sql('select ai_decision,ai_reason from message_identity where id=$1',[id]);
  assert.equal(i.rows[0]?.ai_decision,'fallback_allow'); assert.equal(i.rows[0]?.ai_reason,'gemini:http_429;cloudflare:http_429');
});

it('بوابة مفعلة بلا مفتاح Gemini تطبق allow عند غياب المزودين', async () => {
  const { h, id } = await setup('أبغى برمجة موقع لخدمة خاصة جديدة');
  const gate = new Gate({ enabled:true, model:'gemini-3.5-flash-lite', timeoutMs:100, failMode:'allow', fetch:async () => {throw new Error('unexpected');} });
  const out=await new Routing({store:new Store(),enabled:true,aiGate:gate}).routeMessage({userId:h.userId,identityId:id,sourceId:h.sourceId,matchedFilterIds:[]});
  assert.equal(out.publishState,'routed');
  const d=await server.sql('select status::text from deliveries where identity_id=$1',[id]);
  assert.equal(d.rows[0]?.status,'queued');
});

it('رفض قواعدي لإعلان يحفظ rules دون استدعاء المزودين', async () => {
  const {h,id}=await setup('مبرمج لخدمة خاصة جديدة'); let calls=0;
  // Exercise the eligible gate independently of the existing keyword/exclusion filter.
  await server.sql('update message_content set message_text=$2,text_length=char_length($2::text) where identity_id=$1',[id,'عذر طبي بتطبيق صحتي متوفر مبرمج']);
  const out=await service(async()=>{calls++;throw new Error('not expected');},'allow').routeMessage({userId:h.userId,identityId:id,sourceId:h.sourceId,matchedFilterIds:[]});
  assert.equal(calls,0);assert.equal(out.publishState,'rejected_by_ai');
  const r=await server.sql('select ai_provider,ai_decision,ai_reason from message_identity where id=$1',[id]);
  assert.equal(r.rows[0]?.ai_provider,'rules');assert.equal(r.rows[0]?.ai_decision,'reject');assert.equal(r.rows[0]?.ai_reason,'rules:block_ad');
});
it('درجة منخفضة ترفض إدارياً دون AI', async () => {
  const {h,id}=await setup('كم نسبة الغياب والحرمان في مبرمج');let calls=0;
  const out=await service(async()=>{calls++;throw new Error('not expected');},'allow').routeMessage({userId:h.userId,identityId:id,sourceId:h.sourceId,matchedFilterIds:[]});
  assert.equal(calls,0);assert.equal(out.publishState,'rejected_by_ai');
  const r=await server.sql('select ai_provider,ai_reason from message_identity where id=$1',[id]);assert.equal(r.rows[0]?.ai_provider,'rules');assert.match(r.rows[0]?.ai_reason,/^rules:low_score:/);
});
it('طلب صريح مرتفع يقبل قواعدياً دون Gemini أو Cloudflare', async () => {
  const {h,id}=await setup('أبي مبرمج يسوي لي مشروع جافا وبوربوينت');let calls=0;
  const out=await service(async()=>{calls++;throw new Error('not expected');},'allow').routeMessage({userId:h.userId,identityId:id,sourceId:h.sourceId,matchedFilterIds:[]});
  assert.equal(calls,0);assert.equal(out.publishState,'routed');
  const r=await server.sql('select ai_provider,ai_decision,ai_reason from message_identity where id=$1',[id]);assert.equal(r.rows[0]?.ai_provider,'rules');assert.equal(r.rows[0]?.ai_decision,'keep');assert.match(r.rows[0]?.ai_reason,/^rules:high_score:/);
});
it('محتوى منتهي الصلاحية لا يسمح بالمرور التلقائي', async () => {
  const {h,id}=await setup('مبرمج لخدمة خاصة جديدة');
  await server.sql("update message_content set retention_expires_at=now()-interval '1 second' where identity_id=$1",[id]);
  const out=await service(error,'allow').routeMessage({userId:h.userId,identityId:id,sourceId:h.sourceId,matchedFilterIds:[]});
  assert.equal(out.publishState,'awaiting_review');
  const i=await server.sql('select ai_decision,ai_reason from message_identity where id=$1',[id]);
  assert.equal(i.rows[0]?.ai_decision,'fallback_allow');assert.equal(i.rows[0]?.ai_reason,'content_unavailable');
});

it('فشل المزود لرسالة بلا نية واضحة لا يسمح بالنشر التلقائي', async () => {
  const {h,id}=await setup('مبرمج لخدمة خاصة جديدة');
  await server.sql("update message_identity set review_state='none' where id=$1", [id]);
  const out=await service(error,'allow').routeMessage({userId:h.userId,identityId:id,sourceId:h.sourceId,matchedFilterIds:[]});
  assert.equal(out.publishState,'awaiting_review');
  assert.equal((await server.sql('select status::text from deliveries where identity_id=$1',[id])).rows[0]?.status,'awaiting_review');
});
