const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const email = require('../api/send-email');
const submit = require('../api/submit');
const files = require('../api/submission-files');
const ogArticle = require('../api/og-article');
const ogStory = require('../api/og-story');
const ogImage = require('../api/og-image');
const sharp = require('sharp');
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
async function invokeGet(handler, urlPath, headers = { host: 'www.therisebd.com' }) {
  const result = { headers: {} };
  const res = {
    setHeader(k, v) { result.headers[String(k).toLowerCase()] = v; },
    status(status) { result.status = status; return this; },
    send(body) { result.status ||= 200; result.body = body; return this; },
    end() { result.status ||= 200; return this; }
  };
  await handler({ method: 'GET', url: urlPath, headers }, res);
  return result;
}
test('og-article and og-story inject dynamic Open Graph metadata for crawlers', async () => {
  global.fetch = async (url) => {
    if (String(url).includes('news_articles')) {
      return new Response(JSON.stringify([{
        id: 'ai-policy-2026',
        topic: 'Tech',
        headline: 'Tk36cr Project & "Youth" AI',
        dek: '<p>Full <strong>training</strong> overview for communities.</p>',
        author: 'Editorial Desk',
        image_url: 'akif-profile.jpg',
        body: ['Body']
      }]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const artRes = await invokeGet(ogArticle, '/article.html?id=ai-policy-2026');
  assert.equal(artRes.status, 200);
  assert.match(artRes.body, /<meta property="og:title" content="Tk36cr Project &amp; &quot;Youth&quot; AI">/);
  assert.match(artRes.body, /<meta property="og:description" content="Full training overview for communities\.">/);
  assert.match(artRes.body, /<meta property="og:image" content="https:\/\/www\.therisebd\.com\/api\/og-image\?kind=article&amp;id=ai-policy-2026">/);
  assert.match(artRes.body, /<meta name="twitter:card" content="summary_large_image">/);
  assert.match(artRes.body, /id="article-page-root"/);

  const storyRes = await invokeGet(ogStory, '/story.html?id=nasir');
  assert.equal(storyRes.status, 200);
  assert.match(storyRes.body, /<meta property="og:title" content="Mohammad Nasir Uddin: first-prize recognition for research">/);
  assert.match(storyRes.body, /<meta property="og:image" content="https:\/\/www\.therisebd\.com\/api\/og-image\?kind=story&amp;id=nasir">/);
});
test('og-image renders 1200x630 branded JPEG with bottom Rise bar and blocks SSRF', async () => {
  assert.equal(ogImage.isBlockedHostname('localhost'), true);
  assert.equal(ogImage.isBlockedHostname('127.0.0.1'), true);
  assert.equal(ogImage.isBlockedHostname('169.254.169.254'), true);
  assert.equal(ogImage.isBlockedHostname('10.0.0.5'), true);
  assert.equal(ogImage.isBlockedHostname('172.16.0.1'), true);
  assert.equal(ogImage.isBlockedHostname('images.unsplash.com'), false);

  global.fetch = async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
  const imgRes = await invokeGet(ogImage, '/api/og-image?kind=story&id=nasir');
  assert.equal(imgRes.status, 200);
  assert.equal(imgRes.headers['content-type'], 'image/jpeg');
  assert.ok(Buffer.isBuffer(imgRes.body));
  const meta = await sharp(imgRes.body).metadata();
  assert.equal(meta.width, 1200);
  assert.equal(meta.height, 630);
  assert.equal(meta.format, 'jpeg');

  // Missing/unknown ID safely falls back to og-default.jpg (1200x630)
  const fallbackRes = await invokeGet(ogImage, '/api/og-image?kind=article&id=nonexistent-id');
  assert.equal(fallbackRes.status, 200);
  const fbMeta = await sharp(fallbackRes.body).metadata();
  assert.equal(fbMeta.width, 1200);
  assert.equal(fbMeta.height, 630);
});
