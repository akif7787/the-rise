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
    const articles=articlePool.map(a=>({id:'article:'+a.id,href:'article.html?id='+encodeURIComponent(a.id),title:plain(a.headline),topic:a.topic||'News',type:a.badgeClass==='editorial'?'Editorial':'News',date:a.date||'',stamp:a.publishedAt||'',author:a.author||'The Rise Desk',image:a.image||'',summary:plain(a.dek),body:plain(Array.isArray(a.body)?a.body.join(' '):a.body||'')}));
    const people=storyPool.map(s=>({id:'story:'+s.id,href:'story.html?id='+encodeURIComponent(s.id),title:plain(s.headline||s.name+' — '+s.achievement),topic:s.category||'People',type:'Spotlight',date:s.featuredDate||'',stamp:s.publishedAt||'',author:s.name||'The Rise Desk',image:s.localImage||s.image||'',summary:plain(s.summary||s.achievement),body:plain(Array.isArray(s.body)?s.body.join(' '):s.body||'')}));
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
    const paper=el('a','edition-paper-link');paper.href='epaper.html';paper.append(el('span','edition-kicker','THE DAILY READING EDITION'),el('strong','','Your newspaper. Two pages.'),el('span','','Read E-Newspaper ↗'));side.append(paper);grid.append(side);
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

  const paperRoot=document.getElementById('ep-pages');
  let zoom=1,pageIndex=0,fit=true,lastPaper='',day=dhakaDay();
  const W=1000,H=1414;
  function paperArticle(item,kind){
    const a=el('a','ep-story '+kind);a.href=item.href;a.dataset.storyId=item.id;
    a.append(el('div','ep-kicker',item.type.toUpperCase()+' / '+item.topic));
    if(kind==='ep-lead'||kind==='ep-feature')a.append(visual(item,'ep-photo'));
    a.append(el('h2','',item.title),meta(item));
    const summary=plain([item.summary,item.body].filter(Boolean).filter((x,i,list)=>!i||x!==list[0]).join(' '),kind==='ep-lead'?1500:kind==='ep-feature'?1800:kind==='ep-brief'?360:650);
    a.append(el('p','ep-excerpt',summary||'Read this story on The Rise.'),el('span','ep-read','Continue reading online ↗'));return a;
  }
  function paperHeader(number,subtitle){const header=el('header','ep-masthead');const line=el('div','ep-dateline');line.append(el('span','','DHAKA · BANGLADESH'),el('span','',editionDate()),el('span','','PAGE 0'+number));header.append(line);const logo=el('img','ep-logo');logo.src='logo-lockup.png?v=20261213';logo.alt='The Rise.';header.append(logo,el('p','ep-tagline','PEOPLE. PURPOSE. PROGRESS.'),el('div','ep-section-title',subtitle));return header;}
  function sheet(number,title){const space=el('div','ep-sheet-space');const page=el('section','ep-sheet');page.setAttribute('aria-label','Newspaper page '+number);page.append(paperHeader(number,title));const body=el('div','ep-content');page.append(body);const footer=el('footer','ep-foot');footer.append(el('span','','THERISEBD.COM · Daily reading edition'),el('span','','Published excerpts · Tap a story to read in full'),el('b','','0'+number));page.append(footer);space.append(page);return{space,page,body};}
  function emptyPaper(text){const empty=el('div','ep-empty');empty.append(el('h2','','More stories are on their way.'),el('p','',text));return empty;}
  function buildPaper(){
    if(!paperRoot)return;const pool=content(),signature=JSON.stringify(pool)+dhakaDay();if(signature===lastPaper)return;lastPaper=signature;
    const first=sheet(1,'THE FRONT PAGE / NEWS & IDEAS'),second=sheet(2,'PEOPLE / SPOTLIGHTS & PERSPECTIVES');
    const used=new Set();
    const take=(filter,n)=>{const next=pool.filter(x=>!used.has(x.id)&&filter(x)).slice(0,n);next.forEach(x=>used.add(x.id));return next;};
    const front=take(x=>x.type==='News',6);
    // If only profiles/editorials have been published, give them the front-page lead.
    if(!front.length)front.push(...take(()=>true,1));
    if(front.length){const leadRow=el('div','ep-front-row');leadRow.append(paperArticle(front[0],'ep-lead'));const rail=el('div','ep-rail');front.slice(1,3).forEach(x=>rail.append(paperArticle(x,'ep-rail-story')));if(!rail.children.length)rail.append(el('p','ep-section-note','Independent stories. Ideas with purpose. Discover more at therisebd.com.'));leadRow.append(rail);first.body.append(leadRow);const briefs=el('div','ep-briefs');front.slice(3).forEach(x=>briefs.append(paperArticle(x,'ep-brief')));first.body.append(briefs);}else first.body.append(emptyPaper('Published news will appear automatically in this edition.'));
    const features=take(x=>x.type==='Spotlight',1);if(!features.length)features.push(...take(x=>x.type==='Editorial',1));
    if(!features.length)features.push(...take(()=>true,1));
    const insights=take(x=>x.type==='Editorial',2);if(insights.length<2)insights.push(...take(x=>x.type==='Spotlight',2-insights.length));
    const more=take(()=>true,3);
    if(features.length){second.body.append(paperArticle(features[0],'ep-feature'));const row=el('div','ep-perspectives');insights.forEach(x=>row.append(paperArticle(x,'ep-rail-story')));second.body.append(row);const briefs=el('div','ep-briefs');more.forEach(x=>briefs.append(paperArticle(x,'ep-brief')));second.body.append(briefs);}else second.body.append(emptyPaper('Spotlights and editorial perspectives will appear here when published.'));
    paperRoot.replaceChildren(first.space,second.space);document.getElementById('ep-edition-date').textContent=editionDate();
    document.getElementById('ep-update').textContent=pool.length?'Live edition · Latest published stories, including earlier reports.':'No stories have been published yet.';
    sizePaper();
  }
  function sizePaper(){
    if(!paperRoot)return;const viewer=document.getElementById('ep-viewer');if(fit)zoom=Math.min(1,(viewer.clientWidth-32)/W);
    document.querySelectorAll('.ep-sheet-space').forEach((space,i)=>{space.hidden=i!==pageIndex;space.style.width=W*zoom+'px';space.style.height=H*zoom+'px';space.firstElementChild.style.transform='scale('+zoom+')';});
    document.getElementById('ep-zoom-value').textContent=Math.round(zoom*100)+'%';document.getElementById('ep-page-count').textContent='Page '+(pageIndex+1)+' of 2';
    document.getElementById('ep-prev').disabled=pageIndex===0;document.getElementById('ep-next').disabled=pageIndex===1;
    document.querySelectorAll('[data-ep-page]').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.epPage)===pageIndex)));
  }
  function switchPage(n){pageIndex=Math.max(0,Math.min(1,n));sizePaper();document.getElementById('ep-viewer').scrollTo(0,0);}
  if(paperRoot){
    document.getElementById('ep-prev').onclick=()=>switchPage(pageIndex-1);document.getElementById('ep-next').onclick=()=>switchPage(pageIndex+1);
    document.querySelectorAll('[data-ep-page]').forEach(b=>b.onclick=()=>switchPage(Number(b.dataset.epPage)));
    document.getElementById('ep-fit').onclick=()=>{fit=true;sizePaper();};
    for(const [id,delta] of [['ep-plus',.2],['ep-minus',-.2]])document.getElementById(id).onclick=()=>{fit=false;zoom=Math.max(.25,Math.min(2.5,zoom+delta));sizePaper();};
    document.getElementById('ep-print').onclick=()=>window.print();
    const fsBtn=document.getElementById('ep-fullscreen');
    const fsStage=document.getElementById('ep-reader-stage');
    if(fsBtn&&fsStage){
      const syncFs=()=>{
        const active=document.fullscreenElement===fsStage||fsStage.classList.contains('ep-is-fullscreen');
        document.body.classList.toggle('ep-is-fullscreen',active);
        fsBtn.setAttribute('aria-pressed',String(active));
        fsBtn.textContent=active?'✕ Exit Full Screen':'⛶ Full Screen';
        setTimeout(()=>{fit=true;sizePaper();},60);
      };
      fsBtn.onclick=async()=>{
        const active=document.fullscreenElement===fsStage||fsStage.classList.contains('ep-is-fullscreen');
        if(active){
          fsStage.classList.remove('ep-is-fullscreen');
          if(document.fullscreenElement&&document.exitFullscreen){try{await document.exitFullscreen();}catch(_){}}
          syncFs();
        }else{
          fsStage.classList.add('ep-is-fullscreen');
          if(fsStage.requestFullscreen){try{await fsStage.requestFullscreen();}catch(_){}}
          syncFs();
        }
      };
      document.addEventListener('fullscreenchange',()=>{
        if(document.fullscreenElement!==fsStage)fsStage.classList.remove('ep-is-fullscreen');
        syncFs();
      });
      document.addEventListener('keydown',e=>{
        if(e.key==='Escape'&&fsStage.classList.contains('ep-is-fullscreen')){
          fsStage.classList.remove('ep-is-fullscreen');
          syncFs();
        }
      });
    }
    document.getElementById('ep-viewer').addEventListener('keydown',e=>{if(e.target!==e.currentTarget)return;if(e.key==='ArrowRight'){e.preventDefault();switchPage(pageIndex+1);}if(e.key==='ArrowLeft'){e.preventDefault();switchPage(pageIndex-1);}});
    new ResizeObserver(()=>{if(fit)sizePaper();}).observe(document.getElementById('ep-viewer'));
  }
  function render(){renderHero();window.RiseDecorateAds();buildPaper();}
  window.RiseRenderers.push(render);render();
  setInterval(()=>{const today=dhakaDay();if(today!==day){day=today;render();}},60000);
})();
