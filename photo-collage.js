'use strict';
(() => {
  const root = document.getElementById('nr-tab-collage');
  if (!root) return;
  const fonts = ['Hind Siliguri','Inter','Playfair Display','Barlow Condensed','Georgia','Arial'];
  const select = (items) => items.map(x => `<option value="${x}">${x}</option>`).join('');
  root.innerHTML = `
  <div class="cl-shell">
    <header class="cl-head"><div><p class="cl-kicker">THE RISE / CREATIVE DESK</p><h2>Photo Collage</h2><p class="cl-muted">Your photos. Your headline. Your composition.</p></div><div class="cl-toolbar">
      <button data-action="undo" id="cl-undo" title="Ctrl / Cmd + Z">Undo</button><button data-action="redo" id="cl-redo">Redo</button>
      <button data-action="save">Save project</button><label class="cl-upload">Open project<input id="cl-open" type="file" accept=".json,application/json" hidden></label>
      <button class="cl-primary" data-action="export">Download PNG</button></div></header>
    <div class="cl-layout">
      <aside class="cl-side">
        <details open><summary>Canvas &amp; palette</summary>
          <label for="cl-size">Canvas size</label><select id="cl-size"><option value="1200x675">Website · 1200 × 675</option><option value="1080x1080">Square · 1080 × 1080</option><option value="1080x1350">Portrait · 1080 × 1350</option><option value="1080x1920">Story · 1080 × 1920</option><option value="1200x630">Facebook · 1200 × 630</option><option value="custom">Custom size</option></select>
          <div class="cl-pair"><div><label for="cl-width">Width · px</label><input id="cl-width" type="number" min="400" max="2400" value="1200"></div><div><label for="cl-height">Height · px</label><input id="cl-height" type="number" min="400" max="2400" value="675"></div></div><button data-action="resize">Apply size</button>
          <div class="cl-pair"><div><label for="cl-bg">Background</label><input id="cl-bg" type="color" value="#e9e3d5"></div><div><label for="cl-accent">Accent / AI palette</label><input id="cl-accent" type="color" value="#c49b38"></div></div>
          <label for="cl-texture">Background texture</label><select id="cl-texture">${select(['paper','grain','plain','grid'])}</select>
        </details>
        <details open><summary>Add to composition</summary><div class="cl-stack">
          <label class="cl-upload">+ Photos / cutout PNGs<input id="cl-photos" type="file" accept="image/png,image/jpeg,image/webp" multiple hidden></label>
          <label class="cl-upload">+ Logo<input id="cl-logo" type="file" accept="image/png,image/jpeg,image/webp" hidden></label>
          <button data-action="text">+ Headline / text</button></div>
          <label for="cl-shape">Paper &amp; shapes</label><div class="cl-pair"><select id="cl-shape">${select(['paper','rectangle','circle','tape'])}</select><button data-action="shape">Add</button></div>
          <p class="cl-muted">Upload up to 12 photos at once. Transparent PNG/WebP keeps its cutout. Regular photos keep their background.</p>
        </details>
        <details><summary>Starting layouts</summary><div class="cl-stack">
          <button class="cl-template" data-template="newspaper"><strong>01 / Newsroom</strong><span>Torn paper · red headline · photo spaces</span></button>
          <button class="cl-template" data-template="vintage"><strong>02 / Vintage</strong><span>Midnight blue · mustard · paper layers</span></button>
          <button class="cl-template" data-template="concept"><strong>03 / Concept</strong><span>Warm paper · circular motif · clean title</span></button>
          <button data-template="blank">Blank canvas</button></div><p class="cl-muted">Layouts replace the canvas. Undo brings your design back. Add your own photos to complete them.</p>
        </details>
        <small>Projects save as editable files on your device. Download a project before leaving this page.</small>
      </aside>
      <main class="cl-center">
        <div class="cl-toolbar"><span class="cl-muted" id="cl-dimensions"></span><button data-action="deselect">Deselect</button><span class="cl-muted">Drag to move · corner to resize</span></div>
        <div class="cl-canvas-wrap"><canvas id="cl-canvas" width="1200" height="675" tabindex="0" aria-label="Collage canvas. Use the layer list and numeric controls to edit with a keyboard."></canvas></div>
        <p class="cl-muted">Arrow keys move the selected layer. Shift + arrow moves 10 px. Text stays editable; AI artwork is a single image layer.</p>
        <section class="cl-ai" aria-label="AI composition"><h3>AI Art Direction <span class="cl-muted">/ Gemini</span></h3>
          <p class="cl-muted" id="cl-ai-state">Manual editing is ready. Check AI connection when you want to generate.</p>
          <div class="cl-toolbar"><button data-action="ai-check">Check AI connection</button><label class="cl-upload">+ Reference images<input id="cl-ai-files" type="file" accept="image/png,image/jpeg,image/webp" multiple hidden></label><button data-action="ai-selected">Use selected photo</button></div>
          <div id="cl-refs" class="cl-ref-list"></div>
          <div class="cl-pair"><div><label for="cl-ai-style">Visual style</label><select id="cl-ai-style"><option value="newspaper">Newspaper collage</option><option value="vintage">Vintage editorial</option><option value="concept">Concept illustration</option><option value="custom">Custom direction</option></select></div><div><label for="cl-ai-aspect">AI image shape</label><select id="cl-ai-aspect">${select(['16:9','1:1','4:5','9:16','3:2'])}</select></div></div>
          <label for="cl-ai-prompt">Describe the composition · বাংলা বা English</label><textarea id="cl-ai-prompt" rows="4" maxlength="4000" placeholder="Subject, photo placement, mood, lighting, paper effects, objects to include or avoid…"></textarea>
          <p class="cl-preview-note cl-muted">Generate sends this prompt, palette and up to 4 reference images to Google. API usage may be charged. Add exact headlines and logos with the editor after generation.</p>
          <div class="cl-toolbar"><button class="cl-primary" id="cl-generate" data-action="generate">Generate preview</button><button id="cl-cancel" data-action="cancel-ai" hidden>Cancel waiting</button></div>
          <div id="cl-ai-result" class="cl-ai-preview" hidden><img id="cl-ai-img" alt="Generated composition preview"><div class="cl-toolbar"><button data-action="ai-layer">Add as photo layer</button><button data-action="ai-background">Add behind all layers</button><button data-action="ai-discard">Discard preview</button></div></div>
        </section>
      </main>
      <aside class="cl-side"><section><h3>Layers <span class="cl-muted">/ top first</span></h3><ul id="cl-layers" class="cl-layer-list"></ul><div class="cl-toolbar"><button data-action="forward">Forward</button><button data-action="back">Backward</button><button data-action="duplicate">Duplicate</button><button data-action="delete">Delete</button></div><p class="cl-muted">Use Hide and Lock to protect finished elements.</p></section>
      <section style="margin-top:20px"><h3>Selected layer</h3><p id="cl-empty" class="cl-muted">Select a layer to edit its details.</p>
        <fieldset id="cl-properties" hidden>
          <label for="cl-name">Layer name</label><input id="cl-name" data-prop="name" maxlength="80">
          <div class="cl-pair"><div><label for="cl-x">X · px</label><input id="cl-x" data-prop="x" type="number"></div><div><label for="cl-y">Y · px</label><input id="cl-y" data-prop="y" type="number"></div></div>
          <div class="cl-pair"><div><label for="cl-w">Width</label><input id="cl-w" data-prop="w" type="number" min="20" max="4800"></div><div><label for="cl-h">Height</label><input id="cl-h" data-prop="h" type="number" min="20" max="4800"></div></div>
          <label for="cl-rotation">Rotation · degrees</label><input id="cl-rotation" data-prop="rotation" type="range" min="-180" max="180">
          <label for="cl-opacity">Opacity · %</label><input id="cl-opacity" data-prop="opacity" type="range" min="0" max="100">
          <div class="cl-pair"><div><label for="cl-color">Fill / font color</label><input id="cl-color" data-prop="color" type="color"></div><div><label for="cl-shadow">Shadow</label><select id="cl-shadow" data-prop="shadow"><option value="none">None</option><option value="soft">Soft black</option><option value="hard">Hard black</option></select></div></div>
          <div id="cl-text-props"><label for="cl-text">Text / headline</label><textarea id="cl-text" data-prop="text" maxlength="2000" rows="4"></textarea>
            <label for="cl-font">Font family</label><select id="cl-font" data-prop="font">${select(fonts)}</select>
            <div class="cl-pair"><div><label for="cl-fontSize">Size · px</label><input id="cl-fontSize" data-prop="fontSize" type="number" min="10" max="240"></div><div><label for="cl-weight">Weight</label><select id="cl-weight" data-prop="weight">${select(['400','500','600','700','800'])}</select></div></div>
            <div class="cl-pair"><div><label for="cl-align">Alignment</label><select id="cl-align" data-prop="align">${select(['left','center','right'])}</select></div><div><label for="cl-italic">Style</label><select id="cl-italic" data-prop="italic"><option value="normal">Normal</option><option value="italic">Italic</option></select></div></div>
            <div class="cl-pair"><div><label for="cl-lineHeight">Line spacing</label><input id="cl-lineHeight" data-prop="lineHeight" type="number" min="1" max="2" step="0.05"></div><div><label for="cl-stroke">Outline · px</label><input id="cl-stroke" data-prop="stroke" type="number" min="0" max="8"></div></div>
            <label for="cl-strokeColor">Outline color</label><input id="cl-strokeColor" data-prop="strokeColor" type="color"><p class="cl-muted" id="cl-text-warning"></p>
          </div>
          <div id="cl-image-props"><label for="cl-fit">Image fit</label><select id="cl-fit" data-prop="fit">${select(['contain','cover'])}</select>
            <label for="cl-mask">Mask</label><select id="cl-mask" data-prop="mask">${select(['rectangle','circle','paper'])}</select>
            <label for="cl-zoom">Crop zoom</label><input id="cl-zoom" data-prop="zoom" type="range" min="1" max="3" step="0.05">
            <div class="cl-pair"><div><label for="cl-cropX">Crop X</label><input id="cl-cropX" data-prop="cropX" type="range" min="0" max="100"></div><div><label for="cl-cropY">Crop Y</label><input id="cl-cropY" data-prop="cropY" type="range" min="0" max="100"></div></div>
            <label for="cl-effect">Photo effect</label><select id="cl-effect" data-prop="effect">${select(['original','grayscale','sepia'])}</select>
            <label for="cl-contrast">Contrast · %</label><input id="cl-contrast" data-prop="contrast" type="range" min="50" max="200">
            <label for="cl-brightness">Brightness · %</label><input id="cl-brightness" data-prop="brightness" type="range" min="50" max="150">
            <label class="cl-upload">Replace this photo<input id="cl-replace" type="file" accept="image/png,image/jpeg,image/webp" hidden></label>
          </div>
        </fieldset></section></aside>
    </div><div id="cl-status" class="cl-status" role="status" aria-live="polite">Ready. Choose a layout or add photos to start.</div>
  </div>`;
  const $ = id => document.getElementById('cl-' + id);
  const canvas = $('canvas'), ctx = canvas.getContext('2d');
  let state = {version:1,width:1200,height:675,bg:'#e9e3d5',accent:'#c49b38',texture:'paper',layers:[]};
  let selected = null, dirty = false, history = [], future = [], drag = null, editStart = null, aiController = null, preview = null;
  const assets = new Map();
  let references = [];
  const uid = () => crypto.randomUUID();
  const snapshot = () => JSON.stringify(state);
  const current = () => state.layers.find(l=>l.id===selected);
  const clamp = (v,min,max) => Math.max(min,Math.min(max,v));
  const message = (text,error=false) => { $('status').textContent=text; $('status').dataset.error=String(error); };
  function remember(before=snapshot()) { if (before===snapshot() && arguments.length) return; history.push(before); if(history.length>30)history.shift(); future=[]; dirty=true; }
  function mutate(fn) { const before=snapshot(); fn(); remember(before); sync(); }
  function base(type, extra={}) { return {id:uid(),type,name:type,x:80,y:80,w:420,h:260,rotation:0,opacity:100,color:state.accent,shadow:'none',visible:true,locked:false,...extra}; }
  function textLayer(text,extra={}) { return base('text',{name:'Headline',text,font:'Hind Siliguri',fontSize:56,weight:'700',italic:'normal',align:'left',lineHeight:1.25,stroke:0,strokeColor:'#ffffff',color:'#152333',w:600,h:220,...extra}); }
  function add(layer) { if(state.layers.length>=40)throw Error('Use at most 40 layers in one project.'); mutate(()=>{state.layers.push(layer);selected=layer.id;}); }
  function maskPath(c,shape,w,h) {
    c.beginPath();
    if(shape==='circle')c.ellipse(w/2,h/2,w/2,h/2,0,0,Math.PI*2);
    else if(shape==='paper'||shape==='tape') {
      const step=w/30,tear=Math.min(h*.12,10);
      c.moveTo(0,tear/2);
      for(let i=0;i<=30;i++)c.lineTo(i*step,(Math.sin(i*19.7)+1)*tear/2);
      for(let i=30;i>=0;i--)c.lineTo(i*step,h-(Math.cos(i*13.2)+1)*tear/2);
      c.closePath();
    }else c.rect(0,0,w,h);
  }
  // Canvas text uses word wrapping, with grapheme fallback for long words and Bengali clusters.
  function lines(c,text,width) {
    const out=[];
    for(const para of text.split('\n')) {
      let line='';
      for(const word of para.split(/(\s+)/)) {
        if(c.measureText(line+word).width<=width){line+=word;continue;}
        if(line.trim()){out.push(line.trimEnd());line='';}
        if(c.measureText(word).width<=width){line=word.trimStart();continue;}
        const chars=typeof Intl.Segmenter==='function' ? Array.from(new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(word),p=>p.segment) : Array.from(word);
        for(const ch of chars){if(line&&c.measureText(line+ch).width>width){out.push(line);line='';}line+=ch;}
      }
      out.push(line.trimEnd());
    }
    return out;
  }
  function textFont(l) { return `${l.italic} ${l.weight} ${l.fontSize}px "${l.font}", sans-serif`; }
  function drawLayer(c,l) {
    if(!l.visible)return;
    c.save();c.translate(l.x+l.w/2,l.y+l.h/2);c.rotate(l.rotation*Math.PI/180);c.translate(-l.w/2,-l.h/2);c.globalAlpha=l.opacity/100;
    if(l.shadow!=='none'){c.shadowColor='#0008';c.shadowBlur=l.shadow==='soft'?18:0;c.shadowOffsetX=4;c.shadowOffsetY=6;}
    if(l.type==='image') {
      const img=assets.get(l.asset)?.image;
      if(img){
        maskPath(c,l.mask,l.w,l.h);c.clip();
        c.filter=`${l.effect==='grayscale'?'grayscale(1)':l.effect==='sepia'?'sepia(1)':''} contrast(${l.contrast}%) brightness(${l.brightness}%)`.trim();
        const scale=(l.fit==='cover'?Math.max(l.w/img.width,l.h/img.height):Math.min(l.w/img.width,l.h/img.height))*l.zoom;
        const w=img.width*scale,h=img.height*scale;
        c.drawImage(img,(l.w-w)*l.cropX/100,(l.h-h)*l.cropY/100,w,h);
      }
    }else if(l.type==='text'){
      c.font=textFont(l);c.textBaseline='top';c.fillStyle=l.color;c.textAlign=l.align;c.lineJoin='round';c.strokeStyle=l.strokeColor;c.lineWidth=l.stroke*2;
      const wrapped=lines(c,l.text,l.w),x=l.align==='center'?l.w/2:l.align==='right'?l.w:0;
      c.beginPath();c.rect(-10,-10,l.w+20,l.h+10);c.clip();
      wrapped.forEach((line,i)=>{const y=i*l.fontSize*l.lineHeight;if(y+l.fontSize>l.h)return;if(l.stroke)c.strokeText(line,x,y);c.fillText(line,x,y);});
    }else{c.fillStyle=l.color;maskPath(c,l.shape,l.w,l.h);c.fill();}
    c.restore();
  }
  function paint(c,selection=false) {
    c.clearRect(0,0,state.width,state.height);c.fillStyle=state.bg;c.fillRect(0,0,state.width,state.height);
    c.save();
    if(state.texture==='grid'){c.strokeStyle='#00000012';c.lineWidth=1;for(let x=0;x<state.width;x+=40){c.beginPath();c.moveTo(x,0);c.lineTo(x,state.height);c.stroke();}for(let y=0;y<state.height;y+=40){c.beginPath();c.moveTo(0,y);c.lineTo(state.width,y);c.stroke();}}
    if(state.texture==='paper'||state.texture==='grain'){
      let seed=13;for(let i=0;i<Math.min(20000,state.width*state.height/70);i++){seed=(seed*1664525+1013904223)>>>0;const x=seed%state.width;seed=(seed*1664525+1013904223)>>>0;const y=seed%state.height;c.fillStyle=i%2?'#0000000c':'#ffffff32';c.fillRect(x,y,state.texture==='paper'?3:1,1);}
    }
    c.restore();state.layers.forEach(l=>drawLayer(c,l));
    const l=current();if(selection&&l&&l.visible){c.save();c.translate(l.x+l.w/2,l.y+l.h/2);c.rotate(l.rotation*Math.PI/180);c.translate(-l.w/2,-l.h/2);c.strokeStyle='#21a59a';c.lineWidth=3;c.setLineDash(l.locked?[7,5]:[]);c.strokeRect(0,0,l.w,l.h);if(!l.locked){c.fillStyle='#ffffff';c.fillRect(l.w-8,l.h-8,16,16);c.strokeRect(l.w-8,l.h-8,16,16);}c.restore();}
  }
  function render(){if(canvas.width!==state.width)canvas.width=state.width;if(canvas.height!==state.height)canvas.height=state.height;paint(ctx,true);$('dimensions').textContent=`${state.width} × ${state.height} px · ${state.layers.length} layers`;}
  function renderList(){
    const ul=$('layers');ul.replaceChildren();
    [...state.layers].reverse().forEach(l=>{
      const li=document.createElement('li');li.className='cl-layer';li.setAttribute('aria-current',String(l.id===selected));
      const name=document.createElement('button');name.type='button';name.className='cl-layer-name';name.textContent=l.name;name.title=l.name;name.onclick=()=>{selected=l.id;sync();};li.append(name);
      for(const [prop,on,off] of [['visible','Hide','Show'],['locked','Unlock','Lock']]){const b=document.createElement('button');b.type='button';b.textContent=l[prop]?on:off;b.setAttribute('aria-label',`${b.textContent} ${l.name}`);b.onclick=()=>mutate(()=>{l[prop]=!l[prop];});li.append(b);}
      ul.append(li);
    });
  }
  function sync(){
    render();renderList();$('undo').disabled=!history.length;$('redo').disabled=!future.length;
    for(const k of ['bg','accent','texture'])$(k).value=state[k];$('width').value=state.width;$('height').value=state.height;
    const size=`${state.width}x${state.height}`;$('size').value=[...$('size').options].some(o=>o.value===size)?size:'custom';
    const l=current();$('empty').hidden=!!l;$('properties').hidden=!l;if(!l)return;
    $('properties').disabled=l.locked;
    $('text-props').hidden=l.type!=='text';$('image-props').hidden=l.type!=='image';
    root.querySelectorAll('[data-prop]').forEach(el=>{if(l[el.dataset.prop]!==undefined)el.value=l[el.dataset.prop];});
    if(l.type==='text'){ctx.font=textFont(l);$('text-warning').textContent=lines(ctx,l.text,l.w).length*l.fontSize*l.lineHeight>l.h?'Some text may be clipped. Increase the layer height or reduce font size.':'';}
  }
  function layout(kind){
    const w=state.width,h=state.height;
    mutate(()=>{
      state.layers=[];state.texture=kind==='blank'?'plain':'paper';state.bg=kind==='vintage'?'#31465c':'#e9e3d5';state.accent=kind==='newspaper'?'#c82e32':'#d5ac43';
      if(kind==='blank'){selected=null;return;}
      const shape=(s,x,y,sw,sh,color,rotation=0)=>state.layers.push(base('shape',{name:s==='paper'?'Torn paper':'Accent',shape:s,x:x*w,y:y*h,w:sw*w,h:sh*h,color,rotation}));
      if(kind==='newspaper'){shape('paper',.04,.13,.52,.37,'#faf6eb',-3);shape('rectangle',.64,.12,.28,.76,'#d1c9b8',5);shape('rectangle',.6,.18,.02,.64,state.accent,-8);}
      if(kind==='vintage'){shape('paper',.08,.12,.82,.26,'#e9ddc1',-2);shape('paper',.12,.49,.32,.38,'#d3c4a3',7);shape('circle',.57,.42,.29,.48,state.accent);shape('tape',.6,.13,.16,.06,state.accent,10);}
      if(kind==='concept'){shape('circle',.44,.05,.5,.84,'#e6bd59');shape('paper',.05,.66,.87,.26,'#f7f1e3',-2);}
      state.layers.push(textLayer('তোমার গল্প, তোমার কণ্ঠ।',{x:w*.08,y:h*(kind==='concept'?.72:.2),w:w*.45,h:h*.3,fontSize:Math.round(w*.04),color:kind==='newspaper'?'#b51e29':'#162735'}));
      state.layers.push(textLayer('THE RISE.',{name:'Brand',x:w*.06,y:h*.91,w:w*.35,h:h*.07,font:'Inter',fontSize:Math.round(w*.02),color:kind==='vintage'?'#f4e7ca':'#162735'}));
      selected=state.layers[state.layers.length-2].id;
    });
  }
  async function loadImage(src){return new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(Error('This image could not be opened. Use PNG, JPEG or WebP.'));image.src=src;});}
  async function normalize(file,max=1600,reference=false){
    if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>12*1024*1024)throw Error('Use PNG, JPEG or WebP files up to 12 MB.');
    const url=URL.createObjectURL(file);
    try{
      const img=await loadImage(url);if(img.width*img.height>50000000)throw Error('Image dimensions are too large. Resize it below 50 megapixels.');
      const c=document.createElement('canvas'),ratio=Math.min(1,max/Math.max(img.width,img.height));c.width=Math.round(img.width*ratio);c.height=Math.round(img.height*ratio);c.getContext('2d').drawImage(img,0,0,c.width,c.height);
      let data=c.toDataURL('image/webp',reference?.8:.92);
      if(reference&&data.length>950000){c.width=Math.round(c.width*.6);c.height=Math.round(c.height*.6);c.getContext('2d').drawImage(img,0,0,c.width,c.height);data=c.toDataURL('image/webp',.7);}
      if(data.length>(reference?1000000:5000000))throw Error('Image is too detailed. Please upload a smaller version.');
      return data;
    }finally{URL.revokeObjectURL(url);}
  }
  async function register(src){if(assets.size>=100)throw Error('Save and reopen your project to clear unused images.');const image=await loadImage(src),id=uid();assets.set(id,{src,image});return id;}
  function photoLayer(asset,name='Photo',extra={}){const img=assets.get(asset).image,w=Math.min(state.width*.48,img.width),h=w*img.height/img.width;return base('image',{name,asset,w,h:Math.min(h,state.height*.85),fit:'contain',mask:'rectangle',zoom:1,cropX:50,cropY:50,effect:'original',contrast:100,brightness:100,...extra});}
  async function upload(files,logo=false,replace=false){
    if(files.length>12||state.layers.length+(replace?0:files.length)>40)throw Error('Upload up to 12 images at a time and keep the project under 40 layers.');
    const target=replace?current():null;if(replace&&(!target||target.type!=='image'||target.locked))throw Error('Select an unlocked photo layer first.');
    for(const file of files){const src=await normalize(file),asset=await register(src);if(target){mutate(()=>{target.asset=asset;});break;}add(photoLayer(asset,file.name,{...(logo?{w:180,h:100,x:state.width-220,y:30}:{} )}));}
    message('Photos added. Select a layer to crop, rotate, mask or recolor it.');
  }
  function point(event){const r=canvas.getBoundingClientRect();return {x:(event.clientX-r.left)*state.width/r.width,y:(event.clientY-r.top)*state.height/r.height};}
  function local(p,l){const a=-l.rotation*Math.PI/180,dx=p.x-l.x-l.w/2,dy=p.y-l.y-l.h/2;return{x:dx*Math.cos(a)-dy*Math.sin(a)+l.w/2,y:dx*Math.sin(a)+dy*Math.cos(a)+l.h/2};}
  canvas.addEventListener('pointerdown',e=>{
    const p=point(e),active=current(),a=active?local(p,active):null,tolerance=14*state.width/canvas.getBoundingClientRect().width;
    const resize=active&&!active.locked&&active.visible&&Math.abs(a.x-active.w)<tolerance&&Math.abs(a.y-active.h)<tolerance;
    let l=resize?active:[...state.layers].reverse().find(l=>{const q=local(p,l);return l.visible&&!l.locked&&q.x>=0&&q.x<=l.w&&q.y>=0&&q.y<=l.h;});
    selected=l?.id||null;sync();if(!l)return;
    canvas.focus();canvas.setPointerCapture(e.pointerId);drag={id:l.id,start:p,layer:{...l},before:snapshot(),resize};e.preventDefault();
  });
  canvas.addEventListener('pointermove',e=>{
    if(!drag)return;const l=current(),p=point(e);if(!l)return;
    if(drag.resize){const a=-drag.layer.rotation*Math.PI/180,dx=p.x-drag.start.x,dy=p.y-drag.start.y,dw=dx*Math.cos(a)-dy*Math.sin(a),dh=dx*Math.sin(a)+dy*Math.cos(a);l.w=clamp(drag.layer.w+dw,20,4800);l.h=clamp(drag.layer.h+dh,20,4800);
      // Hold the opposite (rotated top-left) corner in place.
      const rad=-a,cx=(l.w-drag.layer.w)/2,cy=(l.h-drag.layer.h)/2;l.x=drag.layer.x+cx*Math.cos(rad)-cy*Math.sin(rad)-cx;l.y=drag.layer.y+cx*Math.sin(rad)+cy*Math.cos(rad)-cy;
    }else{l.x=clamp(Math.round(drag.layer.x+p.x-drag.start.x),-4800,4800);l.y=clamp(Math.round(drag.layer.y+p.y-drag.start.y),-4800,4800);}render();
  });
  function endDrag(){if(!drag)return;remember(drag.before);drag=null;sync();}
  canvas.addEventListener('pointerup',endDrag);canvas.addEventListener('pointercancel',endDrag);canvas.addEventListener('lostpointercapture',endDrag);
  const numeric={x:[-4800,4800],y:[-4800,4800],w:[20,4800],h:[20,4800],rotation:[-180,180],opacity:[0,100],fontSize:[10,240],lineHeight:[1,2],stroke:[0,8],zoom:[1,3],cropX:[0,100],cropY:[0,100],contrast:[50,200],brightness:[50,150]};
  root.querySelectorAll('[data-prop]').forEach(el=>{
    el.addEventListener('focus',()=>{editStart=snapshot();});
    el.addEventListener('input',()=>{const l=current(),key=el.dataset.prop;if(!l||l.locked)return;if(editStart===null)editStart=snapshot();l[key]=numeric[key]?clamp(Number(el.value)||0,...numeric[key]):el.value;render();});
    el.addEventListener('change',()=>{if(editStart!==null){remember(editStart);editStart=null;}sync();});
  });
  for(const key of ['bg','accent','texture'])$(key).addEventListener('change',()=>mutate(()=>{state[key]=$(key).value;}));
  $('size').addEventListener('change',()=>{if($('size').value!=='custom'){const [w,h]=$('size').value.split('x');$('width').value=w;$('height').value=h;}});
  const safe=fn=>async(...args)=>{try{await fn(...args);}catch(e){message(e.message||'This action could not finish.',true);}};
  for(const [id,logo,replace] of [['photos',false,false],['logo',true,false],['replace',false,true]])$(id).addEventListener('change',safe(async e=>{try{await upload([...e.target.files],logo,replace);}finally{e.target.value='';}}));
  function download(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),15000);}
  async function exportPNG(){await document.fonts.ready;const out=document.createElement('canvas');out.width=state.width;out.height=state.height;paint(out.getContext('2d'));const blob=await new Promise(r=>out.toBlob(r,'image/png'));if(!blob)throw Error('Export failed. Please try again.');download(blob,'the-rise-collage.png');message('PNG downloaded at full canvas resolution. Save the project separately to keep layers editable.');}
  function save(){const used={};state.layers.filter(l=>l.type==='image').forEach(l=>used[l.asset]=assets.get(l.asset).src);download(new Blob([JSON.stringify({...state,assets:used})],{type:'application/json'}),'the-rise-collage.json');dirty=false;message('Editable project downloaded. Open it here to continue later.');}
  function validateProject(p){
    const color=v=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v);
    const number=(v,a,b)=>typeof v==='number'&&Number.isFinite(v)&&v>=a&&v<=b;
    if(!p||p.version!==1||!number(p.width,400,2400)||!number(p.height,400,2400)||!Number.isInteger(p.width)||!Number.isInteger(p.height)||!color(p.bg)||!color(p.accent)||!['plain','paper','grain','grid'].includes(p.texture)||!Array.isArray(p.layers)||p.layers.length>40||!p.assets||typeof p.assets!=='object')throw Error('This is not a supported Photo Collage project.');
    const clean={version:1,width:p.width,height:p.height,bg:p.bg,accent:p.accent,texture:p.texture,layers:[]};
    for(const l of p.layers){
      if(!l||!['text','image','shape'].includes(l.type)||typeof l.name!=='string'||l.name.length>80||!color(l.color)||!['none','soft','hard'].includes(l.shadow)||typeof l.visible!=='boolean'||typeof l.locked!=='boolean')throw Error('Project contains an invalid layer.');
      for(const k of ['x','y','w','h','rotation','opacity'])if(!number(l[k],...numeric[k]))throw Error('Project contains an invalid layer size.');
      const copy=base(l.type,{name:l.name,x:l.x,y:l.y,w:l.w,h:l.h,rotation:l.rotation,opacity:l.opacity,color:l.color,shadow:l.shadow,visible:l.visible,locked:l.locked});
      if(l.type==='text'){
        if(typeof l.text!=='string'||l.text.length>2000||!fonts.includes(l.font)||!['400','500','600','700','800'].includes(l.weight)||!['normal','italic'].includes(l.italic)||!['left','center','right'].includes(l.align)||!color(l.strokeColor))throw Error('Project text settings are invalid.');
        for(const k of ['fontSize','lineHeight','stroke'])if(!number(l[k],...numeric[k]))throw Error('Project typography is invalid.');
        for(const k of ['text','font','weight','italic','align','strokeColor','fontSize','lineHeight','stroke'])copy[k]=l[k];
      }else if(l.type==='image'){
        if(typeof l.asset!=='string'||!Object.hasOwn(p.assets,l.asset)||typeof p.assets[l.asset]!=='string'||p.assets[l.asset].length>5000000||!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(p.assets[l.asset])||!['contain','cover'].includes(l.fit)||!['rectangle','circle','paper'].includes(l.mask)||!['original','grayscale','sepia'].includes(l.effect))throw Error('Project image settings are invalid.');
        for(const k of ['zoom','cropX','cropY','contrast','brightness'])if(!number(l[k],...numeric[k]))throw Error('Project crop settings are invalid.');
        for(const k of ['asset','fit','mask','effect','zoom','cropX','cropY','contrast','brightness'])copy[k]=l[k];
      }else{if(!['paper','rectangle','circle','tape'].includes(l.shape))throw Error('Project shape is invalid.');copy.shape=l.shape;}
      clean.layers.push(copy);
    }
    return clean;
  }
  $('open').addEventListener('change',safe(async e=>{
    const file=e.target.files[0];e.target.value='';if(!file)return;if(file.size>35*1024*1024)throw Error('Project must be smaller than 35 MB.');
    const p=JSON.parse(await file.text()),clean=validateProject(p),incoming=new Map();
    for(const l of clean.layers.filter(l=>l.type==='image'))if(!incoming.has(l.asset)){const image=await loadImage(p.assets[l.asset]);if(image.width*image.height>50000000)throw Error('Project image is too large.');incoming.set(l.asset,{src:p.assets[l.asset],image});}
    if(dirty&&!confirm('Replace the current design? Download your project first if you want to keep it.'))return;
    assets.clear();incoming.forEach((v,k)=>assets.set(k,v));state=clean;history=[];future=[];selected=null;dirty=false;sync();message('Project restored. All layers remain editable.');
  }));
  function renderRefs(){const box=$('refs');box.replaceChildren();references.forEach((src,i)=>{const div=document.createElement('div');div.className='cl-ref';const img=document.createElement('img');img.src=src;img.alt=`Reference ${i+1}`;const b=document.createElement('button');b.type='button';b.textContent='×';b.setAttribute('aria-label',`Remove reference ${i+1}`);b.onclick=()=>{references.splice(i,1);renderRefs();};div.append(img,b);box.append(div);});}
  $('ai-files').addEventListener('change',safe(async e=>{const files=[...e.target.files];e.target.value='';if(references.length+files.length>4)throw Error('AI accepts up to four references. Remove one before adding more.');for(const f of files)references.push(await normalize(f,1000,true));renderRefs();}));
  async function token(){const token=await window.RiseSupabase?.getAccessToken();if(!token)throw Error('Sign in to the Newsroom to use AI.');return token;}
  async function checkAI(){if(location.protocol==='file:')throw Error('AI needs the hosted site or a local API server. Manual editing works here.');const response=await fetch('/api/collage-image',{headers:{Authorization:'Bearer '+await token()}});const data=await response.json();if(!response.ok)throw Error(data.error||'AI status could not be checked.');$('ai-state').textContent=data.configured?'AI is configured. Generate a preview when ready.':'AI is not configured yet. Manual editing and exporting are available.';}
  async function generate(){
    if(aiController)return;if(location.protocol==='file:')throw Error('Open the hosted Newsroom to use AI. Manual editing works here.');
    const prompt=$('ai-prompt').value.trim();if(!prompt)throw Error('Describe the composition you want to create.');
    const controller=new AbortController();aiController=controller;$('generate').disabled=true;$('cancel').hidden=false;$('ai-state').textContent='Generating your preview…';
    const timeout=setTimeout(()=>controller.abort(),115000);
    try{
      const auth=await token();
      const images=references.map(src=>({mimeType:src.slice(5,src.indexOf(';')),data:src.split(',')[1]}));
      const response=await fetch('/api/collage-image',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+auth},signal:controller.signal,body:JSON.stringify({prompt,images,style:$('ai-style').value,aspect:$('ai-aspect').value,background:state.bg,accent:state.accent})});
      const data=await response.json().catch(()=>({}));if(!response.ok)throw Error(data.error||'AI is unavailable. Please check your server configuration.');
      if(controller.signal.aborted)return;if(!data.image||!['image/png','image/jpeg','image/webp'].includes(data.image.mimeType)||typeof data.image.data!=='string')throw Error('AI returned an invalid image.');
      const candidate=`data:${data.image.mimeType};base64,${data.image.data}`;await loadImage(candidate);preview=candidate;$('ai-img').src=preview;$('ai-result').hidden=false;$('ai-state').textContent='Preview ready. Add it to your composition or refine the prompt and try again.';message('AI preview ready. Your canvas is unchanged until you add it.');
    }catch(e){$('ai-state').textContent=controller.signal.aborted?'Stopped waiting. Google may still finish and charge for the request.':e.message;if(!controller.signal.aborted)throw e;}
    finally{clearTimeout(timeout);aiController=null;$('generate').disabled=false;$('cancel').hidden=true;}
  }
  const actions={
    undo(){if(!history.length)return;future.push(snapshot());state=JSON.parse(history.pop());selected=null;dirty=true;sync();},
    redo(){if(!future.length)return;history.push(snapshot());state=JSON.parse(future.pop());selected=null;dirty=true;sync();},
    text(){add(textLayer('তোমার শিরোনাম এখানে'));},shape(){add(base('shape',{name:$('shape').value,shape:$('shape').value}));},
    deselect(){selected=null;sync();},
    resize(){const w=Number($('width').value),h=Number($('height').value);if(!Number.isInteger(w)||!Number.isInteger(h)||w<400||h<400||w>2400||h>2400)throw Error('Choose whole-number dimensions between 400 and 2400 px.');mutate(()=>{const sx=w/state.width,sy=h/state.height;state.layers.forEach(l=>{l.x=clamp(l.x*sx,-4800,4800);l.y=clamp(l.y*sy,-4800,4800);l.w=clamp(l.w*sx,20,4800);l.h=clamp(l.h*sy,20,4800);if(l.fontSize)l.fontSize=clamp(l.fontSize*Math.min(sx,sy),10,240);});state.width=w;state.height=h;});},
    forward(){const l=current(),i=state.layers.indexOf(l);if(l&&!l.locked&&i<state.layers.length-1)mutate(()=>{[state.layers[i],state.layers[i+1]]=[state.layers[i+1],l];});},
    back(){const l=current(),i=state.layers.indexOf(l);if(l&&!l.locked&&i>0)mutate(()=>{[state.layers[i],state.layers[i-1]]=[state.layers[i-1],l];});},
    duplicate(){const l=current();if(l)add({...l,id:uid(),name:l.name.slice(0,72)+' copy',x:l.x+24,y:l.y+24,locked:false});},
    delete(){const l=current();if(l&&!l.locked)mutate(()=>{state.layers=state.layers.filter(x=>x.id!==l.id);selected=null;});},save,export:exportPNG,
    'ai-check':checkAI,generate,
    'cancel-ai'(){aiController?.abort();},
    async 'ai-selected'(){const l=current();if(!l||l.type!=='image')throw Error('Select a photo layer first.');if(references.length>=4)throw Error('Use at most four references.');const response=await fetch(assets.get(l.asset).src);references.push(await normalize(await response.blob(),1000,true));renderRefs();},
    async 'ai-layer'(){if(!preview)return;const asset=await register(preview);add(photoLayer(asset,'AI composition'));message('AI artwork added as one photo layer. Add your headline and logo separately.');},
    async 'ai-background'(){if(!preview)return;if(state.layers.length>=40)throw Error('Use at most 40 layers.');const asset=await register(preview);mutate(()=>{const l=photoLayer(asset,'AI background',{x:0,y:0,w:state.width,h:state.height,fit:'cover'});state.layers.unshift(l);selected=l.id;});},
    'ai-discard'(){preview=null;$('ai-img').removeAttribute('src');$('ai-result').hidden=true;}
  };
  root.querySelectorAll('[data-action]').forEach(b=>{b.type='button';b.addEventListener('click',safe(()=>actions[b.dataset.action]()));});
  root.querySelectorAll('[data-template]').forEach(b=>b.addEventListener('click',()=>{if(!dirty||confirm('Replace the current canvas with this layout? You can undo this change.')){layout(b.dataset.template);message('Layout applied. Add your photos and edit the headline.');}}));
  root.addEventListener('keydown',e=>{
    if(e.target.matches('input,textarea,select'))return;
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();e.shiftKey?actions.redo():actions.undo();return;}
    if(e.target!==canvas)return;
    if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();const l=current(),step=e.shiftKey?10:1;if(l&&!l.locked)mutate(()=>{if(e.key==='ArrowLeft')l.x-=step;if(e.key==='ArrowRight')l.x+=step;if(e.key==='ArrowUp')l.y-=step;if(e.key==='ArrowDown')l.y+=step;});}
    if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();actions.delete();}
  });
  window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
  layout('vintage');history=[];dirty=false;sync();document.fonts.ready.then(render);document.fonts.addEventListener('loadingdone',render);
})();
