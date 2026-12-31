import {describe,it} from 'node:test';import assert from 'node:assert/strict';
import {OwnerBotService} from '../src/modules/ownerBot/ownerBotService.js';

const owner='7490507720',secret='test_secret_0123456789_0123456789';
function fixture(){
 let now=new Date('2026-01-01T18:30:00Z');const sent:{chatId:string;text:string}[]=[];const reservations=new Map<string,number>();const commands:string[]=[];
 const snapshot:any={databaseBytes:400*1048576,captured:0,rejected:2,repeated:1,exactDuplicates:3,programming:4,student:5,aiCalls:6,aiKeep:2,aiReject:1,aiFailClosed:1,activeSources:3,lastCaptureAt:new Date('2026-01-01T10:00:00Z'),oldestActiveAt:new Date('2025-12-01T00:00:00Z'),accounts:[{id:'a',user_id:'u',phone_last_digits:'79',status:'active',last_error_code:null},{id:'b',user_id:'u',phone_last_digits:'04',status:'active',last_error_code:null}],sources:[{title:'<مصدر>',published:4,spam:1},{title:'سبام',published:1,spam:9}]};
 let phases:Record<string,string>={a:'stopped',b:'connected'};
 const store:any={bot:async()=>({userId:'u',token:'test-token'}),installationTime:async()=>new Date('2025-12-31T00:00:00Z'),snapshot:async()=>snapshot,
  claimNotification:async(k:string,c:number|null)=>{const previous=reservations.get(k);if(previous!==undefined&&(c===null||now.getTime()-previous<c*60000))return false;reservations.set(k,now.getTime());return true;},
  command:async(_u:string,_id:string,t:string)=>{commands.push(t);return t==='/status'?'__STATUS__':'ok';},cleanup:async()=>{}};
 const manager:any={getState:(id:string)=>({phase:phases[id],lastErrorCode:null})};
 const service=new OwnerBotService({store,connections:manager,sender:{sendMessage:async(_t,input)=>{sent.push(input);}},adminChatId:owner,secret,summaryHour:19,silenceHours:6,cooldownMinutes:180,dbWarningMiB:350,now:()=>now});
 return {service,sent,commands,snapshot,reservations,setNow:(s:string)=>{now=new Date(s)},setPhases:(p:Record<string,string>)=>{phases=p}};
}
const update=(chat:string,from:string,text:string,date=1767225600)=>({update_id:1,message:{date,text,chat:{id:Number(chat),type:'private'},from:{id:Number(from)}}});
describe('owner bot security and scheduler',()=>{
 it('يتجاهل أي chat_id أو sender غير المالك، ويتحقق من السر',async()=>{const x=fixture();assert.equal(x.service.webhookSecretValid(secret),true);assert.equal(x.service.webhookSecretValid(secret+'x'),false);await x.service.handleUpdate(update('123',owner,'/status'));await x.service.handleUpdate(update(owner,'123','/mute_source @someone'));assert.equal(x.sent.length,0);assert.equal(x.commands.length,0);await x.service.handleUpdate(update(owner,owner,'/status'));assert.equal(x.sent.length,1);assert.match(x.sent[0]!.text,/حالة الخدمة/);assert.match(x.sent[0]!.text,/&lt;مصدر&gt;/);});
 it('يرسل الأنواع الثلاثة مرة لكل تهدئة ويصدر ملخصاً واحداً يومياً',async()=>{const x=fixture();await x.service.tick();assert.equal(x.sent.length,3);await x.service.tick();assert.equal(x.sent.length,3);x.setNow('2026-01-01T19:00:00Z');await x.service.tick();assert.equal(x.sent.length,4);await x.service.tick();assert.equal(x.sent.length,4);x.setNow('2026-01-01T21:31:00Z');await x.service.tick();assert.equal(x.sent.length,7);x.setNow('2026-01-02T19:01:00Z');await x.service.tick();assert.equal(x.sent.filter(m=>m.text.includes('الملخص اليومي')).length,2);});
 it('لا يطلق إنذار الصمت إذا كانت المصادر بدأت للتو أو وصلت رسالة حديثة',async()=>{const x=fixture();x.snapshot.databaseBytes=1;x.setPhases({a:'connected',b:'connected'});x.snapshot.oldestActiveAt=new Date('2026-01-01T17:00:00Z');await x.service.tick();assert.equal(x.sent.length,0);x.snapshot.oldestActiveAt=new Date('2025-12-01T00:00:00Z');x.snapshot.lastCaptureAt=new Date('2026-01-01T18:00:00Z');await x.service.tick();assert.equal(x.sent.length,0);});
});
