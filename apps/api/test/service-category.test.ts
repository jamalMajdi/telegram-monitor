import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { classifyServiceCategory } from '../src/modules/processing/serviceCategory.js';

describe('التصنيف المحافظ للخدمات', () => {
  const cases: [string, ReturnType<typeof classifyServiceCategory>][] = [
    ['بحث عن برمجة موقع', 'student'],
    ['تقرير عن بايثون', 'student'],
    ['تقرير عن قواعد البيانات', 'student'],
    ['عرض بوربوينت عن الذكاء الاصطناعي', 'student'],
    ['شرح عن تطوير تطبيق', 'student'],
    ['أبغى برمجة موقع', 'programming'],
    ['مطلوب بناء موقع لمتجر', 'programming'],
    ['احتاج برمجة تطبيق', 'programming'],
    ['تطوير نظام للمبيعات', 'programming'],
    ['مطلوب إصلاح كود', 'programming'],
    ['مطلوب تنفيذ سكربت', 'programming'],
    ['مشروع تخرج تطبيق جوال', 'programming'],
    ['مشروع تخرج برمجي', 'programming'],
    ['مشروع تخرج تطوير تطبيق', 'programming'],
    ['واجب برمجة موقع وتطويره', 'programming'],
    ['بحث عن قواعد البيانات وأحتاج تطوير تطبيق', 'programming'],
    ['بحث عن برمجة موقع وتنفيذ تطبيق', 'awaiting_review'],
    ['تقرير عن بايثون مع تطوير سكربت', 'awaiting_review'],
    ['بحث عن البرمجة وتطوير مواقع', 'awaiting_review'],
    ['أنا مبرمج وأبحث عن عمل', 'awaiting_review'],
    ['مطلوب بحث عن المناخ', 'student'],
    ['احتاج حل واجبات', 'student'],
    ['مطلوب تقرير وعرض تقديمي', 'student'],
    ['تلخيص محاضرات', 'student'],
    ['مشروع تخرج نظري', 'student'],
    ['مشروع تخرج أكاديمي', 'student'],
    ['بحث عن البرمجة', 'student'],
    ['مطلوب موقع', 'awaiting_review'],
    ['لا أريد برمجة تطبيق', 'awaiting_review'],
    ['أقدم خدمات تطوير مواقع', 'awaiting_review'],
    ['صباح الخير للجميع', 'unrelated'],
  ];
  for (const [text, expected] of cases) {
    it(`${text}: ${expected}`, () => assert.equal(classifyServiceCategory(text), expected));
  }
  it('يقرأ التعليق أيضاً', () => assert.equal(classifyServiceCategory('', 'مطلوب تصميم تطبيق'), 'programming'));
});
