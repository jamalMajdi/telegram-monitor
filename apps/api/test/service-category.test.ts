import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { classifyServiceCategory, hasNegatedServiceRequest } from '../src/modules/processing/serviceCategory.js';

describe('التصنيف المحافظ للخدمات', () => {
  const cases: [string, ReturnType<typeof classifyServiceCategory>][] = [
    ['بحث عن برمجة موقع', 'unrelated'],
    ['تقرير عن بايثون', 'unrelated'],
    ['تقرير عن قواعد البيانات', 'unrelated'],
    ['عرض بوربوينت عن الذكاء الاصطناعي', 'unrelated'],
    ['شرح عن تطوير تطبيق', 'unrelated'],
    ['أبغى برمجة موقع', 'programming'],
    ['مطلوب بناء موقع لمتجر', 'programming'],
    ['احتاج برمجة تطبيق', 'programming'],
    ['تطوير نظام للمبيعات', 'unrelated'],
    ['مطلوب إصلاح كود', 'programming'],
    ['مطلوب تنفيذ سكربت', 'programming'],
    ['مشروع تخرج تطبيق جوال', 'unrelated'],
    ['مشروع تخرج برمجي', 'unrelated'],
    ['مشروع تخرج تطوير تطبيق', 'unrelated'],
    ['واجب برمجة موقع وتطويره', 'unrelated'],
    ['بحث عن قواعد البيانات وأحتاج تطوير تطبيق', 'programming'],
    ['بحث عن برمجة موقع وتنفيذ تطبيق', 'unrelated'],
    ['تقرير عن بايثون مع تطوير سكربت', 'unrelated'],
    ['بحث عن البرمجة وتطوير مواقع', 'unrelated'],
    ['أنا مبرمج وأبحث عن عمل', 'unrelated'],
    ['مطلوب بحث عن المناخ', 'student'],
    ['احتاج حل واجبات', 'student'],
    ['مطلوب تقرير وعرض تقديمي', 'student'],
    ['تلخيص محاضرات', 'unrelated'],
    ['مشروع تخرج نظري', 'unrelated'],
    ['مشروع تخرج أكاديمي', 'unrelated'],
    ['بحث عن البرمجة', 'unrelated'],
    ['مطلوب موقع', 'awaiting_review'],
    ['لا أريد برمجة تطبيق', 'awaiting_review'],
    ['أقدم خدمات تطوير مواقع', 'unrelated'],
    ['صباح الخير للجميع', 'unrelated'],
    ['أحتاج من ينفذ لي بحث عن برمجة موقع', 'student'],
    ['مطلوب مبرمج لبناء موقع لمتجر', 'programming'],
    ['أحتاج مبرمج لتطوير تطبيق اشتراكات', 'programming'],
    ['أحتاج شخص يحل لي واجب برمجة موقع وتطويره', 'programming'],
    ['مرحبا معكم المدرب مدرب بمجال BackendDevelopment باستخدام Laravel ومدرب قواعد بيانات بنزل محتوى برمجي تعليمي وأنا جاهز أساعدكم', 'unrelated'],
    ['دورة مجانية تعلم MySQL وفي هذا الدرس شرح مشروع التقرير', 'unrelated'],
    ['مشروع تخرجنا معمل افتراضي شوفوا الفيديو وشاركونا رأيكم', 'unrelated'],
    ['LIVE STOCK 0-SECOND AUTO-DELIVERY BOT ChatGPT Plus Gemini Pro script create buy instant bot', 'unrelated'],
  ];
  for (const [text, expected] of cases) {
    it(`${text}: ${expected}`, () => assert.equal(classifyServiceCategory(text), expected));
  }
  it('يقرأ التعليق أيضاً', () => assert.equal(classifyServiceCategory('', 'مطلوب تصميم تطبيق'), 'programming'));
});

describe('صيغ الطلب واللواصق الإضافية', () => {
  for (const text of ['أحتاج تطوير لتطبيق متجر', 'مطلوب تطوير بالتطبيق الحالي', 'أحتاج تطوير وموقع آخر']) {
    it(`يرى الطلب التقني: ${text}`, () => assert.equal(classifyServiceCategory(text), 'programming'));
  }
  for (const text of ['ياليت أحد يشرح لي مادة المحاسبة', 'أحتاج مراجعة محاسبة وحلها']) {
    it(`يرى الطلب الدراسي: ${text}`, () => assert.equal(classifyServiceCategory(text), 'student'));
  }
  it('يرى طلب التصميم', () => {
    assert.equal(classifyServiceCategory('أحتاج شخص متمكن من فوتوشوب'), 'programming');
    assert.equal(classifyServiceCategory('مطلوب تصميم شعار للمتجر'), 'programming');
  });
  it('يتعرف على مشروع ملتصق باللام دون القطع بفئته', () => assert.equal(classifyServiceCategory('أحتاج مساعدة للمشروع'), 'awaiting_review'));
  for (const text of ['ياليت أحد يشرح التسجيل', 'أحتاج تجميعات للمادة', 'أحتاج امتحانات سابقة للمادة']) {
    it(`يستبعد الإداري ومواد المذاكرة: ${text}`, () => assert.equal(classifyServiceCategory(text), 'unrelated'));
  }
  it('لا يطابق جزء كلمة', () => assert.equal(classifyServiceCategory('مطلوب موقعية الاختبار البديل'), 'unrelated'));
});

it('يرفض نفي الطلب حتى لو تلاه وصف خدمة', () => assert.equal(hasNegatedServiceRequest('ما أبي أحد يسوي لي مشروع جافا'), true));
