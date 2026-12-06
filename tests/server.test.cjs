const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const email = require('../api/send-email');
const submit = require('../api/submit');
const files = require('../api/submission-files');
let calls;
beforeEach(() => {
 calls=[]; process.env.RESEND_API_KEY='test-only'; process.env.RESEND_FROM_EMAIL='news@example.invalid'; process.env.SUPABASE_SERVICE_ROLE_KEY='test-service-key';
 global.fetch=async(url,options={})=>{calls.push({url,options});let value=[];
  if(url.includes('consume_public_request'))value=true;
  else if(url.includes('/auth/v1/user'))value={email:'admin@example.invalid'};
  else if(url.includes('team_roles'))value=[{role:'Admin'}];
  else if(url.includes('resend.com'))value={id:'test-message'};
  return new Response(JSON.stringify(value),{status:200,headers:{'content-type':'application/json'}});
 };
});
async function invoke(handler, body, headers={},method='POST'){let result={};const res={setHeader(){},status(status){result.status=status;return this},json(data){result.status ||= 200; result.data=data;return this},end(){return this}};await handler({method,body,headers,socket:{remoteAddress:'test'}},res);return result;}
test('malformed email JSON returns 400 instead of throwing',async()=>assert.equal((await invoke(email,'{bad')).status,400));
test('anonymous broadcast cannot send',async()=>{assert.equal((await invoke(email,{action:'broadcast'})).status,401);assert.equal(calls.length,0)});
test('public welcome action cannot be used as an email relay',async()=>{assert.equal((await invoke(email,{action:'subscribe_welcome',email:'test@example.invalid'})).status,403);assert.equal(calls.length,0)});
test('broadcast sends all 205 recipients in bounded batches',async()=>{const result=await invoke(email,{action:'broadcast',subject:'Test',body:'Test',requestId:'same-request',recipients:Array.from({length:205},(_,i)=>`test${i}@example.invalid`)},{authorization:'Bearer test'});assert.equal(result.data.sent,205);assert.deepEqual(calls.filter(c=>c.url.endsWith('/batch')).map(c=>JSON.parse(c.options.body).length),[100,100,5]);});
test('invalid submission does not write a database row',async()=>{const result=await invoke(submit,{id:crypto.randomUUID(),kind:'article',payload:{}});assert.equal(result.status,400);assert.equal(calls.some(c=>c.url.includes('article_submissions')&&c.options.method==='POST'),false)});
test('confirmed article stores evidence paths, not public proof URLs',async()=>{const png=Buffer.from([137,80,78,71,13,10,26,10]).toString('base64');const result=await invoke(submit,{id:crypto.randomUUID(),kind:'article',payload:{author:'Test',email:'test@example.invalid',topic:'Research',headline:'Test',bodyText:'Test body'},files:[{name:'proof.png',purpose:'proof',data:png}]});assert.equal(result.status,201);const row=JSON.parse(calls.find(c=>c.url.includes('article_submissions?on_conflict')&&c.options.method==='POST').options.body);assert.equal(row.attachments.length,1);assert.equal(row.attachments[0].purpose,'proof');assert.ok(!row.attachments[0].url);});
test('rate limit blocks submission before upload or insert',async()=>{global.fetch=async()=>new Response('false',{status:200});assert.equal((await invoke(submit,{id:crypto.randomUUID(),kind:'newsletter',payload:{email:'test@example.invalid'}})).status,429)});
test('private files require authentication',async()=>assert.equal((await invoke(files,{kind:'article',id:crypto.randomUUID()})).status,401));
test('broadcast and newsletter welcome format bare RESEND_FROM_EMAIL with The Rise BD Newsletter',async()=>{await invoke(email,{action:'broadcast',subject:'Weekly',body:'Hello',recipients:['a@example.invalid']},{authorization:'Bearer test'});const batch=JSON.parse(calls.find(c=>c.url.endsWith('/batch')).options.body);assert.equal(batch[0].from,'The Rise BD Newsletter <news@example.invalid>');await email.notifySubmission('newsletter',{email:'b@example.invalid',topics:['Tech']});const welcome=JSON.parse(calls.find(c=>c.url==='https://api.resend.com/emails').options.body);assert.equal(welcome.from,'The Rise BD Newsletter <news@example.invalid>');});
test('database failure returns failure, never a saved response',async()=>{global.fetch=async()=>new Response('{"message":"unavailable"}',{status:503});const r=await invoke(submit,{id:crypto.randomUUID(),kind:'newsletter',payload:{email:'test@example.invalid'}});assert.equal(r.status,503);assert.equal(r.data.ok,false)});
