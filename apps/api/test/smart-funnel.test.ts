import './telegram-test-env.js';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateSmartFunnel as evaluate, normalizeArabic } from '../src/modules/publishing/smartFunnel.js';
const classify=(text:string,caption='')=>evaluate({text,caption});
describe('قمع القواعد قبل الذكاء الاصطناعي', () => {
  it('يطبع الألف والياء والتاء والتشكيل ويزيل الروابط والرموز', () => {
    assert.equal(normalizeArabic('إِضَافَة عَلَى http://example.test/a 👇🏻'), 'اضافه علي');
  });
  for (const text of ['عذر طبي بتطبيق صحتي واتساب +966 55 000 0000','نقدم خدمات دراسية للطلاب','للتواصل واتساب لجميع الخدمات','نقدم حلول واجبات واتساب 0550000000','نقدم حلول واجبات واتساب ٠٥٥٠٠٠٠٠٠٠']) it('يحظر عرض خدمة أو إعلانًا صريحًا', () => {
    const out=classify(text); assert.equal(out.route,'reject'); if(out.route!=='ai') assert.equal(out.category,'advertiser');
  });
  for (const text of ['لتغيير التخصص','طلب https://example.test 👇','كلمتين 0550000000']) it('يحظر أقل من ثلاث كلمات فعلية', () => {
    const out=classify(text); assert.equal(out.route,'reject'); if(out.route!=='ai') assert.equal(out.reason,'rules:block_short');
  });
  it('يرفض عبارة غامضة من ثلاث كلمات', () => assert.equal(classify('مهمه لتغيير التخصص 👇🏻').route,'reject'));
  for (const text of ['كم نسبة الغياب والحرمان ومتى التسجيل','كيف أعرف حالة البانر والتسجيل','متى يفتح التسجيل في الجامعة','ارسلي ايميل للدكتور عن الغياب','رئيس القسم قال قيد التنفيذ']) it('يرفض إدارياً بدرجة منخفضة', () => {
    const out=classify(text); assert.equal(out.route,'reject'); if(out.route!=='ai') assert.match(out.reason,/^rules:low_score:/);
  });
  for (const text of ['أبي أحد يسوي لي مشروع جافا وبوربوينت','أبحث عن مبرمج لتطوير تطبيق','أحتاج شخص يحل لي واجب وكويز']) it('يقبل الطلب الصريح عالي الدرجة دون نموذج', () => {
    const out=classify(text); assert.equal(out.route,'keep'); if(out.route!=='ai') assert.match(out.reason,/^rules:high_score:/);
  });
  for (const text of ['مطلوب خدمة خاصة جديدة','أبي أعرف تفاصيل مشروع جافا','محتاج مساعدة في مشروع مهم']) it('يحوّل الغموض إلى المنطقة الرمادية', () => assert.equal(classify(text).route,'ai'));
  it('رقم هاتف مع طلب شخصي بلا عرض لا يثبت الإعلان ولا يُقبل آلياً', () => {
    assert.equal(classify('أبي مبرمج يسوي مشروع تواصل معي على رقم 0550000000').route,'ai');
  });
  it('لا يجعل النفي أو الخدمة المصحوبة باستفسار إداري قبولاً تلقائياً', () => {
    assert.notEqual(classify('ما ابي أحد يسوي لي مشروع جافا').route,'keep');
    assert.notEqual(classify('أبي أحد يسوي مشروع جافا عند تغيير التخصص').route,'keep');
  });
  it('العتبات قابلة للضبط ورفض حدود معكوسة', () => {
    assert.throws(()=>evaluate({text:'مطلوب خدمة جديدة',caption:''},{low:5,high:5}));
    assert.equal(evaluate({text:'مطلوب خدمة جديدة',caption:''},{low:3,high:8}).route,'reject');
  });
});

describe('تمييز العذر الطبي الإعلاني', () => {
  it('لا يحظر استفسار الطالب لمجرد ذكر عذر طبي', () => {
    const out = classify('قدمت عذر طبي وقبلته الجامعة لكن درجتي لم تتغير');
    assert.notEqual(out.reason, 'rules:block_ad');
  });
  it('يرى للمشروع ضمن المجموعات', () => { const out = classify('أحتاج مساعدة للمشروع الجديد'); assert.ok(out.score > 3); });
  it('يحظر عرض إصدار العذر الطبي', () => assert.equal(classify('عذر طبي معتمد متوفر فوري').reason, 'rules:block_ad'));
  it('يحظر عرض السكليف', () => assert.equal(classify('سكليف معتمد إصدار فوري').reason, 'rules:block_ad'));
});
