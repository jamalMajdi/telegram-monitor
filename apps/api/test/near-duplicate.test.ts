import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { nearDuplicateSignature, jaccardSimilarity } from '../src/modules/processing/nearDuplicate.js';
const a='مطلوب مبرمج لبناء موقع خدمات متجر الكتروني يتضمن تسجيل مستخدمين ادارة منتجات دفع فواتير تقارير شحن وتتبع طلبات تسليم سريع امن';
const b='مطلوب مبرمج لبناء موقع خدمات متجر الكتروني يتضمن تسجيل مستخدمين ادارة منتجات دفع فواتير تقارير شحن وتتبع طلبات تسليم مضمون مرن';
describe('بصمة شبه التكرار',()=>{
 it('تلتقط تغيير كلمتين وإيموجي في رسالة كافية الطول',()=>{
   const x=nearDuplicateSignature(a),y=nearDuplicateSignature(`${b} 🔥 https://example.test @someone 123`);
   assert.ok(x && y);assert.ok(jaccardSimilarity(x,y)>=.8);
 });
 it('لا تخلط طلبين مختلفين',()=>{
   const x=nearDuplicateSignature(a),y=nearDuplicateSignature('احتاج مدرس خصوصي يشرح مسائل رياضيات لمادة الاحصاء لطلاب الجامعة مع تدريب أسبوعي وحل واجبات ومراجعة دروس');
   assert.ok(x && y);assert.ok(jaccardSimilarity(x,y)<.8);
 });
 it('لا تحجب الرسائل القصيرة',()=>assert.equal(nearDuplicateSignature('مطلوب مبرمج لموقع اليوم'),null));
});
