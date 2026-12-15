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
    if(req.method()!=='GET'){
     if(!failWrites && table==='newsroom_apply_changes'){
      for(const op of JSON.parse(req.postData()).operations){
       const list=rows[op.table] ||= [],key=op.conflict==='key'?'key':'id',id=op.method==='POST'?op.data[key]:op.id,index=list.findIndex(x=>x[key]===id);
       if(op.method==='DELETE'){if(index>=0)list.splice(index,1);}
       else if(index>=0)Object.assign(list[index],op.data);
       else if(op.method==='POST')list.unshift({...op.data});
      }
      rows.site_content_version=[{revision:(rows.site_content_version?.[0]?.revision||0)+1}];
     }
     return route.fulfill({status:failWrites?403:201,contentType:'application/json',body:failWrites?'{"message":"audit simulated write rejection"}':'[]'});
    }
    await new Promise(r=>setTimeout(r,120));
    let data=table==='site_content_version'?(rows[table]||[{revision:0}]):table==='team_roles'?(admin?[{id:'11111111-1111-4111-8111-111111111111',name:'Audit Admin',email:'audit@example.invalid',role:'Admin'}]:[]):(rows[table]||[]);
    if(u.searchParams.get('status')==='eq.active')data=data.filter(x=>x.status==='active');
    return route.fulfill({contentType:'application/json',body:JSON.stringify(data.slice(Number(u.searchParams.get('offset')||0),Number(u.searchParams.get('offset')||0)+Math.min(Number(u.searchParams.get('limit')||1000),137)))});
   }
   if(u.hostname==='rise.test'){
    if(u.pathname.startsWith('/api/'))return route.fulfill({status:503,contentType:'application/json',body:'{"ok":false}'});
    let f=path.join(root,decodeURIComponent(u.pathname==='/'?'/index.html':u.pathname));
    if(!path.extname(f))f+='.html';
    if(!fs.existsSync(f))return route.fulfill({status:404,body:'missing'});
    const ext=path.extname(f),type={'.html':'text/html','.js':'application/javascript','.css':'text/css','.jpg':'image/jpeg','.png':'image/png','.svg':'image/svg+xml'}[ext]||'text/plain';
    return route.fulfill({contentType:type,body:fs.readFileSync(f)});
   }
   if(u.href.includes('@supabase/supabase-js'))return route.fulfill({contentType:'application/javascript',body:`window.supabase={createClient:()=>({channel:()=>({on:function(_,filter,callback){window.__realtimeRefresh=callback;window.__realtimeTable=filter.table;return this},subscribe:function(){return this}}),auth:{getSession:async()=>({data:{session:${admin?' {access_token:"audit-token",user:{id:"audit-user",email:"audit@example.invalid"}}':'null'}}}),signOut:async()=>({})}})}`});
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
 for(const [file,selector,text] of [['index.html','#home-news-dispatch',art.headline],['articles.html','#news-grid',art.headline],['article.html?id='+art.id,'#article-page-root',art.headline],['story.html?id='+story.id,'#story-article-root',story.name],['spotlights.html','#story-grid',story.name]]){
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
  const t=await setup();await t.goto('index.html');const denied=await t.page.evaluate(async()=>{RiseSupabase.getClient().auth.getSession=async()=>({data:{session:{user:{id:'outsider',email:'outsider@example.invalid'},access_token:'test'}}});try{await RiseSupabase.getCurrentSession();return false}catch(_){return true}});assert.equal(denied,true);await t.context.close();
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

 {
  const rich={...art,dek:'',body:['<div><p><font size="5">J</font>ournalism &amp; public research.</p><p>Second paragraph.</p><figure><img src="akif-profile.jpg" alt="Inline evidence"></figure><p>Third paragraph.</p><p>Fourth paragraph.</p><p>Fifth paragraph.</p><p>Sixth paragraph.</p></div>']};
  const rows={news_articles:[rich,{...art,id:'other',headline:'Other story'}]},t=await setup({width:390,rows});await t.goto('index.html');
  const summary=await t.page.locator('.np-lead-copy p').innerText();assert.match(summary,/Journalism & public research/);assert.ok(!summary.includes('<'));
  assert.equal(await t.page.evaluate(()=>RisePlainText('<p>Hello</p><script>bad()</script><p>World</p>')), 'Hello World');
  for(const width of [320,390,580]){await t.page.setViewportSize({width,height:900});const paper=await t.page.locator('.hero-newspaper').boundingBox();assert.ok(paper.height<430, 'compact mobile paper');assert.notEqual(await t.page.locator('.hero-newspaper').evaluate(el=>getComputedStyle(el).transform),'none');assert.ok(await t.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));}
  await t.page.setViewportSize({width:390,height:900});await t.page.locator('.hero-visual').screenshot({path:'/tmp/rise-fixed-mobile.png'});
  await t.goto('article.html?id='+art.id);
  assert.equal(await t.page.locator('.story-page-body>p:not(.dialog-note)').count(),6);assert.equal(await t.page.locator('.story-page-body figure img').count(),1);
  assert.match(await t.page.locator('.story-page-body>p').first().innerText(),/^Journalism/);
  assert.equal(await t.page.locator('[data-ad-placement]').count(),3);assert.equal(await t.page.locator('[data-ad-placement]:visible').count(),0);
  rows.ad_campaigns=[{id:'first-ad',name:'First ad',title:'Research tools',advertiser:'Partner',targets:['article_inline_1'],status:'active',media_type:'image',media_url:'akif-profile.jpg',href:'https://example.invalid',banner_size:'300x250'}, {id:'second-ad',name:'Second ad',title:'Books',targets:['article_inline_2'],status:'active',href:'https://example.invalid'}];
  await t.page.evaluate(()=>RiseSupabase.pullPublicContent());
  assert.equal(await t.page.locator('[data-ad-placement]:visible').count(),2);
  assert.equal(await t.page.locator('[data-ad-placement="article_inline_1"]').getAttribute('data-cloud-ad'),'first-ad');
  assert.equal(await t.page.locator('[data-ad-placement="article_inline_2"]').getAttribute('data-cloud-ad'),'second-ad');
  assert.equal(await t.page.locator('#more-articles-grid .news-card').count(),1);assert.equal(await t.page.locator('.art-share-bar').count(),1);assert.equal(await t.page.locator('.art-top-share').count(),1);
  const order=await t.page.locator('.story-page-body').evaluate(el=>[...el.children].map(x=>x.dataset.adPlacement||x.tagName));assert.ok(order.indexOf('article_inline_1')<order.indexOf('FIGURE'));assert.ok(order.indexOf('FIGURE')<order.indexOf('article_inline_2'));
  for(const width of [320,390,768,1280]){await t.page.setViewportSize({width,height:900});assert.ok(await t.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'article ad overflow at '+width);}
  await t.page.setViewportSize({width:390,height:900});
  await t.page.screenshot({path:'/tmp/rise-fixed-article.png',fullPage:true});
  rows.ad_campaigns=[];await t.page.evaluate(()=>RiseSupabase.pullPublicContent());assert.equal(await t.page.locator('[data-ad-placement]:visible').count(),0);
  rows.ad_campaigns=[{id:'scheduled',name:'Scheduled',title:'Scheduled campaign',targets:['article_inside'],status:'active',start_at:new Date(Date.now()+1500).toISOString(),end_at:new Date(Date.now()+4000).toISOString(),href:'https://example.invalid'}];
  await t.page.evaluate(()=>RiseSupabase.pullPublicContent());assert.equal(await t.page.locator('[data-ad-placement]:visible').count(),0);
  await t.page.waitForFunction(()=>document.querySelectorAll('[data-ad-placement]:not([hidden])').length===3);
  await t.page.waitForFunction(()=>document.querySelectorAll('[data-ad-placement]:not([hidden])').length===0);

  assert.deepEqual(t.errors,[]);await t.context.close();
 }
 console.log('PASS: rich-text newspaper excerpt, compact tilted mobile paper, embedded photos and independently controlled reading-break ads');
 {
  const rows={newsletter_subscribers:Array.from({length:1003},(_,i)=>({id:String(i),email:'test'+i+'@example.invalid',topics:[]}))},t=await setup({admin:true,rows});await t.goto('newsroom-secret.html');
  await t.page.waitForFunction(()=>RiseNewsroom.load().subscribers.length===1003);assert.ok(t.requests.some(r=>r.table==='newsletter_subscribers'&&r.query.includes('offset=959')));await t.context.close();
 }
 console.log('PASS: all 1003 subscribers load even with a 137-row API response cap');
 {
  const rows={news_articles:[{...art}],site_content_version:[{revision:0}]},t=await setup({rows});await t.goto('index.html');
  rows.news_articles[0].headline='Remote realtime headline';rows.site_content_version[0].revision++;
  await t.page.evaluate(()=>window.__realtimeRefresh());await t.page.waitForFunction(()=>document.querySelector('.np-lead-head').textContent==='Remote realtime headline');
  assert.match(await t.page.locator('#home-news-dispatch').innerText(),/Remote realtime headline/);
  rows.news_articles[0].headline='Fallback polling headline';rows.site_content_version[0].revision++;
  await t.page.waitForFunction(()=>document.querySelector('.np-lead-head').textContent==='Fallback polling headline',{timeout:12000});await t.context.close();
 }
 console.log('PASS: remote realtime event and version polling update open pages without reloading');
 {
  const rows={news_articles:[{...art}]},t=await setup({admin:true,rows});await t.goto('newsroom-secret.html');
  const viewer=await t.context.newPage();await viewer.goto('https://rise.test/article.html?id='+art.id);await viewer.waitForFunction(()=>window.__RiseReady===true);
  await t.page.locator('[data-nr-tab="ads"]').first().click();
  for(const [id,value] of Object.entries({'nr-ac-name':'Cross-tab campaign','nr-ac-advertiser':'Test brand','nr-ac-title':'Instant saved ad','nr-ac-href':'https://example.invalid'}))await t.page.locator('#'+id).fill(value);
  await t.page.locator('[name="nr-ac-target"][value="article_inline_1"]').check();await t.page.locator('#nr-ac-submit-btn').click();
  await viewer.locator('[data-ad-placement="article_inline_1"]:visible').waitFor({timeout:4000});assert.match(await viewer.locator('[data-ad-placement="article_inline_1"]').innerText(),/Instant saved ad/);
  const id=await t.page.evaluate(()=>RiseNewsroom.load().adCampaigns[0].id);await t.page.locator('[data-toggle-camp="'+id+'"]').click();
  await viewer.locator('[data-ad-placement="article_inline_1"]').waitFor({state:'hidden',timeout:4000});assert.equal(await t.page.evaluate(()=>RiseNewsroom.load().adCampaigns[0].status),'paused');await t.context.close();
 }
 console.log('PASS: successful admin save/pause refreshes a second tab immediately after commit');

 {
  const dispatchRows={news_articles:Array.from({length:5},(_,i)=>({...art,id:'dispatch-'+i,headline:['Research and innovation from Bangladesh, told by the people behind it','A new generation takes its ideas beyond the classroom','Building opportunities for young researchers','The people shaping tomorrow'][i%4],dek:i?'Brief newsroom summary.':'<p>Discover <strong>new research</strong> &amp; the people making it happen.</p>',image_url:i%2?'nasir .jpg':'akif-profile.jpg'})),site_settings:[{key:'ambassadorCirculars',value:[{id:'campus-call',title:'The Campus Voice',campus:'Open to university students',description:'Represent The Rise on your campus and share the stories that deserve to be heard.'}]}]};
  const t=await setup({rows:dispatchRows});await t.goto('index.html');
  assert.equal(await t.page.locator('#home-dispatch-list li').count(),3);assert.match(await t.page.locator('#home-dispatch-title a').getAttribute('href'),/dispatch-0$/);assert.equal(await t.page.locator('.home-dispatch-summary p').innerText(),'Discover new research & the people making it happen.');
  assert.ok(await t.page.evaluate(()=>!!(document.querySelector('.hero').compareDocumentPosition(document.querySelector('.news-ticker-bar'))&Node.DOCUMENT_POSITION_FOLLOWING)&&!!(document.querySelector('.news-ticker-bar').compareDocumentPosition(document.getElementById('rise-select'))&Node.DOCUMENT_POSITION_FOLLOWING)&&!!(document.getElementById('rise-select').compareDocumentPosition(document.getElementById('home-news-dispatch'))&Node.DOCUMENT_POSITION_FOLLOWING)&&!!(document.getElementById('home-news-dispatch').compareDocumentPosition(document.getElementById('editors-pick'))&Node.DOCUMENT_POSITION_FOLLOWING)));
  assert.match(await t.page.locator('#home-ticker-track').innerText(),/Research and innovation from Bangladesh/);
  await t.page.locator('.news-ticker-bar').screenshot({path:'/tmp/rise-hero-ticker.png'});
  for(const width of [320,390,700,768,1024,1470]){await t.page.setViewportSize({width,height:1000});await t.page.locator('#home-news-dispatch').scrollIntoViewIfNeeded();assert.ok(await t.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'dispatch overflow '+width);if(width===1470)await t.page.locator('#home-news-dispatch').screenshot({path:'/tmp/rise-home-dispatch-desktop.png'});if(width===390)await t.page.locator('#home-news-dispatch').screenshot({path:'/tmp/rise-home-dispatch-mobile.png'});}
  await t.page.locator('.home-dispatch-join').click();await t.page.waitForFunction(()=>window.__RiseReady===true);await t.page.waitForFunction(()=>document.getElementById('amb-track')?.value==='The Campus Voice');
  await t.goto('index.html');dispatchRows.news_articles[0].headline='Updated homepage lead';await t.page.evaluate(()=>RiseSupabase.pullPublicContent());assert.equal(await t.page.locator('#home-dispatch-title').innerText(),'Updated homepage lead');
  dispatchRows.news_articles.shift();await t.page.evaluate(()=>RiseSupabase.pullPublicContent());assert.match(await t.page.locator('#home-dispatch-title a').getAttribute('href'),/dispatch-1$/);assert.equal(await t.page.locator('#home-dispatch-list li').count(),3);
  dispatchRows.site_settings[0].value=[];await t.page.evaluate(()=>RiseSupabase.pullPublicContent());assert.equal(await t.page.locator('#home-dispatch-campus').isVisible(),false);
  dispatchRows.news_articles.length=1;await t.page.evaluate(()=>RiseSupabase.pullPublicContent());assert.equal(await t.page.locator('#home-dispatch-list li').count(),0);assert.equal(await t.page.locator('#home-dispatch-empty').isVisible(),true);
  dispatchRows.news_articles=[];await t.page.evaluate(()=>RiseSupabase.pullPublicContent());assert.equal(await t.page.locator('#home-news-dispatch').isVisible(),false);assert.deepEqual(t.errors,[]);await t.context.close();
 }
 console.log('PASS: homepage dispatch layout, article links/order, safe summary, ambassador preselection and cloud edit/delete/empty states');
 {
  const dispatchAdminRows={news_articles:[{...art,topic:'Science & Research'}]},t=await setup({admin:true,rows:dispatchAdminRows});await t.goto('newsroom-secret.html');const viewer=await t.context.newPage();await viewer.goto('https://rise.test/index.html');await viewer.waitForFunction(()=>window.__RiseReady===true);
  await t.page.locator('[data-nr-tab="articles"]').first().click();await t.page.locator('[data-edit-pub-art="'+art.id+'"]').click();await t.page.locator('#nr-art-headline').fill('Headline saved in the dashboard');await t.page.locator('#nr-art-submit-btn').click();
  await viewer.waitForFunction(()=>document.getElementById('home-dispatch-title')?.textContent==='Headline saved in the dashboard');assert.equal(dispatchAdminRows.news_articles[0].headline,'Headline saved in the dashboard');
  await t.page.locator('[data-nr-tab="recruitment"]').first().click();await t.page.locator('#nr-amb-title').fill('Campus invitation from Admin');await t.page.locator('#nr-amb-desc').fill('Share stories from your campus.');await t.page.locator('#nr-amb-submit-btn').click();
  await viewer.waitForFunction(()=>document.getElementById('home-dispatch-campus').textContent.includes('Campus invitation from Admin'));
  await t.page.locator('[data-nr-tab="articles"]').first().click();await t.page.locator('[data-del-pub-art="'+art.id+'"]').click();await t.page.locator('#nr-modal-ok').click();await viewer.locator('#home-news-dispatch').waitFor({state:'hidden'});assert.equal(dispatchAdminRows.news_articles.length,0);await t.context.close();
 }
 console.log('PASS: dashboard article edit/delete and recruitment publication update the homepage in another tab');
 {
  const spRows={spotlights:[{...story,id:'sp-lead',name:'Lead Person',headline:'Lead Spotlight Feature',is_featured:true,sources:[{label:'__rise_cutout',url:'spotlight-demo-1.png'},{label:'__rise_gallery',url:'nasir%20.jpg'}]},...Array.from({length:4},(_,i)=>({...story,id:'sp-'+i,name:'Sub '+i,headline:'Spotlight Card '+i,is_featured:false}))]};
  const t=await setup({rows:spRows});await t.goto('index.html');
  assert.equal(await t.page.locator('#editors-pick .sp-hang-card').count(),5);
  assert.equal(await t.page.locator('#editors-pick .sp-hang-name').first().innerText(),'Lead Person');
  assert.match(await t.page.locator('#editors-pick .sp-hang-card').first().getAttribute('href'),/story\.html\?id=sp-lead/);
  assert.ok(await t.page.locator('#sp-hang-next').isVisible());
  await t.page.locator('#editors-pick').scrollIntoViewIfNeeded();
  await t.page.locator('#editors-pick').screenshot({path:'/tmp/rise-spotlights-showcase.png'});
  await t.context.close();
 }
 console.log('PASS: homepage Spotlights hanging wire cards render with story links and drag/nav controls');
 {
  const mkCamp=(id,target)=>({id,name:'Camp '+target,advertiser:'Brand '+target,title:'Title '+target,targets:[target],status:'active',href:'https://example.invalid'});
  const rows={news_articles:[art],spotlights:[story],ad_campaigns:[mkCamp('c-top','home_top'),mkCamp('c-mid','home_mid'),mkCamp('c-side','home_sidebar'),mkCamp('c-low','home_lower'),mkCamp('c-art-side','article_sidebar'),mkCamp('c-st-in','story_inline'),mkCamp('c-st-side','story_sidebar'),mkCamp('c-st-end','story_end'),mkCamp('c-arts','articles_front'),mkCamp('c-spots','spotlights_page')]};
  const t=await setup({rows});
  await t.goto('index.html');
  assert.equal(await t.page.locator('#main > .ad-fullrow').nth(0).getAttribute('data-cloud-ad'),'c-top');
  assert.equal(await t.page.locator('#main > .ad-fullrow').nth(1).getAttribute('data-cloud-ad'),'c-mid');
  assert.equal(await t.page.locator('#main .ad-row .ad-box').nth(0).getAttribute('data-cloud-ad'),'c-mid');
  assert.equal(await t.page.locator('#faq .ad-skyscraper').getAttribute('data-cloud-ad'),'c-side');
  assert.equal(await t.page.locator('#main > .ad-prefooter').getAttribute('data-cloud-ad'),'c-low');
  await t.goto('article.html?id='+art.id);
  assert.equal(await t.page.locator('[data-article-sidebar-ad]').getAttribute('data-cloud-ad'),'c-art-side');
  assert.equal(await t.page.locator('[data-article-sidebar-ad]').isVisible(),true);
  await t.goto('story.html?id='+story.id);
  assert.equal(await t.page.locator('.story-inline-ad').getAttribute('data-cloud-ad'),'c-st-in');
  assert.equal(await t.page.locator('.story-sidebar-ad').getAttribute('data-cloud-ad'),'c-st-side');
  assert.equal(await t.page.locator('.story-bottom-ad').getAttribute('data-cloud-ad'),'c-st-end');
  await t.goto('articles.html');
  assert.equal(await t.page.locator('.ad-slot').nth(0).getAttribute('data-cloud-ad'),'c-arts');
  assert.equal(await t.page.locator('.ad-slot').nth(1).getAttribute('data-cloud-ad'),'c-arts');
  assert.equal(await t.page.locator('.ad-slot').nth(2).getAttribute('data-cloud-ad'),'c-arts');
  await t.goto('spotlights.html');
  assert.equal(await t.page.locator('.ad-slot').first().getAttribute('data-cloud-ad'),'c-spots');
  assert.deepEqual(t.errors,[]);await t.context.close();
 }
 {
  const mkCamp=(id,target)=>({id,name:'Camp '+target,advertiser:'Brand '+target,title:'Title '+target,targets:[target],status:'active',href:'https://example.invalid'});
  const feedArts=Array.from({length:6},(_,i)=>({...art,id:'feed-art-'+i,headline:'Editorial Story Number '+(i+1)+' About Innovation',topic:i%2===0?'AI & Tech':'Science'}));
  const rows={news_articles:feedArts,spotlights:[story],ad_campaigns:[mkCamp('c-art-mid','articles_mid'),mkCamp('c-art-side','articles_sidebar'),mkCamp('c-art-low','articles_lower')]};
  const t=await setup({rows});await t.goto('articles.html');
  assert.equal(await t.page.locator('#articles-mid-ad').getAttribute('data-cloud-ad'),'c-art-mid');
  assert.equal(await t.page.locator('[data-articles-ad="articles_sidebar"]').getAttribute('data-cloud-ad'),'c-art-side');
  assert.equal(await t.page.locator('[data-articles-ad="articles_lower"]').getAttribute('data-cloud-ad'),'c-art-low');
  assert.equal(await t.page.locator('#news-rail-list .news-rail-item').count(),3);
  await t.page.screenshot({path:'/tmp/rise-articles-bongo.png',fullPage:true});
  assert.deepEqual(t.errors,[]);await t.context.close();
 }
 {
  const feedArts=Array.from({length:5},(_,i)=>({...art,id:'mob-art-'+i,headline:'Mobile Story Headline '+(i+1),topic:'AI & Tech'}));
  const t=await setup({width:390,rows:{news_articles:feedArts,spotlights:[story]}});await t.goto('articles.html');
  await t.page.screenshot({path:'/tmp/rise-articles-bongo-mobile.png',fullPage:true});
  assert.deepEqual(t.errors,[]);await t.context.close();
 }
 console.log('PASS: all homepage, article, spotlight, and archive ad placements render targeted campaigns accurately');
 {
  const spList=Array.from({length:8},(_,i)=>({...story,id:'sp4-'+i,name:'Achiever Name '+(i+1),achievement:'National Award '+(i+1)}));
  const t=await setup({rows:{news_articles:[art],spotlights:spList}});
  await t.goto('index.html');
  assert.equal(await t.page.locator('[data-lang-toggle],[data-theme-toggle],.lang-toggle,.theme-toggle').count(),0);
  assert.equal(await t.page.evaluate(()=>document.documentElement.getAttribute('lang')),'en');
  assert.equal(await t.page.evaluate(()=>document.documentElement.getAttribute('data-theme')),null);
  const navOrder=await t.page.locator('#main-nav > a:not(.mobile-only)').allInnerTexts();
  assert.deepEqual(navOrder.slice(0,5).map(s=>s.trim()),['Home','Articles','Spotlights','E-Newspaper','Categories']);
  await t.page.locator('header.site-header').screenshot({path:'/tmp/rise-home-nav.png'});
  await t.goto('spotlights.html');
  const tops=await t.page.locator('#story-grid .spotlight-card').evaluateAll(els=>els.slice(0,5).map(el=>Math.round(el.getBoundingClientRect().top)));
  assert.ok(Math.abs(tops[0]-tops[3])<=2,'4 cards must sit in first row');
  assert.ok(tops[4]>tops[0]+50,'5th card must wrap to second row');
  await t.page.locator('#stories').screenshot({path:'/tmp/rise-spotlights-4col.png'});
  assert.deepEqual(t.errors,[]);await t.context.close();
 }
 console.log('PASS: navbar serial (Home -> Articles -> Spotlights) and compact 4-column spotlights grid');
 {
  const mkCamp=(id,target)=>({id,name:'Camp '+target,advertiser:'Brand '+target,title:'Title '+target,targets:[target],status:'active',href:'https://example.invalid'});
  const catArts=[{...art,id:'cat-art-1',headline:'AI Policy in Dhaka',topic:'AI & Tech'},{...art,id:'cat-art-2',headline:'Quantum Labs Advance',topic:'Science'}];
  const catSpots=[{...story,id:'cat-sp-1',name:'Achiever Research',category:'Research',cats:'Research Awards'},{...story,id:'cat-sp-2',name:'Achiever Innovation',category:'Innovation',cats:'Innovation'}];
  const rows={news_articles:catArts,spotlights:catSpots,ad_campaigns:[mkCamp('c-cat-ad','categories_page')]};
  const t=await setup({rows});
  await t.goto('index.html');
  assert.equal(await t.page.locator('#main-nav a:has-text("Categories")').getAttribute('href'),'categories.html');
  await t.goto('categories.html');
  assert.equal(await t.page.locator('#cat-articles-list .news-card').count(),2);
  assert.equal(await t.page.locator('#cat-spotlights-grid .spotlight-card').count(),2);
  assert.equal(await t.page.locator('[data-categories-ad="categories_page"]').getAttribute('data-cloud-ad'),'c-cat-ad');
  await t.page.screenshot({path:'/tmp/rise-categories-page.png',fullPage:true});
  await t.page.locator('.cat-dir-card[data-cat-name="Research"]').click();
  assert.equal(await t.page.locator('#cat-spotlights-grid .spotlight-card').count(),1);
  assert.match(await t.page.locator('#cat-results-status').innerText(),/Research/);
  assert.deepEqual(t.errors,[]);await t.context.close();
 }
 {
  const t=await setup({width:390,rows:{news_articles:[art],spotlights:[story]}});
  await t.goto('categories.html');
  await t.page.screenshot({path:'/tmp/rise-categories-mobile.png',fullPage:true});
  assert.deepEqual(t.errors,[]);await t.context.close();
 }
 console.log('PASS: categories directory page, navbar link, filtering, and ad placement');
 {
  const t=await setup({rows:{news_articles:[art],spotlights:[story]}});
  await t.goto('about.html');
  const txt=await t.page.locator('#leadership').innerText();
  assert.ok(txt.includes('Mohammed Ahanaf Akif Rahman') && txt.includes('Research & Editorial Lead'));
  assert.ok(txt.includes('Nasir Uddin') && txt.includes('Content Executive'));
  const pos=await t.page.evaluate(()=>({ctaBottom:document.querySelector('.story-cta-banner').getBoundingClientRect().bottom,leadTop:document.getElementById('leadership').getBoundingClientRect().top}));
  assert.ok(pos.leadTop>=pos.ctaBottom-5,'#leadership must sit at bottom below CTA banner');
  const imgWidths=await t.page.locator('#leadership .about-member-photo img').evaluateAll(imgs=>imgs.map(i=>i.naturalWidth));
  assert.equal(imgWidths.length,2);
  assert.ok(imgWidths.every(w=>w>0),'team portrait images must load cleanly');
  assert.equal(await t.page.locator('#leadership .about-join-card').count(),0);
  await t.page.locator('#leadership').scrollIntoViewIfNeeded();
  await t.page.locator('#leadership').screenshot({path:'/tmp/rise-about-leadership-v2.png'});
  await t.page.screenshot({path:'/tmp/rise-about-full.png',fullPage:true});
  await t.goto('author.html?id=nasir');
  const nasirBody=await t.page.locator('#author-profile-root').innerText();
  assert.ok(nasirBody.includes('Nasir Uddin') && nasirBody.includes('Content Executive'));
  await t.page.screenshot({path:'/tmp/rise-nasir-author.png'});
  await t.goto('author.html?id=akif');
  assert.ok((await t.page.locator('#author-profile-root').innerText()).includes('Mohammed Ahanaf Akif Rahman'));
  await t.context.close();
 }
 {
  const t=await setup({width:390,rows:{news_articles:[art],spotlights:[story]}});
  await t.goto('about.html');
  await t.page.locator('#leadership').scrollIntoViewIfNeeded();
  await t.page.locator('#leadership').screenshot({path:'/tmp/rise-about-mobile.png'});
  assert.deepEqual(t.errors,[]);await t.context.close();
 }
 console.log('PASS: about.html leadership portraits, roles, and mobile layout');
 {
  const art2={...art,id:'art-pick-2',headline:'Curated Second Article'};
  const rows={news_articles:[art,art2],spotlights:[story],site_settings:[{key:'riseSelectIds',value:[]}]};
  const t=await setup({admin:true,rows});await t.goto('newsroom-secret.html');
  const viewer=await t.context.newPage();await viewer.goto('https://rise.test/index.html');await viewer.waitForFunction(()=>window.__RiseReady===true);
  assert.equal(await viewer.locator('#rise-select').isHidden(),true);
  assert.equal(await viewer.locator('#home-rise-select-grid .rise-select-card').count(),0);
  await t.page.locator('[data-nr-tab="riseselect"]').first().click();
  await t.page.locator('#nr-riseselect-picker [data-rs-toggle="article:art-pick-2"]').click();
  await viewer.locator('#rise-select:visible').waitFor({timeout:4000});
  await t.page.locator('#nr-riseselect-picker [data-rs-toggle="story:'+story.id+'"]').click();
  await viewer.waitForFunction(()=>document.querySelectorAll('#home-rise-select-grid .rise-select-card').length===2,{timeout:4000});
  await viewer.locator('#rise-select').scrollIntoViewIfNeeded();
  await viewer.locator('#rise-select').screenshot({path:'/tmp/rise-select-cards.png'});
  assert.match(await viewer.locator('#home-rise-select-grid .rise-select-card').nth(0).innerText(),/Curated Second Article/);
  await t.page.locator('#nr-riseselect-active [data-rs-move="1:article:art-pick-2"]').click();
  await viewer.waitForFunction(()=>document.querySelectorAll('#home-rise-select-grid .rise-select-card')[0].textContent.includes('AUDIT CLOUD STORY'),{timeout:4000});
  await t.page.locator('#nr-rs-clear').click();
  await viewer.locator('#rise-select').waitFor({state:'hidden',timeout:4000});
  assert.equal(await viewer.locator('#home-rise-select-grid .rise-select-card').count(),0);
  assert.deepEqual(t.errors,[]);await t.context.close();
 }
 console.log('PASS: The Rise Select strictly obeys Admin curation, ordering, clearing, and live sync');
 {
  const t=await setup({rows:{news_articles:[art],spotlights:[story]}});
  await t.page.route('https://rise.test/api/submit',route=>route.fulfill({status:201,contentType:'application/json',body:'{"ok":true,"id":"sub-1"}'}));
  await t.goto('index.html');
  await t.page.locator('#newsletter-form input[type="email"]').fill('reader@example.invalid');
  await t.page.locator('#newsletter-form button[type="submit"]').click();
  await t.page.locator('#nl-confirm-modal').waitFor({state:'visible',timeout:4000});
  assert.match(await t.page.locator('#nl-confirm-modal').innerText(),/reader@example\.invalid/);
  await t.page.locator('#nl-confirm-modal').screenshot({path:'/tmp/rise-nl-popup.png'});
  await t.page.locator('.nl-confirm-done').click();
  await t.page.locator('#nl-confirm-modal').waitFor({state:'hidden',timeout:4000});
  await t.goto('articles.html');
  await t.page.locator('#articles-nl-email').fill('newsreader@example.invalid');
  await t.page.locator('#articles-newsletter-form button[type="submit"]').click();
  await t.page.locator('#nl-confirm-modal').waitFor({state:'visible',timeout:4000});
  assert.match(await t.page.locator('#nl-confirm-modal').innerText(),/newsreader@example\.invalid/);
  await t.page.locator('.nl-confirm-close').click();
  await t.page.locator('#nl-confirm-modal').waitFor({state:'hidden',timeout:4000});
  assert.deepEqual(t.errors,[]);await t.context.close();
 }
 console.log('PASS: newsletter subscription confirmation popup works on homepage and articles page');
 {
  const edSeed = [
    {...art,id:'ed-2',badge_class:'editorial',topic:'Opinion & Commentary',headline:'The Fire That Outlived the Office',author:'Rafia Jahan',read_time:'10 min read',image_url:'nasir .jpg'},
    {...art,id:'ed-3',badge_class:'editorial',topic:'Industry Perspective',headline:'When an AI Summit Becomes an API Summit',author:'Amirul Sizan',read_time:'5 min read',image_url:'akif-profile.jpg'},
    {...art,id:'ed-4',badge_class:'editorial',topic:'Opinion & Commentary',headline:'Nov 7: The Revolt that Overturned the Post-71 Failures',author:'Anjum Shahriar',read_time:'11 min read',image_url:'nasir .jpg'},
    {...art,id:'ed-5',badge_class:'editorial',topic:'Industry Perspective',headline:'Modern Slavery: How global brands make billions extorting Bangladeshi workers',author:'Sheikh Zihad',read_time:'9 min read',image_url:'akif-profile.jpg'}
  ];
  const edRows = {news_articles:[{...art,id:'reg-news-1',headline:'Regular Research News Item'},...edSeed],spotlights:[story]};
  const t = await setup({admin:true,rows:edRows,width:1280});
  await t.goto('newsroom-secret.html');
  assert.equal(await t.page.locator('#nr-pill-articles').innerText(),'1');
  assert.equal(await t.page.locator('#nr-pill-editorial').innerText(),'4');
  await t.page.locator('[data-nr-tab="editorial"]').first().click();
  await t.page.locator('#nr-ed-headline').fill('Is America Turning Its Back on Israel?');
  await t.page.locator('#nr-ed-dek').fill('America\'s relationship with Israel is becoming increasingly contentious. Israel, that once enjoyed broad bipartisan support, is now finding itself at the center of an unusually uncomfortable American debate.');
  await t.page.locator('#nr-ed-topic').selectOption('Analysis & Insights');
  await t.page.locator('#nr-ed-readtime').fill('9 min read');
  await t.page.locator('#nr-ed-author-custom').fill('Sheikh Zihad');
  await t.page.locator('#nr-ed-body').fill('Full analytical essay body discussing shifting geopolitical realities.');
  await t.page.locator('#nr-ed-submit-btn').click();
  await t.page.waitForFunction(()=>document.getElementById('nr-pill-editorial')?.textContent==='5');
  assert.equal(await t.page.locator('#nr-pill-articles').innerText(),'1');

  await t.goto('index.html');
  assert.ok(await t.page.evaluate(()=>!!(document.getElementById('editors-pick').compareDocumentPosition(document.getElementById('home-editorial'))&Node.DOCUMENT_POSITION_FOLLOWING)));
  assert.equal(await t.page.locator('#home-editorial .ed-lead-highlight').innerText(),'Analysis & Insights · Is America Turning Its Back on Israel?');
  assert.equal(await t.page.locator('#home-editorial .ed-row').count(),4);
  assert.equal(await t.page.locator('#home-dispatch-title').innerText(),'Regular Research News Item');
  assert.ok(!(await t.page.locator('#home-news-dispatch').innerText()).includes('Is America Turning Its Back on Israel?'));

  await t.page.locator('#home-editorial').scrollIntoViewIfNeeded();
  await t.page.locator('#home-editorial').screenshot({path:'/tmp/rise-editorial-section.png'});
  await t.page.setViewportSize({width:390,height:844});
  await t.page.locator('#home-editorial').scrollIntoViewIfNeeded();
  assert.ok(await t.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'editorial mobile overflow');
  await t.page.locator('#home-editorial').screenshot({path:'/tmp/rise-editorial-mobile.png'});

  await t.page.setViewportSize({width:1280,height:900});
  await t.page.locator('#home-editorial .ed-all-link').click();
  await t.page.waitForFunction(()=>window.__RiseReady===true);
  assert.equal(await t.page.locator('#newsroom-title').innerText(),'Editorial, Opinion & Analysis.');
  assert.equal(await t.page.locator('#news-grid .news-card').count(),5);
  assert.deepEqual(t.errors,[]);await t.context.close();
 }
 console.log('PASS: dedicated Editorial dashboard tab, homepage Bongo-Wiki layout below Spotlights, and editorial archive view work');
 {
  const t = await setup({admin:true,rows:{news_articles:[art],spotlights:[story]},width:1280});
  await t.goto('index.html');
  assert.equal(await t.page.locator('#trending').count(),0);
  assert.ok(!(await t.page.locator('#why-rise').innerText()).includes('WHY THE RISE MATTERS'));
  const whyClear = await t.page.evaluate(()=>{
    const sec=document.getElementById('why-rise').getBoundingClientRect();
    const cards=[...document.querySelectorAll('#why-rise .why-grid article')].map(el=>el.getBoundingClientRect().bottom);
    return sec.bottom - Math.max(...cards);
  });
  assert.ok(whyClear >= 30, 'why-rise bottom padding too small: '+whyClear);
  await t.page.locator('#why-rise').scrollIntoViewIfNeeded();
  await t.page.locator('#why-rise').screenshot({path:'/tmp/rise-why-fixed.png'});

  await t.page.locator('#faq').scrollIntoViewIfNeeded();
  assert.ok(await t.page.locator('#faq .faq-ask-card').isVisible());
  assert.equal(await t.page.locator('#faq .faq-item').count(), 6);
  await t.page.locator('#faq .faq-item').nth(1).locator('summary').click();
  assert.ok(await t.page.locator('#faq .faq-item').nth(1).evaluate(el => el.hasAttribute('open')));
  await t.page.locator('#faq').screenshot({path:'/tmp/rise-faq-new.png'});

  await t.context.grantPermissions(['clipboard-read','clipboard-write']);
  await t.goto('article.html?id='+art.id);
  await t.page.locator('#art-top-copy-btn').click();
  assert.equal(await t.page.locator('#art-top-copy-btn').innerText(),'✓');
  await t.page.waitForTimeout(50);
  assert.match(await t.page.evaluate(()=>navigator.clipboard.readText()),/article\.html\?id=audit-cloud-article/);
  await t.page.locator('#art-copy-link-btn').click();
  assert.equal(await t.page.locator('#art-copy-link-btn').innerText(),'✓ Link Copied!');

  await t.goto('story.html?id='+story.id);
  await t.page.locator('#art-top-copy-btn').click();
  assert.equal(await t.page.locator('#art-top-copy-btn').innerText(),'✓');
  await t.page.waitForTimeout(50);
  assert.match(await t.page.evaluate(()=>navigator.clipboard.readText()),/story\.html\?id=audit-cloud-story/);
  await t.page.locator('#art-copy-link-btn').click();
  assert.equal(await t.page.locator('#art-copy-link-btn').innerText(),'✓ Link Copied!');

  await t.goto('newsroom-secret.html');
  await t.page.locator('[data-nr-tab="articles"]').first().click();
  const ed = t.page.locator('#nr-art-blocks .nr-rte-editor').first();
  await ed.click();
  await t.page.keyboard.type('Hello formatting world');
  await ed.evaluate(node=>{
    const r=document.createRange();
    r.selectNodeContents(node);
    const s=window.getSelection(); s.removeAllRanges(); s.addRange(r);
  });
  await t.page.locator('#nr-rte-toolbar [data-rte-cmd="bold"]').click();
  await t.page.locator('#nr-rte-toolbar [data-rte-cmd="italic"]').click();
  await t.page.locator('#nr-rte-block').selectOption('H2');
  await t.page.locator('#nr-rte-size').selectOption('5');
  const htmlAfter = await ed.innerHTML();
  assert.ok(/<(b|strong)/i.test(htmlAfter), 'bold missing: '+htmlAfter);
  assert.ok(/<(i|em)/i.test(htmlAfter), 'italic missing: '+htmlAfter);
  assert.ok(/<h2/i.test(htmlAfter), 'h2 missing: '+htmlAfter);
  assert.ok(/<font[^>]*size="5"/i.test(htmlAfter), 'font size missing: '+htmlAfter);
  assert.deepEqual(t.errors,[]);await t.context.close();
 }
 console.log('PASS: Top Spotlights removed, Why Rise padding fixed, FAQ ad matches height (1/4/7), Article+Spotlight share/copy works, and RTE toolbar formatting works');
 {
  const longAd = {
    id: 'camp-ielts-faq',
    name: '10MS IELTS FAQ',
    advertiser: '10 Minutes School',
    title: 'IELTS Course by Munzereen Shahid',
    description: 'Academic IELTS এবং General Training IELTS- এর কমপ্লিট প্রিপারেশন নিন একটি কোর্সেই! দেশসেরা IELTS Instructor এর গাইডলাইনে আপনার কাঙ্ক্ষিত ব্যান্ড স্কোরটি অর্জন করতে আজই জয়েন করুন আমাদের IELTS Course-এ।',
    cta: 'এই কোর্সের সাথে ফ্রি পাচ্ছেন - Ghore Boshe IELTS Book Gh',
    media_type: 'image',
    media_url: 'akif-profile.jpg',
    banner_size: '300x250',
    targets: ['home_sidebar'],
    status: 'active',
    href: 'https://example.invalid/ielts'
  };
  const faqRows = { news_articles: [art], spotlights: [story], ad_campaigns: [longAd] };
  const t = await setup({ admin: true, rows: faqRows, width: 1280 });
  await t.goto('index.html');
  await t.page.locator('#faq').scrollIntoViewIfNeeded();
  await t.page.waitForTimeout(150);
  const bounds = await t.page.evaluate(() => {
    const ad = document.querySelector('#faq .ad-skyscraper').getBoundingClientRect();
    const img = document.querySelector('#faq .ad-skyscraper .ad-camp-media').getBoundingClientRect();
    const btn = document.querySelector('#faq .ad-skyscraper .ad-button').getBoundingClientRect();
    const list = document.querySelector('#faq .faq-list').getBoundingClientRect();
    return { adTop: ad.top, adBot: ad.bottom, listH: list.height, adH: ad.height, imgTop: img.top, btnBot: btn.bottom };
  });
  assert.ok(Math.abs(bounds.listH - bounds.adH) <= 4, 'faq cloud ad height mismatch: '+JSON.stringify(bounds));
  assert.ok(bounds.imgTop >= bounds.adTop - 1, 'top image clipped: '+JSON.stringify(bounds));
  assert.ok(bounds.btnBot <= bounds.adBot + 1, 'bottom CTA clipped: '+JSON.stringify(bounds));
  await t.page.locator('#faq').screenshot({ path: '/tmp/rise-faq-cloud-ad.png' });

  const viewer = await t.context.newPage();
  await viewer.goto('https://rise.test/newsroom-secret.html');
  await viewer.waitForFunction(() => window.__RiseReady === true);
  await viewer.locator('[data-nr-tab="ads"]').first().click();
  await viewer.locator('[data-toggle-camp="camp-ielts-faq"]').click();
  await t.page.waitForFunction(() => !document.querySelector('#faq .ad-skyscraper')?.getAttribute('data-cloud-ad'));
  assert.deepEqual(t.errors, []);
  await t.context.close();
 }
 console.log('PASS: long Cloud Ad inside FAQ scales proportionally without top/bottom clipping and restores live on Admin pause');

 {
  const mRows={site_settings:[],news_articles:[art],spotlights:[story]};
  const t=await setup({admin:true,rows:mRows});
  await t.goto('newsroom-secret.html');
  await t.page.waitForFunction(()=>!document.getElementById('nr-workspace').inert);
  await t.page.locator('[data-nr-tab="settings"]').first().click();
  await t.page.locator('#nr-maint-enabled').check();
  await t.page.locator('#nr-maint-date').fill('2026-12-25');
  await t.page.locator('#nr-maintenance-form button[type="submit"]').click();
  await t.page.waitForFunction(()=>(document.getElementById('nr-maint-msg').textContent||'').includes('ON'));
  const maintOps=t.requests.filter(r=>r.table==='newsroom_apply_changes').flatMap(r=>JSON.parse(r.body).operations);
  assert.ok(maintOps.some(op=>op.table==='site_settings'&&op.data?.key==='maintenanceMode'&&op.data?.value?.enabled===true));
  assert.ok(maintOps.some(op=>op.table==='site_settings'&&op.data?.key==='partnershipConfig'&&op.data?.value?.maintenanceMode?.enabled===true));

  // Reload Admin dashboard and verify checkbox & date persist from Supabase site_settings
  await t.goto('newsroom-secret.html');
  await t.page.waitForFunction(()=>!document.getElementById('nr-workspace').inert);
  await t.page.locator('[data-nr-tab="settings"]').first().click();
  assert.equal(await t.page.locator('#nr-maint-enabled').isChecked(),true,'maintenance checkbox must stay checked after reload');
  assert.equal(await t.page.locator('#nr-maint-date').inputValue(),'2026-12-25');

  // Simulate the live RLS whitelist before the 20261215 migration is applied:
  // anonymous visitors cannot read maintenanceMode, only partnershipConfig.
  mRows.site_settings=(mRows.site_settings||[]).filter(row=>row.key!=='maintenanceMode');
  // Public visitor opens index.html -> ONLY Under Construction overlay visible, header/main/footer hidden
  const pub=await t.context.newPage();
  await pub.goto('https://rise.test/index.html');
  await pub.waitForFunction(()=>document.documentElement.classList.contains('rise-maint-active'));
  const view=await pub.evaluate(()=>({
    overlayText:document.getElementById('rise-maintenance-overlay')?.innerText||'',
    mainDisplay:getComputedStyle(document.getElementById('main')).display,
    headerDisplay:getComputedStyle(document.querySelector('header')).display,
    footerDisplay:getComputedStyle(document.querySelector('footer')).display
  }));
  assert.equal(view.mainDisplay,'none');
  assert.equal(view.headerDisplay,'none');
  assert.equal(view.footerDisplay,'none');
  assert.ok(view.overlayText.includes('UNDER CONSTRUCTION'));
  assert.ok(view.overlayText.includes('December 25, 2026'));
  for(const file of ['article.html?id='+art.id,'spotlights.html','epaper.html']){
    await pub.goto('https://rise.test/'+file);
    await pub.waitForFunction(()=>window.__RiseReady===true&&document.documentElement.classList.contains('rise-maint-active'));
    assert.ok(await pub.locator('#rise-maintenance-overlay').isVisible(),file+' must show maintenance overlay');
  }
  // Signed-in admin browser bypasses the gate so work can continue.
  await pub.evaluate(()=>localStorage.setItem('sb-test-auth-token','test-session'));
  await pub.goto('https://rise.test/index.html');
  await pub.waitForFunction(()=>window.__RiseReady===true);
  assert.equal(await pub.evaluate(()=>document.documentElement.classList.contains('rise-maint-active')),false);
  await pub.evaluate(()=>localStorage.removeItem('sb-test-auth-token'));

  // Turn Maintenance Mode OFF and verify public site restores
  await t.page.locator('#nr-maint-enabled').uncheck();
  await t.page.locator('#nr-maintenance-form button[type="submit"]').click();
  await t.page.waitForFunction(()=>(document.getElementById('nr-maint-msg').textContent||'').includes('OFF'));
  mRows.site_settings=(mRows.site_settings||[]).filter(row=>row.key!=='maintenanceMode');
  await pub.reload();
  await pub.waitForFunction(()=>window.__RiseReady===true);
  assert.equal(await pub.evaluate(()=>document.documentElement.classList.contains('rise-maint-active')),false);
  // Enabled with a past date auto-opens without another admin save.
  mRows.site_settings=[{key:'partnershipConfig',value:{maintenanceMode:{enabled:true,launchDate:'2020-01-01',headline:'',message:''}}}];
  await pub.reload();
  await pub.waitForFunction(()=>window.__RiseReady===true);
  assert.equal(await pub.evaluate(()=>document.documentElement.classList.contains('rise-maint-active')),false);
  assert.deepEqual(t.errors,[]);
  await t.context.close();
 }
 console.log('PASS: Admin Maintenance Mode persists across reload, blocks all public pages, and restores when turned OFF');
 {
  const rows = {
    news_articles: [art],
    spotlights: [story],
    ad_campaigns: [
      {id:'hide-faq-ad',name:'FAQ ad',advertiser:'Partner',title:'FAQ campaign',targets:['home_sidebar'],status:'active',href:'https://example.invalid'},
      {id:'hide-article-ad',name:'Article ad',advertiser:'Partner',title:'Article campaign',targets:['article_inline_1'],status:'active',href:'https://example.invalid'}
    ]
  };
  const t = await setup({ admin: true, rows, width: 1280 });
  await t.goto('newsroom-secret.html');
  await t.page.locator('[data-nr-tab="ads"]').first().click();
  await t.page.locator('#nr-hide-ads-btn').click();
  await t.page.waitForFunction(() => document.getElementById('nr-hide-ads-status')?.textContent === 'Hidden Across Site');
  const hideOps = t.requests.filter(r => r.table === 'newsroom_apply_changes').flatMap(r => JSON.parse(r.body).operations);
  assert.ok(hideOps.some(op => op.table === 'site_settings' && op.data?.key === 'hideAdPlacements' && op.data?.value === true));
  assert.ok(hideOps.some(op => op.table === 'site_settings' && op.data?.key === 'partnershipConfig' && op.data?.value?.hideAdPlacements === true));
  // Simulate the live RLS whitelist before the 20261215 migration is applied:
  // anonymous visitors cannot read the dedicated key, only partnershipConfig.
  rows.site_settings = (rows.site_settings || []).filter(row => row.key !== 'hideAdPlacements');
  const viewer = await t.context.newPage();
  const visibleAds = () => viewer.evaluate(() => Array.from(document.querySelectorAll('.ad-slot, .ad-row, [data-ad-placement], [data-article-sidebar-ad]')).filter(el => {
    const style = getComputedStyle(el); const rect = el.getBoundingClientRect();
    return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
  }).length);
  for (const file of ['index.html', 'article.html?id=' + art.id, 'story.html?id=' + story.id, 'spotlights.html', 'articles.html', 'categories.html']) {
    await viewer.goto('https://rise.test/' + file);
    await viewer.waitForFunction(() => window.__RiseReady === true);
    assert.ok(await viewer.evaluate(() => document.documentElement.classList.contains('rise-ads-hidden')), file + ' must receive hide state');
    assert.equal(await visibleAds(), 0, file + ' must show no ad placements while hidden');
    assert.ok(await viewer.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), file + ' must not overflow while hidden');
  }
  await viewer.goto('https://rise.test/index.html');
  await viewer.waitForFunction(() => window.__RiseReady === true);
  assert.equal(await viewer.evaluate(() => getComputedStyle(document.querySelector('#faq .faq-with-ad')).gridTemplateColumns.split(' ').length), 2, 'FAQ must collapse the hidden ad column');
  await t.page.locator('#nr-hide-ads-btn').click();
  await t.page.waitForFunction(() => document.getElementById('nr-hide-ads-status')?.textContent === 'Visible on Website');
  rows.site_settings = (rows.site_settings || []).filter(row => row.key !== 'hideAdPlacements');
  await viewer.reload();
  await viewer.waitForFunction(() => window.__RiseReady === true);
  assert.ok(await viewer.evaluate(() => !document.documentElement.classList.contains('rise-ads-hidden')));
  assert.ok((await visibleAds()) >= 1, 'homepage placements must return after unhide');
  await viewer.goto('https://rise.test/article.html?id=' + art.id);
  await viewer.waitForFunction(() => window.__RiseReady === true);
  assert.ok((await visibleAds()) >= 1, 'active article campaign must return after unhide');
  assert.deepEqual(t.errors, []);
  await t.context.close();
 }
 console.log('PASS: Admin Hide All Ad Placements reaches public visitors, collapses layout gaps, and restores on unhide');
 } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1});
