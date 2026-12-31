import './telegram-test-env.js';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AiGate, type GateOptions } from '../src/modules/publishing/aiGate.js';
import { contentHash } from '../src/modules/processing/contentTypes.js';

const fakeKey = 'fake-test-key';
const example = (text: string) => ({ userId: 'u1', hash: contentHash(text, ''), text, caption: '' });
const envelope = (v: unknown) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(v) }] } }] }), { status: 200 });
const make = (fetcher: typeof fetch, mode: 'allow' = 'allow', changes: Partial<GateOptions> = {}) =>
  new AiGate({ enabled: true, apiKey: fakeKey, model: 'gemini-2.5-flash-lite', timeoutMs: 100, failMode: mode, fetch: fetcher, ...changes });

describe('بوابة Gemini بمخرجات محاكاة فقط', () => {
  const cases = [
    ['أحتاج مساعدة في مشروع تخرج', true, 'student_request'],
    ['أسوي واجبات وحلول مشاريع تواصل خاص', false, 'advertiser'],
    ['أبحث عن مبرمج لتطوير تطبيق', true, 'tech_request'],
    ['مبرمج أقدم خدمات تطوير التطبيقات', false, 'advertiser'],
    ['مساء الخير كيف الحال', false, 'chatter'],
  ] as const;
  for (const [text, keep, category] of cases) it(`يتعامل مع استجابة محاكاة: ${category} / ${keep}`, async () => {
    let payload = '';
    const gate = make(async (_url, init) => { payload = String(init?.body); return envelope({ keep, category, confidence: 0.95, reason: 'سبب مختصر' }); });
    const result = await gate.classify(example(text));
    assert.equal(result.decision, keep ? 'keep' : 'reject');
    assert.equal(result.category, category);
    assert.equal(result.provider, 'gemini');
    assert.equal(JSON.parse(payload).contents[0].parts[0].text, JSON.stringify({ text, caption: '' }));
    assert.ok(!payload.includes(fakeKey));
  });
  for (const status of [429, 500, 503]) for (const mode of ['allow'] as const) it(`HTTP ${status} مع ${mode}`, async () => {
    const result = await make(async () => new Response('', { status }), mode).classify(example('text'));
    assert.equal(result.decision, 'fallback_allow');
    assert.equal(result.provider, 'none');
  });
  for (const mode of ['allow'] as const) it(`انتهاء المهلة ${mode}`, async () => {
    const mock: typeof fetch = async (_url, init) => new Promise((_resolve, reject) => {
      const keepAlive = setInterval(() => {}, 1000);
      init?.signal?.addEventListener('abort', () => { clearInterval(keepAlive); reject(new Error('timeout')); });
    });
    assert.equal((await make(mock, mode).classify(example('timeout'))).decision, 'fallback_allow');
  });
  for (const value of ['invalid', { keep: true }, { keep: true, category: 'advertiser', confidence: 1, reason: 'x' }]) it('استجابة ناقصة أو غير صالحة تستخدم سياسة الفشل', async () => {
    const body = typeof value === 'string' ? value : JSON.stringify(value);
    const mock: typeof fetch = async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: body }] } }] }));
    assert.equal((await make(mock, 'allow').classify(example('bad'))).decision, 'fallback_allow');
  });
  it('انقطاع الاتصال لا يكشف الخطأ ويستخدم نمط الفشل', async () => {
    const result = await make(async () => { throw new Error(fakeKey); }).classify(example('offline'));
    assert.equal(result.decision, 'fallback_allow');
    assert.ok(!JSON.stringify(result).includes(fakeKey));
  });
  it('يعد محاولات المزود الفعلية لا إصابات الذاكرة ولا الطلبات المشتركة', async () => {
    const calls:string[]=[];
    const gate=make(async()=>envelope({keep:true,category:'student_request',confidence:.9,reason:'طلب'}),'allow',
      {onProviderCall:async(userId,provider)=>{calls.push(`${userId}:${provider}`);}});
    const item=example('طلب مشروع اختبار العد');await Promise.all([gate.classify(item),gate.classify(item)]);await gate.classify(item);
    assert.deepEqual(calls,['u1:gemini']);
  });
  it('يتشارك الطلبات المتزامنة ويحفظها 24 ساعة ويعزل المستخدمين', async () => {
    let calls = 0;
    const gate = make(async () => { calls++; await new Promise(r => setTimeout(r, 15)); return envelope({ keep: true, category: 'student_request', confidence: .9, reason: 'طلب مساعدة' }); });
    const first = example('احتاج واجب');
    const results = await Promise.all([gate.classify(first), gate.classify(first)]);
    assert.equal(calls, 1); assert.deepEqual(results.map(r => r.provider).sort(), ['cache', 'gemini']);
    assert.equal((await gate.classify(first)).provider, 'cache');
    await gate.classify({ ...first, userId: 'other' }); assert.equal(calls, 2);
  });
  it('تنتهي صلاحية الذاكرة بعد 24 ساعة ولا تُخزّن الأخطاء', async () => {
    const now = Date.now;
    let clock = 1000000;
    let calls = 0;
    Date.now = () => clock;
    try {
      const gate = make(async () => { calls++; return envelope({ keep: true, category: 'tech_request', confidence: .9, reason: 'طلب تقني' }); });
      const item = example('طلب تقني مكرر');
      await gate.classify(item);
      clock += 24 * 60 * 60 * 1000 - 1;
      assert.equal((await gate.classify(item)).provider, 'cache');
      clock += 1;
      assert.equal((await gate.classify(item)).provider, 'gemini');
      assert.equal(calls, 2);
      const failing = make(async () => { calls++; return new Response('', { status: 429 }); });
      await failing.classify(item); await failing.classify(item);
      assert.equal(calls, 4);
    } finally { Date.now = now; }
  });
  it('التعطيل الصريح وحده يعطّل البوابة، وغياب المفتاح لا يتجاوزها', () => {
    const mock: typeof fetch = async () => { throw new Error('must not call'); };
    assert.equal(make(mock, 'allow', { enabled: false }).enabled, false);
    assert.equal(make(mock, 'allow', { apiKey: undefined }).enabled, true);
  });
});

describe('الاحتياطي Cloudflare بمحاكاة فقط', () => {
  const cf = { cloudflareAccountId: 'test-account', cloudflareApiToken: 'test-cf-token', cloudflareModel: '@cf/meta/llama-3.3-70b-instruct-fp8-fast' };
  const value = { keep: false, category: 'chatter', confidence: .96, reason: 'سؤال إداري' };
  const cfResponse = (response: unknown) => new Response(JSON.stringify({ success: true, result: { response } }), { status: 200 });
  it('429 ينتقل إلى Cloudflare ويحفظ المزود ويشارك الطلب ويخزن الناجح', async () => {
    const urls: string[] = []; let cfBody: any;
    const gate = make(async (url, init) => {
      urls.push(String(url));
      if (String(url).includes('generativelanguage')) return new Response('', { status: 429 });
      cfBody = JSON.parse(String(init?.body));
      assert.equal((init?.headers as Record<string,string>).authorization, 'Bearer test-cf-token');
      await new Promise(r => setTimeout(r, 10));
      return cfResponse(value);
    }, 'allow', cf);
    const input = example('متى الحذف والإضافة؟');
    const pair = await Promise.all([gate.classify(input), gate.classify(input)]);
    assert.deepEqual(pair.map(x => x.provider).sort(), ['cache', 'cloudflare']);
    assert.equal(pair[0]?.decision, 'reject');
    assert.equal((await gate.classify(input)).provider, 'cache');
    assert.equal(urls.length, 2); assert.match(urls[1]!, /api\.cloudflare\.com/);
    assert.equal(cfBody.messages[1].content, JSON.stringify({ text: input.text, caption: '' }));
    assert.equal(cfBody.response_format.type, 'json_schema');
    assert.match(cfBody.messages[0].content, /DEFAULT REJECT/);
    assert.match(cfBody.messages[0].content, /attendance bans/);
    assert.match(cfBody.messages[0].content, /متى الحذف والإضافة والتسجيل/);
  });
  it('يفشل المزودان مع allow ويحفظ رمز كل سبب فقط دون أسرار أو نص', async () => {
    const gate = make(async url => String(url).includes('generativelanguage') ? new Response('', { status: 429 }) : new Response('', { status: 503 }), 'allow', cf);
    const result = await gate.classify(example('نص خاص'));
    assert.equal(result.decision, 'fallback_allow'); assert.equal(result.provider, 'none');
    assert.equal(result.reason, 'gemini:http_429;cloudflare:http_5xx');
    assert.ok(!JSON.stringify(result).includes('نص خاص')); assert.ok(!JSON.stringify(result).includes(cf.cloudflareApiToken));
  });
  const admin = ['كم نسبة الغياب والحرمان؟', 'متى الحذف والإضافة؟'];
  for (const text of admin) it(`رفض أسئلة إدارية في استجابة مصنّف وهمي: ${text}`, async () => {
    const gate = make(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      assert.match(body.systemInstruction.parts[0].text, /Reject ALL general student questions and administrative inquiries/);
      return envelope(value);
    }, 'allow', cf);
    const result = await gate.classify(example(text)); assert.equal(result.decision, 'reject'); assert.equal(result.category, 'chatter');
  });
  for (const [label, response, expected] of [
    ['invalid JSON', new Response('{'), 'invalid_json'],
    ['invalid model JSON', envelope('{broken'), 'schema_invalid'],
    ['schema', envelope({ keep: true }), 'schema_invalid'],
    ['4xx', new Response('', { status: 403 }), 'http_4xx'],
  ] as const) it(`يصنف فشل ${label}`, async () => {
    const result = await make(async () => response, 'allow').classify(example('failure'));
    assert.equal(result.reason, `gemini:${expected};cloudflare:not_configured`);
  });
  it('يصنف JSON غير صالح داخل النص', async () => {
    const gate = make(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{invalid' }] } }] })));
    assert.equal((await gate.classify(example('invalid'))).reason, 'gemini:invalid_json;cloudflare:not_configured');
  });
  it('فشل الشبكة والمهلة لا يكشفان الأخطاء', async () => {
    const network = make(async () => { throw new Error('secret text'); }, 'allow', cf);
    assert.equal((await network.classify(example('x'))).reason, 'gemini:network_error;cloudflare:network_error');
    const timeout: typeof fetch = async (_url, init) => new Promise((_r, reject) => {
      const keepAlive = setInterval(() => {}, 1000);
      init?.signal?.addEventListener('abort', () => { clearInterval(keepAlive); reject(new Error('secret text')); });
    });
    assert.equal((await make(timeout, 'allow', cf).classify(example('x'))).reason, 'gemini:timeout;cloudflare:timeout');
  });
  it('يتعامل مع JSON نصي من Cloudflare ويرفض قيمة تخالف المخطط', async () => {
    let result = await make(async url => String(url).includes('generativelanguage') ? new Response('', { status: 500 }) : cfResponse(JSON.stringify(value)), 'allow', cf).classify(example('a'));
    assert.equal(result.provider, 'cloudflare'); assert.equal(result.decision, 'reject');
    result = await make(async url => String(url).includes('generativelanguage') ? new Response('', { status: 500 }) : cfResponse({ ...value, keep: true }), 'allow', cf).classify(example('b'));
    assert.equal(result.reason, 'gemini:http_5xx;cloudflare:schema_invalid'); assert.equal(result.decision, 'fallback_allow');
  });
});

describe('تعليمات الرفض الافتراضي للمزودين', () => {
  it('يرسل للمزودين التعليمات نفسها والأمثلة الإيجابية والسلبية', async () => {
    let geminiInstruction = ''; let cloudflareInstruction = '';
    const cf = { cloudflareAccountId: 'test-account', cloudflareApiToken: 'token', cloudflareModel: '@cf/meta/llama-3.3-70b-instruct-fp8-fast' };
    const gate = make(async (url, init) => {
      const b = JSON.parse(String(init?.body));
      if (String(url).includes('generativelanguage')) { geminiInstruction = b.systemInstruction.parts[0].text; return new Response('', { status: 429 }); }
      cloudflareInstruction = b.messages[0].content;
      return new Response(JSON.stringify({ success: true, result: { response: { keep: false, category: 'chatter', confidence: 1, reason: 'رد عام' } } }));
    }, 'allow', cf);
    assert.equal((await gate.classify(example('اي برسوم'))).decision, 'reject');
    assert.equal(geminiInstruction, cloudflareInstruction);
    for (const sample of ['DEFAULT REJECT','أبي أحد يحل لي واجب', 'مدرس خصوصي', 'كم نسبة الغياب والحرمان', 'الحذف والإضافة والتسجيل', 'درجات الفاينل والميد', 'ارسلي ايميل للدكتور', 'اي برسوم', 'التواريخ بالمثبتة', 'عذر طبي بتطبيق صحتي', 'لتغيير التخصص', 'مهمه لتغيير التخصص']) assert.ok(geminiInstruction.includes(sample), `missing instruction: ${sample}`);
  });
  for (const [text, category] of [['متى التسجيل؟','chatter'],['ارسلي ايميل للدكتور','chatter'],['عذر طبي بتطبيق صحتي','advertiser'],['لتغيير التخصص','other']] as const) it(`يمرر قرار رفض محاكى: ${category}`, async () => {
    const gate = make(async () => envelope({ keep:false,category,confidence:.95,reason:'لا يوجد طلب خدمة مباشر' }), 'allow');
    assert.equal((await gate.classify(example(text))).decision, 'reject');
  });
});


it('غياب مفتاح Gemini لا يتجاوز البوابة: allow أو Cloudflare عند توفره', async () => {
  let calls = 0;
  const missing = make(async () => { calls++; throw new Error('not expected'); }, 'allow', { apiKey: undefined });
  const review = await missing.classify(example('طلب خدمة مباشر'));
  assert.equal(review.decision, 'fallback_allow'); assert.equal(review.reason, 'gemini:not_configured;cloudflare:not_configured'); assert.equal(calls,0);
  const cf = make(async url => { calls++; assert.match(String(url),/api\.cloudflare\.com/); return new Response(JSON.stringify({success:true,result:{response:{keep:true,category:'tech_request',confidence:.9,reason:'طلب خدمة'}}})); },'allow',{apiKey:undefined,cloudflareAccountId:'test',cloudflareApiToken:'fake',cloudflareModel:'@cf/meta/llama-3.3-70b-instruct-fp8-fast'});
  assert.equal((await cf.classify(example('أحتاج مبرمج'))).provider,'cloudflare'); assert.equal(calls,1);
});


it('السقف الإجمالي يشمل المزودين حتى مع قارئ أو fetch لا يستجيب للإلغاء', async () => {
  const providers: string[] = [];
  const gate = make(async (url) => {
    providers.push(String(url).includes('generativelanguage') ? 'gemini' : 'cloudflare');
    if (providers.length === 1) { await new Promise(r => setTimeout(r, 50)); return new Response('', {status: 429}); }
    return new Promise<Response>(() => {}); // deliberately ignores AbortSignal
  }, 'allow', { timeoutMs: 1000, totalTimeoutMs: 150, cloudflareAccountId: 'test', cloudflareApiToken: 'test', cloudflareModel: 'test' });
  const started = performance.now();
  const result = await gate.classify(example('أحتاج برمجة موقع خاص'));
  const elapsed = performance.now() - started;
  assert.deepEqual(providers, ['gemini', 'cloudflare']);
  assert.equal(result.decision, 'fallback_allow');
  assert.equal(result.reason, 'total_timeout');
  assert.ok(elapsed >= 100 && elapsed < 700, `elapsed ${elapsed}ms`);
});
