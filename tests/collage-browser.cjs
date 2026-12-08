'use strict';
// Reuse the existing isolated browser fixture; every network request is intercepted.
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('./browser.cjs'), 'utf8');
const marker = source.indexOf(' let smoke=0;');
if (marker < 0) throw new Error('Browser fixture boundary changed.');
const suite = `
 const t=await setup({admin:true,width:1470});
 await t.goto('newsroom-secret.html');
 t.page.on('dialog',dialog=>dialog.accept());
 await t.page.locator('.nr-subtab[data-nr-tab="collage"]').click();
 await t.page.locator('#cl-canvas').waitFor({state:'visible'});
 await t.page.getByText('Starting layouts',{exact:true}).click();
 const click=action=>t.page.locator('[data-action="'+action+'"]').click();
 const downloadData=async(action)=>{const pending=t.page.waitForEvent('download',{timeout:10000});await click(action);let d;try{d=await pending;}catch(e){throw Error(action+': '+await t.page.locator('#cl-status').innerText()+' / '+e.message);}const stream=await d.createReadStream();const chunks=[];for await(const chunk of stream)chunks.push(chunk);return Buffer.concat(chunks);};
 const project=async()=>JSON.parse((await downloadData('save')).toString());
 await t.page.locator('[data-template="blank"]').click();
 await t.page.locator('#cl-photos').setInputFiles([path.join(root,'akif-profile.jpg'),path.join(root,'akif-profile.jpg')]);
 await t.page.waitForFunction(()=>document.querySelectorAll('#cl-layers li').length===2);
 await t.page.locator('#cl-logo').setInputFiles(path.join(root,'akif-profile.jpg'));
 await t.page.waitForFunction(()=>document.querySelectorAll('#cl-layers li').length===3);
 await click('text');
 await t.page.locator('#cl-text').fill('বাংলাদেশের নতুন গল্প');await t.page.locator('#cl-text').press('Tab');
 await t.page.locator('#cl-fontSize').fill('46');await t.page.locator('#cl-fontSize').press('Tab');
 await t.page.locator('#cl-color').fill('#123456');await t.page.locator('#cl-color').dispatchEvent('change');
 let p=await project();assert.equal(p.layers.length,4);assert.equal(p.layers[3].text,'বাংলাদেশের নতুন গল্প');assert.equal(p.layers[3].color,'#123456');assert.equal(Object.keys(p.assets).length,3);
 // Move and resize using actual pointer input, then test history.
 const r=await t.page.locator('#cl-canvas').boundingBox(),scale=r.width/p.width;
 const original=p.layers[3];
 await t.page.mouse.move(r.x+(original.x+100)*scale,r.y+(original.y+30)*scale);await t.page.mouse.down();await t.page.mouse.move(r.x+(original.x+160)*scale,r.y+(original.y+70)*scale);await t.page.mouse.up();
 let moved=await project();assert.ok(moved.layers[3].x>original.x+50);
 await click('undo');assert.equal((await project()).layers[3].x,original.x);await click('redo');
 await t.page.locator('#cl-layers .cl-layer-name').first().click();
 await t.page.locator('#cl-rotation').focus();for(let i=0;i<10;i++)await t.page.locator('#cl-rotation').press('ArrowRight');await t.page.locator('#cl-rotation').press('Tab');
 await click('duplicate');assert.equal((await project()).layers.length,5);await click('delete');assert.equal((await project()).layers.length,4);
 await t.page.locator('#cl-layers .cl-layer-name').first().click();await click('back');p=await project();assert.equal(p.layers[2].type,'text');
 const selectedRow=t.page.locator('#cl-layers li[aria-current="true"]');await selectedRow.getByRole('button',{name:/^Lock /}).click();assert.equal(await t.page.locator('#cl-text').isDisabled(),true);
 await click('delete');assert.equal((await project()).layers.length,4);await selectedRow.getByRole('button',{name:/^Unlock /}).click();
 await selectedRow.getByRole('button',{name:/^Hide /}).click();assert.equal((await project()).layers[2].visible,false);await selectedRow.getByRole('button',{name:/^Show /}).click();
 // Full-size export has PNG magic and exact IHDR dimensions; no selection UI is exported.
 const png=await downloadData('export');assert.equal(png.subarray(1,4).toString(),'PNG');assert.equal(png.readUInt32BE(16),1200);assert.equal(png.readUInt32BE(20),675);
 p=await project();await t.page.locator('[data-template="blank"]').click();
 await t.page.locator('#cl-open').setInputFiles({name:'roundtrip.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(p))});
 await t.page.waitForFunction(()=>document.querySelectorAll('#cl-layers li').length===4);assert.deepEqual((await project()).layers.map(l=>l.type),p.layers.map(l=>l.type));
 const bad={...p,layers:[{...p.layers[0],asset:'hostile'}],assets:{hostile:'https://evil.invalid/image.png'}};
 await t.page.locator('#cl-open').setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(bad))});
 await t.page.waitForFunction(()=>document.getElementById('cl-status').dataset.error==='true');assert.equal((await project()).layers.length,4);
 // AI integration: configuration errors preserve the canvas, generation is a preview until accepted.
 await t.page.locator('#cl-ai-prompt').fill('A layered newspaper portrait with torn paper');
 await click('generate');await t.page.waitForFunction(()=>!document.getElementById('cl-generate').disabled);assert.equal((await project()).layers.length,4);
 const encoded=await t.page.evaluate(()=>{const c=document.createElement('canvas');c.width=100;c.height=100;const x=c.getContext('2d');x.fillStyle='#d3a642';x.fillRect(0,0,100,100);return c.toDataURL('image/png').split(',')[1];});
 let aiBody;
 await t.page.route('**/api/collage-image',async route=>{if(route.request().method()==='GET')return route.fulfill({json:{ok:true,configured:true}});aiBody=route.request().postDataJSON();return route.fulfill({json:{ok:true,image:{mimeType:'image/png',data:encoded}}});});
 await click('ai-check');assert.match(await t.page.locator('#cl-ai-state').innerText(),/configured/);
 await t.page.locator('#cl-ai-files').setInputFiles([path.join(root,'akif-profile.jpg'),path.join(root,'akif-profile.jpg')]);await t.page.waitForFunction(()=>document.querySelectorAll('#cl-refs img').length===2);
 await click('generate');await t.page.locator('#cl-ai-result').waitFor({state:'visible'});assert.equal(aiBody.images.length,2);assert.equal((await project()).layers.length,4);
 await click('ai-background');await t.page.waitForFunction(()=>document.querySelectorAll('#cl-layers li').length===5);p=await project();assert.equal(p.layers[0].name,'AI background');assert.equal(p.layers[0].w,1200);
 await click('undo');assert.equal((await project()).layers.length,4);
 fs.mkdirSync(path.join(root,'test-results'),{recursive:true});
 for(const width of [1470,1024,768,390]){
  await t.page.setViewportSize({width,height:1000});
  const size=await t.page.evaluate(()=>({viewport:innerWidth,width:document.documentElement.scrollWidth,canvas:document.getElementById('cl-canvas').getBoundingClientRect().width}));
  assert.ok(size.width<=size.viewport+1,'editor overflow at '+width+': '+size.width);assert.ok(size.canvas>200,'canvas is usable at '+width);
  if(width===1470||width===390)await t.page.locator('#nr-tab-collage').screenshot({path:path.join(root,'test-results','collage-'+width+'.png')});
 }
 assert.deepEqual(t.errors,[]);assert.equal(t.requests.some(r=>r.method!=='GET'),false,'no live database writes');
 await t.context.close();
 console.log('PASS: collage uploads, Bengali text, pointer move, history, layers, PNG export, project roundtrip, invalid import, AI preview/errors and four responsive widths.');
 } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1});
`;
new Function('require','__dirname',source.slice(0,marker)+suite)(require,__dirname);
