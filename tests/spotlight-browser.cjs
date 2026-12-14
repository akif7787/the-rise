'use strict';
// Reuse the isolated browser fixture: all HTTP requests, including Supabase writes, are mocked.
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('./browser.cjs'), 'utf8');
const marker = source.indexOf(' let smoke=0;');
if (marker < 0) throw Error('Browser fixture boundary changed');
const suite = String.raw`
 const data = {spotlights: Array.from({length:6}, (_, i) => ({...story,
  id:'portrait-'+i,name:['Arif Rahman','Nusrat Jahan','রায়হান আহমেদ','Maya Chowdhury','A very long achiever name with several words','Sadia Ahmed'][i],
  achievement:'Research and ideas that make a difference',color:['#C53636','#1D4ED8','#047857','#6335EB','#B45309','#164E63'][i],
  image_url:'akif-profile.jpg',is_featured:i===0,
  sources:[{label:'__rise_cutout',url:'spotlight-demo-'+(i%4+1)+'.png'},{label:'__rise_gallery',url:'akif-profile.jpg'},{label:'__rise_gallery',url:'team-ahanaf.jpg'},{label:'Evidence',url:'https://example.invalid/evidence'}],
  body:['The reason this person is in the spotlight.','Their work supports the community.','The impact of their work.','What comes next.']
 }))};
 fs.mkdirSync(path.join(root,'test-results'),{recursive:true});
 for (const width of [1440,1024,768,390,320]) {
  const t=await setup({width,rows:structuredClone(data)});await t.goto('index.html');
  const section=t.page.locator('#editors-pick'),cards=section.locator('.sp-cutout-card');
  assert.equal(await cards.count(),6);
  assert.equal(await cards.first().getAttribute('href'),'story.html?id=portrait-0');
  await section.scrollIntoViewIfNeeded();
  await t.page.waitForFunction(()=>document.querySelector('.sp-cutout-portrait').naturalWidth>0);
  assert.ok(await t.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'page overflow '+width);
  assert.ok(await section.locator('#sp-cutout-prev').isDisabled());
  await section.locator('#sp-cutout-next').click();
  await t.page.waitForFunction(()=>document.getElementById('sp-cutout-track').scrollLeft>50);
  await t.page.waitForTimeout(500);
  assert.ok(!(await section.locator('#sp-cutout-prev').isDisabled()));
  await cards.first().focus();await t.page.keyboard.press('End');
  await t.page.waitForTimeout(650);
  assert.equal(await t.page.evaluate(()=>document.activeElement.dataset.spId),'portrait-5');
  assert.ok(await section.locator('#sp-cutout-next').isDisabled(),JSON.stringify(await section.locator('.sp-cutout-track').evaluate(el=>({left:el.scrollLeft,width:el.clientWidth,total:el.scrollWidth,last:el.lastElementChild.offsetLeft,card:el.lastElementChild.offsetWidth}))));
  await t.page.keyboard.press('Home');await t.page.waitForTimeout(650);
  await cards.first().blur();await t.page.mouse.move(0,0);await t.page.waitForTimeout(500);
  assert.equal(await cards.first().locator('img').evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
  if(width===1440 || width===390){await section.screenshot({path:path.join(root,'test-results','spotlights-'+width+'.png')});}
  if(width===1440){
   await cards.first().hover();await t.page.waitForTimeout(500);
   assert.ok(await cards.first().evaluate(el=>new DOMMatrix(getComputedStyle(el).transform).a>1));
   await section.screenshot({path:path.join(root,'test-results','spotlights-hover.png')});
  }
  await cards.first().click();await t.page.waitForURL('**/story.html?id=portrait-0');
  await t.page.waitForFunction(()=>window.__RiseReady);
  assert.match(await t.page.locator('#story-article-root').innerText(),/The reason this person/);
  assert.equal(await t.page.locator('.story-inline-figure img').count(),2);
  assert.deepEqual(t.errors,[]);await t.context.close();
 }
 console.log('PASS: five responsive widths, native story links, hover growth, slider controls, keyboard and full-story gallery');
 {
  const rows=structuredClone(data),t=await setup({rows});await t.goto('index.html');
  rows.spotlights[0].name='Updated in Newsroom';rows.spotlights[0].color='#6335EB';rows.spotlights[0].sources[0].url='spotlight-demo-4.png';
  await t.page.evaluate(()=>window.__realtimeRefresh());
  await t.page.waitForFunction(()=>document.querySelector('.sp-cutout-name').textContent==='Updated in Newsroom');
  assert.ok((await t.page.locator('.sp-cutout-portrait').first().getAttribute('src')).endsWith('/spotlight-demo-4.png'));
  assert.equal(await t.page.locator('.sp-cutout-card').first().evaluate(el=>el.style.getPropertyValue('--sp-accent')),'#6335EB');
  rows.spotlights[0].sources=[];rows.spotlights[0].image_url='missing-portrait.png';
  await t.page.evaluate(()=>RiseSupabase.pullPublicContent());
  await t.page.locator('#editors-pick').scrollIntoViewIfNeeded();
  await t.page.waitForFunction(()=>!document.querySelector('.sp-cutout-card').querySelector('img'));
  assert.ok(await t.page.locator('.sp-cutout-mono-badge').first().isVisible());
  rows.spotlights=[];await t.page.evaluate(()=>RiseSupabase.pullPublicContent());
  assert.equal(await t.page.locator('.sp-cutout-card').count(),0);
  assert.ok(await t.page.locator('.sp-empty-box').isVisible());
  assert.deepEqual(t.errors,[]);await t.context.close();
 }
 {
  const t=await setup();await t.context.route('**/rest/v1/spotlights?**',r=>r.fulfill({status:503,json:{message:'Unavailable'}}));await t.goto('index.html');
  assert.equal(await t.page.locator('.sp-cutout-card').count(),0);await t.context.close();
 }
 console.log('PASS: live name/photo/colour changes, deleted/empty/outage state and missing-image fallback');
 {
  const rows={},t=await setup({admin:true,rows});await t.goto('newsroom-secret.html');await t.page.locator('[data-nr-tab="spotlights"]').first().click();
  await t.page.locator('#nr-spot-name').fill('Published person');await t.page.locator('#nr-spot-achievement').fill('Community research');
  await t.page.locator('#nr-spot-cutout').fill('spotlight-demo-1.png');await t.page.locator('#nr-spot-image').fill('akif-profile.jpg');
  await t.page.locator('#nr-spot-color').selectOption('#047857');await t.page.locator('#nr-spot-gallery').fill('team-ahanaf.jpg');
  await t.page.locator('#nr-spot-body').fill('Why we featured this person.\n\nThe story continues.');await t.page.locator('#nr-spot-submit-btn').click();
  await t.page.waitForFunction(()=>RiseNewsroom.load().publishedStories.length===1 && !document.body.classList.contains('nr-saving'));
  const id=rows.spotlights[0].id;
  assert.ok(rows.spotlights[0].sources.some(s=>s.label==='__rise_cutout'&&s.url==='spotlight-demo-1.png'));
  assert.ok(rows.spotlights[0].sources.some(s=>s.label==='__rise_gallery'&&s.url==='team-ahanaf.jpg'));
  const publicPage=await t.context.newPage();await publicPage.goto('https://rise.test/index.html');await publicPage.waitForFunction(()=>window.__RiseReady);
  assert.match(await publicPage.locator('#editors-pick').innerText(),/Published person/);
  await t.page.locator('[data-edit-story="'+id+'"]').click();
  assert.equal(await t.page.locator('#nr-spot-cutout').inputValue(),'spotlight-demo-1.png');
  await t.page.locator('#nr-spot-name').fill('Edited person');await t.page.locator('#nr-spot-cutout').fill('spotlight-demo-2.png');await t.page.locator('#nr-spot-color').selectOption('#6335EB');
  await t.page.locator('#nr-spot-submit-btn').click();await t.page.waitForFunction(()=>document.getElementById('nr-spot-pub-msg').textContent==='Spotlight updated live!');
  assert.equal(rows.spotlights.length,1);assert.equal(rows.spotlights[0].id,id);assert.equal(rows.spotlights[0].name,'Edited person');
  await publicPage.evaluate(()=>window.__realtimeRefresh());await publicPage.waitForFunction(()=>document.querySelector('.sp-cutout-name').textContent==='Edited person');
  assert.ok((await publicPage.locator('.sp-cutout-portrait').getAttribute('src')).endsWith('/spotlight-demo-2.png'));
  await t.page.locator('[data-del-story="'+id+'"]').click();await t.page.locator('#nr-modal-ok').click();
  await t.page.waitForFunction(()=>RiseNewsroom.load().publishedStories.length===0 && !document.body.classList.contains('nr-saving'));
  await publicPage.evaluate(()=>window.__realtimeRefresh());await publicPage.waitForFunction(()=>!document.querySelector('.sp-cutout-card'));
  assert.equal(rows.spotlights.length,0);assert.deepEqual(t.errors,[]);await t.context.close();
 }
 {
  const t=await setup({admin:true,failWrites:true,rows:structuredClone(data)});await t.goto('newsroom-secret.html');await t.page.locator('[data-nr-tab="spotlights"]').first().click();
  await t.page.locator('[data-edit-story="portrait-0"]').click();await t.page.locator('#nr-spot-name').fill('Rejected edit');await t.page.locator('#nr-spot-submit-btn').click();
  await t.page.locator('#nr-save-status').waitFor();assert.match(await t.page.locator('#nr-save-status').innerText(),/not saved/i);
  assert.equal(await t.page.locator('#nr-spot-name').inputValue(),'Rejected edit');
  assert.equal(await t.page.evaluate(()=>RiseNewsroom.load().publishedStories.find(s=>s.id==='portrait-0').name),'Arif Rahman');await t.context.close();
 }
 console.log('PASS: mocked Admin publish → homepage → edit → live update → delete, stable IDs and failed-write rollback');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
`;
new Function('require','__dirname',source.slice(0,marker)+suite)(require,__dirname);
