import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { postEnhancements, postKeyboard } from '../src/modules/publishing/postEnhancements.js';
import { DEFAULT_ATTRIBUTION_CONFIG } from '../src/modules/publishing/attribution.js';
const context = {routeMode:null, config:DEFAULT_ATTRIBUTION_CONFIG, source:{title:null,username:'source_test',peerId:'12345',messageId:'42'},sender:{id:null,username:'customer_test',displayName:null,postAuthor:null}};
describe('تزيين المنشور بلا ذكاء اصطناعي', () => {
 it('يتعرف على الأولوية ويحد الهاشتاقات بأربعة', () => {
  const result=postEnhancements('عاجل أحتاج Flutter و Laravel و React و Python وتطبيقات');
  assert.equal(result.priority,true); assert.deepEqual(result.hashtags,['#Flutter','#Laravel','#React','#Python']);
 });
 it('يتعرف على الموقع والطلب الملصق بالواو',()=>assert.deepEqual(postEnhancements('وعاجل مطلوب موقع'),{priority:true,hashtags:['#مواقع']}));
 it('ينشئ زري التواصل والمصدر الصالحين',()=>assert.deepEqual(postKeyboard(context),{inline_keyboard:[[{text:'💬 تواصل مع العميل',url:'https://t.me/customer_test'}],[{text:'🔗 الرسالة الأصلية',url:'https://t.me/source_test/42'}]]}));
 it('يحذف الرابط غير الصالح أو غير المتاح',()=>assert.equal(postKeyboard({...context,source:{...context.source,username:null,peerId:null,messageId:null},sender:{...context.sender,username:'bad/name'}}),null));
 it('يحترم تعطيل الهوية وخصوصية اسم المستخدم',()=>assert.equal(postKeyboard({...context,config:{...context.config,enabled:false}}),null));
});
