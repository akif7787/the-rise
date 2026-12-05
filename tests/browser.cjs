const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const art={id:'audit-cloud-article',headline:'AUDIT CLOUD HEADLINE',author:'Audit Author',topic:'Research',date_label:'Dec 5, 2026',dek:'Audit summary',body:['Audit article body'],sources:[],image_url:'akif-profile.jpg'};
const story={id:'audit-cloud-story',name:'AUDIT CLOUD PERSON',headline:'AUDIT CLOUD STORY',category:'Research',achievement:'Audit achievement',summary:'Audit summary',featured_date:'Dec 5, 2026',body:['Audit story body'],journey:[],sources:[],is_featured:true};
(async()=>{
 const macChrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || (fs.existsSync(macChrome)?macChrome:undefined),headless:true});
 try {
 async function setup({admin=false,failWrites=false,rows={},width=1280}={}){
  const context=await browser.newContext({viewport:{width,height:900}}), requests=[],errors=[];
  await context.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.hostname.endsWith('supabase.co')){
    const table=u.pathname.split('/').pop();requests.push({table,method:req.method(),query:u.search,body:req.postData()});
    if(req.method()!=='GET')return route.fulfill({status:failWrites?403:201,contentType:'application/json',body:failWrites?'{"message":"audit simulated write rejection"}':'[]'});
    await new Promise(r=>setTimeout(r,120));
    const data=table==='team_roles'?(admin?[{id:'11111111-1111-4111-8111-111111111111',name:'Audit Admin',email:'audit@example.invalid',role:'Admin'}]:[]):(rows[table]||[]);
    return route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
   }
   if(u.hostname==='rise.test'){
    if(u.pathname.startsWith('/api/'))return route.fulfill({status:503,contentType:'application/json',body:'{"ok":false}'});
    let f=path.join(root,decodeURIComponent(u.pathname==='/'?'/index.html':u.pathname));
    if(!path.extname(f))f+='.html';
    if(!fs.existsSync(f))return route.fulfill({status:404,body:'missing'});
    const ext=path.extname(f),type={'.html':'text/html','.js':'application/javascript','.css':'text/css','.jpg':'image/jpeg','.png':'image/png','.svg':'image/svg+xml'}[ext]||'text/plain';
    return route.fulfill({contentType:type,body:fs.readFileSync(f)});
   }
   if(u.href.includes('@supabase/supabase-js'))return route.fulfill({contentType:'application/javascript',body:`window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:${admin?' {access_token:"audit-token",user:{id:"audit-user",email:"audit@example.invalid"}}':'null'}}}),signOut:async()=>({})}})}`});
   if(req.resourceType()==='image')return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>'});
   return route.fulfill({contentType:req.resourceType()==='stylesheet'?'text/css':'application/javascript',body:''});
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  async function goto(file){await page.goto('https://rise.test/'+file);await page.waitForFunction(() => window.__RiseReady === true); await page.waitForTimeout(300);}
  return {context,page,requests,errors,goto};
 }

 let smoke=0;
 for(const width of [1280,390]) for(const file of fs.readdirSync(root).filter(f=>f.endsWith('.html'))){
  const t=await setup({width,rows:{news_articles:[art],spotlights:[story]}});await t.goto(file);
  assert.deepEqual(t.errors,[],file+' runtime errors');
  const size=await t.page.evaluate(()=>({viewport:innerWidth,width:document.documentElement.scrollWidth}));
  assert.ok(size.width<=size.viewport+1,file+' overflow at '+width+': '+size.width);smoke++;await t.context.close();
 }
 console.log('PASS:',smoke,'desktop/mobile page smoke and overflow checks');
 for(const [file,selector,text] of [['index.html','#home-select-articles',art.headline],['articles.html','#news-grid',art.headline],['article.html?id='+art.id,'#article-page-root',art.headline],['story.html?id='+story.id,'#story-article-root',story.name],['spotlights.html','#story-grid',story.name]]){
  const t=await setup({rows:{news_articles:[art],spotlights:[story]}});await t.goto(file);assert.ok((await t.page.locator(selector).innerText()).includes(text),file+' must show cloud content on first visit');await t.context.close();
 }
 console.log('PASS: first-visit cloud content on homepage, lists and readers');
 {
  const rows={news_articles:[{...art}],spotlights:[{...story}],authors:[{id:'test-author',name:'Test author',role:'Contributor'}]},t=await setup({rows});await t.goto('article.html?id='+art.id);
  rows.news_articles[0].headline='Edited cloud headline';await t.page.evaluate(()=>RiseSupabase.pullPublicContent());assert.ok((await t.page.locator('#article-page-root').innerText()).includes('Edited cloud headline'));
  rows.news_articles=[];await t.page.evaluate(()=>RiseSupabase.pullPublicContent());assert.ok(!(await t.page.locator('#article-page-root').innerText()).includes('Edited cloud headline'));
  rows.authors=[];await t.page.evaluate(()=>RiseSupabase.pullPublicContent());assert.equal(await t.page.evaluate(()=>!!RiseNewsroom.load().customAuthors['test-author']),false);await t.context.close();
 }
 console.log('PASS: edited/deleted records replace existing content without reload');
 {
  const t=await setup({admin:true,failWrites:true});await t.goto('newsroom-secret.html');await t.page.locator('[data-nr-tab="spotlights"]').first().click();
  await t.page.locator('#nr-spot-name').fill('Rejected');await t.page.locator('#nr-spot-achievement').fill('Audit');await t.page.locator('#nr-spot-body').fill('Audit story body');await t.page.locator('#nr-direct-spotlight-form button[type="submit"]').click();
  await t.page.locator('#nr-save-status').waitFor();assert.match(await t.page.locator('#nr-save-status').innerText(),/not saved/i);assert.equal(await t.page.locator('#nr-spot-name').inputValue(),'Rejected');assert.equal(await t.page.locator('#nr-spot-pub-msg').innerText(),'');assert.equal(await t.page.evaluate(()=>RiseNewsroom.load().publishedStories.length),0);await t.context.close();
 }
 console.log('PASS: failed publication rolls back the cache and preserves the form');
 {
  const t=await setup({admin:true});await t.goto('newsroom-secret.html');await t.page.locator('[data-nr-tab="ads"]').first().click();
  for(const [id,value] of Object.entries({'nr-ac-name':'Test campaign','nr-ac-advertiser':'Test brand','nr-ac-title':'Test title','nr-ac-href':'https://example.invalid'}))await t.page.locator('#'+id).fill(value);
  await t.page.locator('#nr-ac-submit-btn').click();await t.page.waitForFunction(()=>RiseNewsroom.load().adCampaigns.length===1);const id=await t.page.evaluate(()=>RiseNewsroom.load().adCampaigns[0].id);
  assert.match(id,/^[0-9a-f-]{36}$/);await t.page.locator('[data-toggle-camp="'+id+'"]').click();await t.page.waitForFunction(()=>RiseNewsroom.load().adCampaigns[0].status==='paused');
  const ops=t.requests.filter(r=>r.table==='newsroom_apply_changes').map(r=>JSON.parse(r.body).operations);assert.equal(ops[0][0].data.id,id);assert.equal(ops[1][0].id,id);await t.context.close();
 }
 console.log('PASS: campaign create/pause uses the same database UUID');
 {
  const rows={site_settings:[{key:'jobCirculars',value:[{title:'<img src=x onerror="window.__auditXss=true">Audit role',description:'Test'}]}]},t=await setup({rows});await t.goto('careers.html');assert.equal(await t.page.evaluate(()=>!!window.__auditXss),false);assert.equal(await t.page.locator('#circulars .circular-grid img').count(),0);
  rows.site_settings[0].value=[];await t.page.evaluate(()=>RiseSupabase.pullPublicContent());assert.equal(await t.page.locator('#circulars .circular-card').count(),0);await t.context.close();
 }
 console.log('PASS: job content cannot execute scripts and empty lists remove old cards');
 {
  const t=await setup();await t.goto('index.html');const denied=await t.page.evaluate(async()=>{window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{user:{id:'outsider',email:'outsider@example.invalid'},access_token:'test'}}})}})};try{await RiseSupabase.getCurrentSession();return false}catch(_){return true}});assert.equal(denied,true);await t.context.close();
 }
 {
  const t=await setup({failWrites:true});await t.goto('contact.html');await t.page.locator('#ct-name').fill('Audit User');await t.page.locator('#ct-email').fill('audit@example.invalid');await t.page.locator('#ct-message').fill('Audit message');await t.page.locator('#contact-page-form').evaluate(el=>el.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));await t.page.waitForFunction(()=>document.getElementById('ct-status').textContent.includes('not saved'));assert.equal(await t.page.locator('#ct-message').inputValue(),'Audit message');await t.context.close();
 }
 console.log('PASS: nonmember login denied; failed contact retains the message');
 {
  const t=await setup({rows:{authors:[{id:'new-author',name:'New author',role:'Contributor',institution:'Dhaka',links:[]}]}});await t.goto('author.html?id=new-author');assert.deepEqual(t.errors,[]);assert.ok((await t.page.locator('#author-profile-root').innerText()).includes('New author'));await t.context.close();
 }
 {
  const t=await setup({admin:true,rows:{news_articles:[art]}});await t.goto('newsroom-secret.html');await t.page.locator('[data-nr-tab="articles"]').first().click();await t.page.locator('[data-del-pub-art="'+art.id+'"]').click();await t.page.locator('#nr-modal-ok').click();await t.page.waitForFunction(()=>RiseNewsroom.load().deletedArticleIds.includes('audit-cloud-article'));
  let ops=JSON.parse(t.requests.filter(r=>r.table==='newsroom_apply_changes').at(-1).body).operations;assert.ok(ops.some(o=>o.table==='newsroom_settings'));assert.ok(ops.some(o=>o.table==='news_articles'&&o.method==='DELETE'));
  await t.page.locator('[data-nr-tab="recyclebin"]').first().click();await t.page.locator('[data-bin-restore]').first().click();await t.page.waitForFunction(()=>RiseNewsroom.load().publishedArticles.some(a=>a.id==='audit-cloud-article')&&!RiseNewsroom.load().deletedArticleIds.includes('audit-cloud-article'));assert.equal(await t.page.evaluate(()=>RiseNewsroom.load().recycleBin.length),0);await t.context.close();
 }
 console.log('PASS: cloud author without optional history; article delete/restore with private recycle transaction');

 } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1});
