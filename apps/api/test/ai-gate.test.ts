import './telegram-test-env.js';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AiGate, type GateOptions } from '../src/modules/publishing/aiGate.js';
import { contentHash } from '../src/modules/processing/contentTypes.js';

const fakeKey = 'fake-test-key';
const example = (text: string) => ({ userId: 'u1', hash: contentHash(text, ''), text, caption: '' });
const envelope = (v: unknown) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(v) }] } }] }), { status: 200 });
const make = (fetcher: typeof fetch, mode: 'allow' | 'review' = 'allow', changes: Partial<GateOptions> = {}) =>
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
  for (const status of [429, 500, 503]) for (const mode of ['allow', 'review'] as const) it(`HTTP ${status} مع ${mode}`, async () => {
    const result = await make(async () => new Response('', { status }), mode).classify(example('text'));
    assert.equal(result.decision, mode === 'allow' ? 'fallback_allow' : 'fallback_review');
    assert.equal(result.provider, 'none');
  });
  for (const mode of ['allow', 'review'] as const) it(`انتهاء المهلة ${mode}`, async () => {
    const mock: typeof fetch = async (_url, init) => new Promise((_resolve, reject) => {
      const keepAlive = setInterval(() => {}, 1000);
      init?.signal?.addEventListener('abort', () => { clearInterval(keepAlive); reject(new Error('timeout')); });
    });
    assert.equal((await make(mock, mode).classify(example('timeout'))).decision, mode === 'allow' ? 'fallback_allow' : 'fallback_review');
  });
  for (const value of ['invalid', { keep: true }, { keep: true, category: 'advertiser', confidence: 1, reason: 'x' }]) it('استجابة ناقصة أو غير صالحة تستخدم سياسة الفشل', async () => {
    const body = typeof value === 'string' ? value : JSON.stringify(value);
    const mock: typeof fetch = async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: body }] } }] }));
    assert.equal((await make(mock, 'review').classify(example('bad'))).decision, 'fallback_review');
  });
  it('انقطاع الاتصال لا يكشف الخطأ ويستخدم نمط الفشل', async () => {
    const result = await make(async () => { throw new Error(fakeKey); }).classify(example('offline'));
    assert.equal(result.decision, 'fallback_allow');
    assert.ok(!JSON.stringify(result).includes(fakeKey));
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
  it('تتعطل عند غياب المفتاح أو المفتاح المنطقي دون أي طلب', () => {
    const mock: typeof fetch = async () => { throw new Error('must not call'); };
    assert.equal(make(mock, 'allow', { enabled: false }).enabled, false);
    assert.equal(make(mock, 'allow', { apiKey: undefined }).enabled, false);
  });
});
