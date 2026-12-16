'use strict';
/* Shared publication presentation. Uses the same hydrated, published records as the Newsroom. */
(() => {
  const el = (tag, cls, text) => { const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n; };
  const plain = (value,max) => RisePlainText(value,max);
  const dhakaDay = () => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dhaka',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const editionDate = () => new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Dhaka',weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(new Date());
  function content(){
    const state=window.RiseNewsroom?.load()||{};
    const articlePool=(state.publishedArticles||[]).filter(a=>!(state.deletedArticleIds||[]).includes(a.id));
    const storyPool=(state.publishedStories||[]).filter(s=>!(state.deletedStoryIds||[]).includes(s.id));
    const articles=articlePool.map(a=>({id:'article:'+a.id,href:(window.RiseArticleUrl?RiseArticleUrl(a):'article.html?id='+encodeURIComponent(a.id)),title:plain(a.headline),topic:a.topic||'News',type:a.badgeClass==='editorial'?'Editorial':'Article',date:a.date||'',stamp:a.publishedAt||'',author:a.author||'The Rise Desk',image:a.image||'',caption:plain(a.imageCaption),readTime:a.readTime||'',summary:plain(a.dek),body:plain(Array.isArray(a.body)?a.body.join(' '):a.body||'')}));
    const people=storyPool.map(s=>({id:'story:'+s.id,href:(window.RiseStoryUrl?RiseStoryUrl(s):'story.html?id='+encodeURIComponent(s.id)),title:plain(s.headline||s.name+' — '+s.achievement),topic:s.category||'People',type:'Spotlight',date:s.featuredDate||'',stamp:s.publishedAt||'',author:s.name||'The Rise Desk',image:s.localImage||s.image||'',caption:plain(s.imageCaption),readTime:'',summary:plain(s.summary||s.achievement),body:plain(Array.isArray(s.body)?s.body.join(' '):s.body||'')}));
    const all=[...articles,...people];
    return all.sort((a,b)=>{const t=x=>Date.parse(x.stamp||x.date)||0;return t(b)-t(a);});
  }
  function visual(item,cls){
    const frame=el('div',cls||'edition-photo');
    if(item.image){const img=el('img');img.src=RiseSafeMediaUrl(item.image);img.alt=item.title;img.loading='lazy';img.addEventListener('error',()=>{img.remove();frame.append(el('span','edition-fallback','the rise.'));},{once:true});frame.append(img);}
    else frame.append(el('span','edition-fallback','the rise.'));
    return frame;
  }
  function meta(item){return el('p','edition-meta',[item.author,item.date].filter(Boolean).join(' · '));}
  function storyCard(item,kind){
    const a=el('a','edition-card '+kind);a.href=item.href;
    if(kind!=='edition-brief')a.append(visual(item));
    const copy=el('div','edition-copy');copy.append(el('p','edition-kicker',item.type+' / '+item.topic),el(kind==='edition-lead'?'h2':'h3','',item.title));
    if(kind==='edition-lead')copy.append(el('p','edition-dek',plain(item.summary||item.body,220)));
    copy.append(meta(item));a.append(copy);return a;
  }
  function renderHero(){
    const grid=document.getElementById('edition-stories');if(!grid)return;
    document.getElementById('edition-date').textContent=editionDate();grid.replaceChildren();const pool=content();
    if(!pool.length){const empty=el('div','edition-empty');empty.append(el('h2','','The next story starts here.'),el('p','','Our latest news, ideas and people will appear here when published.'));const link=el('a','edition-read','Explore The Rise →');link.href='about.html';empty.append(link);grid.append(empty);return;}
    grid.append(storyCard(pool[0],'edition-lead'));
    const others=pool.slice(1),side=el('div','edition-side');
    if(others[0])side.append(storyCard(others[0],'edition-secondary'));
    others.slice(1,3).forEach(item=>side.append(storyCard(item,'edition-brief')));
    const paper=el('a','edition-paper-link');paper.href='epaper.html';paper.append(el('span','edition-kicker','THE DAILY READING EDITION'),el('strong','','Your daily newspaper.'),el('span','','Read today’s E-Newspaper ↗'));side.append(paper);grid.append(side);
  }
  // Only empty house-ad invitations are restyled. Admin campaigns retain their media and tracking.
  window.RiseDecorateAds = function(){
    document.querySelectorAll('.ad-slot').forEach(slot=>{
      if(slot.dataset.cloudAd||slot.dataset.directAd){slot.classList.remove('ad-rental');return;}
      const label=slot.querySelector('.ad-label');if(!label||!/^AD PLACEMENT HERE$/i.test(label.textContent.trim()))return;
      slot.classList.add('ad-rental');
      const size=slot.querySelector('.ad-size')?.textContent.trim()||'728 × 90 BANNER';
      const kind=slot.classList.contains('ad-skyscraper')||slot.classList.contains('story-sidebar-ad')?'sidebar':slot.classList.contains('ad-box')?'box':slot.classList.contains('ad-prefooter')?'footer':'banner';
      slot.dataset.rentalKind=kind;slot.href='advertise.html?placement='+encodeURIComponent(size)+'#ad-form';slot.removeAttribute('target');slot.removeAttribute('rel');
      slot.setAttribute('aria-label','Ad placement here. '+size+'. Rent this space.');
      if(slot.querySelector('.rental-copy'))return;
      const stamp=el('div','rental-stamp');stamp.append(el('span','ad-label','AD PLACEMENT HERE'),el('span','ad-size',size));
      const copy=el('div','rental-copy');copy.append(el('span','rental-eyebrow','A PLACE FOR YOUR NEXT BIG IDEA'),el('p','ad-title','Put your brand in the story.'),el('p','ad-text','Introduce your brand, course or campaign to readers exploring Bangladesh’s people and ideas.'));
      const contact=el('div','ad-contact');contact.append(el('span','ad-button ad-cta','Rent this space ↗'),el('span','rental-note','See formats & partnership details'));
      slot.replaceChildren(stamp,copy,contact);
    });
  };
  // Fill the booking form from a rental invitation, without submitting anything.
  const placement=new URLSearchParams(location.search).get('placement');
  if(placement&&document.getElementById('ad-slot')){
    const field=document.getElementById('ad-message');if(field&&!field.value)field.value='I am interested in this placement: '+placement.slice(0,160)+'.\n';
  }

  /* ===== E-Newspaper v2: boxed paper sheet (Prothom Alo style) =====
     The newspaper is one printed sheet inside a bordered viewer box.
     ALL controls live OUTSIDE the sheet (toolbar above the box): edition
     archive, page flip, zoom +/-, Fit, Full screen, Share, Print.
     Inside the sheet there are no buttons/chips/search — only masthead,
     headlines, photos, columns and printed labels. A story block is a
     plain link to the full story, with no button styling.
     Front page capacity is fixed (11 stories): newest first, so a new
     publish enters at the top and the oldest drops to page 2, then out
     to earlier editions. Overflow continues on page 2, 3… in the box.
     Builds automatically from published articles/spotlights/editorials
     grouped by Asia/Dhaka publish date; archive picks past editions. */
  const paperRoot=document.getElementById('ep-paper');
  const LAUNCH_DAY='2026-11-21';
  const FRONT_CAPACITY=11, PAGE_CAPACITY=12, SHEET_W=1120;
  const MONTHS={jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12};
  const CAT_COLORS={
    'policy & society':'#B45309','ai & tech':'#1D4ED8','science & research':'#0F766E',
    'climate & environment':'#15803D','startups & business':'#7C3AED','education & careers':'#0369A1',
    'health & public policy':'#BE123C','culture & youth':'#C026D3','world & diplomacy':'#334155',
    'analysis & opinion':'#92400E','editorial':'#92400E','spotlight':'#FF4D1A','people':'#FF4D1A',
    'research':'#0F766E','news':'#FF4D1A'
  };
  const CAT_PALETTE=['#FF4D1A','#0F766E','#1D4ED8','#B45309','#7C3AED','#BE123C','#0369A1','#15803D'];
  function catColor(name){
    const key=String(name||'').trim().toLowerCase();
    if(CAT_COLORS[key])return CAT_COLORS[key];
    let h=0;for(let i=0;i<key.length;i++)h=(h*31+key.charCodeAt(i))>>>0;
    return CAT_PALETTE[h%CAT_PALETTE.length];
  }
  function dhakaKey(date){
    try{return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dhaka',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);}
    catch(_){return date.toISOString().slice(0,10);}
  }
  function parseDisplayDay(value){
    const text=String(value||'').trim();if(!text)return '';
    let m=text.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
    if(m)return m[1]+'-'+String(m[2]).padStart(2,'0')+'-'+String(m[3]).padStart(2,'0');
    m=text.match(/(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\.?\s*,?\s*(\d{4})/);
    if(m&&MONTHS[m[2].slice(0,3).toLowerCase()])return m[3]+'-'+String(MONTHS[m[2].slice(0,3).toLowerCase()]).padStart(2,'0')+'-'+String(m[1]).padStart(2,'0');
    m=text.match(/([A-Za-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\s*,?\s*(\d{4})/);
    if(m&&MONTHS[m[1].slice(0,3).toLowerCase()])return m[3]+'-'+String(MONTHS[m[1].slice(0,3).toLowerCase()]).padStart(2,'0')+'-'+String(m[2]).padStart(2,'0');
    m=text.match(/(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})/);
    if(m)return m[3]+'-'+String(m[2]).padStart(2,'0')+'-'+String(m[1]).padStart(2,'0');
    const d=new Date(text);return isNaN(d)?'':dhakaKey(d);
  }
  function itemDay(item){
    if(item.stamp){const d=new Date(item.stamp);if(!isNaN(d))return dhakaKey(d);}
    return parseDisplayDay(item.date);
  }
  function dayLabel(day,style){
    const d=new Date(day+'T12:00:00Z');if(isNaN(d))return day;
    return new Intl.DateTimeFormat('en-GB',Object.assign({timeZone:'UTC'},style)).format(d);
  }
  function editionNumber(day){
    const diff=Math.round((Date.parse(day+'T00:00:00Z')-Date.parse(LAUNCH_DAY+'T00:00:00Z'))/86400000);
    return diff>=0?diff+1:0;
  }
  function readMins(item){
    if(item.readTime)return item.readTime;
    const words=(item.body||item.summary||'').split(/\s+/).filter(Boolean).length;
    return Math.max(1,Math.round(words/200))+' min read';
  }

  let day=dhakaDay();
  let selectedDay='',lastSignature='',lastUpdatedAt=null;
  let pageIdx=0,paperState=null;
  const params=new URLSearchParams(location.search);
  if(/^\d{4}-\d{2}-\d{2}$/.test(params.get('date')||''))selectedDay=params.get('date');
  if(/^\d+$/.test(params.get('page')||''))pageIdx=Math.max(0,parseInt(params.get('page'),10)-1);

  function editions(pool){
    const groups=new Map();
    pool.forEach(item=>{item.day=itemDay(item);});
    const dated=pool.filter(x=>x.day).map(x=>x.day).sort().reverse();
    const fallbackDay=dated[0]||dhakaKey(new Date());
    pool.forEach(item=>{
      const d=item.day||fallbackDay;item.day=d;
      if(!groups.has(d))groups.set(d,[]);
      groups.get(d).push(item);
    });
    return [...groups.entries()].sort((a,b)=>a[0]<b[0]?1:-1)
      .map(([d,items])=>({day:d,items}));
  }

  /* ----- printed pieces (no buttons inside the sheet) ----- */
  function kicker(item){
    const k=el('p','ep-kicker');
    const dot=el('span','ep-kicker-dot');dot.style.background=catColor(item.topic);
    k.append(dot,el('span','',item.type+' · '+item.topic));
    k.style.color=catColor(item.topic);
    return k;
  }
  function byline(item,showDate){
    const bits=[];
    if(item.author)bits.push('By '+item.author);
    if(showDate&&item.date)bits.push(item.date);
    bits.push(readMins(item));
    return el('p','ep-byline',bits.join('  ·  '));
  }
  function photo(item,cls){
    const fig=el('figure','ep-photo '+(cls||''));
    if(item.image){
      const img=el('img');img.src=RiseSafeMediaUrl(item.image);img.alt=item.title;img.loading='lazy';
      img.addEventListener('error',()=>{fig.classList.add('ep-photo-empty');img.remove();
        if(!fig.querySelector('.ep-photo-fallback'))fig.prepend(el('span','ep-photo-fallback','The Rise.'));},{once:true});
      fig.append(img);
    }else{
      fig.classList.add('ep-photo-empty');
      fig.append(el('span','ep-photo-fallback','The Rise.'));
    }
    if(item.caption)fig.append(el('figcaption','ep-caption',item.caption));
    return fig;
  }
  /* Whole story block is a plain link — printed paper, no button look. */
  function storyBlock(item,kind,opts){
    opts=opts||{};
    const card=el('a','ep-story '+kind);card.href=item.href;
    card.setAttribute('aria-label',item.title);
    card.append(kicker(item));
    if(opts.photo)card.append(photo(item));
    card.append(el(kind==='ep-lead'?'h2':'h3','ep-headline',item.title));
    card.append(byline(item,opts.showDate));
    const excerpt=plain(item.summary||item.body,opts.excerpt||260);
    if(excerpt)card.append(el('p','ep-excerpt',excerpt));
    if(opts.continued)card.append(el('p','ep-continued','Continued on therisebd.com →'));
    return card;
  }
  function printedRule(label,color){
    const head=el('div','ep-printed-rule');
    const bar=el('span','ep-section-bar');bar.style.background=color||'#FF4D1A';
    const h=el('h2','ep-section-title',label);h.style.color=color||'#17130E';
    head.append(bar,h);
    return head;
  }
  function fillerBox(kind,ordered){
    const box=el('div','ep-filler ep-filler-'+kind);
    if(kind==='index'){
      box.append(el('p','ep-filler-kicker','In this edition'));
      const list=el('ul','ep-index-list');
      ordered.slice(0,6).forEach(x=>{
        const li=el('li');const a=el('a','',x.title);a.href=x.href;li.append(a);list.append(li);
      });
      box.append(list);
    }else if(kind==='quote'){
      box.append(el('p','ep-filler-quote','“People. Purpose. Progress.”'),
        el('p','ep-filler-note','Stories, news & people on the rise — rooted in Bangladesh, open to the world.'));
    }else{
      box.append(el('p','ep-filler-kicker','The Rise E-Newspaper'),
        el('p','ep-filler-note','This paper builds itself every day from stories published in the Newsroom. New stories enter the front page automatically; older ones move inside.'),
        el('p','ep-filler-site','therisebd.com'));
    }
    return box;
  }

  function masthead(state){
    const mast=el('div','ep-masthead');
    const topLine=el('div','ep-mast-top');
    topLine.append(el('span','','DHAKA · BANGLADESH'),
      el('span','ep-mast-edition-label',state.isToday?"Today's Edition":'Latest Edition'),
      el('span','',state.num?'Edition No. '+state.num:''));
    mast.append(topLine);
    mast.append(el('p','ep-mast-name','The Rise.'));
    mast.append(el('p','ep-mast-tagline','Stories, News & People on the Rise'));
    const dateLine=el('div','ep-mast-date');
    dateLine.append(
      el('span','',dayLabel(state.day,{weekday:'long',day:'numeric',month:'long',year:'numeric'})),
      el('span','ep-mast-count',state.editionCount+(state.editionCount===1?' story':' stories')+' in this edition'),
      el('span','','therisebd.com'));
    mast.append(dateLine);
    if(!state.isToday&&state.editionCount){
      mast.append(el('p','ep-mast-note','No new story has been published today yet — showing the latest edition, '+
        dayLabel(state.day,{day:'numeric',month:'long',year:'numeric'})+'.'));
    }
    return mast;
  }
  function runningHead(state){
    const head=el('div','ep-running-head');
    head.append(el('span','ep-running-name','The Rise.'),
      el('span','',dayLabel(state.day,{weekday:'long',day:'numeric',month:'long',year:'numeric'})),
      el('span','',state.num?'Edition No. '+state.num:''));
    return head;
  }
  function sheetFoot(state){
    const foot=el('footer','ep-paper-foot');
    foot.append(el('span','','The Rise. · Stories, News & People on the Rise'),
      el('span','','Page '+(pageIdx+1)+' of '+state.pages.length),
      el('span','','therisebd.com/epaper.html'));
    return foot;
  }

  function renderSheet(){
    if(!paperRoot||!paperState)return;
    const state=paperState;
    pageIdx=Math.min(Math.max(0,pageIdx),state.pages.length-1);
    const items=state.pages[pageIdx];
    const frag=document.createDocumentFragment();
    const body=el('div','ep-sheet-body');
    if(pageIdx===0){
      frag.append(masthead(state));
      if(!state.ordered.length){
        const empty=el('div','ep-empty');
        empty.append(el('h2','','The first edition is on its way.'),
          el('p','','No stories have been published yet. As soon as the Newsroom publishes, this newspaper builds itself — no manual step needed.'));
        body.append(empty);
      }else{
        const lead=items[0],rail=items.slice(1,5),bottom=items.slice(5,FRONT_CAPACITY);
        const sparse=state.ordered.length<FRONT_CAPACITY;
        const top=el('div','ep-front-top'+(rail.length?'':' ep-front-solo'));
        top.append(storyBlock(lead,'ep-lead',{photo:true,excerpt:sparse?900:560,continued:true}));
        if(rail.length){
          const railEl=el('div','ep-rail');
          rail.forEach((x,i)=>railEl.append(storyBlock(x,'ep-rail-story',
            {photo:i===0&&!!x.image,excerpt:sparse?340:200,showDate:x.day!==state.day})));
          top.append(railEl);
        }
        body.append(top);
        body.append(printedRule(state.editionCount>5?'More from this edition':'More stories','#FF4D1A'));
        const grid=el('div','ep-bottom-grid');
        bottom.forEach(x=>grid.append(storyBlock(x,'ep-card',
          {photo:!!x.image,excerpt:sparse?320:220,showDate:x.day!==state.day})));
        /* Fill empty slots with printed boxes so the page is never half-blank */
        const fillers=['index','quote','about'];
        let f=0;
        while(grid.children.length<6&&f<fillers.length)grid.append(fillerBox(fillers[f++],state.ordered));
        body.append(grid);
      }
    }else{
      frag.append(runningHead(state));
      body.append(printedRule(pageIdx===1?'Inside pages':'More stories','#17130E'));
      const grid=el('div','ep-page-grid');
      items.forEach(x=>grid.append(storyBlock(x,'ep-card',
        {photo:!!x.image,excerpt:240,showDate:x.day!==state.day})));
      const fillers=['quote','about','index'];
      let f=0;
      while(grid.children.length%3!==0&&f<fillers.length)grid.append(fillerBox(fillers[f++],state.ordered));
      body.append(grid);
    }
    frag.append(body);
    frag.append(sheetFoot(state));
    paperRoot.replaceChildren(frag);
    syncPageControls();
    requestAnimationFrame(applyZoom);
  }

  function buildPaper(){
    if(!paperRoot)return;
    const pool=content();
    const eds=editions(pool);
    const today=dhakaKey(new Date());
    const days=eds.map(e=>e.day);
    if(!days.includes(selectedDay))selectedDay=days.includes(today)?today:(days[0]||today);
    const signature=JSON.stringify(pool.map(x=>[x.id,x.title,x.stamp,x.date]))+'|'+selectedDay+'|'+today;
    if(signature===lastSignature&&paperState)return;
    const dayChanged=paperState&&paperState.day!==selectedDay;
    lastSignature=signature;lastUpdatedAt=new Date();
    if(dayChanged)pageIdx=0;

    const edition=eds.find(e=>e.day===selectedDay)||{day:selectedDay,items:[]};
    const earlier=pool.filter(x=>x.day<selectedDay);
    /* Fixed-capacity pages, newest first: a new publish pushes the
       oldest front-page story to page 2, and so on. */
    const ordered=[...edition.items,...earlier];
    const pages=[];
    if(ordered.length){
      pages.push(ordered.slice(0,FRONT_CAPACITY));
      for(let i=FRONT_CAPACITY;i<ordered.length;i+=PAGE_CAPACITY)
        pages.push(ordered.slice(i,i+PAGE_CAPACITY));
    }else pages.push([]);
    paperState={day:selectedDay,isToday:selectedDay===today,num:editionNumber(selectedDay),
      editionCount:edition.items.length,ordered,pages};
    renderSheet();
    syncControls(eds,selectedDay,today);
  }

  /* ===== Controls OUTSIDE the box (toolbar in epaper.html) ===== */
  const $=id=>document.getElementById(id);
  let archiveSignature='';
  function syncControls(eds,day,today){
    const select=$('ep-archive');
    if(select){
      const sig=eds.map(e=>e.day+':'+e.items.length).join(',');
      if(sig!==archiveSignature){
        archiveSignature=sig;
        select.replaceChildren();
        if(!eds.length){
          const o=el('option','','No editions yet');o.value='';select.append(o);
        }
        eds.forEach(e=>{
          const o=el('option','',dayLabel(e.day,{weekday:'short',day:'numeric',month:'short',year:'numeric'})+
            (e.day===today?' · Today':'')+' · '+e.items.length+(e.items.length===1?' story':' stories'));
          o.value=e.day;select.append(o);
        });
      }
      select.value=day;
    }
    const days=eds.map(e=>e.day),idx=days.indexOf(day);
    const prev=$('ep-prev-edition'),next=$('ep-next-edition');
    if(prev)prev.disabled=idx<0||idx>=days.length-1;
    if(next)next.disabled=idx<=0;
    const stamp=$('ep-updated');
    if(stamp&&lastUpdatedAt){
      stamp.textContent='Updated '+new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Dhaka',hour:'numeric',minute:'2-digit',hour12:true}).format(lastUpdatedAt).toUpperCase()+' Dhaka · builds automatically from published stories';
    }
  }
  function syncPageControls(){
    const total=paperState?paperState.pages.length:1;
    const label=$('ep-page-label');
    if(label)label.textContent='Page '+(pageIdx+1)+' / '+total;
    const prev=$('ep-prev-page'),next=$('ep-next-page');
    if(prev)prev.disabled=pageIdx<=0;
    if(next)next.disabled=pageIdx>=total-1;
  }
  function goPage(next){
    if(!paperState)return;
    const target=Math.min(Math.max(0,next),paperState.pages.length-1);
    if(target===pageIdx)return;
    pageIdx=target;
    try{history.replaceState(null,'',location.pathname+'?date='+selectedDay+(pageIdx?'&page='+(pageIdx+1):''));}catch(_){}
    renderSheet();
    const stage=$('ep-stage');if(stage){stage.scrollTop=0;stage.scrollLeft=0;}
  }

  /* ===== Zoom / Fit / Full screen / pan ===== */
  let zoom=1; /* 1 = fit-to-width */
  function fitScale(){
    const stage=$('ep-stage');if(!stage)return 1;
    return Math.min(1.05,Math.max(0.1,(stage.clientWidth-28)/SHEET_W));
  }
  function applyZoom(){
    const stage=$('ep-stage'),wrap=$('ep-sheet-wrap');
    if(!stage||!wrap||!paperRoot)return;
    const scale=fitScale()*zoom;
    paperRoot.style.transform='scale('+scale+')';
    wrap.style.width=(SHEET_W*scale)+'px';
    wrap.style.height=(paperRoot.offsetHeight*scale)+'px';
    const out=$('ep-zoom-value');
    if(out)out.textContent=Math.round(zoom*100)+'%';
    stage.classList.toggle('ep-zoomed',zoom>1.01);
  }
  function setZoom(next,center){
    const stage=$('ep-stage');
    const before=fitScale()*zoom;
    zoom=Math.min(3.5,Math.max(0.5,next));
    applyZoom();
    if(stage&&center){
      const after=fitScale()*zoom,ratio=after/before;
      stage.scrollLeft=(stage.scrollLeft+center.x)*ratio-center.x;
      stage.scrollTop=(stage.scrollTop+center.y)*ratio-center.y;
    }
  }
  function fitPaper(){
    zoom=1;applyZoom();
    const stage=$('ep-stage');
    if(stage){stage.scrollTop=0;stage.scrollLeft=0;}
  }

  if(paperRoot){
    const select=$('ep-archive');
    const gotoDay=d=>{
      if(!d)return;
      selectedDay=d;pageIdx=0;lastSignature='';
      try{history.replaceState(null,'',location.pathname+'?date='+selectedDay);}catch(_){}
      buildPaper();fitPaper();
    };
    if(select)select.addEventListener('change',()=>gotoDay(select.value));
    const step=dir=>()=>{
      const days=[...select.options].map(o=>o.value).filter(Boolean);
      gotoDay(days[days.indexOf(selectedDay)+dir]);
    };
    $('ep-prev-edition')?.addEventListener('click',step(1));
    $('ep-next-edition')?.addEventListener('click',step(-1));
    $('ep-today')?.addEventListener('click',()=>{
      selectedDay=dhakaKey(new Date());pageIdx=0;lastSignature='';
      try{history.replaceState(null,'',location.pathname);}catch(_){}
      buildPaper();fitPaper();
    });
    $('ep-prev-page')?.addEventListener('click',()=>goPage(pageIdx-1));
    $('ep-next-page')?.addEventListener('click',()=>goPage(pageIdx+1));
    $('ep-zoom-in')?.addEventListener('click',()=>{
      const s=$('ep-stage');setZoom(zoom*1.25,s?{x:s.clientWidth/2,y:s.clientHeight/2}:null);});
    $('ep-zoom-out')?.addEventListener('click',()=>{
      const s=$('ep-stage');setZoom(zoom/1.25,s?{x:s.clientWidth/2,y:s.clientHeight/2}:null);});
    $('ep-fit')?.addEventListener('click',fitPaper);
    $('ep-fullscreen')?.addEventListener('click',()=>{
      const viewer=$('ep-viewer');if(!viewer)return;
      if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});
      else if(viewer.requestFullscreen)viewer.requestFullscreen().catch(()=>{});
    });
    document.addEventListener('fullscreenchange',()=>setTimeout(applyZoom,60));
    $('ep-print')?.addEventListener('click',()=>window.print());
    $('ep-share')?.addEventListener('click',async()=>{
      const url=location.origin+location.pathname+'?date='+selectedDay+(pageIdx?'&page='+(pageIdx+1):'');
      const data={title:'The Rise E-Newspaper — '+dayLabel(selectedDay,{day:'numeric',month:'long',year:'numeric'}),
        text:'Read today’s edition of The Rise — Stories, News & People on the Rise.',url};
      const status=$('ep-share-status');
      try{
        if(navigator.share){await navigator.share(data);return;}
        throw new Error('no-share');
      }catch(err){
        if(err&&err.name==='AbortError')return;
        try{await navigator.clipboard.writeText(url);if(status)status.textContent='Edition link copied.';}
        catch(_){if(status)status.textContent=url;}
      }
    });

    /* Pan by dragging (mouse), pinch to zoom (touch), Ctrl+wheel zoom.
       A real drag suppresses the story link click underneath. */
    const stage=$('ep-stage');
    if(stage){
      let drag=null,suppressClick=false;
      const pointers=new Map();let pinchDist=0;
      stage.addEventListener('pointerdown',e=>{
        pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
        if(pointers.size===2){
          const [a,b]=[...pointers.values()];
          pinchDist=Math.hypot(a.x-b.x,a.y-b.y);drag=null;
        }else if(e.pointerType==='mouse'&&zoom>1.01){
          drag={x:e.clientX,y:e.clientY,left:stage.scrollLeft,top:stage.scrollTop,moved:false};
        }
      });
      stage.addEventListener('pointermove',e=>{
        if(pointers.has(e.pointerId))pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
        if(pointers.size===2&&pinchDist){
          const [a,b]=[...pointers.values()];
          const dist=Math.hypot(a.x-b.x,a.y-b.y);
          if(dist>0){setZoom(zoom*(dist/pinchDist),
            {x:(a.x+b.x)/2-stage.getBoundingClientRect().left,
             y:(a.y+b.y)/2-stage.getBoundingClientRect().top});pinchDist=dist;}
          return;
        }
        if(!drag)return;
        const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
        if(Math.abs(dx)+Math.abs(dy)>6)drag.moved=true;
        if(drag.moved){stage.scrollLeft=drag.left-dx;stage.scrollTop=drag.top-dy;}
      });
      const endPointer=e=>{
        pointers.delete(e.pointerId);
        if(pointers.size<2)pinchDist=0;
        if(drag&&drag.moved)suppressClick=true;
        drag=null;
      };
      stage.addEventListener('pointerup',endPointer);
      stage.addEventListener('pointercancel',endPointer);
      stage.addEventListener('click',e=>{
        if(suppressClick){e.preventDefault();e.stopPropagation();suppressClick=false;}
      },true);
      stage.addEventListener('wheel',e=>{
        if(!e.ctrlKey&&!e.metaKey)return;
        e.preventDefault();
        const r=stage.getBoundingClientRect();
        setZoom(zoom*(e.deltaY<0?1.12:1/1.12),{x:e.clientX-r.left,y:e.clientY-r.top});
      },{passive:false});
      let resizeTimer=null;
      window.addEventListener('resize',()=>{
        clearTimeout(resizeTimer);resizeTimer=setTimeout(applyZoom,80);
      });
    }
  }

  function render(){renderHero();window.RiseDecorateAds();buildPaper();}
  window.RiseRenderers.push(render);render();
  setInterval(()=>{const today=dhakaKey(new Date());if(today!==day){day=today;lastSignature='';render();}},60000);
})();
