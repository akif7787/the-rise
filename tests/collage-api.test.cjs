'use strict';
const {test,beforeEach,after}=require('node:test');
const assert=require('node:assert/strict');
const handler=require('../api/collage-image');
const originalFetch=global.fetch;
const originalEnv={GEMINI_API_KEY:process.env.GEMINI_API_KEY,GEMINI_IMAGE_MODEL:process.env.GEMINI_IMAGE_MODEL,SUPABASE_SERVICE_ROLE_KEY:process.env.SUPABASE_SERVICE_ROLE_KEY};
let calls,role,limited,upstream;
const image=Buffer.from([137,80,78,71,13,10,26,10]).toString('base64');
const payload=()=>({prompt:'A newspaper collage with an empty headline area',style:'vintage',aspect:'16:9',background:'#123456',accent:'#fedcba',images:[{mimeType:'image/png',data:image}]});
beforeEach(()=>{
 process.env.GEMINI_API_KEY='test-secret-not-for-browser';process.env.GEMINI_IMAGE_MODEL='gemini-nano-banana-2.1';process.env.SUPABASE_SERVICE_ROLE_KEY='test-service-key';
 calls=[];role='Admin';limited=false;upstream={status:200,body:{steps:[{type:'model_output',content:[{type:'image',mime_type:'image/png',data:image}]}]}};
 global.fetch=async(url,options={})=>{calls.push({url,options});let body;
 if(url.includes('/auth/v1/user'))body={email:'editor@example.invalid'};
 else if(url.includes('team_roles'))body=[{role}];
 else if(url.includes('consume_public_request'))body=!limited;
 else return new Response(JSON.stringify(upstream.body),{status:upstream.status});
 return new Response(JSON.stringify(body),{status:200});
 };
});
after(()=>{global.fetch=originalFetch;for(const[k,v]of Object.entries(originalEnv)){if(v===undefined)delete process.env[k];else process.env[k]=v;}});
async function invoke(body=payload(),authorization='Bearer test-session',method='POST'){
 const result={};const res={setHeader(){},status(n){result.status=n;return this},json(data){result.data=data;return this}};
 await handler({method,body,headers:{authorization},socket:{remoteAddress:'test-ip'}},res);return result;
}
const googleCalls=()=>calls.filter(c=>c.url.includes('generativelanguage'));
test('anonymous requests cannot spend API credits',async()=>{assert.equal((await invoke(payload(),'')).status,401);assert.equal(calls.length,0)});
test('unknown role cannot access AI',async()=>{role='Viewer';assert.equal((await invoke()).status,403);assert.equal(googleCalls().length,0)});
test('configuration check reveals no keys and makes no Google call',async()=>{const r=await invoke(null,'Bearer test','GET');assert.deepEqual(r.data,{ok:true,configured:true});assert.ok(!JSON.stringify(r).includes(process.env.GEMINI_API_KEY));assert.equal(googleCalls().length,0)});
test('missing key fails with an actionable message',async()=>{delete process.env.GEMINI_API_KEY;assert.equal((await invoke()).status,503);assert.equal(googleCalls().length,0)});
test('invalid JSON, too many references and disguised image bytes are rejected',async()=>{
 assert.equal((await invoke('{bad')).status,400);
 assert.equal((await invoke({...payload(),images:Array(5).fill(payload().images[0])})).status,400);
 assert.equal((await invoke({...payload(),images:[{mimeType:'image/png',data:Buffer.from('<script>x</script>').toString('base64')}]})).status,400);
 assert.equal(googleCalls().length,0);
});
test('payload cap, style allowlist and prompt limit reject before billing',async()=>{
 assert.equal((await invoke({...payload(),junk:'x'.repeat(3500000)})).status,413);
 assert.equal((await invoke({...payload(),style:'__proto__'})).status,400);
 assert.equal((await invoke({...payload(),prompt:'x'.repeat(4001)})).status,400);
 assert.equal(googleCalls().length,0);
});
test('persistent rate limit blocks before Google generation',async()=>{limited=true;assert.equal((await invoke()).status,429);assert.equal(googleCalls().length,0)});
test('Editor generation sends references and uses server key; returns final image only',async()=>{
 role='Editor';const r=await invoke();assert.equal(r.status,200);assert.deepEqual(r.data.image,{mimeType:'image/png',data:image});
 const call=googleCalls()[0],data=JSON.parse(call.options.body);assert.equal(call.options.headers['x-goog-api-key'],process.env.GEMINI_API_KEY);assert.equal(data.store,false);assert.equal(data.input[1].data,image);assert.equal(data.response_format.aspect_ratio,'16:9');assert.ok(!JSON.stringify(r).includes(process.env.GEMINI_API_KEY));
});
test('provider rejection never leaks raw provider errors or keys',async()=>{upstream={status:403,body:{error:{message:'test-secret-not-for-browser'}}};const r=await invoke();assert.equal(r.status,502);assert.ok(!JSON.stringify(r).includes('test-secret-not-for-browser'))});
test('thought image is not mistaken for final output',async()=>{upstream.body={steps:[{type:'thought',summary:[{type:'image',mime_type:'image/png',data:image}]}]};assert.equal((await invoke()).status,422)});
test('Google rate limit is actionable',async()=>{upstream.status=429;assert.equal((await invoke()).status,429)});
test('timeouts return failure without modifying a design',async()=>{const fetch=global.fetch;global.fetch=async(url,opt)=>{if(url.includes('generativelanguage'))throw new Error('timeout');return fetch(url,opt)};assert.equal((await invoke()).status,503)});
