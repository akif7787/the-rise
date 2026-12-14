'use strict';
const fs=require('node:fs');
const source=fs.readFileSync(require.resolve('./browser.cjs'),'utf8'),marker=source.indexOf(' let smoke=0;');
if(marker<0)throw Error('Fixture boundary changed');
const suite=`
 const longText='Bangladesh is home to people whose work connects local communities with new ideas. This report explores their research, achievements and the stories behind their progress. '.repeat(18);
 const rows={news_articles:Array.from({length:12},(_,i)=>({...art,id:'news-'+i,headline:i===0?'New ideas from Bangladesh are shaping the world':'Research, culture and fresh perspectives from Bangladesh '+i,topic:['Research','Technology','Culture','Business'][i%4],body:['<p>'+longText+'</p>'],dek:'<b>Stories that matter.</b> '+longText.slice(0,180),date_label:'13 December 2026',created_at:'2026-12-13T0'+(9-i%8)+':00:00Z',badge_class:i>9?'editorial':''})),spotlights:Array.from({length:4},(_,i)=>({...story,id:'person-'+i,name:'Community innovator '+i,headline:'The people creating possibilities for the next generation',body:[longText],summary:longText.slice(0,200),image_url:'team-ahanaf.jpg',featured_date:'12 December 2026',created_at:'2026-12-12T08:00:00Z'}))};
 fs.mkdirSync(path.join(root,'test-results'),{recursive:true});
 // Verify static assets/identity and removal of all known network tags across every HTML entry point.
 const html=fs.readdirSync(root).filter(f=>f.endsWith('.html'));
 for(const file of html){const s=fs.readFileSync(path.join(root,file),'utf8');assert.ok(!/monetag|n6wxm|vignette.min.js|12335948/i.test(s),file+' still contains external ads');assert.match(s,/favicon.svg\\?v=20261213/,file+' favicon');}
 const cases=['index.html','articles.html','article.html?id=news-0','story.html?id=person-0','about.html','contact.html','epaper.html'];
 for(const width of [1440,390])for(const file of cases){
  const t=await setup({width,rows:structuredClone(rows)});const hosts=[];t.page.on('request',r=>hosts.push(r.url()));await t.goto(file);
  assert.deepEqual(t.errors,[],file+' errors');assert.equal(hosts.some(u=>/n6wxm|monetag/.test(u)),false);
  const size=await t.page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));assert.ok(size.scroll<=size.width+1,file+' overflow '+width+': '+size.scroll);
  assert.ok(await t.page.locator('a[href="epaper.html"]').count(),file+' missing newspaper link');
  const logos=await t.page.locator('.masthead,.hover-nav-logo,.footer-logo,.site-menu-logo,.mobile-sidebar-logo').evaluateAll(nodes=>nodes.every(n=>n.querySelector('img[src^="logo-lockup.png"]')));assert.ok(logos,file+' old wordmark');
  if(file==='index.html'){
   assert.ok((await t.page.locator('#hero-newspaper-body').innerText()).includes('New ideas from Bangladesh'));
   assert.ok(await t.page.locator('.ad-rental').count());
   assert.match(await t.page.locator('.ad-rental').first().evaluate(n=>getComputedStyle(n).backgroundImage),/240, 253, 250/);
   assert.match(await t.page.locator('.ad-rental').first().innerText(),/AD PLACEMENT HERE/);assert.match(await t.page.locator('.ad-rental').first().innerText(),/1280 × 120/);
   assert.equal(await t.page.locator('.ad-rental').first().getAttribute('target'),null);
   await t.page.locator('.hero').screenshot({path:path.join(root,'test-results','news-hero-'+width+'.png')});
   await t.page.locator('.ad-rental').first().screenshot({path:path.join(root,'test-results','rental-'+width+'.png')});
  }
  if(file==='epaper.html'){
   assert.equal(await t.page.locator('.ep-sheet').count(),2);
   assert.equal(await t.page.locator('.ep-sheet-space:visible').count(),1);
   const ids=await t.page.locator('[data-story-id]').evaluateAll(nodes=>nodes.map(n=>n.dataset.storyId));assert.equal(new Set(ids).size,ids.length);
   assert.ok(!(await t.page.locator('#ep-pages').innerText()).includes('<p>'));
   const frontClipped=await t.page.locator('.ep-sheet-space:visible .ep-story').evaluateAll(nodes=>nodes.filter(n=>n.querySelector('.ep-read').getBoundingClientRect().bottom>n.getBoundingClientRect().bottom+1).map(n=>n.className));assert.deepEqual(frontClipped,[],'clipped front-page links');
   await t.page.locator('#ep-viewer').screenshot({path:path.join(root,'test-results','epaper-front-'+width+'.png')});
   const zoom=await t.page.locator('#ep-zoom-value').innerText();await t.page.locator('#ep-plus').click();assert.notEqual(await t.page.locator('#ep-zoom-value').innerText(),zoom);
   await t.page.locator('#ep-next').click();assert.equal(await t.page.locator('#ep-page-count').innerText(),'Page 2 of 2');await t.page.locator('#ep-fit').click();
   await t.page.locator('#ep-viewer').screenshot({path:path.join(root,'test-results','epaper-people-'+width+'.png')});
   const clipped=await t.page.locator('.ep-sheet-space:visible .ep-story').evaluateAll(nodes=>nodes.filter(n=>n.querySelector('.ep-read').getBoundingClientRect().bottom>n.getBoundingClientRect().bottom+1).map(n=>n.className));assert.deepEqual(clipped,[],'clipped story navigation');
   if(width===1440){await t.page.pdf({path:path.join(root,'test-results','epaper.pdf'),preferCSSPageSize:true,printBackground:true});}
  }
  await t.context.close();
 }
 // Live edits/deletions reflow both pages using the same public-content pipeline.
 {
  const data=structuredClone(rows),t=await setup({rows:data});await t.goto('epaper.html');data.news_articles[0].headline='UPDATED LIVE NEWSPAPER HEADLINE';await t.page.evaluate(()=>RiseSupabase.pullPublicContent());assert.ok((await t.page.locator('#ep-pages').innerText()).includes('UPDATED LIVE NEWSPAPER HEADLINE'));
  data.news_articles=[];data.spotlights=[];await t.page.evaluate(()=>RiseSupabase.pullPublicContent());assert.equal(await t.page.locator('[data-story-id]').count(),0);assert.equal(await t.page.locator('.ep-sheet').count(),2);assert.ok((await t.page.locator('#ep-update').innerText()).includes('No stories'));await t.context.close();
 }
 // A first visit during a database outage must not publish built-in sample stories.
 {
  const t=await setup({rows:{}});
  await t.context.route('**/rest/v1/news_articles?**',r=>r.fulfill({status:503,json:{message:'Unavailable'}}));
  await t.context.route('**/rest/v1/spotlights?**',r=>r.fulfill({status:503,json:{message:'Unavailable'}}));
  await t.goto('epaper.html');assert.equal(await t.page.locator('[data-story-id]').count(),0);assert.equal(await t.page.locator('.ep-sheet').count(),2);await t.context.close();
 }
 // Campaign media and links remain controlled by the Newsroom. Removal restores the invitation.
 {
  const data=structuredClone(rows);data.ad_campaigns=[{id:'direct-sponsor',name:'Direct sponsor',advertiser:'Local partner',title:'ADMIN SPONSOR CAMPAIGN',description:'Sponsor copy',status:'active',targets:['home_top','article_inline_1'],banner_size:'728x90',media_type:'image',media_url:'akif-profile.jpg',href:'https://example.invalid/sponsor',cta:'Visit sponsor'}];
  const t=await setup({rows:data});await t.goto('index.html');const ad=t.page.locator('[data-cloud-ad="direct-sponsor"]').first();assert.ok((await ad.innerText()).includes('ADMIN SPONSOR CAMPAIGN'));assert.equal(await ad.getAttribute('href'),'https://example.invalid/sponsor');assert.equal(await ad.evaluate(n=>n.classList.contains('ad-rental')),false);
  data.ad_campaigns=[];await t.page.evaluate(()=>RiseSupabase.pullPublicContent());assert.equal(await t.page.locator('[data-cloud-ad="direct-sponsor"]').count(),0);assert.ok(await t.page.locator('.ad-rental').count());await t.context.close();
  data.ad_campaigns=[{id:'inline',name:'Inline partner',title:'INLINE ADMIN AD',description:'Partner message',status:'active',targets:['article_inline_1'],href:'https://example.invalid/inline',media_type:'image',media_url:'akif-profile.jpg'}];
  const a=await setup({rows:data});await a.goto('article.html?id=news-0');assert.ok((await a.page.locator('[data-ad-placement="article_inline_1"]').innerText()).includes('INLINE ADMIN AD'));await a.context.close();
 }
 console.log('PASS: all-page tag/branding audit; 14 desktop/mobile page checks; hero/rental cards; two-page viewer, zoom, live edits/deletes and admin campaigns.');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
`;
new Function('require','__dirname',source.slice(0,marker)+suite)(require,__dirname);
