"use strict";
/* Set before Lenis/renderers: native restoration must not fight the
   reload restore below (script.js itself loads late, after the cloud
   pull in site-bootstrap.js, so this is as early as this file can act). */
try { if ('scrollRestoration' in history) history.scrollRestoration = 'manual'; } catch (e) {}

/* ===== Pro1: pretty slugs, canonical URLs ===== */
function RiseSlugify(value) {
  var slug = String(value || '').toLowerCase().normalize('NFKD')
    .replace(/[̀-ͯ]/g, '').replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (slug.length > 80) slug = slug.slice(0, 80).replace(/-[^-]*$/, '');
  return slug || 'story';
}
/* Exact copy of lib/news-data.js uniqueSlugs: walk the list in order,
   base = stored slug (slugified) or slugified title; the first row with
   a base keeps it, later duplicates get base + '-' + first 6 alphanumerics
   of their id. Stored slug wins, so renaming a headline keeps the URL. */
function RiseSlugMap(list, titleOf) {
  var seen = {}, map = {};
  (list || []).forEach(function (row) {
    if (!row) return;
    var stored = row.slug ? RiseSlugify(row.slug) : '';
    var base = stored || RiseSlugify(titleOf(row));
    var slug = base;
    if (seen[base] && seen[base] !== row.id) {
      slug = base + '-' + String(row.id).replace(/[^a-z0-9]/gi, '').slice(0, 6).toLowerCase();
    }
    seen[base] = row.id;
    map[String(row.id)] = slug;
  });
  return map;
}
function RiseItemSlug(item, list, titleOf, fallback) {
  if (!item) return fallback;
  var rows = (list || []).slice();
  if (!rows.some(function (x) { return x && String(x.id) === String(item.id); })) rows.push(item);
  return RiseSlugMap(rows, titleOf)[String(item.id)] || fallback;
}
function RiseArticleSlug(article) {
  var list = (typeof newsArticles !== 'undefined') ? newsArticles : [];
  return RiseItemSlug(article, list, function (a) { return a.headline || a.title; }, 'article');
}
function RiseStorySlug(story) {
  var list = (typeof stories !== 'undefined') ? stories : [];
  return RiseItemSlug(story, list, function (x) { return x.name || x.headline; }, 'story');
}
/* Stored-XSS guards for dashboard-controlled values used in class/style/
   innerHTML contexts. Text-node contexts stay textContent as before. */
function RiseSafeClass(value, fallback) {
  var tokens = String(value || '').split(/\s+/).filter(function (t) { return /^[a-zA-Z0-9_-]+$/.test(t); });
  return tokens.length ? tokens.join(' ') : (fallback || '');
}
function RiseSafeColor(value, fallback) {
  var v = String(value || '').trim();
  if (/^#[0-9a-f]{3,8}$/i.test(v)) return v;
  if (/^(rgb|rgba|hsl|hsla)\([0-9.,%\s/]+\)$/i.test(v)) return v;
  if (/^[a-z]+$/i.test(v)) return v;
  return fallback || '#111827';
}
function RiseSafeMonogram(value, name) {
  var clean = String(value || '').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 3).toUpperCase();
  if (clean) return clean;
  return String(name || 'TR').split(/\s+/).map(function (w) { return w[0] || ''; }).join('')
    .replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase() || 'TR';
}
function RiseAdsHidden() {
  if (document.documentElement.classList.contains('rise-ads-hidden')) return true;
  try {
    var st = (window.RiseNewsroom && window.RiseNewsroom.load()) || {};
    return Boolean(st.hideAdPlacements || (st.partnershipConfig && st.partnershipConfig.hideAdPlacements));
  } catch (e) { return false; }
}
function RiseDashboardCategories() {
  try {
    var list = (window.RiseNewsroom && window.RiseNewsroom.getCategories) ? window.RiseNewsroom.getCategories() : [];
    var seen = {}, out = [];
    (Array.isArray(list) ? list : []).forEach(function (c) {
      var name = String(c || '').trim();
      var key = name.toLocaleLowerCase();
      if (name && !seen[key]) { seen[key] = true; out.push(name); }
    });
    return out;
  } catch (e) { return []; }
}
/* Job/ambassador deadline expiry: parse free-text dates (ISO, 20/12/2026,
   20 Dec 2026, December 20 2026, optional time). A deadline before today
   in Asia/Dhaka is expired; unparseable text ("Rolling") never expires. */
function RiseDeadlineExpired(value) {
  var text = String(value || '').trim();
  if (!text) return false;
  var y, m, d, match;
  var months = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  if ((match = text.match(/(\d{4})-(\d{1,2})-(\d{1,2})/))) { y = +match[1]; m = +match[2]; d = +match[3]; }
  else if ((match = text.match(/(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})/))) { d = +match[1]; m = +match[2]; y = +match[3]; }
  else if ((match = text.match(/(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\.?\s*,?\s*(\d{4})/)) && months[match[2].slice(0, 3).toLowerCase()]) {
    d = +match[1]; m = months[match[2].slice(0, 3).toLowerCase()]; y = +match[3];
  } else if ((match = text.match(/([A-Za-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\s*,?\s*(\d{4})/)) && months[match[1].slice(0, 3).toLowerCase()]) {
    m = months[match[1].slice(0, 3).toLowerCase()]; d = +match[2]; y = +match[3];
  } else return false;
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return false;
  var deadline = y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  var today;
  try {
    today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  } catch (e) { today = new Date().toISOString().slice(0, 10); }
  return deadline < today;
}
function RiseIsLiveHost() { return /(^|\.)therisebd\.com$/i.test(location.hostname); }
/* Clean URLs (20261218-cvfield1): markup keeps .html hrefs so file:// and
   localhost testing keep working; on therisebd.com only, internal links
   are rewritten to clean paths (/careers, /ambassador, ...) keeping the
   query string and hash, and the address bar is cleaned the same way.
   vercel.json 301-redirects old .html URLs to the clean ones. */
function RiseCleanPath(pathname, search, hash) {
  var m = String(pathname || '').match(/^\/(?:([a-z0-9_-]+)\.html)?$/i);
  if (!m) return null;
  var page = (m[1] || 'index').toLowerCase();
  var q = search || '';
  if ((page === 'article' || page === 'story')) {
    var slug = new URLSearchParams(q).get('slug');
    if (slug) return '/' + page + '/' + encodeURIComponent(slug.toLowerCase()) + (hash || '');
  }
  return (page === 'index' ? '/' : '/' + page) + q + (hash || '');
}
function RisePageUrl(pageWithQuery) {
  /* For JS navigations: clean on the live host, .html everywhere else. */
  if (!RiseIsLiveHost()) return pageWithQuery;
  try {
    var u = new URL(pageWithQuery, location.href);
    return RiseCleanPath(u.pathname, u.search, u.hash) || pageWithQuery;
  } catch (_) { return pageWithQuery; }
}
(function riseCleanUrls() {
  if (!RiseIsLiveHost()) return;
  function cleanHref(a) {
    var raw = a.getAttribute('href');
    if (!raw || raw.charAt(0) === '#') return;
    var u;
    try { u = new URL(raw, location.href); } catch (_) { return; }
    if (!/(^|\.)therisebd\.com$/i.test(u.hostname)) return;
    var clean = RiseCleanPath(u.pathname, u.search, u.hash);
    if (clean && clean !== u.pathname + u.search + u.hash) a.setAttribute('href', clean);
  }
  function cleanAll(root) {
    (root || document).querySelectorAll('a[href]').forEach(cleanHref);
  }
  function init() {
    var clean = RiseCleanPath(location.pathname, location.search, location.hash);
    if (clean && clean !== location.pathname + location.search + location.hash) {
      try { history.replaceState(null, '', clean); } catch (_) {}
    }
    cleanAll(document);
    if ('MutationObserver' in window) {
      var queued = false;
      new MutationObserver(function () {
        if (queued) return; queued = true;
        requestAnimationFrame(function () { queued = false; cleanAll(document); });
      }).observe(document.documentElement, { childList: true, subtree: true });
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
function RiseArticleUrl(article) {
  var slug = RiseArticleSlug(article);
  return RiseIsLiveHost() ? '/article/' + slug : 'article.html?slug=' + encodeURIComponent(slug);
}
function RiseStoryUrl(story) {
  var slug = RiseStorySlug(story);
  return RiseIsLiveHost() ? '/story/' + slug : 'story.html?slug=' + encodeURIComponent(slug);
}
function RiseArticleAbsUrl(article) { return 'https://www.therisebd.com/article/' + RiseArticleSlug(article); }
function RiseStoryAbsUrl(story) { return 'https://www.therisebd.com/story/' + RiseStorySlug(story); }
function RisePathSlug(kind) {
  var m = location.pathname.match(new RegExp('/' + kind + '/([a-z0-9-]+)/?$', 'i'));
  return m ? decodeURIComponent(m[1]).toLowerCase() : '';
}
function RiseSetCanonical(absUrl, title, description, image) {
  function setMeta(selector, attr, value) {
    if (!value) return;
    var el = document.head.querySelector(selector);
    if (!el) { el = document.createElement('meta'); document.head.appendChild(el); }
    var parts = selector.match(/\[([^=]+)="([^"]+)"\]/);
    if (parts) el.setAttribute(parts[1], parts[2]);
    el.setAttribute(attr, value);
  }
  var canon = document.head.querySelector('link[rel="canonical"]');
  if (!canon) { canon = document.createElement('link'); canon.rel = 'canonical'; document.head.appendChild(canon); }
  canon.href = absUrl;
  setMeta('meta[property="og:url"]', 'content', absUrl);
  setMeta('meta[property="og:title"]', 'content', title);
  setMeta('meta[property="og:description"]', 'content', description);
  setMeta('meta[name="twitter:title"]', 'content', title);
  setMeta('meta[name="twitter:description"]', 'content', description);
  if (image) {
    var absImg = /^https?:\/\//i.test(image) ? image : 'https://www.therisebd.com/' + String(image).replace(/^\//, '');
    setMeta('meta[property="og:image"]', 'content', absImg);
    setMeta('meta[name="twitter:image"]', 'content', absImg);
  }
}

function RiseSetNewsJsonLd(kind, item, absUrl) {
  try {
    var old = document.head.querySelector('script[data-rise-news-ld]');
    if (old) old.remove();
    var published = item.publishedAt || item.date || item.featuredDate || '';
    var d = published ? new Date(published) : null;
    var iso = (d && !isNaN(d.getTime())) ? d.toISOString() : '';
    var authorName = kind === 'story' ? 'The Rise Editorial Desk' : (item.author || 'The Rise Editorial');
    var author = { '@type': 'Person', name: authorName };
    if (item.authorId) author.url = 'https://www.therisebd.com/author/' + encodeURIComponent(item.authorId);
    var img = item.image || item.localImage || '';
    var absImg = img ? (/^https?:\/\//i.test(img) ? img : 'https://www.therisebd.com/' + String(img).replace(/^\//, '')) : 'https://www.therisebd.com/og-default.jpg';
    var ld = {
      '@context': 'https://schema.org', '@type': 'NewsArticle',
      headline: item.headline || item.name || document.title,
      description: item.dek || item.summary || item.achievement || '',
      image: [absImg], author: author,
      publisher: { '@type': 'Organization', name: 'The Rise', url: 'https://www.therisebd.com/',
        logo: { '@type': 'ImageObject', url: 'https://www.therisebd.com/logo-mark.png' } },
      mainEntityOfPage: { '@type': 'WebPage', '@id': absUrl }, url: absUrl
    };
    if (iso) { ld.datePublished = iso; ld.dateModified = iso; }
    if (item.topic || item.category) ld.articleSection = item.topic || item.category;
    var el = document.createElement('script');
    el.type = 'application/ld+json'; el.setAttribute('data-rise-news-ld', kind);
    el.textContent = JSON.stringify(ld);
    document.head.appendChild(el);
  } catch (e) {}
}
function RiseReplacePretty(kind, slug) {
  try {
    var target = RiseIsLiveHost() ? '/' + kind + '/' + slug
      : kind + '.html?slug=' + encodeURIComponent(slug);
    if (location.pathname + location.search !== target) {
      history.replaceState(null, '', target + location.hash);
    }
  } catch (e) {}
}


const stories = [
  {
    "id": "nasir",
    "name": "Mohammad Nasir Uddin",
    "category": "Research",
    "cats": "Research Awards",
    "achievement": "Research Paper — First Prize",
    "color": "#FF4D1A",
    "cutoutImage": "spotlight-demo-1.png",
    "localImage": "team-nasir.jpg",
    "sample": false,
    "alt": "Mohammad Nasir Uddin at the 2nd Annual International OSH Research Conference 2026",
    "summary": "First-prize recognition at the 2nd Annual International OSH Research Conference 2026.",
    "headline": "Mohammad Nasir Uddin: first-prize recognition for research",
    "featuredDate": "23 November 2026",
    "journey": [
      [
        "The research",
        "A research paper formed the basis of the achievement shared with The Rise."
      ],
      [
        "The conference",
        "Nasir attended the 2nd Annual International OSH Research Conference 2026."
      ],
      [
        "The recognition",
        "According to the submitted update, his paper received first prize at the conference."
      ]
    ],
    "body": [
      "Mohammad Nasir Uddin is today’s featured achiever on The Rise. According to the update shared with us, he attended the 2nd Annual International OSH Research Conference 2026 and received first prize for his research paper.",
      "The recognition puts his research at the centre of this spotlight. The photograph supplied with the story shows Nasir beside a conference display connecting better evidence with safer industries and stronger policies—a fitting setting for a moment of research recognition.",
      "Across occupational safety and health research, clear evidence is often the bridge between lab findings and real-world policy changes that protect workers on the ground. Nasir’s first-prize presentation highlights how rigorous study can earn international recognition.",
      "We are sharing this milestone to celebrate the person behind the achievement. For Nasir, the conference and the first-prize recognition are the focus of today’s feature; the account here stays with the details provided to The Rise."
    ],
    "gallery": [
      {
        "src": "team-nasir.jpg",
        "alt": "Mohammad Nasir Uddin standing beside the conference banner at the 2nd Annual International OSH Research Conference 2026",
        "caption": "Supplied photograph: Mohammad Nasir Uddin at the 2nd Annual International OSH Research Conference 2026.",
        "className": "nasir-photo"
      },
      {
        "src": "https://images.unsplash.com/photo-1523580846011-d3a5bc25702b?auto=format&fit=crop&w=1000&q=80",
        "alt": "Academic conference and research presentation setting",
        "caption": "Illustrative conference scene: International research gatherings bring evidence and safer industry policy together."
      }
    ],
    "sourceNote": "Community-submitted profile. The attendance and first-prize details were supplied to The Rise and have not been independently verified. The photograph was provided with the submission. No paper title, affiliation, official results link, or personal quote was supplied."
  },
  {
    "id": "zahid",
    "name": "M. Zahid Hasan",
    "category": "Research",
    "cats": "Research",
    "achievement": "Davisson-Germer Prize",
    "monogram": "ZH",
    "color": "#6335EB",
    "cutoutImage": "spotlight-demo-4.png",
    "sample": false,
    "alt": "Monogram for M. Zahid Hasan",
    "summary": "Davisson-Germer Prize in atomic or surface physics for discovering new topological states in quantum materials.",
    "headline": "M. Zahid Hasan: a Princeton physicist honoured for quantum discovery",
    "featuredDate": "19 November 2026",
    "journey": [
      [
        "The discovery",
        "Hasan discovered different topological states in quantum materials using advanced surface science techniques."
      ],
      [
        "The laboratory",
        "He has led Princeton’s Laboratory for Topological Quantum Matter and Advanced Spectroscopy since 2008."
      ],
      [
        "The prize",
        "Princeton announced the Davisson-Germer Prize on 18 November 2026 — one of the American Physical Society’s honours in atomic or surface physics."
      ]
    ],
    "body": [
      "Princeton University Professor of Physics M. Zahid Hasan received the Davisson-Germer Prize in Atomic or Surface Physics from the American Physical Society for discovering different topological states in quantum materials using advanced surface science techniques. Princeton announced the award on 18 November 2026.",
      "Born and raised in Dhaka, Hasan joined Princeton in 2002 and has led its Laboratory for Topological Quantum Matter and Advanced Spectroscopy since 2008. He has been Eugene Higgins Professor at Princeton since 2017.",
      "Topological quantum materials exhibit exotic electronic properties on their surfaces that remain stable despite defects—opening possibilities for future low-energy electronics and quantum computing research worldwide.",
      "The prize recognises research that opens new ways of understanding matter at the quantum level — work that began far from Princeton, in Dhaka."
    ],
    "gallery": [
      {
        "src": "https://images.unsplash.com/photo-1532187863486-abf9dbad1b69?auto=format&fit=crop&w=1000&q=80",
        "alt": "Scientific laboratory instrumentation and precision research",
        "caption": "Illustrative research photo: Advanced spectroscopy and surface science uncover how electrons behave in quantum matter."
      },
      {
        "src": "https://images.unsplash.com/photo-1497366811353-6870744d04b2?auto=format&fit=crop&w=1000&q=80",
        "alt": "Academic research environment",
        "caption": "Illustrative editorial photo: Decades of laboratory leadership from Dhaka to Princeton University."
      }
    ],
    "sourceNote": "Source: The Daily Inqilab (English), 19 November 2026.",
    "sourceUrl": "https://en.dailyinqilab.com/bangladeshi-scientist-zahid-hasan-wins-prestigious-davisson-germer-award-for-quantum-research/"
  },
  {
    "id": "muammar",
    "name": "Muammar Tazwar Asfi",
    "category": "Hackathon",
    "cats": "Hackathon Technology",
    "achievement": "NASA Space Apps — Regional Champion",
    "monogram": "MA",
    "color": "#047857",
    "cutoutImage": "spotlight-demo-3.png",
    "sample": false,
    "alt": "Monogram for Muammar Tazwar Asfi",
    "summary": "Led Team Galactic Poet to the Mymensingh regional championship at the NASA Space Apps Challenge 2026.",
    "headline": "Muammar Tazwar Asfi: leading a team to a NASA Space Apps regional title",
    "featuredDate": "19 November 2026",
    "journey": [
      [
        "The team",
        "Five Jagannath University CSE students formed Galactic Poet, with Asfi as team lead."
      ],
      [
        "The project",
        "“Rover Villa” presents the history and missions of space robots, rovers, landers and probes as a digital museum."
      ],
      [
        "The win",
        "Galactic Poet won the Mymensingh regional championship at the NASA Space Apps Challenge 2026 and was nominated for the Global Round."
      ]
    ],
    "body": [
      "Five computer science and engineering students from Jagannath University, competing as Team Galactic Poet, won the regional championship in the Mymensingh division at the NASA Space Apps Challenge 2026. Their project, “Rover Villa”, is a digital museum-style platform showcasing the history, missions and contributions of space-bound robots, rovers, landers and probes.",
      "The hackathon ran on 14–15 November 2026, and the winners were announced at the closing ceremony on 17 November at the American International University-Bangladesh auditorium in Dhaka. The team was nominated for the Global Round.",
      "By turning complex space-exploration history into an accessible interactive experience, Rover Villa stood out among dozens of regional entries focused on science communication and open space data.",
      "Asfi led the team of Md. Ramjan Mia, Atoshi Sharma, Susmita Ghosh and Jihad Rahman. He had previously been on Jagannath University’s “Quantum Voyager” team, Dhaka divisional champion in 2024."
    ],
    "gallery": [
      {
        "src": "https://images.unsplash.com/photo-1519389950473-47ba0277781c?auto=format&fit=crop&w=1000&q=80",
        "alt": "Student engineering team collaborating during a hackathon",
        "caption": "Illustrative hackathon photo: Team collaboration over 48 hours brought the Rover Villa digital museum to life."
      },
      {
        "src": "https://images.unsplash.com/photo-1523580846011-d3a5bc25702b?auto=format&fit=crop&w=1000&q=80",
        "alt": "Award ceremony stage and student recognition",
        "caption": "Illustrative ceremony photo: Regional champions were announced at the closing ceremony in Dhaka ahead of the Global Round."
      }
    ],
    "sourceNote": "Source: The Daily Inqilab (English), 19 November 2026. Corroborated by The Daily Star, 19 November 2026.",
    "sourceUrl": "https://en.dailyinqilab.com/team-galactic-poet-from-jagannath-university-wins-regional-championship-in-nasas-international-hackathon/"
  },
  {
    "id": "shamim",
    "name": "Dr Md Shamim Alam",
    "category": "Innovation",
    "cats": "Innovation Technology",
    "achievement": "Best Innovation Award — Smart Textiles",
    "monogram": "SA",
    "color": "#0F766E",
    "sample": false,
    "alt": "Monogram for Dr Md Shamim Alam",
    "summary": "Best Innovation Award at the TIE–ITET Textile Innovation Expo 2026 for three smart textiles.",
    "headline": "Dr Md Shamim Alam: smart textiles that heal, warm and protect",
    "featuredDate": "16 November 2026",
    "journey": [
      [
        "The lab",
        "Alam leads the Sustainable Smart Textile Lab at Southeast University and is Associate Professor and Coordinator of Textile Engineering."
      ],
      [
        "The innovations",
        "FLUOROVA, FeMats and ThermoTex — three smart, sustainable textiles for health, warmth and protection."
      ],
      [
        "The award",
        "The Best Innovation Award was announced on 12 November 2026 at the Textile Innovation Expo in Dhaka."
      ]
    ],
    "body": [
      "Dr Md Shamim Alam of Southeast University, Dhaka, and Dr Md Raju Ahmed of the University of Manchester jointly won the Best Innovation Award for three innovations developed with the Sustainable Smart Textile Lab.",
      "The three innovations are FLUOROVA, a waterproof, breathable textile made without PFAS “forever chemicals”; FeMats, a graphene-enhanced wearable textile that tracks the health of mother and baby during pregnancy; and ThermoTex, a self-charging smart heating textile.",
      "Together, the three materials show how Bangladesh’s textile expertise is expanding beyond conventional garment manufacturing into high-value medical, sustainable, and functional engineering.",
      "The award was announced on 12 November 2026 at the Open Innovation Zone of the TIE–ITET Textile Innovation Expo at the International Convention City Bashundhara, Dhaka."
    ],
    "gallery": [
      {
        "src": "https://images.unsplash.com/photo-1532187863486-abf9dbad1b69?auto=format&fit=crop&w=1000&q=80",
        "alt": "Material science testing in a sustainable textile laboratory",
        "caption": "Illustrative laboratory photo: Sustainable Smart Textile Lab research focuses on safer, chemical-free performance materials."
      },
      {
        "src": "https://images.unsplash.com/photo-1497366811353-6870744d04b2?auto=format&fit=crop&w=1000&q=80",
        "alt": "Modern textile innovation showcase",
        "caption": "Illustrative expo photo: Smart wearable and heating fabrics debuted at the TIE–ITET Textile Innovation Expo in Dhaka."
      }
    ],
    "sourceNote": "Source: Bangladesh Textile Today, 16 November 2026.",
    "sourceUrl": "https://textiletoday.com.bd/dr-md-shamim-alam-and-dr-md-raju-ahmed-win-best-innovation-award-for-smart-textile-innovations-at-tie-itet-textile-innovation-expo-2026"
  },
  {
    "id": "fatiha",
    "name": "Fatiha Ayat",
    "category": "Leadership",
    "cats": "Leadership Impact",
    "achievement": "Youth of the Year — Promise Awards 2026",
    "monogram": "FA",
    "color": "#1D4ED8",
    "cutoutImage": "spotlight-demo-2.png",
    "sample": false,
    "alt": "Monogram for Fatiha Ayat",
    "summary": "Youth of the Year at the Promise Awards 2026, beating 500,000+ young people worldwide.",
    "headline": "Fatiha Ayat: Youth of the Year on a world stage",
    "featuredDate": "18 November 2026",
    "journey": [
      [
        "The initiative",
        "She founded Zero Olympiad, a global competition encouraging young people to contribute to the UN Sustainable Development Goals."
      ],
      [
        "The award",
        "She was named Youth of the Year at the Promise Awards 2026, organised by World Youth Clubs."
      ],
      [
        "The scale",
        "She beat more than 500,000 young people from over 50 countries and three other finalists."
      ]
    ],
    "body": [
      "Bangladeshi teenager Fatiha Ayat was named Youth of the Year at the Promise Awards 2026, organised by US-based international organisation World Youth Clubs, beating more than 500,000 young people from over 50 countries.",
      "She was nominated for her initiative and social leadership engaging young people in the UN Sustainable Development Goals, and founded Zero Olympiad, a global competition encouraging young people to contribute to sustainable development.",
      "Through Zero Olympiad and community advocacy, her work connects young participants across borders around climate action, equality, and grassroots problem-solving.",
      "Born in Dhaka, she has worked on children’s rights, climate change and human rights since childhood, and first attracted international attention aged seven when she addressed the 74th session of the UN General Assembly."
    ],
    "gallery": [
      {
        "src": "https://images.unsplash.com/photo-1523240795612-9a054b0db644?auto=format&fit=crop&w=1000&q=80",
        "alt": "Young changemakers collaborating on community initiatives",
        "caption": "Illustrative leadership photo: Empowering young voices across communities to engage with global sustainability goals."
      },
      {
        "src": "https://images.unsplash.com/photo-1523580846011-d3a5bc25702b?auto=format&fit=crop&w=1000&q=80",
        "alt": "International youth recognition stage",
        "caption": "Illustrative recognition photo: Selected from over 500,000 young people across more than 50 countries."
      }
    ],
    "sourceNote": "Source: Sarabangla (English), 18 November 2026.",
    "sourceUrl": "https://en.sarabangla.net/achievement/post-53263/bangladeshi-teen-fatiha-ayat-wins-global-promise-award/"
  }
];

const select = (query) => document.querySelector(query);

function textElement(tag, text, className) {
  const element = document.createElement(tag);
  element.textContent = text;
  if (className) element.className = className;
  return element;
}

function scrollToId(id) {
  const target = select(id);
  if (!target) { if (id === "#stories") location.href = RisePageUrl("spotlights.html?category=" + encodeURIComponent(activeCategory) + "#stories"); return; }
  if (window.__lenis) { window.__lenis.scrollTo(target); } else { target.scrollIntoView(); }
}

/* Spotlights filtering & See more toggle (index.html + spotlights.html) */

/* Dashboard audit guards: cloud state is authoritative once a pull succeeds.
   Seed/demo content is only a pre-cloud fallback and never resurrects an
   item whose id is on a deleted list. */
function riseLoadState() {
  try { return (window.RiseNewsroom && window.RiseNewsroom.load()) || {}; } catch (e) { return {}; }
}
function riseCloudLoaded(key) {
  var st = riseLoadState();
  return Boolean(st.cloudLoaded && st.cloudLoaded[key]);
}
function riseDeletedIds(field) {
  var st = riseLoadState();
  return Array.isArray(st[field]) ? st[field] : [];
}
function riseSeedAllowed(cloudKey, deletedField, id) {
  return !riseCloudLoaded(cloudKey) && riseDeletedIds(deletedField).indexOf(id) === -1;
}
/* One deterministic featured pick shared by the featured card and grids:
   featuredSpotlightId first, else the first is_featured/isFeatured item. */
function riseFeaturedStory(list, state) {
  if (!Array.isArray(list) || !list.length) return null;
  var st = state || riseLoadState();
  return list.find(function (x) { return x && st.featuredSpotlightId && x.id === st.featuredSpotlightId; }) ||
    list.find(function (x) { return x && (x.isFeatured || x.is_featured); }) || list[0];
}
/* Render an article/story `sources` field (plus seed sourceNote/sourceUrl)
   as escaped source links/text. Internal __rise_* entries stay hidden. */
function riseSourcesSection(item) {
  if (!item) return null;
  var entries = [], seen = {};
  function add(label, url) {
    label = String(label || '').trim(); url = String(url || '').trim();
    if ((!label && !url) || /^__rise_/.test(label)) return;
    var key = label + '|' + url;
    if (seen[key]) return;
    seen[key] = true;
    entries.push({ label: label || url, url: url });
  }
  var raw = item.sources;
  if (Array.isArray(raw)) {
    raw.forEach(function (src) {
      if (!src) return;
      if (typeof src === 'string') { var m = src.match(/https?:\/\/\S+/); add(src, m ? m[0] : ''); }
      else add(src.label || src.title || src.name || src.url, src.url || src.href || '');
    });
  } else if (typeof raw === 'string' && raw.trim()) {
    var m2 = raw.match(/https?:\/\/\S+/); add(raw.trim(), m2 ? m2[0] : '');
  }
  if (item.sourceNote) add(item.sourceNote, item.sourceUrl || '');
  else if (item.sourceUrl) add(item.sourceUrl, item.sourceUrl);
  if (!entries.length) return null;
  var sec = document.createElement('section');
  sec.className = 'rise-sources';
  sec.setAttribute('aria-label', 'References');
  sec.innerHTML = '<h3>References / সূত্র</h3><ul>' + entries.map(function (e) {
    var safe = e.url ? RiseSafeUrl(e.url) : '#';
    return '<li>' + (safe && safe !== '#'
      ? '<a href="' + RiseEscape(safe) + '" target="_blank" rel="noopener noreferrer">' + RiseEscape(e.label) + '</a>'
      : RiseEscape(e.label)) + '</li>';
  }).join('') + '</ul>';
  return sec;
}
/* Honest result copy: a saved submission is submitted, not "ready to send". */
function riseFixResultCopy(el) {
  if (!el) return;
  var head = el.querySelector('h3,h2');
  if (head && /ready to send/i.test(head.textContent)) {
    head.textContent = 'Submitted — saved for the Newsroom team.';
  }
  el.querySelectorAll('p').forEach(function (para) {
    if (/choose email or whatsapp below to send/i.test(para.textContent)) {
      para.textContent = 'Your submission has been saved. You can also send a copy by Email or WhatsApp below.';
    }
  });
}
/* Never let a form fall through to a native GET submit (which would leak
   field values into the URL) if its JS handler is missing or throws.
   Capture-phase preventDefault does not stop the real handlers running. */
document.addEventListener('submit', function (event) { event.preventDefault(); }, true);
/* Broken select-grid photos become a monogram, never another person's photo. */
document.addEventListener('error', function (event) {
  var t = event.target;
  if (t && t.tagName === 'IMG' && t.hasAttribute('data-rise-mono')) {
    var mono = document.createElement('div');
    mono.className = 'rise-select-mono';
    mono.style.background = RiseSafeColor(t.getAttribute('data-rise-color'));
    mono.textContent = t.getAttribute('data-rise-mono') || 'TR';
    t.replaceWith(mono);
  }
}, true);

const defaultSpotlightDemos = stories.slice(0, 5);
function ensureSeedSpotlights() {
  if (stories.length || !defaultSpotlightDemos.length) return;
  /* The 5 seed spotlights are real intended content, not demos. When the
     final list is empty -- before a cloud pull, or after a successful
     pull that returned zero spotlights -- show the seeds, minus any seed
     id on deletedStoryIds. A deleted seed never resurrects; if every
     seed id is deleted the list stays empty. A non-empty cloud list is
     left exactly as-is (no seeds mixed in). */
  var deleted = riseDeletedIds('deletedStoryIds');
  defaultSpotlightDemos.forEach(function (story) {
    if (deleted.indexOf(story.id) === -1) stories.push(story);
  });
}
if (window.RiseNewsroom) window.RiseNewsroom.hydrateStories(stories);
ensureSeedSpotlights();
const storyGrid = select('#story-grid');
function renderSpotlightCards() {
if (storyGrid && window.RiseNewsroom) {
  storyGrid.replaceChildren();
  const publishedStories = stories;
  publishedStories.forEach((ps) => {
    if (document.getElementById(ps.id)) return;
    const card = document.createElement('article');
    card.className = 'spotlight-card';
    card.id = ps.id;
    card.setAttribute('data-categories', ps.cats || ps.category || 'Research');
    card.setAttribute('data-search', [ps.name, ps.headline, ps.achievement, ps.category, ps.cats, ps.summary,
      (Array.isArray(ps.tags) ? ps.tags.join(' ') : ps.tags || ''),
      (Array.isArray(ps.body) ? ps.body.join(' ') : '')].join(' ').replace(/<[^>]+>/g, ' '));
    const portrait = document.createElement('div');
    portrait.className = 'spotlight-portrait';
    const mono = textElement('span', ps.monogram || String(ps.name || 'TR').split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase(), 'spotlight-monogram');
    portrait.append(mono);
    const photoSrc = RiseSafeMediaUrl(ps.localImage || ps.image || ps.cutoutImage || '');
    if (photoSrc && photoSrc !== '#') {
      const img = document.createElement('img');
      img.src = photoSrc;
      img.alt = ps.alt || ps.name;
      img.loading = 'lazy';
      img.onerror = () => img.remove();
      portrait.append(img);
    }
    portrait.append(textElement('span', 'Newsroom Accepted', 'profile-sample'));
    const copy = document.createElement('div');
    copy.className = 'spotlight-person-copy';
    const badge = textElement('span', ps.achievement, 'achievement-badge research');
    const link = document.createElement('a');
    link.className = 'text-button spotlight-trigger';
    link.href = RiseStoryUrl(ps);
    link.innerHTML = 'Read story <span class="link-mark" aria-hidden="true">+</span>';
    copy.append(textElement('h3', ps.name), badge, textElement('p', ps.summary || ps.achievement), link);
    card.append(portrait, copy);
    storyGrid.append(card);
  });
}
}
let cards = [];
renderSpotlightCards();
cards = [...document.querySelectorAll('#story-grid .spotlight-card')];
window.RiseRenderers.push(function () { renderSpotlightCards(); cards = [...document.querySelectorAll('#story-grid .spotlight-card')]; filterStories(); });
const countPill = select('#reset-filters .count-pill');
if (countPill && cards.length) countPill.textContent = String(cards.length);
const categoryButtons = [...document.querySelectorAll('[data-filter]')];
const searchInput = select('#story-search');
let activeCategory = new URLSearchParams(location.search).get('category') || 'All';
if (searchInput) searchInput.value = new URLSearchParams(location.search).get('q') || '';
const SEE_MORE_COUNT = 3;
let spotlightsExpanded = false;
const seeMoreRow = select('#see-more-row');
const seeMoreBtn = select('#see-more-spotlights');

function filterStories() {
  if (!storyGrid) return;
  const query = searchInput ? searchInput.value.trim().toLocaleLowerCase() : '';
  const filtering = activeCategory !== 'All' || Boolean(query);
  let count = 0;
  cards.forEach((card) => {
    const categoryMatches = activeCategory === 'All' || (card.dataset.categories || '').split(' ').includes(activeCategory);
    const personMatches = (card.dataset.search || '').toLocaleLowerCase().includes(query);
    card.hidden = !(categoryMatches && personMatches);
    if (!card.hidden) count += 1;
  });
  let shown = 0;
  cards.forEach((card) => {
    if (card.hidden) return;
    shown += 1;
    card.classList.toggle('beyond-see-more', !filtering && !spotlightsExpanded && seeMoreRow && shown > SEE_MORE_COUNT);
  });
  categoryButtons.forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.filter === activeCategory)));
  const resetPill = select('#reset-filters .count-pill');
  if (resetPill) resetPill.textContent = String(cards.length);
  storyGrid.classList.toggle('is-filtered', filtering);
  const emptyState = select('#empty-state');
  if (emptyState) emptyState.hidden = count > 0;
  const filterStatus = select('#filter-status');
  const categoryLabel = activeCategory === 'All' ? '' : ` in ${activeCategory}`;
  if (filterStatus) {
    if (!filtering) {
      filterStatus.textContent = (spotlightsExpanded || !seeMoreRow) ? `Showing all ${cards.length} spotlights` : `Showing ${Math.min(SEE_MORE_COUNT, cards.length)} of ${cards.length} spotlights`;
    } else {
      filterStatus.textContent = `${count} ${count === 1 ? 'spotlight' : 'spotlights'}${categoryLabel}${query && searchInput ? ` matching “${searchInput.value.trim()}”` : ''}`;
    }
  }
  const clearFiltersInline = select('#clear-filters-inline');
  if (clearFiltersInline) clearFiltersInline.hidden = !filtering;
  if (seeMoreRow) seeMoreRow.classList.toggle('is-hidden', filtering || cards.length <= SEE_MORE_COUNT);
  if (seeMoreBtn) {
    seeMoreBtn.setAttribute('aria-expanded', String(spotlightsExpanded));
    const label = seeMoreBtn.querySelector('.see-more-label');
    if (label) label.textContent = spotlightsExpanded ? 'Show less' : 'See more';
    const pill = seeMoreBtn.querySelector('.count-pill');
    if (pill) {
      pill.textContent = `${Math.max(0, cards.length - SEE_MORE_COUNT)} more`;
      pill.hidden = spotlightsExpanded;
    }
  }
}

function resetFilters() {
  activeCategory = 'All';
  if (searchInput) searchInput.value = '';
  spotlightsExpanded = true;
  filterStories();
}

if (storyGrid) {
  categoryButtons.forEach((button) => button.addEventListener('click', () => {
    activeCategory = activeCategory === button.dataset.filter ? 'All' : button.dataset.filter;
    if (activeCategory === 'All') spotlightsExpanded = false;
    filterStories();
    scrollToId('#stories');
  }));

  document.querySelectorAll('[data-pillar-filter]').forEach((link) => link.addEventListener('click', (event) => {
    event.preventDefault();
    if (searchInput) searchInput.value = '';
    activeCategory = link.dataset.pillarFilter;
    filterStories();
    scrollToId('#stories');
  }));

  if (searchInput) searchInput.addEventListener('input', filterStories);
  const resetFiltersBtn = select('#reset-filters');
  if (resetFiltersBtn) resetFiltersBtn.addEventListener('click', resetFilters);
  const clearFiltersInlineBtn = select('#clear-filters-inline');
  if (clearFiltersInlineBtn) clearFiltersInlineBtn.addEventListener('click', resetFilters);
  const emptyResetBtn = select('#empty-reset');
  if (emptyResetBtn) emptyResetBtn.addEventListener('click', resetFilters);
  const clearSearchBtn = select('#clear-search');
  if (clearSearchBtn && searchInput) clearSearchBtn.addEventListener('click', () => { searchInput.value = ''; filterStories(); searchInput.focus(); });

  if (seeMoreBtn) seeMoreBtn.addEventListener('click', () => {
    spotlightsExpanded = !spotlightsExpanded;
    filterStories();
    if (!spotlightsExpanded) scrollToId('#stories');
  });

  filterStories();
} else if (categoryButtons.length) {
  categoryButtons.forEach((button) => button.addEventListener('click', () => {
    const cat = button.dataset.filter || '';
    window.location.href = RisePageUrl(cat ? `categories.html?cat=${encodeURIComponent(cat)}` : 'categories.html');
  }));
}

/* Search panel & Main navigation */
const searchToggle = select('#search-toggle');
const searchPanel = select('#search-panel');
function closeSearch() {
  if (!searchPanel || !searchToggle) return;
  searchPanel.hidden = true;
  searchToggle.setAttribute('aria-expanded', 'false');
}
if (searchToggle && searchPanel) {
  searchToggle.addEventListener('click', () => {
    const opening = searchPanel.hidden;
    searchPanel.hidden = !opening;
    searchToggle.setAttribute('aria-expanded', String(opening));
    if (opening && searchInput) searchInput.focus();
  });
} else if (searchToggle) {
  searchToggle.addEventListener('click', () => {
    const newsSearch = select('#news-search');
    if (newsSearch) {
      newsSearch.scrollIntoView({ behavior: 'smooth', block: 'center' });
      newsSearch.focus();
    } else if (siteMenu) {
      openSiteMenu();
    }
  });
}

const menuToggle = select('#menu-toggle');
const mainNav = select('#main-nav');
const siteMenu = select('#site-menu');
const menuClose = select('#menu-close');
const menuSearch = select('#menu-search');
const menuSearchHint = select('#menu-search-hint');

function hideSiteMenu() {
  if (!siteMenu || !menuToggle) return;
  siteMenu.hidden = true;
  document.body.classList.remove('menu-open');
  menuToggle.setAttribute('aria-expanded', 'false');
  menuToggle.setAttribute('aria-label', 'Open menu');
  if (window.__lenis) window.__lenis.start();
}
function openSiteMenu() {
  if (!siteMenu || !menuToggle) return;
  siteMenu.hidden = false;
  document.body.classList.add('menu-open');
  menuToggle.setAttribute('aria-expanded', 'true');
  menuToggle.setAttribute('aria-label', 'Close menu');
  if (window.__lenis) window.__lenis.stop();
  if (menuClose) menuClose.focus();
}
function closeSiteMenu() {
  hideSiteMenu();
  if (menuToggle) menuToggle.focus();
}

/* Mobile left sidebar */
const mobileSidebar = select('#mobile-sidebar');
const mobileSidebarBackdrop = select('#mobile-sidebar-backdrop');
const mobileSidebarClose = select('#mobile-sidebar-close');
const mobileSidebarSearch = select('#mobile-sidebar-search');
const mobileSidebarSearchHint = select('#mobile-sidebar-search-hint');
const mobileSidebarMore = select('#mobile-sidebar-more');
const mobileSidebarMorePanel = select('#mobile-sidebar-more-panel');
const isMobileMenu = () => window.matchMedia('(max-width: 580px)').matches;

function hideMobileSidebar() {
  if (!mobileSidebar || !mobileSidebarBackdrop || !menuToggle) return;
  mobileSidebar.hidden = true;
  mobileSidebar.classList.remove('open');
  mobileSidebarBackdrop.hidden = true;
  document.body.classList.remove('mobile-sidebar-open');
  menuToggle.setAttribute('aria-expanded', 'false');
  menuToggle.setAttribute('aria-label', 'Open menu');
  if (window.__lenis) window.__lenis.start();
}
function openMobileSidebar() {
  if (!mobileSidebar || !mobileSidebarBackdrop || !menuToggle) return;
  mobileSidebar.hidden = false;
  mobileSidebarBackdrop.hidden = false;
  requestAnimationFrame(() => mobileSidebar.classList.add('open'));
  document.body.classList.add('mobile-sidebar-open');
  menuToggle.setAttribute('aria-expanded', 'true');
  menuToggle.setAttribute('aria-label', 'Close menu');
  if (window.__lenis) window.__lenis.stop();
  if (mobileSidebarClose) mobileSidebarClose.focus();
}
function closeMobileSidebar() {
  hideMobileSidebar();
  if (menuToggle) menuToggle.focus();
}

if (menuToggle) {
  menuToggle.addEventListener('click', () => {
    if (isMobileMenu() && mobileSidebar) {
      mobileSidebar.hidden ? openMobileSidebar() : closeMobileSidebar();
    } else if (siteMenu) {
      siteMenu.hidden ? openSiteMenu() : closeSiteMenu();
    }
  });
}

if (menuClose) menuClose.addEventListener('click', closeSiteMenu);
if (mainNav) {
  mainNav.querySelectorAll('a').forEach((link) => link.addEventListener('click', () => {
    mainNav.querySelectorAll('a').forEach((item) => item.classList.toggle('active', item === link));
  }));
}

if (siteMenu) {
  siteMenu.querySelectorAll('a[href^="#"]').forEach((link) => link.addEventListener('click', () => {
    hideSiteMenu();
    scrollToId(link.getAttribute('href'));
  }));
  siteMenu.querySelectorAll('[data-menu-filter]').forEach((link) => link.addEventListener('click', (event) => {
    event.preventDefault();
    if (searchInput) searchInput.value = '';
    activeCategory = link.dataset.menuFilter;
    filterStories();
    hideSiteMenu();
    scrollToId('#stories');
  }));
  siteMenu.querySelectorAll('[data-menu-tab]').forEach((link) => link.addEventListener('click', (event) => {
    event.preventDefault();
    const tab = select(`[data-tab="${link.dataset.menuTab}"]`);
    if (tab) tab.click();
    hideSiteMenu();
    scrollToId('#trending');
  }));
  if (menuSearch && menuSearchHint) {
    menuSearch.addEventListener('input', () => {
      const query = menuSearch.value.trim();
      if (!query) { menuSearchHint.textContent = ''; return; }
      const qLower = query.toLocaleLowerCase();
      if (select('#news-search')) {
        const count = newsArticles.filter((a) => `${a.headline} ${a.dek} ${a.topic} ${a.author}`.toLocaleLowerCase().includes(qLower)).length;
        menuSearchHint.textContent = `${count} ${count === 1 ? 'article' : 'articles'} matching “${query}” — press Enter to view.`;
      } else {
        const count = cards.filter((card) => (card.dataset.search || '').toLocaleLowerCase().includes(qLower)).length;
        menuSearchHint.textContent = `${count} ${count === 1 ? 'spotlight' : 'spotlights'} matching “${query}” — press Enter to view.`;
      }
    });
    const submitMenuSearch = () => {
      const query = menuSearch.value.trim();
      if (!storyGrid && !select('#news-search')) { location.href = RisePageUrl('spotlights.html?q=' + encodeURIComponent(query)); return; }
      const newsSearchEl = select('#news-search');
      if (newsSearchEl) {
        newsSearchEl.value = query;
        newsSearchEl.dispatchEvent(new Event('input'));
        hideSiteMenu();
        scrollToId('#news-grid');
        return;
      }
      resetFilters();
      if (searchInput) searchInput.value = query;
      filterStories();
      hideSiteMenu();
      scrollToId('#stories');
    };
    menuSearch.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); submitMenuSearch(); } });
    const menuSearchBtn = select('#menu-search-button');
    if (menuSearchBtn) menuSearchBtn.addEventListener('click', submitMenuSearch);
  }
}

if (mobileSidebar) {
  if (mobileSidebarClose) mobileSidebarClose.addEventListener('click', closeMobileSidebar);
  if (mobileSidebarBackdrop) mobileSidebarBackdrop.addEventListener('click', closeMobileSidebar);
  mobileSidebar.querySelectorAll('a[href^="#"]').forEach((link) => link.addEventListener('click', () => {
    hideMobileSidebar();
    scrollToId(link.getAttribute('href'));
  }));
  mobileSidebar.querySelectorAll('[data-menu-filter]').forEach((link) => link.addEventListener('click', (event) => {
    event.preventDefault();
    if (searchInput) searchInput.value = '';
    activeCategory = link.dataset.menuFilter;
    filterStories();
    hideMobileSidebar();
    scrollToId('#stories');
  }));
  mobileSidebar.querySelectorAll('[data-menu-tab]').forEach((link) => link.addEventListener('click', (event) => {
    event.preventDefault();
    const tab = select(`[data-tab="${link.dataset.menuTab}"]`);
    if (tab) tab.click();
    hideMobileSidebar();
    scrollToId('#trending');
  }));
  if (mobileSidebarMore && mobileSidebarMorePanel) {
    mobileSidebarMore.addEventListener('click', () => {
      const opening = mobileSidebarMorePanel.hidden;
      mobileSidebarMorePanel.hidden = !opening;
      mobileSidebarMore.setAttribute('aria-expanded', String(opening));
    });
  }
  if (mobileSidebarSearch && mobileSidebarSearchHint) {
    mobileSidebarSearch.addEventListener('input', () => {
      const query = mobileSidebarSearch.value.trim();
      if (!query) { mobileSidebarSearchHint.textContent = ''; return; }
      const qLower = query.toLocaleLowerCase();
      if (select('#news-search')) {
        const count = newsArticles.filter((a) => `${a.headline} ${a.dek} ${a.topic} ${a.author}`.toLocaleLowerCase().includes(qLower)).length;
        mobileSidebarSearchHint.textContent = `${count} ${count === 1 ? 'article' : 'articles'} matching “${query}” — press Enter to view.`;
      } else {
        const count = cards.filter((card) => (card.dataset.search || '').toLocaleLowerCase().includes(qLower)).length;
        mobileSidebarSearchHint.textContent = `${count} ${count === 1 ? 'spotlight' : 'spotlights'} matching “${query}” — press Enter to view.`;
      }
    });
    const submitMobileSidebarSearch = () => {
      const query = mobileSidebarSearch.value.trim();
      if (!storyGrid && !select('#news-search')) { location.href = RisePageUrl('spotlights.html?q=' + encodeURIComponent(query)); return; }
      const newsSearchEl = select('#news-search');
      if (newsSearchEl) {
        newsSearchEl.value = query;
        newsSearchEl.dispatchEvent(new Event('input'));
        hideMobileSidebar();
        scrollToId('#news-grid');
        return;
      }
      resetFilters();
      if (searchInput) searchInput.value = query;
      filterStories();
      hideMobileSidebar();
      scrollToId('#stories');
    };
    mobileSidebarSearch.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); submitMobileSidebarSearch(); } });
    const mobileSearchBtn = select('#mobile-sidebar-search-button');
    if (mobileSearchBtn) mobileSearchBtn.addEventListener('click', submitMobileSidebarSearch);
  }
}

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (searchPanel && !searchPanel.hidden) { closeSearch(); if (searchToggle) searchToggle.focus(); }
    if (siteMenu && !siteMenu.hidden) { closeSiteMenu(); }
    if (mobileSidebar && !mobileSidebar.hidden) { closeMobileSidebar(); }
  }
});

/* Page scroll lock for newsletter popups: opening a popup must never
   move the page behind it, and closing returns to the exact same place.
   Refcounted so the signup modal handing over to the success popup (or a
   menu that already stopped Lenis) cannot unlock early or jump. */
var riseScrollLockCount = 0;
var riseScrollLockY = 0;
var riseScrollLockPrev = null;
function riseLockPageScroll() {
  if (riseScrollLockCount === 0) {
    riseScrollLockY = window.scrollY || window.pageYOffset || 0;
    riseScrollLockPrev = {
      htmlOverflow: document.documentElement.style.overflow,
      bodyOverflow: document.body ? document.body.style.overflow : ''
    };
    document.documentElement.style.overflow = 'hidden';
    if (document.body) document.body.style.overflow = 'hidden';
    if (window.__lenis) window.__lenis.stop();
  }
  riseScrollLockCount += 1;
}
function riseUnlockPageScroll() {
  if (riseScrollLockCount <= 0) return;
  riseScrollLockCount -= 1;
  if (riseScrollLockCount > 0) return;
  if (riseScrollLockPrev) {
    document.documentElement.style.overflow = riseScrollLockPrev.htmlOverflow;
    if (document.body) document.body.style.overflow = riseScrollLockPrev.bodyOverflow;
    riseScrollLockPrev = null;
  }
  if (window.__lenis) window.__lenis.start();
  /* Undo any drift (focus scroll, anchor jump) while the popup was open. */
  if (Math.abs((window.scrollY || 0) - riseScrollLockY) > 2) {
    if (window.__lenis) window.__lenis.scrollTo(riseScrollLockY, { immediate: true, force: true });
    window.scrollTo(0, riseScrollLockY);
  }
}

/* Newsletter Subscription Confirmation Popup */
function showNewsletterSuccessPopup(email, topics, warning) {
  var existing = document.getElementById('nl-confirm-modal');
  if (existing) existing.remove();

  var overlay = document.createElement('div');
  overlay.id = 'nl-confirm-modal';
  overlay.className = 'nl-confirm-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'nl-confirm-heading');

  var card = document.createElement('div');
  card.className = 'nl-confirm-card';

  var closeX = document.createElement('button');
  closeX.type = 'button';
  closeX.className = 'nl-confirm-close';
  closeX.setAttribute('aria-label', 'Close confirmation popup');
  closeX.textContent = '✕';

  var badge = textElement('span', '✓ SUBSCRIPTION CONFIRMED', 'nl-confirm-badge');
  var heading = document.createElement('h3');
  heading.id = 'nl-confirm-heading';
  heading.textContent = 'You’re subscribed to The Rise BD Newsletter.';

  var bodyText = document.createElement('p');
  bodyText.className = 'nl-confirm-text';
  bodyText.append(
    textElement('strong', String(email || '')),
    document.createTextNode(' has been added to The Rise BD Newsletter.')
  );

  var topicList = Array.isArray(topics) && topics.length ? topics.join(' · ') : 'Latest Stories';
  var metaLine = textElement('p', 'Topics: ' + topicList, 'nl-confirm-topics');
  var inboxNote = textElement(
    'p',
    warning || 'Please check your inbox for a welcome confirmation email from The Rise BD Newsletter.',
    'nl-confirm-note'
  );

  var doneBtn = textElement('button', 'Done', 'button navy nl-confirm-done');
  doneBtn.type = 'button';

  var successClosed = false;
  function closeModal() {
    if (successClosed) return;
    successClosed = true;
    document.removeEventListener('keydown', onKeyDown);
    overlay.remove();
    riseUnlockPageScroll();
  }
  function onKeyDown(ev) {
    if (ev.key === 'Escape') closeModal();
  }

  closeX.addEventListener('click', closeModal);
  doneBtn.addEventListener('click', closeModal);
  overlay.addEventListener('click', function (ev) { if (ev.target === overlay) closeModal(); });
  document.addEventListener('keydown', onKeyDown);

  card.append(closeX, badge, heading, bodyText, metaLine, inboxNote, doneBtn);
  overlay.append(card);
  riseLockPageScroll();
  document.body.append(overlay);
  doneBtn.focus({ preventScroll: true });
}

/* Newsletter form */
const newsletterForm = select('#newsletter-form');
if (newsletterForm) {
  newsletterForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!event.currentTarget.reportValidity()) return;
    const emailInput = event.currentTarget.querySelector('input[type="email"]');
    const submittedEmail = emailInput ? emailInput.value.trim() : '';
    const chosenTopics = [...document.querySelectorAll('#nl-topic-cards input[name="nl-topic"]:checked')].map((cb) => cb.value);
    const activeTopics = chosenTopics.length ? chosenTopics : ['All Topics'];
    let subscribed = null;
    if (!emailInput || !window.RiseNewsroom || typeof window.RiseNewsroom.addSubscriber !== 'function') {
      const errEl = select('#newsletter-success');
      if (errEl) errEl.textContent = 'Subscription could not be saved right now. Please try again shortly.';
      return;
    }
    try { subscribed = await window.RiseNewsroom.addSubscriber(submittedEmail, window.RisePagePath(), activeTopics); }
    catch (err) { select('#newsletter-success').textContent = err.message; return; }
    const warningMsg = subscribed && typeof subscribed === 'object' ? (subscribed.warning || '') : '';
    const successEl = select('#newsletter-success');
    if (successEl) successEl.textContent = warningMsg || 'Thanks! Your subscription has been saved.';
    newsletterForm.reset();
    showNewsletterSuccessPopup(submittedEmail, activeTopics, warningMsg);
  });
}

/* Today's date in topbar */
const todayEl = select('#today');
if (todayEl) {
  const today = new Date();
  todayEl.textContent = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Dhaka' }).format(today);
  todayEl.dateTime = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit' }).format(today);
}

function buildEditorialTrustNote() {
  const box = document.createElement('div');
  box.className = 'editorial-trust-note';
  const badge = document.createElement('span');
  badge.className = 'editorial-trust-badge';
  badge.textContent = '✓ MULTI-PASS VERIFIED';
  const text = document.createElement('p');
  text.textContent = 'Checked across multiple editorial reviews and verified by The Rise BD Newsroom before publication.';
  box.append(badge, text);
  return box;
}

/* Dedicated Story Page renderer — Newspaper Editorial Layout (story.html?id=...) */
(function (render) { window.RiseRenderers.push(render); render(); })(function () {
  const root = select('#story-article-root');
  if (!root) return;
  const params = new URLSearchParams(window.location.search);
  const requestedId = params.get('id');
  const requestedSlug = (params.get('slug') || RisePathSlug('story') || '').toLowerCase();
  const story = requestedId ? stories.find((item) => item.id === requestedId)
    : requestedSlug ? stories.find((item) => RiseStorySlug(item) === requestedSlug || item.id === requestedSlug)
    : stories[0];
  if (story) {
    RiseReplacePretty('story', RiseStorySlug(story));
    RiseSetCanonical(RiseStoryAbsUrl(story), story.headline || story.name, story.summary || story.achievement || '', story.localImage || story.image || '');
    RiseSetNewsJsonLd('story', story, RiseStoryAbsUrl(story));
  }
  root.replaceChildren();
  if (!story) { root.append(textElement('h1', 'Story not found'), textElement('p', 'This story is unavailable or has been removed.')); document.title = 'Story not found — The Rise'; return; }
  document.title = `${story.name} — The Rise`;

  function createSponsoredBanner(variantClass, sizeLabel, titleText, descText, ctaText) {
    if (RiseAdsHidden()) { const none = document.createElement('span'); none.hidden = true; return none; }
    const ad = document.createElement('a');
    ad.className = `ad-slot ${variantClass}`;
    ad.href = 'advertise.html';
    ad.setAttribute('aria-label', 'Ad Placement Here — Rent this ad space');
    const row = document.createElement('div');
    row.className = 'ad-camp-row';
    const copy = document.createElement('div');
    copy.className = 'ad-camp-copy';
    copy.append(
      textElement('span', 'AD PLACEMENT HERE', 'ad-label'),
      textElement('span', sizeLabel, 'ad-size'),
      textElement('p', 'Rent This Ad Space on The Rise', 'ad-title'),
      textElement('p', 'Available for brands, courses, and sponsors — book this slot for your campaign.', 'ad-text')
    );
    const contact = document.createElement('div');
    contact.className = 'ad-contact';
    contact.append(textElement('span', 'Rent This Space →', 'ad-button ad-cta'));
    row.append(copy, contact);
    ad.append(row);
    return ad;
  }

  function createInlineFigure(photo) {
    const fig = document.createElement('figure');
    fig.className = 'story-inline-figure';
    const img = document.createElement('img');
    img.src = RiseSafeMediaUrl(photo.src || '');
    img.alt = photo.alt || '';
    img.loading = 'lazy';
    if (photo.className) img.className = RiseSafeClass(photo.className);
    fig.append(img);
    if (photo.caption) fig.append(textElement('figcaption', photo.caption));
    return fig;
  }

  const layout = document.createElement('div');
  layout.className = 'story-newspaper-layout';

  const article = document.createElement('article');
  article.className = 'profile-article story-page-article';

  const head = document.createElement('div');
  head.className = 'profile-dialog-head story-page-head';

  let portrait;
  const storyImg = story.localImage || story.image || '';
  if (storyImg) {
    portrait = document.createElement('img');
    portrait.src = RiseSafeMediaUrl(storyImg);
    portrait.alt = story.alt || story.name;
    portrait.className = 'profile-dialog-portrait nasir-photo';
  } else {
    portrait = document.createElement('div');
    portrait.className = 'profile-dialog-monogram';
    portrait.style.background = RiseSafeColor(story.color, '#6335EB');
    portrait.textContent = RiseSafeMonogram(story.monogram, story.name);
  }
  if (story.imageCaption && storyImg) {
    const portraitWrap = document.createElement('figure');
    portraitWrap.className = 'story-portrait-figure';
    portraitWrap.append(portrait, textElement('figcaption', story.imageCaption, 'story-image-caption'));
    portrait = portraitWrap;
  }

  const intro = document.createElement('div');
  intro.className = 'profile-dialog-intro';
  const title = textElement('h1', story.name);
  title.className = 'story-page-title';
  intro.append(
    textElement('p', `COMMUNITY PROFILE · FEATURED ${String(story.featuredDate || '').toUpperCase()}`, 'eyebrow'),
    title,
    textElement('span', story.achievement, `achievement-badge ${RiseSafeClass(String(story.category || '').toLowerCase())}`),
    textElement('p', story.summary, 'profile-dialog-summary'),
    textElement('p', story.localImage ? 'Photograph and achievement details supplied to The Rise.' : 'No photograph supplied. Achievement details as reported in the press.', 'profile-disclaimer')
  );
  head.append(portrait, intro);
  article.append(head);

  const body = document.createElement('div');
  body.className = 'profile-story-body story-page-body';
  body.append(textElement('h2', story.headline || 'The story behind the achievement'));

  const byline = document.createElement('div');
  byline.className = 'story-byline-bar';
  byline.append(
    textElement('span', `By The Rise Editorial Desk · ${story.featuredDate}`),
    textElement('span', `${story.category} · 3 min read`)
  );
  body.append(byline);

  const gallery = Array.isArray(story.gallery) ? story.gallery : [];
  const inlineAdIdx = story.body.length >= 2 ? 1 : 0;
  let inlineAdInserted = false;
  story.body.forEach((paragraph, index) => {
    const p = textElement('p', paragraph, index === 0 ? 'story-lead-paragraph' : '');
    body.append(p);

    if (index === 0 && gallery[0]) {
      body.append(createInlineFigure(gallery[0]));
    }
    if (index === inlineAdIdx) {
      inlineAdInserted = true;
      body.append(createSponsoredBanner(
        'story-inline-ad',
        '728 × 90 IN-ARTICLE BANNER',
        'Partner Spotlight & Recommended Offers',
        'Click to explore verified deals and resources supporting The Rise.',
        'Visit Sponsor →'
      ));
    }
    if (index === 2 && gallery[1]) {
      body.append(createInlineFigure(gallery[1]));
    }
  });
  /* Every remaining gallery photo shows too -- previously photos 3+
     never appeared anywhere on the story page. */
  if (story.body.length < 3 && gallery[1]) body.append(createInlineFigure(gallery[1]));
  gallery.slice(2).forEach((photo) => { if (photo && photo.src) body.append(createInlineFigure(photo)); });
  if (!inlineAdInserted) {
    body.append(createSponsoredBanner(
      'story-inline-ad',
      '728 × 90 IN-ARTICLE BANNER',
      'Partner Spotlight & Recommended Offers',
      'Click to explore verified deals and resources supporting The Rise.',
      'Visit Sponsor →'
    ));
  }

  body.append(textElement('h3', 'The milestone, in three parts'));

  const journey = document.createElement('ol');
  journey.className = 'profile-journey';
  story.journey.forEach(([heading, description]) => {
    const step = document.createElement('li');
    step.append(textElement('h4', heading), textElement('p', description));
    journey.append(step);
  });
  body.append(journey);

  if (story.quote) {
    const quote = textElement('blockquote', `“${story.quote}”`, 'profile-advice');
    quote.append(textElement('cite', `Advice from ${story.name}`));
    body.append(quote);
  }

  var storySources = riseSourcesSection(story);
  if (storySources) body.append(storySources);
  body.append(createSponsoredBanner(
    'story-bottom-ad',
    '728 × 90 END-OF-STORY BANNER',
    'Recommended for Readers',
    'Click to check out curated deals and partner announcements.',
    'Explore Partner Offer →'
  ));
  body.append(buildEditorialTrustNote());

  article.append(body);

  const sidebar = document.createElement('aside');
  sidebar.className = 'story-sidebar';
  sidebar.setAttribute('aria-label', 'Story facts and partner column');

  const factsCard = document.createElement('div');
  factsCard.className = 'story-facts-card';
  factsCard.append(textElement('span', 'AT A GLANCE', 'ad-label'));
  factsCard.append(textElement('h3', story.name));
  const factsList = document.createElement('dl');
  factsList.className = 'story-facts-list';
  [
    ['Field', story.category],
    ['Recognition', story.achievement],
    ['Featured', story.featuredDate]
  ].forEach(([term, val]) => {
    factsList.append(textElement('dt', term), textElement('dd', val));
  });
  factsCard.append(factsList);
  const nomBtn = textElement('a', 'Nominate Someone →', 'button navy');
  nomBtn.href = 'nominate.html';
  factsCard.append(nomBtn);

  const tallAd = createSponsoredBanner(
    'ad-skyscraper story-sidebar-ad',
    '300 × 600 VERTICAL COLUMN',
    'Featured Brand Column',
    'High-visibility vertical sponsor placement right beside full spotlight articles.',
    'Explore Offer →'
  );

  sidebar.append(factsCard, tallAd);
  layout.append(article, sidebar);
  root.replaceChildren(layout);

  const moreGrid = select('#more-stories-grid');
  if (moreGrid) {
    const others = stories.filter((item) => item.id !== story.id).slice(0, 3);
    others.forEach((item) => {
      const card = document.createElement('article');
      card.className = 'spotlight-card';

      const visual = document.createElement('div');
      visual.className = 'spotlight-portrait';
      const itemImg = item.localImage || item.image || '';
      if (itemImg) {
        const img = document.createElement('img');
        img.src = RiseSafeMediaUrl(itemImg);
        img.alt = item.alt || item.name;
        img.className = 'nasir-photo';
        img.loading = 'lazy';
        visual.append(img);
      } else {
        const mono = document.createElement('div');
        mono.className = 'spotlight-monogram';
        mono.style.background = RiseSafeColor(item.color, '#6335EB');
        mono.textContent = RiseSafeMonogram(item.monogram, item.name);
        visual.append(mono);
      }

      const copy = document.createElement('div');
      copy.className = 'spotlight-person-copy';
      const link = document.createElement('a');
      link.className = 'text-button spotlight-trigger';
      link.href = RiseStoryUrl(item);
      link.innerHTML = 'Read their story <span class="link-mark" aria-hidden="true">+</span>';
      copy.append(
        textElement('h3', item.name),
        textElement('span', item.achievement, `achievement-badge ${RiseSafeClass(String(item.category || '').toLowerCase())}`),
        textElement('p', item.summary),
        link
      );

      card.append(visual, copy);
      moreGrid.append(card);
    });
  }
});

/* Dedicated Nomination Form Page (nominate.html) */
(function () {
  const form = select('#nomination-form');
  if (!form) return;

  const articleInput = select('#nom-article');
  const wordCountEl = select('#nom-word-count');
  const photosInput = select('#nom-photos');
  const proofsInput = select('#nom-proofs');
  const photosPreview = select('#nom-photos-preview');
  const proofsPreview = select('#nom-proofs-preview');
  const errorEl = select('#nom-error');
  const resultEl = select('#nom-result');
  const summaryBox = select('#nom-summary-box');
  const sendEmailBtn = select('#nom-send-email');
  const sendWaBtn = select('#nom-send-whatsapp');
  const copyBtn = select('#nom-copy-btn');
  const copyStatus = select('#nom-copy-status');

  let articleFiles = [];
  let proofFiles = [];
  let lastFormattedText = '';

  function formatSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function renderFilePreviews(list, container, onRemove) {
    if (!container) return;
    container.replaceChildren();
    list.forEach((file, idx) => {
      const card = document.createElement('div');
      card.className = 'upload-thumb-card';
      const img = document.createElement('img');
      img.alt = file.name;
      const url = URL.createObjectURL(file);
      img.src = url;
      img.onload = () => URL.revokeObjectURL(url);

      const meta = document.createElement('div');
      meta.className = 'upload-thumb-meta';
      meta.append(
        textElement('span', file.name, 'upload-thumb-name'),
        textElement('small', formatSize(file.size), 'upload-thumb-size')
      );

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'upload-thumb-remove';
      removeBtn.setAttribute('aria-label', `Remove ${file.name}`);
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', () => onRemove(idx));

      card.append(img, meta, removeBtn);
      container.append(card);
    });
  }

  function refreshArticlePreviews() {
    renderFilePreviews(articleFiles, photosPreview, (idx) => {
      articleFiles.splice(idx, 1);
      refreshArticlePreviews();
    });
  }

  function refreshProofPreviews() {
    renderFilePreviews(proofFiles, proofsPreview, (idx) => {
      proofFiles.splice(idx, 1);
      refreshProofPreviews();
    });
  }

  if (photosInput) {
    photosInput.addEventListener('change', () => {
      const incoming = [...photosInput.files].filter((f) => f.type.startsWith('image/'));
      articleFiles = articleFiles.concat(incoming);
      photosInput.value = '';
      refreshArticlePreviews();
    });
  }

  if (proofsInput) {
    proofsInput.addEventListener('change', () => {
      const incoming = [...proofsInput.files].filter((f) => f.type.startsWith('image/'));
      proofFiles = proofFiles.concat(incoming);
      proofsInput.value = '';
      refreshProofPreviews();
    });
  }

  if (articleInput && wordCountEl) {
    articleInput.addEventListener('input', () => {
      const words = articleInput.value.trim() ? articleInput.value.trim().split(/\s+/).length : 0;
      wordCountEl.textContent = `${words} ${words === 1 ? 'word' : 'words'}`;
    });
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (errorEl) errorEl.textContent = '';
    if (!form.reportValidity()) {
      if (errorEl) errorEl.textContent = 'Please complete all required fields highlighted above.';
      return;
    }

    const name = select('#nom-name').value.trim();
    const whatsapp = select('#nom-whatsapp').value.trim();
    const email = select('#nom-email').value.trim();
    const address = select('#nom-address').value.trim();
    const category = select('#nom-category').value;
    const achievement = select('#nom-achievement').value.trim();
    const articleTitle = select('#nom-title').value.trim();
    const articleBody = select('#nom-article').value.trim();
    const proofLink = select('#nom-link').value.trim();

    if (proofFiles.length === 0 && !proofLink) {
      if (errorEl) errorEl.textContent = 'Please upload at least one proof document image (certificate, award letter, or participation screenshot) or provide a public verification link.';
      const proofBox = select('.proof-box');
      if (proofBox) proofBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    const photoNames = articleFiles.length ? articleFiles.map((f) => f.name).join(', ') : 'None selected (please attach if available)';
    const proofNames = proofFiles.length ? proofFiles.map((f) => f.name).join(', ') : 'None (using public link)';

    if (!window.RiseNewsroom || typeof window.RiseNewsroom.submitNomination !== 'function') {
      if (errorEl) errorEl.textContent = 'Submission could not be saved right now. Please try again shortly.';
      return;
    }
    {
      try { await window.RiseNewsroom.submitNomination({
        files: articleFiles.map(f => ({ file: f, purpose: "photo" })).concat(proofFiles.map(f => ({ file: f, purpose: "proof" }))),
        name,
        whatsapp,
        email,
        address,
        category,
        achievement,
        headline: articleTitle,
        bodyText: articleBody,
        proofLink,
        photoNames,
        proofNames
      }); } catch (err) { if (errorEl) errorEl.textContent = err.message; return; }
    }

    lastFormattedText = [
      'THE RISE — STORY & NOMINATION SUBMISSION',
      '----------------------------------------',
      `Full Name: ${name}`,
      `Address: ${address}`,
      `Email: ${email}`,
      `WhatsApp: ${whatsapp}`,
      `Category: ${category}`,
      `Achievement / Award: ${achievement}`,
      `Article Headline: ${articleTitle}`,
      proofLink ? `Public Verification Link: ${proofLink}` : '',
      `Attached Article Photos (${articleFiles.length}): ${photoNames}`,
      `Attached Proof Images (${proofFiles.length}): ${proofNames}`,
      '',
      'FULL ARTICLE:',
      articleBody
    ].filter(Boolean).join('\n');

    if (summaryBox) {
      summaryBox.replaceChildren();
      const rows = [
        ['Name', name],
        ['Address', address],
        ['Email', email],
        ['WhatsApp', whatsapp],
        ['Category', category],
        ['Achievement', achievement],
        ['Headline', articleTitle],
        ['Article Photos', `${articleFiles.length} file(s): ${photoNames}`],
        ['Proof Images', `${proofFiles.length} file(s): ${proofNames}`]
      ];
      if (proofLink) rows.push(['Reference Link', proofLink]);
      rows.forEach(([label, value]) => {
        const row = document.createElement('div');
        row.className = 'nom-summary-row';
        row.append(textElement('strong', `${label}:`), textElement('span', value));
        summaryBox.append(row);
      });
    }

    const subject = `The Rise Submission — ${name} (${achievement})`;
    if (sendEmailBtn) {
      sendEmailBtn.href = `mailto:hello@therisebd.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lastFormattedText)}`;
    }
    if (sendWaBtn) {
      sendWaBtn.href = `https://wa.me/8801643442518?text=${encodeURIComponent(lastFormattedText)}`;
    }
    if (resultEl) {
      riseFixResultCopy(resultEl);
      resultEl.hidden = false;
      resultEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });

  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      if (!lastFormattedText) return;
      try {
        await navigator.clipboard.writeText(lastFormattedText);
        if (copyStatus) copyStatus.textContent = 'Submission text copied to clipboard!';
      } catch (e) {
        if (copyStatus) copyStatus.textContent = 'Could not auto-copy — please use Email or WhatsApp above.';
      }
    });
  }
})();

/* Floating hover nav removed 2026-12-16: every public page uses the same full navbar. */

/* Scroll experience: Framer-style slow glide (Lenis) + gentle reveal + soft hero parallax. */
(function () {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let lenis = null;
  if (!reduceMotion && typeof Lenis !== 'undefined') {
    lenis = new Lenis({ lerp: 0.05, smoothWheel: true, wheelMultiplier: 0.95, touchMultiplier: 1.1 });
    window.__lenis = lenis;
    const raf = (time) => { lenis.raf(time); requestAnimationFrame(raf); };
    requestAnimationFrame(raf);
    document.querySelectorAll('a[href^="#"]').forEach((link) => link.addEventListener('click', (event) => {
      const href = link.getAttribute('href');
      /* Subscribe links open the newsletter popup in place; scrolling the
         page behind it to #newsletter is the bug being fixed. */
      if (href === '#newsletter') { event.preventDefault(); return; }
      const target = href && href.length > 1 ? document.querySelector(href) : null;
      if (target) {
        event.preventDefault();
        lenis.scrollTo(target);
      }
    }));
  }
  if (reduceMotion) return;
  document.documentElement.classList.add('rise-anim-on');

  /* Ramos-style line mask: wrap each <br>-separated line of a heading in
     an overflow-hidden mask so lines rise into place. Text/HTML inside a
     line (em, span accents) is preserved node-for-node. */
  function wrapHeadingLines(heading) {
    if (!heading || heading.dataset.linesWrapped) return;
    heading.dataset.linesWrapped = '1';
    const lines = [[]];
    Array.from(heading.childNodes).forEach((node) => {
      if (node.nodeName === 'BR') lines.push([]);
      else lines[lines.length - 1].push(node);
    });
    heading.textContent = '';
    lines.forEach((nodes, i) => {
      const mask = document.createElement('span');
      mask.className = 'rise-line-mask';
      const inner = document.createElement('span');
      inner.className = 'rise-line-inner';
      inner.style.setProperty('--line-idx', String(i));
      nodes.forEach((n) => inner.appendChild(n));
      mask.appendChild(inner);
      heading.appendChild(mask);
    });
    heading.classList.add('rise-lines');
  }

  /* Hero load-in: headline lines rise, eyebrow/copy/actions fade up,
     newspaper visual scale-fades. Runs once, next frame after wrap. */
  const heroEl = document.querySelector('.hero');
  if (heroEl) {
    document.documentElement.classList.remove('rise-hero-prehide');
    wrapHeadingLines(heroEl.querySelector('h1'));
    ['.eyebrow', '.hero-description', '.hero-actions', '.hero-bottom', '.hero-visual']
      .forEach((sel, i) => {
        const el = heroEl.querySelector(sel);
        if (el) { el.classList.add('rise-hero-fade'); el.style.setProperty('--line-idx', String(i)); }
      });
    requestAnimationFrame(() => requestAnimationFrame(() => heroEl.classList.add('rise-hero-in')));
    window.setTimeout(() => heroEl.classList.add('rise-hero-in'), 1400);
  }

  const revealTargets = document.querySelectorAll('.hero, main section');
  revealTargets.forEach((el) => el.classList.add('reveal'));

  const childSelector = [
    '.section-heading > div:first-child', '.section-heading .text-button',
    '.sp-hanging-head-left', '.sp-hanging-head-right',
    '.our-values-intro', '.faq-intro-col', '.faq-ask-card',
    '.home-cat-bento-card', '.sp-hang-slot', '.pillar-card', '.rise-select-card',
    '.impact-stat-card', '.our-value-card', '.faq-item',
    '.ed-lead-card', '.ed-row', '.org-callout-card', '.nl-fancy-inner',
    '.dual-spotlight-card', '.standard-card', '.circular-card',
    '.cat-dir-card', '.spotlight-card', '.news-card', '.author-hero-card',
    '.history-card', '.news-lead-card', '.news-rail-item'
  ].join(',');

  function animateStatCounters(section) {
    if (!section || section.dataset.statsAnimated) return;
    const nums = section.querySelectorAll('[data-stat-spotlights], [data-stat-articles], [data-stat-total], [data-stat-visitors], .impact-stat-num');
    if (!nums.length) return;
    section.dataset.statsAnimated = '1';
    nums.forEach((el) => {
      if (el.dataset.counted) return;
      const suffix = /%\s*$/.test(el.textContent) ? '%' : '';
      const target = parseInt(el.textContent.replace(/[^0-9]/g, ''), 10);
      if (isNaN(target) || target <= 0) return;
      el.dataset.counted = '1';
      const start = performance.now();
      const dur = 1250;
      const tick = (now) => {
        const p = Math.min(1, (now - start) / dur);
        const eased = 1 - Math.pow(1 - p, 3);
        el.textContent = Math.round(target * eased).toLocaleString('en-US') + suffix;
        if (p < 1) requestAnimationFrame(tick);
        else el.textContent = target.toLocaleString('en-US') + suffix;
      };
      requestAnimationFrame(tick);
    });
  }

  let itemObserver = null;
  function showAnimItem(item) {
    if (item.classList.contains('is-shown')) return;
    item.classList.add('is-shown');
    const aboutSec = item.closest('#about');
    if (aboutSec) animateStatCounters(aboutSec);
  }

  function tagAnimItems() {
    revealTargets.forEach((sec) => {
      if (sec.classList.contains('hero')) return;
      /* Latest Articles: NO motion at all (user ban) -- never tag its cards. */
      if (sec.id === 'home-news-dispatch') return;
      const heading = sec.querySelector('h2');
      if (heading && !heading.classList.contains('rise-lines')) {
        wrapHeadingLines(heading);
        if (itemObserver) itemObserver.observe(heading);
        const hr = heading.getBoundingClientRect();
        if (hr.height > 0 && hr.bottom > 0 && hr.top <= window.innerHeight * 0.88) showAnimItem(heading);
        else if (hr.height > 0 && hr.bottom <= 0) { heading.style.transition = 'none'; showAnimItem(heading); }
        else if (itemObserver) itemObserver.observe(heading);
      }
      const items = sec.querySelectorAll(childSelector);
      items.forEach((item, idx) => {
        if (!item.classList.contains('rise-anim-item')) {
          item.classList.add('rise-anim-item');
          if (item.matches('.section-heading > div:first-child, .sp-hanging-head-left, .our-values-intro, .faq-intro-col')) {
            item.setAttribute('data-anim', 'left');
          } else if (item.matches('.section-heading .text-button, .sp-hanging-head-right')) {
            item.setAttribute('data-anim', 'right');
          }
          item.style.setProperty('--reveal-idx', String(idx % 6));
          const rect = item.getBoundingClientRect();
          if (rect.height > 0 && rect.bottom <= 0) {
            /* Already scrolled past on load/reload: show instantly,
               never leave it hidden waiting for a scroll that passed. */
            item.style.transition = 'none';
            showAnimItem(item);
          } else if (rect.height > 0 && rect.top <= window.innerHeight * 0.88) {
            showAnimItem(item);
          } else if (itemObserver) {
            itemObserver.observe(item);
          }
        }
      });
    });
  }

  const revealVisible = () => {
    const viewBottom = window.innerHeight - 28;
    revealTargets.forEach((el) => {
      if (!el.classList.contains('in')) {
        const rect = el.getBoundingClientRect();
        if (rect.height > 0 && rect.top <= window.innerHeight + 40) el.classList.add('in');
      }
    });
    document.querySelectorAll('.rise-anim-item:not(.is-shown), .rise-lines:not(.is-shown)').forEach((item) => {
      const rect = item.getBoundingClientRect();
      if (rect.height > 0 && rect.bottom > 0 && rect.top <= window.innerHeight * 0.88) {
        showAnimItem(item);
        if (itemObserver) itemObserver.unobserve(item);
      }
    });
  };

  if (typeof IntersectionObserver === 'undefined') {
    revealTargets.forEach((el) => el.classList.add('in'));
    document.querySelectorAll('.rise-anim-item').forEach(showAnimItem);
  } else {
    const secObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('in');
          secObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.02, rootMargin: '0px 0px 40px 0px' });
    revealTargets.forEach((el) => secObserver.observe(el));

    itemObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          showAnimItem(entry.target);
          itemObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.08, rootMargin: '0px 0px -12% 0px' });

    tagAnimItems();
    window.addEventListener('scroll', revealVisible, { passive: true });
    revealVisible();
  }

  window.__RiseRefreshReveals = () => {
    tagAnimItems();
    revealVisible();
  };
  /* Layered parallax (transform only, desktop): hero newspaper drifts
     slower than the copy, footer wordmark rises behind, hero rule grows.
     Mobile/reduced-motion: none, to avoid jank. */
  const parallaxLayers = [];
  const npWrap = document.querySelector('.hero .np-wrap');
  if (npWrap) parallaxLayers.push({ el: npWrap, speed: 0.11, max: 64, mode: 'scroll' });
  const wordmark = document.querySelector('.footer-wordmark');
  if (wordmark) parallaxLayers.push({ el: wordmark, speed: 0.09, max: 56, mode: 'enter' });
  const heroLine = document.querySelector('.hero-line');
  let parallaxTicking = false;
  function applyParallax() {
    parallaxTicking = false;
    if (window.innerWidth <= 768) {
      parallaxLayers.forEach((l) => { l.el.style.transform = ''; });
      if (heroLine) heroLine.style.transform = '';
      return;
    }
    const vh = window.innerHeight;
    parallaxLayers.forEach((l) => {
      let y;
      if (l.mode === 'scroll') {
        y = Math.min(window.scrollY, 700) * l.speed;
        y = Math.max(-l.max, Math.min(l.max, y));
      } else {
        const rect = l.el.getBoundingClientRect();
        y = Math.max(-l.max, Math.min(l.max, (rect.top - vh) * l.speed));
      }
      l.el.style.transform = 'translate3d(0,' + y.toFixed(1) + 'px,0)';
    });
    if (heroLine) {
      const p = Math.min(1, window.scrollY / 500);
      heroLine.style.transform = 'scaleX(' + (0.35 + 0.65 * p).toFixed(3) + ')';
    }
  }
  if (parallaxLayers.length || heroLine) {
    const queueParallax = () => {
      if (!parallaxTicking) { parallaxTicking = true; requestAnimationFrame(applyParallax); }
    };
    window.addEventListener('scroll', queueParallax, { passive: true });
    window.addEventListener('resize', queueParallax, { passive: true });
    if (lenis && typeof lenis.on === 'function') lenis.on('scroll', queueParallax);
    applyParallax();
  }
})();

/* Top Spotlights tabs, Quote of the Day rotator, back-to-top button. */
(function () {
  const tabs = document.querySelectorAll('.trending-tab');
  const panels = document.querySelectorAll('.trending-list');
  tabs.forEach((tab) => tab.addEventListener('click', () => {
    tabs.forEach((t) => { t.classList.toggle('active', t === tab); t.setAttribute('aria-selected', String(t === tab)); });
    panels.forEach((panel) => { panel.hidden = panel.dataset.panel !== tab.dataset.tab; });
  }));
  const quotes = [
    ['“It always seems impossible until it’s done.”', '— Nelson Mandela'],
    ['“The best way to predict the future is to invent it.”', '— Alan Kay'],
    ['“Whether you think you can or you think you can’t, you’re right.”', '— Henry Ford'],
    ['“The future belongs to those who believe in the beauty of their dreams.”', '— Eleanor Roosevelt']
  ];
  let quoteIndex = 0;
  const quoteBox = document.querySelector('#quote-box');
  const quoteText = document.querySelector('#quote-text');
  const quoteAuthor = document.querySelector('#quote-author');
  const nextQuote = document.querySelector('#next-quote');
  if (quoteBox && nextQuote) {
    nextQuote.addEventListener('click', () => {
      quoteBox.classList.add('fading');
      window.setTimeout(() => {
        quoteIndex = (quoteIndex + 1) % quotes.length;
        quoteText.textContent = quotes[quoteIndex][0];
        quoteAuthor.textContent = quotes[quoteIndex][1];
        quoteBox.classList.remove('fading');
      }, 300);
    });
  }
  const backToTop = document.querySelector('#back-to-top');
  if (backToTop) {
    window.addEventListener('scroll', () => {
      backToTop.hidden = window.scrollY < 600;
    }, { passive: true });
    backToTop.addEventListener('click', () => {
      if (window.__lenis) { window.__lenis.scrollTo(0); }
      else { window.scrollTo({ top: 0, behavior: 'smooth' }); }
    });
  }
})();

/* Mega menu: Stories dropdown (hover on desktop + click/keyboard accessible) */
(function () {
  var toggle = document.querySelector('#stories-toggle');
  var menu = document.querySelector('#stories-menu');
  if (!toggle || !menu) return;
  var dropdown = toggle.closest('.nav-dropdown') || toggle.parentElement;
  var closeTimer = null;

  var cancelClose = function () {
    if (closeTimer) {
      window.clearTimeout(closeTimer);
      closeTimer = null;
    }
  };
  var openMega = function () {
    cancelClose();
    menu.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
  };
  var closeMega = function () {
    cancelClose();
    menu.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
  };
  var scheduleClose = function () {
    cancelClose();
    closeTimer = window.setTimeout(closeMega, 180);
  };

  if (dropdown) {
    dropdown.addEventListener('mouseenter', function () {
      if (window.innerWidth > 580) openMega();
    });
    dropdown.addEventListener('mouseleave', function () {
      if (window.innerWidth > 580) scheduleClose();
    });
  }
  menu.addEventListener('mouseenter', function () {
    if (window.innerWidth > 580) cancelClose();
  });

  toggle.addEventListener('click', function (event) {
    event.stopPropagation();
    if (menu.hidden) openMega();
    else closeMega();
  });
  menu.querySelectorAll('a, button').forEach(function (item) {
    item.addEventListener('click', closeMega);
  });
  menu.querySelectorAll('[data-menu-filter]').forEach(function (link) {
    link.addEventListener('click', function (event) {
      event.preventDefault();
      if (searchInput) searchInput.value = '';
      activeCategory = link.dataset.menuFilter;
      filterStories();
      closeMega();
      scrollToId('#stories');
    });
  });
  document.addEventListener('click', function (event) {
    if (!menu.hidden && !menu.contains(event.target) && (!dropdown || !dropdown.contains(event.target))) closeMega();
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') closeMega();
  });
})();

/* Careers & Campus Ambassador / Volunteer forms (careers.html & ambassador.html) */
(function () {
  /* Shared scroll: Lenis-aware, always to the named section (never page top). */
  function scrollToEl(el) {
    if (!el) return;
    if (window.__lenis) { window.__lenis.scrollTo(el, { offset: -16 }); }
    else { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  }
  window.RiseScrollToEl = scrollToEl;

  /* One category system for every circular, whichever dashboard list it
     came from: Job / Internship / Volunteer / Campus Ambassador.
     Internship sits under the Jobs filter and the Job application type. */
  function circCategory(item, source) {
    var c = String((item && item.category) || '').toLowerCase();
    var t = String((item && item.type) || '').toLowerCase();
    var title = String((item && item.title) || '').toLowerCase();
    if (c.indexOf('intern') !== -1 || t === 'internship') return 'internship';
    if (c.indexOf('volunteer') !== -1) return 'volunteer';
    if (c.indexOf('ambassador') !== -1) return 'ambassador';
    if (c.indexOf('job') !== -1) return 'job';
    if (source === 'amb') return title.indexOf('volunteer') !== -1 ? 'volunteer' : 'ambassador';
    return 'job';
  }
  function circGroup(cat) { return cat === 'volunteer' ? 'volunteer' : cat === 'ambassador' ? 'ambassador' : 'job'; }
  function circCatLabel(cat) {
    return { job: 'Job', internship: 'Internship', volunteer: 'Volunteer', ambassador: 'Campus Ambassador' }[cat] || 'Job';
  }
  window.RiseCircCategory = circCategory;
  window.RiseCircGroup = circGroup;
  window.RiseCircCatLabel = circCatLabel;

  /* Current Openings filter chips (All default) + the three hub cards. */
  function setCircFilter(f) {
    document.querySelectorAll('[data-circ-filter]').forEach(function (chip) {
      var on = chip.getAttribute('data-circ-filter') === f;
      chip.classList.toggle('is-active', on);
      chip.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    var visible = 0;
    document.querySelectorAll('#circulars-grid .circular-card').forEach(function (card) {
      var cat = card.getAttribute('data-category') || 'job';
      var show = f === 'all' || cat === f || (f === 'job' && cat === 'internship');
      card.hidden = !show;
      if (show) visible++;
    });
    var empty = document.getElementById('circulars-empty');
    if (empty) empty.hidden = visible !== 0;
  }
  window.RiseSetCircFilter = setCircFilter;
  document.addEventListener('click', function (e) {
    var chip = e.target.closest && e.target.closest('[data-circ-filter]');
    if (chip) { setCircFilter(chip.getAttribute('data-circ-filter')); return; }
    var link = e.target.closest && e.target.closest('[data-circ-filter-link]');
    if (link) setCircFilter(link.getAttribute('data-circ-filter-link'));
  });

  /* Careers form: specific-opening dropdown follows the chosen type.
     Static defaults match the static cards; cloud circulars replace them. */
  var careersOpenings = [
    { title: 'Editorial & Research Writer', cat: 'job' },
    { title: 'Social Media & Community Manager', cat: 'job' },
    { title: 'Visual Designer & Web Fellow', cat: 'job' },
    { title: 'Community & Editorial Volunteer', cat: 'volunteer' },
    { title: 'Campus Ambassador', cat: 'ambassador' }
  ];
  function refreshOpeningOptions() {
    var sel = document.getElementById('car-role');
    if (!sel) return;
    var typeEl = document.getElementById('car-apply-type');
    var type = typeEl ? typeEl.value : 'job';
    var list = careersOpenings.filter(function (o) { return circGroup(o.cat) === type; });
    var prev = sel.value;
    sel.replaceChildren(new Option(list.length ? 'Choose a specific opening' : 'Open application',
      list.length ? '' : 'Open application'));
    list.forEach(function (o) { sel.appendChild(new Option(o.title, o.title)); });
    /* Keep a preselected opening (e.g. from homepage Apply link) even
       before cloud circulars replace the static defaults. */
    if (prev && prev !== 'Open application' && !list.some(function (o) { return o.title === prev; })) {
      sel.appendChild(new Option(prev, prev));
    }
    if (list.length) {
      sel.appendChild(new Option('Open application', 'Open application'));
      sel.value = Array.from(sel.options).some(function (o) { return o.value === prev; }) && prev ? prev : '';
    } else { sel.value = 'Open application'; }
    var wrap = document.getElementById('car-opening-wrap');
    if (wrap) wrap.hidden = !list.length;
  }
  window.RiseCareersSetOpenings = function (list, force) {
    if (Array.isArray(list) && (list.length || force)) careersOpenings = list;
    refreshOpeningOptions();
  };

  /* Apply preselect: set type + opening, then smooth-scroll TO THE FORM. */
  function preselectCareer(type, title) {
    var typeEl = document.getElementById('car-apply-type');
    if (typeEl && type) {
      typeEl.value = type;
      typeEl.dispatchEvent(new Event('change', { bubbles: true }));
    }
    refreshOpeningOptions();
    var sel = document.getElementById('car-role');
    if (sel && title) {
      if (!Array.from(sel.options).some(function (o) { return o.value === title; })) {
        sel.appendChild(new Option(title, title));
        var wrap = document.getElementById('car-opening-wrap');
        if (wrap) wrap.hidden = false;
      }
      sel.value = title;
    }
    scrollToEl(document.getElementById('apply'));
    var nameEl = document.getElementById('car-name');
    if (nameEl) setTimeout(function () { nameEl.focus({ preventScroll: true }); }, 650);
  }
  window.RisePreselectCareer = preselectCareer;
  /* Homepage hiring cards link here with ?apply=<type>&opening=<title>:
     preselect that role/opening in the combined form on arrival. */
  (function () {
    function applyFromUrl() {
      if (!document.getElementById('car-apply-type')) return;
      var q = new URLSearchParams(location.search);
      var applyType = q.get('apply');
      if (applyType && ['job', 'volunteer', 'ambassador'].indexOf(applyType) !== -1) {
        preselectCareer(applyType, q.get('opening') || '');
      }
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', applyFromUrl);
    else applyFromUrl();
  })();
  function preselectAmbassador(trackTitle) {
    var sel = document.getElementById('amb-track');
    if (sel && trackTitle) {
      if (!Array.from(sel.options).some(function (o) { return o.value === trackTitle; })) {
        sel.appendChild(new Option(trackTitle, trackTitle));
      }
      sel.value = trackTitle;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
    scrollToEl(document.getElementById('amb-apply'));
    var nameEl = document.getElementById('amb-name');
    if (nameEl) setTimeout(function () { nameEl.focus({ preventScroll: true }); }, 650);
  }
  window.RisePreselectAmbassador = preselectAmbassador;
  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('.apply-role-btn[data-role]');
    if (btn) { preselectCareer(btn.getAttribute('data-apply-type') || 'job', btn.getAttribute('data-role')); return; }
    var amb = e.target.closest && e.target.closest('[data-amb-track]');
    if (amb) { e.preventDefault(); preselectAmbassador(amb.getAttribute('data-amb-track')); }
  });

  /* Ambassador helpers (pure, also used by tests): structured payload for
     POST /api/submit kind 'ambassador'. Department travels in the payload,
     the review popup and the Email/WhatsApp packet alike. */
  function ambTrackType(track) {
    var t = String(track || '').toLowerCase();
    if (t.indexOf('both') !== -1) return 'both';
    if (t.indexOf('volunteer') !== -1) return 'volunteer';
    return 'ambassador';
  }
  /* CV / Portfolio (20261218-cvfield1): optional for Volunteer / Campus
     Ambassador, one of file-or-link required for Job. File rides the same
     private submission-files pipeline as the photo (purpose 'cv'). */
  var CV_MAX_BYTES = 5 * 1024 * 1024;
  function cvFileProblem(file) {
    if (!file) return '';
    var okType = /^(application\/pdf|application\/msword|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document|image\/(jpeg|png|webp|gif))$/.test(file.type || '') ||
      /\.(pdf|doc|docx|jpe?g|png|webp|gif)$/i.test(file.name || '');
    if (!okType) return 'type';
    if (file.size > CV_MAX_BYTES) return 'size';
    return '';
  }
  function cvFormatSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  }
  /* Loose link check: a missing scheme gets https://; only http/https with
     a real host pass. Returns '' for empty, null for invalid. */
  function normalizeCvLink(raw) {
    var v = String(raw || '').trim();
    if (!v) return '';
    if (/\s/.test(v)) return null;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) v = 'https://' + v;
    try {
      var u = new URL(v);
      if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.hostname.indexOf('.') === -1) return null;
      return u.href;
    } catch (_) { return null; }
  }
  function ambBuildPayload(values, photoName, photoNote) {
    return {
      name: values['Full Name'] || '',
      whatsapp: values['WhatsApp Number'] || '',
      phone: values['WhatsApp Number'] || '',
      email: values['Email Address'] || '',
      city: values['City / District'] || values['City / Current Location'] || '',
      track: values['Program Track'] || '',
      applyingFor: values['Applying For'] || '',
      opening: values['Specific Opening'] || values['Position'] || '',
      trackType: ambTrackType(values['Program Track']),
      occupation: values['Current Occupation / Status'] || '',
      university: values['University / College / Workplace'] || 'N/A',
      institution: values['University / College / Workplace'] || 'N/A',
      department: values['Department / Subject'] || 'N/A',
      semester: values['Current Semester / Year'] || 'N/A',
      cgpa: values['CGPA'] || 'N/A',
      location: values['Current Location'] || values['City / Current Location'] || values['City / District'] || '',
      experience: values['Club / Campus Ambassador Experience'] || values['Experience'] || '',
      social: values['LinkedIn / Facebook Profile'] || values['Portfolio / CV / LinkedIn'] || '',
      why: values['Motivation & Impact Plan'] || values['Cover Note / Motivation'] || '',
      photoName: photoName || '',
      photoNote: photoNote || '',
      cvLink: values['CV / Portfolio Link'] || '',
      cvName: values['CV / Portfolio File Name'] || '',
      cvNote: values['CV / Portfolio File Note'] || ''
    };
  }
  function ambVolunteerOnly(track) { return ambTrackType(track) === 'volunteer'; }
  window.RiseAmbassador = { trackType: ambTrackType, volunteerOnly: ambVolunteerOnly, buildPayload: ambBuildPayload, normalizeCvLink: normalizeCvLink, cvFileProblem: cvFileProblem };

  /* Non-student volunteers: study fields become optional, labels adapt.
     Campus Ambassador (and Both) still require university/department/semester. */
  (function ambTrackAdapt() {
    var trackEl = document.getElementById('amb-track');
    if (!trackEl) return;
    var study = [
      { id: 'amb-inst', label: 'amb-inst-label',
        amb: 'University / College / Organization', vol: 'University / College / Organization (if applicable)',
        ambPh: 'e.g. BUET, DU, NSU, BRACU, or Community Org',
        volPh: 'Not studying? Write N/A or your last institution' },
      { id: 'amb-department', label: 'amb-department-label',
        amb: 'Department / Subject', vol: 'Department / Subject (if applicable)',
        ambPh: 'e.g. CSE, BBA, English — or No / N/A',
        volPh: 'Not studying? Write N/A or your last subject' },
      { id: 'amb-semester', label: 'amb-semester-label',
        amb: 'Current Semester / Year', vol: 'Current Semester / Year (if applicable)',
        ambPh: 'e.g. 6th semester, 3rd year — or N/A',
        volPh: 'Not studying? Write N/A' },
      { id: 'amb-cgpa', label: 'amb-cgpa-label',
        amb: 'CGPA', vol: 'CGPA (if applicable)',
        ambPh: 'e.g. 3.50 / 4.00 — or N/A',
        volPh: 'Not studying? Write N/A, or your last CGPA' }
    ];
    function apply() {
      var vol = ambVolunteerOnly(trackEl.value);
      study.forEach(function (f) {
        var el = document.getElementById(f.id);
        var lab = document.getElementById(f.label);
        if (el) { el.required = !vol; el.placeholder = vol ? f.volPh : f.ambPh; }
        if (lab) lab.innerHTML = (vol ? f.vol : f.amb) +
          (vol ? ' <span class="amb-optional">(optional)</span>' : ' <span class="req">*</span>');
      });
      var help = document.getElementById('amb-study-help');
      if (help) help.textContent = vol
        ? 'Volunteering but not studying right now? No problem — the study fields below are optional. Leave them blank, write N/A, or give your last institution.'
        : 'Campus Ambassador applicants: tell us about your current study below.';
    }
    trackEl.addEventListener('change', apply);
    apply();
  })();

  /* Careers combined form: fields change with "What are you applying for?"
     Job: education + experience + CV/link required, photo optional.
     Volunteer: occupation required, study fields optional (N/A welcome).
     Campus Ambassador: university/department/semester/CGPA + location +
     experience required, photo optional. */
  (function careerAdapt() {
    var typeEl = document.getElementById('car-apply-type');
    if (!typeEl) return;
    function setField(id, labelId, label, required, placeholder) {
      var el = document.getElementById(id);
      var lab = document.getElementById(labelId);
      if (el) { el.required = !!required; if (placeholder) el.placeholder = placeholder; }
      if (lab) lab.innerHTML = label + (required
        ? ' <span class="req">*</span>' : ' <span class="amb-optional">(optional)</span>');
    }
    function apply() {
      var type = typeEl.value;
      var job = type === 'job', vol = type === 'volunteer', amb = type === 'ambassador';
      refreshOpeningOptions();
      var row = document.getElementById('car-study-row');
      if (row) row.hidden = job;
      setField('car-inst', 'car-inst-label',
        amb ? 'University / College / Organization' : 'University / College / Last Institution',
        !vol, vol ? 'Not studying? Write N/A or your last institution' : 'e.g. BUET, DU, NSU, BRACU');
      setField('car-department', 'car-department-label', 'Department / Subject',
        !vol, vol ? 'Not studying? Write N/A or your last subject' : 'e.g. CSE, BBA, English');
      setField('car-semester', 'car-semester-label', 'Current Semester / Year',
        amb, vol ? 'Not studying? Write N/A' : 'e.g. 6th semester, 3rd year');
      setField('car-cgpa', 'car-cgpa-label', 'CGPA',
        amb, vol ? 'Not studying? Write N/A, or your last CGPA' : 'e.g. 3.50 / 4.00');
      setField('car-experience', 'car-experience-label',
        amb ? 'Club / Campus Ambassador Experience' : 'Experience', !vol,
        amb ? 'Any club, society or campus ambassador work — past or current. If none, write No or N/A.'
            : 'Relevant work or volunteering experience. If none, write No or N/A.');
      var cvLab = document.getElementById('car-cv-label');
      if (cvLab) cvLab.innerHTML = 'CV / Portfolio' + (job
        ? ' <span class="req">*</span>' : ' <span class="amb-optional">(optional)</span>');
      var cvHelp = document.getElementById('car-cv-help');
      if (cvHelp) cvHelp.textContent = job
        ? 'Upload your CV or portfolio file, paste a link below, or do both — at least one is required for job applications.'
        : 'Upload your CV or portfolio file, paste a link below, or do both — it helps us know your work better.';
      var cvLinkLab = document.getElementById('car-portfolio-label');
      if (cvLinkLab) cvLinkLab.innerHTML = 'Or paste a CV / Portfolio link <span class="amb-optional">(optional)</span>';
      setField('car-note', 'car-note-label',
        job ? 'Cover note — why do you want to join The Rise?' : 'Motivation — why do you want to join The Rise?', true,
        amb ? 'Tell us about your campus clubs, community work, or how you hope to contribute...'
            : 'Tell us briefly about your skills, relevant work, and availability...');
      var cityLab = document.getElementById('car-city-label');
      if (cityLab) cityLab.innerHTML = (amb ? 'Current Location (Area / City)' : 'City / Current Location') +
        ' <span class="req">*</span>';
      var help = document.getElementById('car-study-help');
      if (help) help.textContent = vol
        ? 'Volunteering but not studying right now? No problem — the study fields below are optional. Leave them blank, write N/A, or give your last institution.'
        : amb ? 'Campus Ambassador applicants: tell us about your current study below.'
        : 'Tell us about your education below.';
    }
    typeEl.addEventListener('change', apply);
    apply();
  })();

  function bindApplicationForm(cfg) {
    var form = document.getElementById(cfg.formId);
    if (!form) return;
    var errEl = document.getElementById(cfg.errorId);
    var resEl = document.getElementById(cfg.resultId);
    var mailBtn = document.getElementById(cfg.mailId);
    var waBtn = document.getElementById(cfg.waId);
    var pendingAmbassador = null; /* reviewed details waiting for OK */

    function showResult(kind, values, packet, subject, failureText) {
      if (mailBtn) {
        mailBtn.href = 'mailto:hello@therisebd.com?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(packet);
      }
      if (waBtn) {
        waBtn.href = 'https://wa.me/8801643442518?text=' + encodeURIComponent(packet);
      }
      if (!resEl) return;
      var badge = resEl.querySelector('[data-result-badge]');
      var title = resEl.querySelector('[data-result-title]');
      var text = resEl.querySelector('[data-result-text]');
      if (kind === 'fallback') {
        if (badge) badge.textContent = 'Not saved yet — please send by Email / WhatsApp';
        if (title) title.textContent = 'We could not save it online.';
        if (text) text.textContent = 'Your application was NOT saved to our dashboard' +
          (failureText ? ' (' + failureText + ')' : '') +
          '. Please send it now by Email or WhatsApp using the buttons below — attach your photo or CV file there if you selected one. Shortlisted applicants will be contacted for a viva / interview, with the Google Meet / video-call link, date and time sent by Email or WhatsApp.';
      } else {
        if (badge) badge.textContent = '✓ Application received';
        if (title) title.textContent = 'Application received!';
        if (text) text.textContent = 'Thank you. Shortlisted applicants will be contacted for a viva / interview — we will send the Google Meet / video-call link with the date and time by Email or WhatsApp. Please keep that time free; we will contact you. You can also send a copy by Email or WhatsApp below, and attach your photo or CV file there if either did not upload.';
      }
      var summaryEl = resEl.querySelector('[data-result-summary]');
      if (summaryEl) {
        summaryEl.replaceChildren();
        [cfg.subjectField, 'Applying For', 'Specific Opening', 'Full Name', 'Email Address', 'WhatsApp Number',
         'Current Occupation / Status',
         'University / College / Workplace', 'Department / Subject'].forEach(function (k) {
          if (!values[k]) return;
          var li = document.createElement('li');
          var strong = document.createElement('strong'); strong.textContent = k + ': ';
          li.append(strong, document.createTextNode(values[k]));
          summaryEl.append(li);
        });
      }
      resEl.hidden = false;
      resEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    /* Review popup (both application forms): "Is everything correct?" Edit returns to the
       form; only OK / Confirm actually submits to the dashboard. All
       applicant text is inserted with textContent (XSS-safe). */
    function openAmbassadorReview(data) {
      var box = document.getElementById(cfg.reviewPrefix + '-review');
      var list = document.getElementById(cfg.reviewPrefix + '-review-list');
      var confirmBtn = document.getElementById(cfg.reviewPrefix + '-review-confirm');
      var reviewErr = document.getElementById(cfg.reviewPrefix + '-review-error');
      if (!box || !list || !confirmBtn) return false;
      pendingAmbassador = data;
      if (reviewErr) reviewErr.textContent = '';
      list.replaceChildren();
      Object.keys(data.values).forEach(function (k) {
        if (k === 'CV / Portfolio File Name' || k === 'CV / Portfolio File Note') return;
        var row = document.createElement('div');
        var dt = document.createElement('dt'); dt.textContent = k;
        var dd = document.createElement('dd'); dd.textContent = data.values[k];
        row.append(dt, dd);
        list.append(row);
      });
      /* Photo thumbnail in the popup, if the applicant picked one. */
      var photoBox = document.getElementById(cfg.reviewPrefix + '-review-photo');
      var photoImg = document.getElementById(cfg.reviewPrefix + '-review-photo-img');
      var photoName = document.getElementById(cfg.reviewPrefix + '-review-photo-name');
      var formImg = document.getElementById(cfg.photoId + '-img');
      var formPreview = document.getElementById(cfg.photoId + '-preview');
      if (photoBox && photoImg && formImg && formPreview && !formPreview.hidden && formImg.src) {
        photoImg.src = formImg.src;
        if (photoName) photoName.textContent = data.payload && data.payload.photoName ? data.payload.photoName : '';
        photoBox.hidden = false;
      } else if (photoBox) { photoBox.hidden = true; }
      if (!box.dataset.wheelBound) {
        box.dataset.wheelBound = '1';
        box.addEventListener('wheel', function (e) {
          var body = box.querySelector('.amb-review-body');
          if (!body || body.scrollHeight <= body.clientHeight) return;
          var dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? body.clientHeight : 1);
          body.scrollTop = Math.max(0, Math.min(body.scrollHeight - body.clientHeight, body.scrollTop + dy));
          e.preventDefault(); e.stopPropagation();
        }, { passive: false, capture: true });
      }
      confirmBtn.disabled = false;
      confirmBtn.textContent = 'Confirm & Submit →';
      box.hidden = false;
      document.body.classList.add('amb-review-open');
      requestAnimationFrame(function () {
        requestAnimationFrame(function () { box.classList.add('is-open'); });
      });
      confirmBtn.focus();
      return true;
    }
    function closeAmbassadorReview() {
      var box = document.getElementById(cfg.reviewPrefix + '-review');
      if (box) { box.hidden = true; box.classList.remove('is-open'); }
      document.body.classList.remove('amb-review-open');
      pendingAmbassador = null;
    }
    if (cfg.review) {
      var editBtn = document.getElementById(cfg.reviewPrefix + '-review-edit');
      var backdrop = document.querySelector('[data-' + cfg.reviewPrefix + '-review-edit]');
      var confirmBtn2 = document.getElementById(cfg.reviewPrefix + '-review-confirm');
      var backToForm = function () {
        closeAmbassadorReview();
        var first = form.querySelector('input, select, textarea');
        if (first) { first.scrollIntoView({ behavior: 'smooth', block: 'center' }); first.focus({ preventScroll: true }); }
      };
      if (editBtn) editBtn.addEventListener('click', backToForm);
      if (backdrop) backdrop.addEventListener('click', backToForm);
      var closeBtn = document.getElementById(cfg.reviewPrefix + '-review-close');
      if (closeBtn) closeBtn.addEventListener('click', backToForm);
      document.addEventListener('keydown', function (event) {
        var box = document.getElementById(cfg.reviewPrefix + '-review');
        if (!box || box.hidden) return;
        if (event.key === 'Escape') { backToForm(); return; }
        if (event.key === 'Tab') {
          /* Keep focus inside the popup while it is open. */
          var focusables = box.querySelectorAll('button:not([disabled])');
          if (!focusables.length) return;
          var firstEl = focusables[0], lastEl = focusables[focusables.length - 1];
          if (event.shiftKey && document.activeElement === firstEl) { event.preventDefault(); lastEl.focus(); }
          else if (!event.shiftKey && document.activeElement === lastEl) { event.preventDefault(); firstEl.focus(); }
        }
      });
      if (confirmBtn2) confirmBtn2.addEventListener('click', async function () {
        if (!pendingAmbassador || confirmBtn2.disabled) return;
        var data = pendingAmbassador;
        var reviewErr = document.getElementById(cfg.reviewPrefix + '-review-error');
        confirmBtn2.disabled = true;
        confirmBtn2.textContent = 'Submitting…';
        try {
          if (!data.submitFn) throw new Error('online submission is unavailable right now');
          await data.submitFn();
          closeAmbassadorReview();
          showResult('success', data.values, data.packet, data.subject);
        } catch (err) {
          /* Pre-migration / offline graceful degradation: never fake
             success — keep the prepared Email/WhatsApp packet ready. */
          closeAmbassadorReview();
          if (errEl) errEl.textContent = 'Online saving did not work, so your application is not saved yet. Please send it by Email or WhatsApp below.';
          showResult('fallback', data.values, data.packet, data.subject,
            err && err.message ? String(err.message).slice(0, 160) : '');
          if (reviewErr) reviewErr.textContent = '';
        } finally {
          confirmBtn2.disabled = false;
          confirmBtn2.textContent = 'Confirm & Submit →';
        }
      });
    }

    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      if (errEl) errEl.textContent = '';
      var values = {};
      var trackEl2 = document.getElementById('amb-track');
      var typeEl2 = document.getElementById('car-apply-type');
      var careerType = cfg.career && typeEl2 ? typeEl2.value : '';
      var volOnly = !!((cfg.review && trackEl2 && ambVolunteerOnly(trackEl2.value)) ||
        careerType === 'volunteer');
      for (var i = 0; i < cfg.fields.length; i++) {
        var f = cfg.fields[i];
        var el = document.getElementById(f.id);
        var val = el ? String(el.value || '').trim() : '';
        var applies = !f.when || !careerType || f.when.indexOf(careerType) !== -1;
        if (!applies) { values[f.label] = 'N/A'; continue; }
        var required = typeof f.required === 'function' ? f.required(careerType) : f.required;
        if (f.study && volOnly && !val) val = 'N/A';
        if (required && !(f.study && volOnly) && !val) {
          if (errEl) errEl.textContent = 'Please complete all required fields (' + f.label + '). Write No or N/A if it does not apply.';
          if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.focus({ preventScroll: true }); }
          return;
        }
        values[f.label] = val || '—';
      }
      if (cfg.career) {
        values['Applying For'] = { job: 'Job', volunteer: 'Volunteer', ambassador: 'Campus Ambassador' }[careerType] || 'Job';
        values['Program Track'] = careerType === 'ambassador' ? 'Campus Ambassador'
          : careerType === 'volunteer' ? 'Community & Editorial Volunteer' : 'Job';
        values['Position'] = values['Specific Opening'] || 'Open application';
      }

      var photoFile = null, photoCanUpload = false;
      if (cfg.photoId) {
        var photoEl = document.getElementById(cfg.photoId);
        photoFile = photoEl && photoEl.files && photoEl.files[0];
        photoCanUpload = !!photoFile && photoFile.size <= 2 * 1024 * 1024 &&
          /^image\/(jpeg|png|webp|gif)$/.test(photoFile.type || '');
        values['Photo'] = photoFile
          ? (photoFile.name + (photoCanUpload
              ? ' (uploads with the application)'
              : ' (preview only — attach this photo with the Email/WhatsApp message)'))
          : 'N/A';
      }
      /* CV / Portfolio: file (purpose 'cv') and/or link. An oversize or
         wrong-type file is NEVER uploaded or faked: the packet and review
         say plainly to attach it by Email/WhatsApp or share a link. */
      var cvFile = null, cvCanUpload = false, cvLink = '';
      if (cfg.cvFileId) {
        var cvEl = document.getElementById(cfg.cvFileId);
        cvFile = cvEl && cvEl.files && cvEl.files[0];
        var cvProblem = cvFileProblem(cvFile);
        cvCanUpload = !!cvFile && !cvProblem;
        var cvLinkEl = document.getElementById(cfg.cvLinkId);
        var cvLinkRaw = cvLinkEl ? String(cvLinkEl.value || '').trim() : '';
        var cvLinkNorm = normalizeCvLink(cvLinkRaw);
        if (cvLinkRaw && cvLinkNorm === null) {
          if (errEl) errEl.textContent = 'That CV / Portfolio link does not look right. Please paste a full link like https://drive.google.com/... — or leave it blank and upload a file instead.';
          if (cvLinkEl) { cvLinkEl.scrollIntoView({ behavior: 'smooth', block: 'center' }); cvLinkEl.focus({ preventScroll: true }); }
          return;
        }
        cvLink = cvLinkNorm || '';
        if (cfg.career && careerType === 'job' && !cvLink && !cvCanUpload) {
          if (errEl) errEl.textContent = cvFile
            ? 'Your CV file could not be uploaded (see the note under the file). For a job application, please upload a PDF, Word document or image up to 5 MB, or paste a CV / Portfolio link.'
            : 'Please add your CV / Portfolio for this job application — upload a file or paste a link.';
          var cvFocus = document.getElementById(cfg.cvFileId);
          if (cvFocus) { cvFocus.scrollIntoView({ behavior: 'smooth', block: 'center' }); cvFocus.focus({ preventScroll: true }); }
          return;
        }
        values['CV / Portfolio Link'] = cvLink || 'N/A';
        values['CV / Portfolio File'] = cvFile
          ? (cvFile.name + ' (' + cvFormatSize(cvFile.size) + ')' + (cvCanUpload
              ? ' — uploads with the application'
              : ' — NOT uploaded: please attach this file with the Email/WhatsApp message, or share it by link'))
          : 'N/A';
        values['CV / Portfolio File Name'] = cvFile ? cvFile.name : '';
        values['CV / Portfolio File Note'] = cvFile
          ? (cvCanUpload ? 'CV / Portfolio file uploads with the application.'
              : 'CV / Portfolio file was not uploaded (' + (cvProblem === 'size' ? 'over 5 MB' : 'unsupported file type') + ') — applicant was asked to attach it by Email/WhatsApp or share a link.')
          : 'No CV / Portfolio file selected.';
      }
      var lines = [cfg.header, '===================================='];
      Object.keys(values).forEach(function (k) {
        if (k === 'CV / Portfolio File Name' || k === 'CV / Portfolio File Note') return;
        lines.push(k + ': ' + values[k]);
      });
      var packet = lines.join('\n');
      var subject = cfg.subjectPrefix + (values[cfg.subjectField] || 'Application');

      /* Same dashboard Recruitment pipeline as before: Job applications go
         to the CAREER: queue, Volunteer / Campus Ambassador to the
         ambassador applications table — role + opening recorded either way. */
      var payload = ambBuildPayload(values,
        photoFile ? photoFile.name : '',
        photoFile
          ? (photoCanUpload ? 'Photo uploads with the application.' : 'Photo was preview only — applicant was asked to attach it by Email/WhatsApp.')
          : 'No photo selected.');
      payload.files = [];
      if (photoCanUpload) payload.files.push({ file: photoFile, purpose: 'photo' });
      if (cvCanUpload) payload.files.push({ file: cvFile, purpose: 'cv' });
      if (!payload.files.length) delete payload.files;
      var submitFn;
      if (cfg.career && careerType === 'job') {
        submitFn = function () {
          if (!window.RiseNewsroom || typeof window.RiseNewsroom.submitAd !== 'function') {
            throw new Error('online submission is unavailable right now');
          }
          var jobPayload = {
            name: values['Full Name'] || 'Applicant',
            company: (values['Email Address'] || '') + ' | ' + (values['WhatsApp Number'] || ''),
            slot: 'CAREER:Job — ' + (values['Specific Opening'] || 'Open application'),
            message: JSON.stringify(values)
          };
          if (payload.files) jobPayload.files = payload.files;
          return window.RiseNewsroom.submitAd(jobPayload);
        };
      } else {
        submitFn = function () {
          if (!window.RiseNewsroom || typeof window.RiseNewsroom.submitAmbassador !== 'function') {
            throw new Error('online submission is unavailable right now');
          }
          return window.RiseNewsroom.submitAmbassador(payload);
        };
      }
      if (!openAmbassadorReview({ values: values, packet: packet, subject: subject, payload: payload, submitFn: submitFn })) {
        if (errEl) errEl.textContent = 'Please reload the page and try again.';
      }
    });
  }

  bindApplicationForm({
    formId: 'career-form',
    errorId: 'car-error',
    resultId: 'car-result',
    mailId: 'car-send-email',
    waId: 'car-send-wa',
    header: 'THE RISE — APPLICATION (CAREERS PAGE)',
    subjectPrefix: 'The Rise Application — ',
    subjectField: 'Specific Opening',
    photoId: 'car-photo',
    cvFileId: 'car-cv-file',
    cvLinkId: 'car-portfolio',
    review: true,
    reviewPrefix: 'car',
    career: true,
    fields: [
      { id: 'car-apply-type', label: 'Applying For', required: true },
      { id: 'car-role', label: 'Specific Opening', required: true },
      { id: 'car-name', label: 'Full Name', required: true },
      { id: 'car-whatsapp', label: 'WhatsApp Number', required: true },
      { id: 'car-email', label: 'Email Address', required: true },
      { id: 'car-city', label: 'City / Current Location', required: true },
      { id: 'car-occupation', label: 'Current Occupation / Status', required: true },
      { id: 'car-inst', label: 'University / College / Workplace', required: function (t) { return t !== 'volunteer'; }, study: true },
      { id: 'car-department', label: 'Department / Subject', required: function (t) { return t !== 'volunteer'; }, study: true },
      { id: 'car-semester', label: 'Current Semester / Year', required: function (t) { return t === 'ambassador'; }, study: true, when: ['ambassador', 'volunteer'] },
      { id: 'car-cgpa', label: 'CGPA', required: function (t) { return t === 'ambassador'; }, study: true, when: ['ambassador', 'volunteer'] },
      { id: 'car-experience', label: 'Experience', required: function (t) { return t !== 'volunteer'; } },
      { id: 'car-note', label: 'Cover Note / Motivation', required: true }
    ]
  });

  bindApplicationForm({
    formId: 'ambassador-form',
    errorId: 'amb-error',
    resultId: 'amb-result',
    mailId: 'amb-send-email',
    waId: 'amb-send-wa',
    header: 'THE RISE — CAMPUS AMBASSADOR & VOLUNTEER APPLICATION',
    subjectPrefix: 'The Rise Community Application — ',
    subjectField: 'Program Track',
    photoId: 'amb-photo',
    cvFileId: 'amb-cv-file',
    cvLinkId: 'amb-cv-link',
    review: true,
    reviewPrefix: 'amb',
    fields: [
      { id: 'amb-name', label: 'Full Name', required: true },
      { id: 'amb-whatsapp', label: 'WhatsApp Number', required: true },
      { id: 'amb-email', label: 'Email Address', required: true },
      { id: 'amb-city', label: 'City / District', required: true },
      { id: 'amb-track', label: 'Program Track', required: true },
      { id: 'amb-occupation', label: 'Current Occupation / Status', required: true },
      { id: 'amb-inst', label: 'University / College / Workplace', required: true, study: true },
      { id: 'amb-department', label: 'Department / Subject', required: true, study: true },
      { id: 'amb-semester', label: 'Current Semester / Year', required: true, study: true },
      { id: 'amb-cgpa', label: 'CGPA', required: true, study: true },
      { id: 'amb-location', label: 'Current Location', required: true },
      { id: 'amb-experience', label: 'Club / Campus Ambassador Experience', required: true },
      { id: 'amb-social', label: 'LinkedIn / Facebook Profile', required: false },
      { id: 'amb-why', label: 'Motivation & Impact Plan', required: true }
    ]
  });

  document.querySelectorAll('[data-result-close]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var card = btn.closest('.rise-result-card');
      if (card) card.hidden = true;
      var form = btn.closest('form');
      var first = form && form.querySelector('input, select, textarea');
      if (first) { first.scrollIntoView({ behavior: 'smooth', block: 'center' }); first.focus({ preventScroll: true }); }
    });
  });

  /* CV / Portfolio file chip: name + size + Remove, honest warning for
     oversize / wrong type (file stays listed, never silently dropped). */
  ['amb', 'car'].forEach(function (prefix) {
    var cvInput = document.getElementById(prefix + '-cv-file');
    if (!cvInput) return;
    var chip = document.getElementById(prefix + '-cv-preview');
    var nameEl = document.getElementById(prefix + '-cv-name');
    var sizeEl = document.getElementById(prefix + '-cv-size');
    var msgEl = document.getElementById(prefix + '-cv-msg');
    var removeBtn = document.getElementById(prefix + '-cv-remove');
    function renderCvChip() {
      var file = cvInput.files && cvInput.files[0];
      if (!file) {
        if (chip) chip.hidden = true;
        if (msgEl) { msgEl.textContent = ''; msgEl.className = 'cv-file-msg'; }
        return;
      }
      var problem = cvFileProblem(file);
      if (nameEl) nameEl.textContent = file.name;
      if (sizeEl) sizeEl.textContent = cvFormatSize(file.size) + (problem ? '' : ' · ready to upload with your application');
      if (chip) { chip.hidden = false; chip.classList.toggle('is-warning', !!problem); }
      if (msgEl) {
        if (problem === 'size') {
          msgEl.textContent = 'This file is larger than 5 MB, so it will not upload with the form. Please paste a link to it above, or attach it when you send your application by Email or WhatsApp.';
          msgEl.className = 'cv-file-msg is-warning';
        } else if (problem === 'type') {
          msgEl.textContent = 'This file type cannot upload with the form. Please use a PDF, Word document or image — or paste a link above, or attach the file when you send your application by Email or WhatsApp.';
          msgEl.className = 'cv-file-msg is-warning';
        } else {
          msgEl.textContent = 'Selected. This file will upload with your application when you confirm.';
          msgEl.className = 'cv-file-msg is-ok';
        }
      }
    }
    cvInput.addEventListener('change', renderCvChip);
    if (removeBtn) removeBtn.addEventListener('click', function () {
      cvInput.value = '';
      renderCvChip();
      cvInput.focus({ preventScroll: true });
    });
  });

  ['amb-photo', 'car-photo'].forEach(function (photoId) {
  var ambPhoto = document.getElementById(photoId);
  if (ambPhoto) {
    ambPhoto.addEventListener('change', function () {
      var box = document.getElementById(photoId + '-preview');
      var img = document.getElementById(photoId + '-img');
      var nameEl = document.getElementById(photoId + '-name');
      var file = ambPhoto.files && ambPhoto.files[0];
      if (!box || !img) return;
      if (!file) { box.hidden = true; return; }
      if (img.dataset.objectUrl) URL.revokeObjectURL(img.dataset.objectUrl);
      var url = URL.createObjectURL(file);
      img.dataset.objectUrl = url;
      img.src = url;
      if (nameEl) nameEl.textContent = file.name;
      box.hidden = false;
    });
  }
  });
})();

/* Advertise enquiry form (advertise.html): saved for the Newsroom team,
   it does not open an email app. Missing submitter = honest error. */
(function () {
  var form = document.getElementById('ad-form');
  if (!form || form.dataset.bound) return;
  form.dataset.bound = '1';
  form.querySelectorAll('p').forEach(function (para) {
    if (/opens your email app/i.test(para.textContent)) {
      para.textContent = 'Fill this in — your enquiry is saved for the Newsroom team.';
    }
  });
  var submitBtn = form.querySelector('button[type="submit"]');
  if (submitBtn && /by email/i.test(submitBtn.textContent)) submitBtn.textContent = 'Send enquiry';
  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    if (form.dataset.submitting) return;
    var statusEl = document.getElementById('ad-success');
    if (!form.reportValidity()) return;
    if (!window.RiseNewsroom || typeof window.RiseNewsroom.submitAd !== 'function') {
      if (statusEl) statusEl.textContent = 'Enquiry could not be saved right now. Please try again shortly.';
      return;
    }
    var val = function (id) { var el = document.getElementById(id); return el ? String(el.value || '').trim() : ''; };
    form.dataset.submitting = '1';
    if (submitBtn) { submitBtn.disabled = true; submitBtn.setAttribute('aria-busy', 'true'); }
    if (statusEl) statusEl.textContent = 'Saving your enquiry…';
    try {
      var contactLines = [];
      if (val('ad-email')) contactLines.push('Contact email: ' + val('ad-email'));
      if (val('ad-phone')) contactLines.push('WhatsApp / phone: ' + val('ad-phone'));
      var result = await window.RiseNewsroom.submitAd({
        name: val('ad-name'),
        company: val('ad-company'),
        slot: 'ADVERTISE: ' + (val('ad-slot') || 'General'),
        message: contactLines.concat(val('ad-message') ? ['', val('ad-message')] : []).join('\n')
      });
      if (statusEl) statusEl.textContent = (result && result.warning) || 'Thanks! Your enquiry has been saved for the Newsroom team.';
      form.reset();
    } catch (err) {
      if (statusEl) statusEl.textContent = 'Enquiry was not saved. ' + ((err && err.message) || 'Please try again.');
    } finally {
      delete form.dataset.submitting;
      if (submitBtn) { submitBtn.disabled = false; submitBtn.removeAttribute('aria-busy'); }
    }
  });
})();

/* Newsroom / Articles Data, Articles Page, Article Reader & Submission Form */
const newsAuthors = {
  akif: {
    id: 'akif',
    name: 'Mohammed Ahanaf Akif Rahman',
    photo: 'akif-profile.jpg',
    location: 'Dhaka, Bangladesh',
    role: 'MSc in Cyber Security, Daffodil International University',
    tagline: 'Researcher, Cyber Security Graduate Student & Editorial Contributor',
    bio: 'Mohammed Ahanaf Akif Rahman is a Dhaka-based researcher and MSc candidate in Cyber Security at Daffodil International University. Alongside his work in cybersecurity and digital systems, he collaborates with interdisciplinary teams across Bangladeshi universities on climate governance, institutional policy, and sustainable development research.',
    history: [
      'Co-Author — "Climate Governance and Local Sustainable Development: Institutional Capacity and Policy Implementation in Bangladesh" (British Journal of Arts and Humanities, 8(5), 819–833, 2026)',
      'MSc in Cyber Security — Daffodil International University, Dhaka, Bangladesh',
      'Editorial Contributor & Research Writer — The Rise Newsroom'
    ],
    links: [
      { label: 'View Published Paper (DOI)', url: 'https://doi.org/10.34104/bjah.02608190833' },
      { label: 'Journal Homepage (UniversePG)', url: 'https://www.universepg.com/journal/bjah' }
    ]
  },
  nasir: {
    id: 'nasir',
    name: 'Nasir Uddin',
    photo: 'team-nasir.jpg',
    location: 'Dhaka, Bangladesh',
    role: 'Content Executive — The Rise | BM&DC-Registered Medical Assistant & Public Health Professional',
    tagline: 'Public Health Professional, Volunteer Coordinator & Community Feature Curator',
    bio: 'Healthcare and public health professional with 6+ years of experience in clinical support, TB control, epidemic response, and maternal & child health, alongside serving as Content Executive at The Rise. Demonstrated success in screening 24,500+ presumptive TB cases, confirming and referring 262 patients, and supporting 10,000+ households during COVID-19 interventions. Proficient in EHR, KoboToolbox, and ODK systems, with BLS, ACLS, PALS, and GCP certifications.',
    history: [
      'Content Executive — The Rise Newsroom & Editorial Desk (Achiever Spotlights & Research Storytelling)',
      'Programme Field Assistant — icddr,b, Dhaka (Jan 2026 – Present): TB screening, diagnostic referrals, digital records & NGO/health authority coordination',
      'Medical Assistant (Part-Time) & Volunteer Coordinator — Global Street Connect, Dhaka (Apr 2025 – Present): 30+ mobile medical camps, first aid & community outreach',
      'Community Health Assistant (Vaccine Research Project) — icddr,b, Dhaka (Oct 2025 – Dec 2025): Child enrollment, health screening & adverse event reporting',
      'Medical Assistant (Part-Time) — Central Hospital, Senbag (Dec 2024 – Jun 2025): Physician assistance, patient care & clinical reporting',
      'Programme Field Assistant (USAID-funded ACTB Project) — icddr,b (May 2024 – Apr 2025): Screened 24,500+ presumptive TB cases, confirming 232 TB patients',
      'Community Support Team — FAO Bangladesh, Dhaka (Feb 2020 – Jul 2022): COVID-19 syndromic surveillance reaching 10,000+ households',
      'Clinical Internships & Training — Senbag Upazila Health Complex (2024), Narsingdi Sadar Hospital (2023–2024), Dhaka Medical College & Hospital (2022–2023), BIHS General Hospital (2022)',
      'Education — Bachelor of Public Health (BPH), Canadian University of Bangladesh (Ongoing); Diploma in Medical Faculty (DMF), Trauma Center Medical Institute (2022)',
      'Certifications & Languages — GCP (NIDA, 2025), Stop the Bleed (2025), CCC-TOT (IOM UN Migration, 2025), BLS/ACLS/PALS (NHCPS); fluent in English, Bengali, Chittagong & Rohingya'
    ],
    links: [
      { label: 'LinkedIn Profile', url: 'https://www.linkedin.com/in/nasir-medicalassistant/' },
      { label: 'Explore Spotlights', url: 'spotlights.html' }
    ]
  }
};

if (window.RiseNewsroom) window.RiseNewsroom.hydrateAuthors(newsAuthors);

const newsArticles = [
  {
    id: 'climate-governance-bangladesh-local-capacity',
    topic: 'Policy & Society',
    badgeClass: 'policy',
    headline: 'Why National Climate Policies Struggle at Bangladesh’s Local Level — And What Must Change',
    dek: 'A peer-reviewed study co-authored by researchers from seven Bangladeshi universities examines why strong national climate frameworks often stall between central ministries and local government institutions.',
    authorId: 'akif',
    author: 'Mohammed Ahanaf Akif Rahman',
    affiliation: 'MSc in Cyber Security, Daffodil International University · Dhaka',
    date: '8 September 2026',
    readTime: '6 min read',
    image: 'https://images.unsplash.com/photo-1547683905-f686c993aae5?auto=format&fit=crop&w=1200&q=80',
    imageCaption: 'Riverine and coastal communities across Bangladesh face recurring floods, cyclones, and salinity—putting local institutions on the frontlines.',
    inlinePhotos: [
      {
        src: 'https://images.unsplash.com/photo-1509391366360-2e959784a276?auto=format&fit=crop&w=1000&q=80',
        alt: 'Clean energy and climate resilience infrastructure',
        caption: 'Bridging national climate commitments and local outcomes requires dedicated technical capacity, climate finance, and resilient infrastructure.'
      },
      {
        src: 'https://images.unsplash.com/photo-1531206715517-5c0ba140b2b8?auto=format&fit=crop&w=1000&q=80',
        alt: 'Community stakeholders collaborating on local resilience',
        caption: 'Meaningful community participation ensures local priorities—not only top-down directives—guide climate adaptation planning.'
      }
    ],
    charts: {
      participantsTitle: 'Study Sample Breakdown (Table 1: 30 KIIs & 6 FGDs · ~70–78 Participants)',
      participants: [
        { label: 'Climate-Affected Community Members (FGDs)', count: 28, display: '24–32' },
        { label: 'Local Leaders & Livelihood Groups (FGDs)', count: 18, display: '16–20' },
        { label: 'Local Government Representatives (KIIs)', count: 12, display: '12' },
        { label: 'Government Officials (KIIs)', count: 8, display: '8' },
        { label: 'NGO & Development Practitioners (KIIs)', count: 6, display: '6' },
        { label: 'Climate Policy & Adaptation Experts (KIIs)', count: 4, display: '4' }
      ],
      themesTitle: 'Core Governance Challenges Identified (Table 2)',
      themes: [
        ['Institutional Capacity Limitations', 'Limited technical expertise, inadequate staffing, and weak planning capacity at local level.'],
        ['Financial & Resource Constraints', 'Heavy dependence on external projects, delayed allocations, and low local fiscal autonomy.'],
        ['Multi-Level Governance Challenges', 'Weak vertical & horizontal coordination and fragmented responsibilities across agencies.'],
        ['Policy Implementation Gaps', 'Mismatch between national policy goals and local realities, with limited monitoring.'],
        ['Community Participation & Inclusion', 'Communities treated as passive beneficiaries rather than active co-planners.'],
        ['Institutional Strengthening Pathways', 'Decentralization, targeted training, direct climate finance, and integrated planning.']
      ]
    },
    highlights: [
      'Qualitative institutional case study drawing on 30 Key Informant Interviews (KIIs) and 6 Focus Group Discussions (FGDs).',
      'Identifies 4 decisive capacity pillars: Administrative, Technical, Financial, and Coordination capacity.',
      'Shows that national frameworks (BCCSAP, National Adaptation Plan) falter locally without decentralized authority and funding.',
      'Recommends shifting from short-term isolated projects to integrated, community-embedded local climate governance.'
    ],
    body: [
      'Bangladesh is widely recognized for building ambitious national climate policy frameworks—from the Bangladesh Climate Change Strategy and Action Plan (BCCSAP) and the Climate Change Trust Fund to the National Adaptation Plan. Yet on the frontlines of cyclones, river erosion, flooding, and salinity intrusion, the gap between national policy commitments and local execution remains wide.',
      'In a newly published peer-reviewed study in the British Journal of Arts and Humanities (Vol. 8, Issue 5, 2026), researchers from seven Bangladeshi universities—including Mohammed Ahanaf Akif Rahman of Daffodil International University alongside lead author Md. Rajiur Rahman Arif (University of Chittagong) and co-authors from State University of Bangladesh, Green University, BUP, Canadian University of Bangladesh, and Jagannath University—investigated why local government institutions struggle to turn climate policies into durable resilience.',
      'Using a qualitative institutional case study approach, the team conducted 30 Key Informant Interviews (KIIs) with local government representatives, central officials, NGO practitioners, and climate experts, alongside six Focus Group Discussions (FGDs) involving 40–48 community members and local leaders—triangulated with national policy documents.',
      'The findings point to four interconnected dimensions that determine whether local climate governance succeeds: administrative capacity, technical expertise, financial resources, and inter-institutional coordination. While Union Parishads, Upazila Parishads, and municipalities are expected to lead local adaptation, their responsibilities have expanded far faster than their staffing, climate-risk assessment skills, or independent budgets.',
      'Equally critical is the disconnect across governance levels. Local actors frequently operate as passive implementers of top-down or project-driven directives rather than active contributors to policy design, while climate-affected communities are often consulted only after plans are already set—limiting both local ownership and long-term sustainability.',
      'To close this implementation gap, the study calls for long-term institutional capacity building, simpler and more direct access to climate finance for local governments, stronger vertical and horizontal coordination between ministries, NGOs, and local bodies, and genuine community participation in planning and monitoring.'
    ],
    quote: 'Effective climate governance requires more than strong national policy documents—it depends on local institutions having the technical skills, funding, and coordination to act.',
    sources: 'Published peer-reviewed research article in British Journal of Arts and Humanities, 8(5), 819–833 (2026).',
    journal: {
      name: 'British Journal of Arts and Humanities',
      volume: 'Vol. 8, Issue 5, pp. 819–833 (Published: 8 September 2026)',
      publisher: 'UniversePG (eISSN: 2663-7782)',
      doiUrl: 'https://doi.org/10.34104/bjah.02608190833',
      journalUrl: 'https://www.universepg.com/journal/bjah',
      citation: 'Arif MRR, Sutradhar BC, Shawon SE, Fuad SMMA, Rahman MAK, Uddin N, Foysal AM. (2026). Climate governance and local sustainable development: institutional capacity and policy implementation in Bangladesh, Br. J. Arts Humanit., 8(5), 819–833.'
    }
  }
];

function createSponsoredAdCard(variantClass, sizeLabel, titleText, descText, ctaText) {
  const ad = document.createElement('a');
  ad.className = `ad-slot ${variantClass}`;
  ad.href = 'advertise.html';
  ad.setAttribute('aria-label', 'Ad Placement Here — Rent this ad space');
  const contact = document.createElement('div');
  contact.className = 'ad-contact';
  contact.append(textElement('span', 'Rent This Space →', 'ad-button ad-cta'));
  ad.append(
    textElement('span', 'AD PLACEMENT HERE', 'ad-label'),
    textElement('span', sizeLabel, 'ad-size'),
    textElement('p', 'Rent This Ad Space on The Rise', 'ad-title'),
    textElement('p', 'Available for brands, courses, and sponsors — book this slot for your campaign.', 'ad-text'),
    contact
  );
  return ad;
}

if (window.RiseNewsroom) window.RiseNewsroom.hydrateArticles(newsArticles);

/* Homepage lead report and editorial news grid, sourced from the published Newsroom records. */
(function (render) {
  let activeTopicFilter = '';
  window.RiseRenderers.push(render);
  render();

  function render() {
    const section = document.getElementById('home-news-dispatch');
    if (!section) return;
    const leadRoot = document.getElementById('home-dispatch-lead');
    const list = document.getElementById('home-dispatch-list');
    const bottomStrip = document.getElementById('home-dispatch-bottom-strip');
    const filtersBox = document.getElementById('home-dispatch-filters');
    const campus = document.getElementById('home-dispatch-campus');
    leadRoot.replaceChildren();
    list.replaceChildren();
    if (bottomStrip) { bottomStrip.replaceChildren(); bottomStrip.hidden = true; }
    if (filtersBox) filtersBox.replaceChildren();
    campus.replaceChildren();
    campus.hidden = true;
    const dispatchPool = newsArticles.filter(a => a && a.badgeClass !== 'editorial');
    section.hidden = dispatchPool.length === 0;
    if (!dispatchPool.length) return;

    const articleUrl = article => RiseArticleUrl(article);
    function cover(article, className) {
      const media = document.createElement('span'); media.className = className;
      const fallback = textElement('span', 'THE RISE.', 'home-dispatch-image-fallback');
      fallback.setAttribute('aria-hidden', 'true'); media.append(fallback);
      if (article.image) {
        const img = document.createElement('img'); img.src = RiseSafeMediaUrl(article.image);
        img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
        img.addEventListener('error', () => img.remove(), { once: true });
        media.append(img);
      }
      return media;
    }

    function cardFooter(article) {
      const words = String((article.body || []).join(' ') || article.dek || '').trim().split(/\s+/).filter(Boolean).length;
      const mins = Math.max(1, Math.round(words / 200));
      const foot = document.createElement('p'); foot.className = 'rise-card-foot';
      foot.append(textElement('span', '▦ ' + (article.date || 'The Rise')));
      foot.append(textElement('span', '|', 'rise-card-foot-sep'));
      foot.append(textElement('span', '◷ ' + mins + ' mins read'));
      return foot;
    }
    function cardExcerpt(article) {
      const text = RisePlainText(article.dek || (article.body || []).join(' '), 220);
      if (!text) return null;
      const box = document.createElement('div'); box.className = 'home-dispatch-summary';
      box.append(textElement('p', text)); return box;
    }
    // Topic filter chips matching screenshot top-right bar
    const topicsToShow = ['All'].concat(RiseDashboardCategories());
    if (activeTopicFilter && !dispatchPool.some(a => String(a.topic || '').toLowerCase() === activeTopicFilter.toLowerCase())) {
      activeTopicFilter = '';
    }
    if (filtersBox) {
      topicsToShow.forEach(topicName => {
        const btn = document.createElement('button');
        btn.type = 'button';
        const isActive = topicName === 'All' ? !activeTopicFilter
          : activeTopicFilter.toLowerCase() === topicName.toLowerCase();
        btn.className = 'home-dispatch-filter-btn' + (isActive ? ' active' : '');
        btn.textContent = topicName;
        btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        btn.addEventListener('click', () => {
          activeTopicFilter = (topicName === 'All' || activeTopicFilter.toLowerCase() === topicName.toLowerCase()) ? '' : topicName;
          render();
        });
        filtersBox.append(btn);
      });
    }

    if (filtersBox) {
      if (!filtersBox.dataset.dragBound) {
        filtersBox.dataset.dragBound = '1';
        let fDown = false, fStartX = 0, fScroll = 0, fMoved = false;
        filtersBox.addEventListener('pointerdown', e => {
          if (e.pointerType === 'mouse') { fDown = true; fMoved = false; fStartX = e.pageX; fScroll = filtersBox.scrollLeft; }
        });
        filtersBox.addEventListener('pointermove', e => {
          if (!fDown) return;
          const dx = e.pageX - fStartX;
          if (Math.abs(dx) > 6) fMoved = true;
          if (fMoved) filtersBox.scrollLeft = fScroll - dx;
        });
        ['pointerup','pointercancel','pointerleave'].forEach(ev => filtersBox.addEventListener(ev, () => { fDown = false; }));
        filtersBox.addEventListener('click', e => { if (fMoved) { e.preventDefault(); e.stopPropagation(); fMoved = false; } }, true);
      }
      const actPill = filtersBox.querySelector('.home-dispatch-filter-btn.active');
      if (actPill) requestAnimationFrame(() => {
        filtersBox.scrollTo({ left: actPill.offsetLeft - (filtersBox.clientWidth - actPill.offsetWidth) / 2, behavior: 'smooth' });
      });
    }

    const visibleArticles = activeTopicFilter
      ? dispatchPool.filter(a => String(a.topic || '').toLowerCase().includes(activeTopicFilter.toLowerCase()))
      : dispatchPool;
    const displayList = visibleArticles.length ? visibleArticles : dispatchPool;

    // 1. Lead story (Card 1 in swipeable deck)
    const lead = displayList[0];
    const leadArticle = document.createElement('article');
    leadArticle.className = 'rise-swipe-card';
    const photoLink = document.createElement('a'); photoLink.href = articleUrl(lead);
    photoLink.className = 'home-dispatch-photo-link'; photoLink.setAttribute('aria-label', 'Read: ' + lead.headline);
    photoLink.append(cover(lead, 'home-dispatch-cover'));

    const leadOverlay = document.createElement('div'); leadOverlay.className = 'rise-swipe-card-body';
    const leadMeta = document.createElement('p'); leadMeta.className = 'home-dispatch-meta home-dispatch-lead-meta';
    leadMeta.append(textElement('span', lead.topic || 'Newsroom'));
    if (lead.date) leadMeta.append(textElement('span', '·', 'home-dispatch-dot'), textElement('span', lead.date, 'home-dispatch-date'));

    const title = document.createElement('h2'); title.id = 'home-dispatch-title';
    const titleLink = textElement('a', lead.headline); titleLink.href = articleUrl(lead); title.append(titleLink);
    leadOverlay.append(leadMeta, title);

    const excerpt = RisePlainText(lead.dek || (lead.body || []).join(' '), 300);
    if (excerpt) {
      const summary = document.createElement('div'); summary.className = 'home-dispatch-summary';
      summary.append(textElement('p', excerpt));
      leadOverlay.append(summary);
    }
    leadOverlay.append(cardFooter(lead));
    leadArticle.append(photoLink, leadOverlay);
    leadRoot.append(leadArticle);

    // 2. Cards 2..4 in the same horizontal swipeable deck
    displayList.slice(1, 4).forEach(article => {
      const item = document.createElement('li');
      item.className = 'rise-swipe-card';
      const link = document.createElement('a');
      link.href = articleUrl(article); link.className = 'home-dispatch-row';
      const copy = document.createElement('div'); copy.className = 'home-dispatch-row-copy rise-swipe-card-body';
      const meta = document.createElement('p'); meta.className = 'home-dispatch-meta';
      meta.append(textElement('span', article.topic || 'Newsroom'));
      if (article.date) meta.append(textElement('span', '·', 'home-dispatch-dot'), textElement('span', article.date, 'home-dispatch-date'));
      copy.append(meta, textElement('h3', article.headline));
      const ex1 = cardExcerpt(article); if (ex1) copy.append(ex1);
      copy.append(cardFooter(article));
      link.append(cover(article, 'home-dispatch-thumb'), copy);
      item.append(link); list.append(item);
    });
    document.getElementById('home-dispatch-empty').hidden = displayList.length > 1;

    // 3. Cards 5..14 in the same horizontal swipeable deck
    if (bottomStrip && displayList.length > 4) {
      bottomStrip.hidden = false;
      displayList.slice(4, 14).forEach(article => {
        const li = document.createElement('li');
        li.className = 'rise-swipe-card';
        const link = document.createElement('a');
        link.href = articleUrl(article);
        link.className = 'home-dispatch-strip-card';
        const copy = document.createElement('div'); copy.className = 'rise-swipe-card-body';
        const meta = document.createElement('p'); meta.className = 'home-dispatch-meta';
        meta.append(textElement('span', article.topic || 'Newsroom'));
        if (article.date) meta.append(textElement('span', '·', 'home-dispatch-dot'), textElement('span', article.date, 'home-dispatch-date'));
        copy.append(meta, textElement('h3', article.headline));
        const ex2 = cardExcerpt(article); if (ex2) copy.append(ex2);
        copy.append(cardFooter(article));
        link.append(cover(article, 'home-dispatch-thumb'), copy);
        li.append(link);
        bottomStrip.append(li);
      });
    }

    // Bind swipe drag & arrow buttons only. Latest Articles cards have
    // NO motion (2026-12-16 user request): no press/hover focus classes.
    const swipeTrack = document.getElementById('home-dispatch-track');
    if (swipeTrack && !swipeTrack.dataset.swipeBound) {
      swipeTrack.dataset.swipeBound = '1';
      let isDown = false, startX = 0, scrollLeft = 0, moved = false;
      swipeTrack.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse') {
          isDown = true; moved = false;
          startX = e.pageX; scrollLeft = swipeTrack.scrollLeft;
        }
      });
      swipeTrack.addEventListener('pointermove', (e) => {
        if (!isDown) return;
        const dx = e.pageX - startX;
        if (Math.abs(dx) > 6) moved = true;
        if (moved) swipeTrack.scrollLeft = scrollLeft - dx;
      });
      const release = () => {
        isDown = false;
      };
      swipeTrack.addEventListener('pointerup', release);
      swipeTrack.addEventListener('pointercancel', release);
      swipeTrack.addEventListener('pointerleave', release);
      swipeTrack.addEventListener('click', (e) => { if (moved) { e.preventDefault(); moved = false; } }, true);

      const prevBtn = document.getElementById('home-dispatch-prev');
      const nextBtn = document.getElementById('home-dispatch-next');
      if (prevBtn) prevBtn.addEventListener('click', () => swipeTrack.scrollBy({ left: -320, behavior: 'smooth' }));
      if (nextBtn) nextBtn.addEventListener('click', () => swipeTrack.scrollBy({ left: 320, behavior: 'smooth' }));
    }

    // 4. Campus opportunities card (fits neatly in 4th slot or beneath right cards)
    const track = (RiseNewsroom.load().ambassadorCirculars || []).find(t => t && String(t.status || 'Open') === 'Open' && !RiseDeadlineExpired(t.deadline));
    if (track) {
      campus.hidden = false;
      const trackCat = window.RiseCircCategory ? window.RiseCircCategory(track, 'amb') : 'ambassador';
      campus.classList.add('home-dispatch-campus-colorful', 'is-' + trackCat);
      const pill = textElement('span', window.RiseCircCatLabel ? window.RiseCircCatLabel(trackCat) : 'Campus Ambassador', 'home-dispatch-campus-pill');
      const heading = document.createElement('h3');
      const icon = textElement('span', '↗', 'home-dispatch-campus-icon'); icon.setAttribute('aria-hidden', 'true');
      heading.append(icon, document.createTextNode(track.title || 'Campus opportunities'));
      campus.append(pill, heading, textElement('p', track.campus || track.location || 'Campus & community', 'home-dispatch-label'));
      if (track.description) campus.append(textElement('p', RisePlainText(track.description, 200), 'home-dispatch-campus-description'));
      const trackMeta = [track.vacancies ? track.vacancies + (track.vacancies == 1 ? ' vacancy' : ' vacancies') : '', track.deadline ? 'Apply by ' + track.deadline : ''].filter(Boolean).join(' · ');
      if (trackMeta) campus.append(textElement('p', trackMeta, 'home-dispatch-campus-meta'));
      const apply = textElement('a', 'Apply now →', 'home-dispatch-join');
      apply.href = RisePageUrl('careers.html?apply=' + encodeURIComponent(window.RiseCircGroup ? window.RiseCircGroup(trackCat) : 'ambassador') + '&opening=' + encodeURIComponent(track.title || '') + '#apply');
      campus.append(apply);
    }
  }
})(function () {});

/* Homepage Latest Article Card Sync (Vertical Compact Layout + Top Cover Photo + Clickable) */
(function (render) { window.RiseRenderers.push(render); render(); })(function () {
  const homeLatest = select('#home-latest-article');
  if (!homeLatest) return;
  homeLatest.hidden = !newsArticles.length;
  homeLatest.replaceChildren();
  if (!newsArticles[0]) return;
  const art = newsArticles[0];
  const artUrl = RiseArticleUrl(art);
  homeLatest.replaceChildren();

  const mediaLink = document.createElement('a');
  mediaLink.className = 'dual-cover-media';
  mediaLink.href = artUrl;
  mediaLink.setAttribute('aria-label', art.headline);
  if (art.image) {
    const img = document.createElement('img');
    img.src = RiseSafeMediaUrl(art.image);
    img.alt = art.headline;
    img.loading = 'lazy';
    img.onerror = function () { this.remove(); };
    mediaLink.append(img);
  } else {
    mediaLink.append(textElement('span', 'THE RISE.', 'home-dispatch-image-fallback'));
  }

  const eyebrow = textElement('p', `${String(art.topic || 'News').toUpperCase()} · ${String(art.date || '').toUpperCase()}`, 'eyebrow');
  const h3 = document.createElement('h3');
  const h3Link = textElement('a', art.headline);
  h3Link.href = artUrl;
  h3.append(h3Link);

  const shortDek = RisePlainText(art.dek || art.body?.[0], 105);
  const dek = textElement('p', shortDek, 'dual-dek');
  const meta = document.createElement('div');
  meta.className = 'dual-article-meta';
  const authorSpan = document.createElement('span');
  authorSpan.innerHTML = '<strong>By:</strong> ';
  if (art.authorId && newsAuthors[art.authorId]) {
    const aLink = textElement('a', art.author);
    aLink.href = `author.html?id=${encodeURIComponent(art.authorId)}`;
    authorSpan.append(aLink);
  } else {
    authorSpan.append(document.createTextNode(art.author));
  }
  const readSpan = textElement('span', art.readTime || '4 min read');
  meta.append(authorSpan, readSpan);

  const actions = document.createElement('div');
  actions.className = 'dual-actions';
  const readBtn = textElement('a', 'Read Article →', 'button dual-btn-article');
  readBtn.href = artUrl;
  const allBtn = textElement('a', 'All Articles', 'button dual-btn-ghost-dark');
  allBtn.href = 'articles.html';
  actions.append(readBtn, allBtn);

  homeLatest.append(mediaLink, eyebrow, h3, dek, meta, actions);
});

/* Articles Newsroom Front Page (articles.html) */
(function () {
  const grid = select('#news-grid');
  if (!grid) return;
  const leadSlot = select('#news-lead-slot');
  const railList = select('#news-rail-list');
  const frontSec = select('#news-front');
  const emptyEl = select('#news-empty');
  const countEl = select('#news-count-status');
  const searchEl = select('#news-search');
  const resetBtn = select('#news-reset-btn');
  const filterBtns = [...document.querySelectorAll('[data-news-cat]')];
  const midAdEl = select('#articles-mid-ad');
  const railBox = select('.news-briefs-rail');

  const pageParams = new URLSearchParams(window.location.search);
  const isEditorialView = pageParams.get('view') === 'editorial';
  const getPool = () => newsArticles.filter((a) => isEditorialView ? (a && a.badgeClass === 'editorial') : (a && a.badgeClass !== 'editorial'));
  const normCat = (v) => String(v || '').trim().replace(/\s+/g, ' ').replace(/\band\b/gi, '&').toLocaleLowerCase();
  /* Explore by Topic / Categories link here as articles.html?category=<exact name>
     (older links used ?topic=). Read it -- previously ignored, so every topic
     click landed on "All" and showed every article. */
  const requestedTopic = (pageParams.get('category') || pageParams.get('topic') || pageParams.get('cat') || '').trim();
  let activeTopic = requestedTopic || 'All';

  if (isEditorialView) {
    document.title = 'Editorial & Opinion — The Rise';
    const nrTitle = select('#newsroom-title');
    if (nrTitle) nrTitle.innerHTML = 'Editorial, Opinion &amp; Analysis<span class="amber-dot">.</span>';
    const nrEye = select('.newsroom-header .eyebrow');
    if (nrEye) nrEye.textContent = 'OPINION & ANALYSIS · THE RISE EDITORIAL DESK';
    const nrSub = select('.newsroom-sub');
    if (nrSub) nrSub.textContent = 'Long-form essays, industry perspectives, and policy commentary curated by our editorial desk.';
    const secTitle = select('#all-articles-title');
    if (secTitle) secTitle.textContent = 'PUBLISHED EDITORIALS';
    const filterWrap = select('#news-filters');
    if (filterWrap) {
      filterWrap.innerHTML = ['All', 'Analysis & Insights', 'Opinion & Commentary', 'Industry Perspective', 'Policy Essay', 'Op-Ed'].map(function (cat, i) {
        return '<button class="filter-chip' + (i === 0 ? ' active' : '') + '" type="button" data-news-cat="' + RiseEscape(cat) + '" aria-pressed="' + (i === 0 ? 'true' : 'false') + '">' + RiseEscape(cat) + '</button>';
      }).join('');
    }
  }
  if (!isEditorialView) {
    /* Filter chips are the dashboard category list only -- same list as
       homepage Explore by Topic, the Categories page and newsletter
       topics. Articles whose topic was removed from the dashboard
       (orphans) still show under All and via a direct ?category= link. */
    const filterWrap = select('#news-filters');
    if (filterWrap) {
      const chipCats = RiseDashboardCategories();
      filterWrap.innerHTML = ['All'].concat(chipCats).map(function (cat) {
        return '<button class="filter-chip" type="button" data-news-cat="' + RiseEscape(cat) + '" aria-pressed="false">' + RiseEscape(cat) + '</button>';
      }).join('');
    }
  }
  /* Canonicalize the requested topic to the exact category/article casing;
     an unknown topic stays as-is so it shows the empty state, not "All". */
  if (activeTopic !== 'All') {
    const known = ((window.RiseNewsroom && window.RiseNewsroom.getCategories)
      ? window.RiseNewsroom.getCategories() : [])
      .concat(newsArticles.map((a) => a && a.topic));
    const hit = known.find((c) => normCat(c) === normCat(activeTopic));
    if (hit) activeTopic = String(hit).trim();
  }
  const activeFilterBtns = [...document.querySelectorAll('[data-news-cat]')];

  function buildNewsCard(article) {
    const card = document.createElement('article');
    card.className = 'news-card';

    const body = document.createElement('div');
    body.className = 'news-card-body';

    const meta = document.createElement('div');
    meta.className = 'news-card-meta';
    meta.append(
      textElement('span', String(article.topic || 'News').toUpperCase(), `news-card-topic ${RiseSafeClass(article.badgeClass)}`),
      textElement('span', `· ${article.date}`),
      textElement('span', `· ${article.readTime}`)
    );

    const titleLink = document.createElement('a');
    titleLink.className = 'news-card-title';
    titleLink.href = RiseArticleUrl(article);
    titleLink.textContent = article.headline;

    const dek = textElement('p', article.dek, 'news-card-dek');

    body.append(meta, titleLink, dek);

    const media = document.createElement('a');
    media.className = 'news-card-media';
    media.href = RiseArticleUrl(article);
    const img = document.createElement('img');
    img.src = RiseSafeMediaUrl(article.image || '');
    img.alt = article.headline;
    img.loading = 'lazy';
    media.append(img);

    card.append(body, media);
    return card;
  }

  function renderLeadAndRail() {
    const pool = getPool();
    if (leadSlot && pool[0]) {
      const lead = pool[0];
      const leadCard = document.createElement('article');
      leadCard.className = 'news-lead-card';

      const imgWrap = document.createElement('a');
      imgWrap.className = 'news-lead-media';
      imgWrap.href = RiseArticleUrl(lead);
      const img = document.createElement('img');
      img.src = RiseSafeMediaUrl(lead.image || '');
      img.alt = lead.headline;
      imgWrap.append(img);

      const copy = document.createElement('div');
      copy.className = 'news-lead-copy';
      const topMeta = document.createElement('div');
      topMeta.className = 'news-lead-top';
      topMeta.append(
        textElement('span', lead.topic, 'news-lead-pill'),
        textElement('span', `${lead.date} · ${lead.readTime}`, 'news-lead-meta')
      );
      const h2 = document.createElement('h2');
      const link = document.createElement('a');
      link.href = RiseArticleUrl(lead);
      link.textContent = lead.headline;
      h2.append(link);
      const dek = textElement('p', lead.dek, 'news-lead-dek');
      const byline = textElement('p', `By ${lead.author}`, 'news-lead-byline');
      copy.append(topMeta, h2, dek, byline);
      leadCard.append(imgWrap, copy);
      leadSlot.replaceChildren(leadCard);
    }

    if (railList) {
      railList.replaceChildren();
      const railItems = pool.slice(1, 4);
      if (railBox) railBox.hidden = railItems.length === 0;
      railItems.forEach((art) => {
        const item = document.createElement('a');
        item.className = 'news-rail-item';
        item.href = RiseArticleUrl(art);

        const thumbWrap = document.createElement('div');
        thumbWrap.className = 'news-rail-thumb';
        const thumbImg = document.createElement('img');
        thumbImg.src = RiseSafeMediaUrl(art.image || '');
        thumbImg.alt = art.headline;
        thumbImg.loading = 'lazy';
        thumbWrap.append(thumbImg);

        const itemCopy = document.createElement('div');
        itemCopy.className = 'news-rail-copy';
        const metaRow = document.createElement('div');
        metaRow.className = 'news-rail-meta-row';
        metaRow.append(
          textElement('span', art.topic, 'news-rail-topic'),
          textElement('small', art.date)
        );
        itemCopy.append(
          metaRow,
          textElement('strong', art.headline)
        );

        item.append(thumbWrap, itemCopy);
        railList.append(item);
      });
    }
  }

  function renderNewsroom() {
    const pool = getPool();
    const launchEl = select('#news-launch-state');
    if (pool.length === 0) {
      if (frontSec) frontSec.hidden = true;
      if (emptyEl) emptyEl.hidden = true;
      if (launchEl) launchEl.hidden = false;
      if (midAdEl) midAdEl.hidden = true;
      grid.replaceChildren();
      if (countEl) countEl.textContent = isEditorialView ? '0 published editorials yet' : '0 published articles yet';
      activeFilterBtns.forEach((btn) => {
        const active = btn.dataset.newsCat === activeTopic;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
      return;
    }

    if (launchEl) launchEl.hidden = true;
    const q = searchEl ? searchEl.value.trim().toLocaleLowerCase() : '';
    const filtering = activeTopic !== 'All' || Boolean(q);
    if (frontSec) frontSec.hidden = filtering;

    const matches = pool.filter((art) => {
      const catOk = activeTopic === 'All' || normCat(art.topic) === normCat(activeTopic);
      const hay = [art.headline, art.dek, art.topic, art.author, art.affiliation,
        Array.isArray(art.tags) ? art.tags.join(' ') : art.tags || '',
        (art.body || []).join(' ')].join(' ').replace(/<[^>]+>/g, ' ').toLocaleLowerCase();
      return catOk && (!q || hay.includes(q));
    });

    if (midAdEl) grid.after(midAdEl);
    grid.replaceChildren();
    matches.forEach((art, idx) => {
      grid.append(buildNewsCard(art));
      if (midAdEl && idx === Math.min(3, matches.length - 1)) {
        midAdEl.hidden = false;
        grid.append(midAdEl);
      }
    });
    if (midAdEl && matches.length === 0) midAdEl.hidden = true;

    if (emptyEl) {
      emptyEl.hidden = matches.length > 0;
      if (matches.length === 0 && activeTopic !== 'All') {
        const eh = emptyEl.querySelector('h3');
        const ep = emptyEl.querySelector('p');
        if (eh) eh.textContent = 'No articles in ' + activeTopic + ' yet.';
        if (ep) ep.textContent = 'Nothing has been published under this category yet. Browse all articles instead.';
      }
    }
    if (countEl) {
      const topicSuffix = activeTopic === 'All' ? '' : ` in ${activeTopic}`;
      const querySuffix = q ? ` for “${searchEl.value.trim()}”` : '';
      const noun = isEditorialView ? (matches.length === 1 ? 'editorial' : 'editorials') : (matches.length === 1 ? 'article' : 'articles');
      countEl.textContent = `Showing ${matches.length} ${noun}${topicSuffix}${querySuffix}`;
    }

    activeFilterBtns.forEach((btn) => {
      const active = btn.dataset.newsCat === activeTopic;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  const articlesNlForm = select('#articles-newsletter-form');
  function syncArticlesNlTopics() {
    if (!articlesNlForm) return;
    const box = articlesNlForm.querySelector('.news-nl-topics');
    if (!box) return;
    const opts = ['All Topics'].concat(RiseDashboardCategories());
    const prev = [...box.querySelectorAll('input[name="art-nl-topic"]:checked')].map((cb) => cb.value)
      .filter((v) => opts.indexOf(v) !== -1);
    const checked = prev.length ? prev : ['All Topics'];
    box.innerHTML = opts.map((t) =>
      '<label class="news-nl-check"><input type="checkbox" name="art-nl-topic" value="' + RiseEscape(t) + '"' +
      (checked.indexOf(t) !== -1 ? ' checked' : '') + '> <span>' + RiseEscape(t) + '</span></label>').join('');
  }
  syncArticlesNlTopics();
  window.RiseRenderers.push(syncArticlesNlTopics);
  if (articlesNlForm && !articlesNlForm.dataset.bound) {
    articlesNlForm.dataset.bound = '1';
    articlesNlForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!event.currentTarget.reportValidity()) return;
      const emailInput = select('#articles-nl-email');
      const statusEl = select('#articles-nl-status');
      const submittedEmail = emailInput ? emailInput.value.trim() : '';
      const chosen = [...articlesNlForm.querySelectorAll('input[name="art-nl-topic"]:checked')].map((cb) => cb.value);
      const activeTopics = chosen.length ? chosen : ['All Topics'];
      if (!emailInput || !window.RiseNewsroom || typeof window.RiseNewsroom.addSubscriber !== 'function') {
        if (statusEl) statusEl.textContent = 'Subscription could not be saved right now. Please try again shortly.';
      } else {
        try {
          const subscribed = await window.RiseNewsroom.addSubscriber(submittedEmail, window.RisePagePath(), activeTopics);
          const warningMsg = subscribed && typeof subscribed === 'object' ? (subscribed.warning || '') : '';
          if (statusEl) statusEl.textContent = warningMsg || 'Thanks! Your subscription has been saved.';
          articlesNlForm.reset();
          showNewsletterSuccessPopup(submittedEmail, activeTopics, warningMsg);
        } catch (err) {
          if (statusEl) statusEl.textContent = err.message || 'Unable to save subscription right now.';
        }
      }
    });
  }

  const syncTopicUrl = () => {
    try {
      const u = new URL(window.location.href);
      if (activeTopic && activeTopic !== 'All') u.searchParams.set('category', activeTopic);
      else u.searchParams.delete('category');
      u.searchParams.delete('topic');
      u.searchParams.delete('cat');
      window.history.replaceState(null, '', u.toString());
    } catch (e) {}
  };
  activeFilterBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTopic = btn.dataset.newsCat || 'All';
      syncTopicUrl();
      renderNewsroom();
    });
  });

  if (searchEl) searchEl.addEventListener('input', renderNewsroom);
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      activeTopic = 'All';
      if (searchEl) searchEl.value = '';
      syncTopicUrl();
      renderNewsroom();
    });
  }

  renderLeadAndRail();
  renderNewsroom();
  window.RiseRenderers.push(function () { renderLeadAndRail(); renderNewsroom(); });
})();

/* Categories Directory Page (categories.html) */
(function () {
  const cardsGrid = select('#cat-cards-grid');
  const artList = select('#cat-articles-list');
  const spotGrid = select('#cat-spotlights-grid');
  if (!cardsGrid || !artList || !spotGrid) return;

  const typeBtns = [...document.querySelectorAll('[data-cat-type]')];
  const searchEl = select('#cat-search');
  const statusEl = select('#cat-results-status');
  const artBlock = select('#cat-articles-block');
  const spotBlock = select('#cat-spotlights-block');
  const emptyEl = select('#cat-empty-state');
  const resetTopBtn = select('#cat-reset-top');
  const resetEmptyBtn = select('#cat-empty-reset');

  const params = new URLSearchParams(window.location.search);
  let activeCat = params.get('cat') || params.get('category') || params.get('topic') || 'All';
  let activeType = 'all';

  function getStoryCats(ps) {
    const raw = [];
    if (ps.category) raw.push(String(ps.category).trim());
    if (ps.cats) {
      String(ps.cats).split(/[,|]+/).forEach((part) => {
        part.trim().split(/\s+/).forEach((tok) => { if (tok) raw.push(tok); });
      });
    }
    return [...new Set(raw.filter(Boolean))];
  }

  function catMatches(list, target) {
    if (target === 'All') return true;
    const t = target.toLocaleLowerCase();
    return list.some((c) => {
      const lc = c.toLocaleLowerCase();
      return lc === t || lc.includes(t) || t.includes(lc);
    });
  }

  const normCatName = (v) => String(v || '').trim().replace(/\s+/g, ' ').replace(/\band\b/gi, '&').toLocaleLowerCase();
  function collectCategories() {
    /* Dashboard categories ONLY -- no hardcoded base list mixed in.
       Orphan handling: articles/spotlights whose topic/category is no
       longer in the dashboard list do not create a card, but they still
       appear under All Categories, and a direct ?cat=<orphan> link still
       filters to them (renderCategoriesPage adds a temporary selected
       card for that orphan so the state is visible and clearable). */
    const map = new Map();
    RiseDashboardCategories().forEach((name) => {
      map.set(normCatName(name), { name, desc: 'Newsroom articles and analysis.', artCount: 0, spotCount: 0 });
    });
    (typeof newsArticles !== 'undefined' ? newsArticles : []).forEach((art) => {
      const entry = map.get(normCatName(art.topic));
      if (entry) entry.artCount += 1;
    });
    (typeof stories !== 'undefined' ? stories : []).forEach((ps) => {
      const counted = new Set();
      getStoryCats(ps).forEach((cat) => {
        const key = normCatName(cat);
        if (map.has(key) && !counted.has(key)) { counted.add(key); map.get(key).spotCount += 1; }
      });
    });
    return [...map.values()];
  }

  function buildCatArticleRow(art) {
    const card = document.createElement('article');
    card.className = 'news-card';
    const body = document.createElement('div');
    body.className = 'news-card-body';
    const meta = document.createElement('div');
    meta.className = 'news-card-meta';
    meta.append(
      textElement('span', (art.topic || 'News').toUpperCase(), 'news-card-topic'),
      textElement('span', `· ${art.date || ''}`),
      textElement('span', `· ${art.readTime || '4 min read'}`)
    );
    const titleLink = document.createElement('a');
    titleLink.className = 'news-card-title';
    titleLink.href = RiseArticleUrl(art);
    titleLink.textContent = art.headline;
    body.append(meta, titleLink, textElement('p', art.dek || '', 'news-card-dek'));

    const media = document.createElement('a');
    media.className = 'news-card-media';
    media.href = RiseArticleUrl(art);
    const img = document.createElement('img');
    img.src = RiseSafeMediaUrl(art.image || '');
    img.alt = art.headline || '';
    img.loading = 'lazy';
    media.append(img);

    card.append(body, media);
    return card;
  }

  function buildCatSpotlightCard(ps) {
    const card = document.createElement('article');
    card.className = 'spotlight-card';
    const portrait = document.createElement('div');
    portrait.className = 'spotlight-portrait';
    const psPhoto = ps.localImage || ps.image || '';
    if (psPhoto) {
      const img = document.createElement('img');
      img.src = RiseSafeMediaUrl(psPhoto);
      img.alt = ps.alt || ps.name || '';
      img.loading = 'lazy';
      img.onerror = () => img.remove();
      portrait.append(img);
    } else {
      portrait.append(textElement('span',
        ps.monogram || String(ps.name || 'TR').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase(),
        'spotlight-monogram'));
    }
    portrait.append(textElement('span', ps.category || 'Spotlight', 'profile-sample'));

    const copy = document.createElement('div');
    copy.className = 'spotlight-person-copy';
    const badge = textElement('span', ps.achievement || ps.category || 'Spotlight', 'achievement-badge research');
    const link = document.createElement('a');
    link.className = 'text-button spotlight-trigger';
    link.href = RiseStoryUrl(ps);
    link.innerHTML = 'Read story <span class="link-mark" aria-hidden="true">+</span>';
    copy.append(textElement('h3', ps.name || ''), badge, textElement('p', ps.summary || ps.achievement || ''), link);
    card.append(portrait, copy);
    return card;
  }

  function syncUrl() {
    try {
      const nextUrl = new URL(window.location.href);
      if (activeCat && activeCat !== 'All') nextUrl.searchParams.set('cat', activeCat);
      else nextUrl.searchParams.delete('cat');
      nextUrl.searchParams.delete('category');
      window.history.replaceState(null, '', nextUrl.toString());
    } catch (e) {}
  }

  function renderCategoriesPage() {
    const allCats = collectCategories();
    if (activeCat && activeCat !== 'All') {
      const hit = allCats.find((c) => normCatName(c.name) === normCatName(activeCat));
      if (hit) activeCat = hit.name;
      else {
        const orphanArts = (typeof newsArticles !== 'undefined' ? newsArticles : [])
          .filter((a) => normCatName(a.topic) === normCatName(activeCat)).length;
        const orphanSpots = (typeof stories !== 'undefined' ? stories : [])
          .filter((ps) => catMatches(getStoryCats(ps), activeCat)).length;
        allCats.push({ name: activeCat, desc: 'Existing posts in a category no longer in the dashboard list.', artCount: orphanArts, spotCount: orphanSpots, orphan: true });
      }
    }
    const totalArts = (typeof newsArticles !== 'undefined' ? newsArticles : []).length;
    const totalSpots = (typeof stories !== 'undefined' ? stories : []).length;

    cardsGrid.replaceChildren();
    const allCard = document.createElement('button');
    allCard.type = 'button';
    allCard.className = `cat-dir-card${activeCat === 'All' ? ' active' : ''}`;
    allCard.innerHTML = '';
    allCard.append(
      textElement('span', 'ALL CATEGORIES', 'cat-dir-kicker'),
      textElement('strong', 'Everything on The Rise', 'cat-dir-name'),
      textElement('span', 'All articles and spotlight profiles combined.', 'cat-dir-desc'),
      textElement('span', `${totalArts} Articles · ${totalSpots} Spotlights`, 'cat-dir-count')
    );
    allCard.addEventListener('click', () => { activeCat = 'All'; syncUrl(); renderCategoriesPage(); });
    cardsGrid.append(allCard);

    allCats.forEach((c) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isSelected = activeCat.toLocaleLowerCase() === c.name.toLocaleLowerCase();
      btn.className = `cat-dir-card${isSelected ? ' active' : ''}`;
      btn.dataset.catName = c.name;
      const countText = `${c.artCount} ${c.artCount === 1 ? 'Article' : 'Articles'} · ${c.spotCount} ${c.spotCount === 1 ? 'Spotlight' : 'Spotlights'}`;
      btn.append(
        textElement('span', c.orphan ? 'EARLIER CATEGORY' : (c.artCount && c.spotCount ? 'ARTICLES & SPOTLIGHTS' : (c.artCount ? 'NEWSROOM TOPIC' : 'SPOTLIGHT FIELD')), 'cat-dir-kicker'),
        textElement('strong', c.name, 'cat-dir-name'),
        textElement('span', c.desc, 'cat-dir-desc'),
        textElement('span', countText, 'cat-dir-count')
      );
      btn.addEventListener('click', () => {
        activeCat = isSelected ? 'All' : c.name;
        syncUrl();
        renderCategoriesPage();
      });
      cardsGrid.append(btn);
    });

    const q = searchEl ? searchEl.value.trim().toLocaleLowerCase() : '';
    const artMatches = activeType === 'spotlights' ? [] : (typeof newsArticles !== 'undefined' ? newsArticles : []).filter((art) => {
      const topicOk = activeCat === 'All' ||
        String(art.topic || '').trim().replace(/\s+/g, ' ').replace(/\band\b/gi, '&').toLocaleLowerCase() ===
        activeCat.trim().replace(/\s+/g, ' ').replace(/\band\b/gi, '&').toLocaleLowerCase();
      const hay = [art.headline, art.dek, art.topic, art.author, art.affiliation,
        Array.isArray(art.tags) ? art.tags.join(' ') : art.tags || '',
        (art.body || []).join(' ')].join(' ').replace(/<[^>]+>/g, ' ').toLocaleLowerCase();
      return topicOk && (!q || hay.includes(q));
    });

    const spotMatches = activeType === 'articles' ? [] : (typeof stories !== 'undefined' ? stories : []).filter((ps) => {
      const catOk = catMatches(getStoryCats(ps), activeCat);
      const hay = [ps.name, ps.headline, ps.achievement, ps.category, ps.cats, ps.summary,
        Array.isArray(ps.tags) ? ps.tags.join(' ') : ps.tags || '',
        (ps.body || []).join(' ')].join(' ').replace(/<[^>]+>/g, ' ').toLocaleLowerCase();
      return catOk && (!q || hay.includes(q));
    });

    artList.replaceChildren();
    artMatches.forEach((art) => artList.append(buildCatArticleRow(art)));
    if (artBlock) artBlock.hidden = artMatches.length === 0;

    spotGrid.replaceChildren();
    spotMatches.forEach((ps) => spotGrid.append(buildCatSpotlightCard(ps)));
    if (spotBlock) spotBlock.hidden = spotMatches.length === 0;

    const nothing = artMatches.length === 0 && spotMatches.length === 0;
    if (emptyEl) emptyEl.hidden = !nothing;
    if (resetTopBtn) resetTopBtn.hidden = activeCat === 'All' && !q && activeType === 'all';

    if (statusEl) {
      const catText = activeCat === 'All' ? 'All Categories' : activeCat;
      const qText = q ? ` matching “${searchEl.value.trim()}”` : '';
      statusEl.textContent = `${catText}${qText} — ${artMatches.length} ${artMatches.length === 1 ? 'Article' : 'Articles'} · ${spotMatches.length} ${spotMatches.length === 1 ? 'Spotlight' : 'Spotlights'}`;
    }

    typeBtns.forEach((b) => {
      const on = (b.dataset.catType || 'all') === activeType;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }

  typeBtns.forEach((b) => {
    b.addEventListener('click', () => {
      activeType = b.dataset.catType || 'all';
      renderCategoriesPage();
    });
  });

  if (searchEl) searchEl.addEventListener('input', renderCategoriesPage);
  const resetAll = () => {
    activeCat = 'All';
    activeType = 'all';
    if (searchEl) searchEl.value = '';
    syncUrl();
    renderCategoriesPage();
  };
  if (resetTopBtn) resetTopBtn.addEventListener('click', resetAll);
  if (resetEmptyBtn) resetEmptyBtn.addEventListener('click', resetAll);

  renderCategoriesPage();
  window.RiseRenderers.push(renderCategoriesPage);
})();

/* Single Article Reader Page (article.html?id=...) */
(function (render) { window.RiseRenderers.push(render); render(); })(function () {
  const root = select('#article-page-root');
  if (!root) return;
  const params = new URLSearchParams(window.location.search);
  const reqId = params.get('id');
  const reqSlug = (params.get('slug') || RisePathSlug('article') || '').toLowerCase();
  const article = reqId ? newsArticles.find((a) => a.id === reqId)
    : reqSlug ? newsArticles.find((a) => RiseArticleSlug(a) === reqSlug || a.id === reqSlug)
    : newsArticles[0];
  if (article) {
    RiseReplacePretty('article', RiseArticleSlug(article));
    RiseSetCanonical(RiseArticleAbsUrl(article), article.headline, article.dek || '', article.image || '');
    RiseSetNewsJsonLd('article', article, RiseArticleAbsUrl(article));
  }
  root.replaceChildren();
  if (!article) {
    document.title = 'Newsroom — The Rise';
    const box = document.createElement('div');
    box.className = 'news-launch-card';
    box.append(
      textElement('span', 'THE RISE NEWSROOM', 'ad-label'),
      textElement('h2', 'No published article found yet.'),
      textElement('p', 'Once a submitted article is verified and accepted by our editorial team, it will be published here.')
    );
    const backBtn = textElement('a', '← Back to Articles Newsroom', 'button navy');
    backBtn.href = 'articles.html';
    box.append(backBtn);
    root.replaceChildren(box);
    return;
  }
  document.title = `${article.headline} — The Rise Newsroom`;

  const layout = document.createElement('div');
  layout.className = 'story-newspaper-layout';

  const mainCol = document.createElement('article');
  mainCol.className = 'story-page-article news-reader-article';

  const header = document.createElement('header');
  header.className = 'story-page-hero';
  header.append(
    textElement('span', `${String(article.topic || 'News').toUpperCase()} · EDITORIALLY ACCEPTED`, `achievement-badge news-topic-badge ${RiseSafeClass(article.badgeClass)}`),
    textElement('h1', article.headline)
  );
  if (article.dek) header.append(textElement('p', article.dek, 'story-lead-dek'));

  const byline = document.createElement('div');
  byline.className = 'story-byline-bar';
  const byLeft = document.createElement('div');
  byLeft.className = 'art-byline-left';
  const byAuthor = document.createElement('span');
  if (article.authorId) {
    const aLink = textElement('a', article.author, 'news-author-link');
    aLink.href = `author.html?id=${encodeURIComponent(article.authorId)}`;
    byAuthor.append(aLink);
  } else {
    byAuthor.textContent = article.author;
  }
  byLeft.append(
    byAuthor,
    textElement('span', '|', 'byline-sep'),
    textElement('span', `${article.date}  ·  ${article.readTime}`)
  );
  byline.append(byLeft);

  const coverWrap = document.createElement('figure');
  coverWrap.className = 'story-inline-figure';
  const coverImg = document.createElement('img');
  coverImg.src = RiseSafeMediaUrl(article.image);
  coverImg.alt = article.headline;
  coverWrap.append(coverImg);
  if (article.imageCaption) coverWrap.append(textElement('figcaption', article.imageCaption));

  mainCol.append(header, byline);
  if (article.image) mainCol.append(coverWrap);

  function sanitizeRichHtml(raw) {
    const tpl = document.createElement('template'); tpl.innerHTML = String(raw || '');
    const allowed = new Set(['P','BR','STRONG','B','EM','I','U','S','FONT','H1','H2','H3','H4','UL','OL','LI','BLOCKQUOTE','FIGURE','FIGCAPTION','IMG','A','DIV','SPAN','HR']);
    tpl.content.querySelectorAll('*').forEach(el => {
      if (!allowed.has(el.tagName)) {
        if (['SCRIPT','STYLE','IFRAME','OBJECT','EMBED','SVG','MATH','TEMPLATE'].includes(el.tagName)) el.remove();
        else el.replaceWith(...el.childNodes);
        return;
      }
      [...el.attributes].forEach(attr => {
        if (attr.name === 'href' && el.tagName === 'A') el.setAttribute('href', RiseSafeUrl(attr.value));
        else if (attr.name === 'src' && el.tagName === 'IMG') el.setAttribute('src', RiseSafeMediaUrl(attr.value));
        else if (attr.name === 'size' && el.tagName === 'FONT') el.removeAttribute('size');
        else if (attr.name === 'style') {
          const keep = [];
          String(attr.value || '').split(';').forEach(decl => {
            const idx = decl.indexOf(':'); if (idx === -1) return;
            const prop = decl.slice(0, idx).trim().toLowerCase();
            const val = decl.slice(idx + 1).trim();
            if (prop === 'font-size' && /^\d+(\.\d+)?(px|em|rem|%)$/.test(val)) keep.push(prop + ':' + val);
            else if (prop === 'font-family' && /^[a-zA-Z0-9 ,'"-]+$/.test(val)) keep.push(prop + ':' + val);
            else if ((prop === 'color' || prop === 'background-color') && /^(#[0-9a-f]{3,8}|rgba?\([\d, .%]+\)|[a-z]+)$/i.test(val)) keep.push(prop + ':' + val);
            else if (prop === 'text-align' && /^(left|center|right|justify)$/.test(val)) keep.push(prop + ':' + val);
            else if (prop === 'font-weight' && /^(normal|bold|[1-9]00)$/.test(val)) keep.push(prop + ':' + val);
            else if (prop === 'font-style' && /^(normal|italic)$/.test(val)) keep.push(prop + ':' + val);
            else if (prop === 'text-decoration' && /^(none|underline|line-through)( (underline|line-through))?$/.test(val)) keep.push(prop + ':' + val);
          });
          if (keep.length) el.setAttribute('style', keep.join(';')); else el.removeAttribute('style');
        }
        else if (!['alt','title'].includes(attr.name)) el.removeAttribute(attr.name);
      });
      if (el.tagName === 'A') el.rel = 'noopener noreferrer';
    });
    return tpl.innerHTML;
  }

  const body = document.createElement('div');
  body.className = 'story-page-body';
  const content = document.createElement('div');
  article.body.forEach((para) => {
    const trimmed = String(para || '').trim();
    if (!trimmed) return;
    if (/^<[a-z]/i.test(trimmed)) {
      const richBox = document.createElement('div');
      richBox.innerHTML = sanitizeRichHtml(trimmed);
      content.append(...richBox.childNodes);
    } else content.append(textElement('p', trimmed));
  });
  // The block editor stores several paragraphs in one body entry.
  function appendBlocks(container) {
    let loose = document.createElement('p');
    function flush() { if (loose.textContent.trim() || loose.querySelector('img')) body.append(loose); loose = document.createElement('p'); }
    [...container.childNodes].forEach(node => {
      if (node.nodeType === 1 && node.tagName === 'DIV') { flush(); appendBlocks(node); }
      else if (node.nodeType === 1 && /^(P|FIGURE|H[1-4]|UL|OL|BLOCKQUOTE|HR)$/.test(node.tagName)) { flush(); body.append(node); }
      else loose.append(node);
    });
    flush();
  }
  appendBlocks(content);
  body.querySelectorAll('h2,h3,h4').forEach(h => {
    if (h.textContent.trim().length > 140) {
      const p = document.createElement('p');
      p.append(...h.childNodes);
      h.replaceWith(p);
    }
  });
  body.querySelectorAll('figure').forEach(fig => fig.classList.add('story-inline-figure'));
  body.querySelectorAll('img').forEach(img => { img.loading = 'lazy'; });
  const paragraphs = [...body.children].filter(el => el.tagName === 'P' && el.textContent.trim());
  if (paragraphs[0]) paragraphs[0].classList.add('story-lead-paragraph');
  const seenPhotoSrcs = new Set([article.image, ...body.querySelectorAll('img')].map(x => String((x && x.src) || x || '')).filter(Boolean));
  (article.inlinePhotos || []).filter(photo => photo && photo.src && !seenPhotoSrcs.has(String(photo.src))).slice(0, 2).forEach((photo, i) => {
    const anchor = paragraphs[Math.min(i * 2 + 1, paragraphs.length - 1)];
    if (!anchor || !photo.src) return;
    const fig = document.createElement('figure'); fig.className = 'story-inline-figure';
    const img = document.createElement('img'); img.src = RiseSafeMediaUrl(photo.src); img.alt = photo.alt || ''; img.loading = 'lazy';
    fig.append(img); if (photo.caption) fig.append(textElement('figcaption', photo.caption)); anchor.after(fig);
  });
  function articleAdSlot(key) {
    const slot = document.createElement('a');
    slot.className = 'ad-slot article-managed-ad'; slot.dataset.adPlacement = key;
    slot.hidden = true; slot.setAttribute('aria-label', 'Advertisement');
    return slot;
  }
  // Two spaced slots for long reads, one for short articles; an optional end slot follows.
  const first = paragraphs.length >= 4 ? Math.ceil(paragraphs.length / 3) - 1 : 0;
  const second = paragraphs.length >= 4 ? Math.ceil(paragraphs.length * 2 / 3) - 1 : -1;
  if (paragraphs[first]) paragraphs[first].after(articleAdSlot('article_inline_1'));
  if (second >= 0) paragraphs[second].after(articleAdSlot('article_inline_2'));

  if (article.charts) {
    const chartSec = document.createElement('div');
    chartSec.className = 'news-charts-wrap';

    if (article.charts.participants) {
      const card1 = document.createElement('div');
      card1.className = 'news-chart-card';
      card1.append(textElement('span', 'EMPIRICAL DATA · TABLE 1', 'ad-label'), textElement('h3', article.charts.participantsTitle));
      const bars = document.createElement('div');
      bars.className = 'news-bar-list';
      const maxVal = Math.max(...article.charts.participants.map((d) => d.count), 1);
      article.charts.participants.forEach((item) => {
        const row = document.createElement('div');
        row.className = 'news-bar-row';
        const head = document.createElement('div');
        head.className = 'news-bar-head';
        head.append(textElement('span', item.label), textElement('strong', item.display));
        const track = document.createElement('div');
        track.className = 'news-bar-track';
        const fill = document.createElement('div');
        fill.className = 'news-bar-fill';
        fill.style.width = `${Math.round((item.count / maxVal) * 100)}%`;
        track.append(fill);
        row.append(head, track);
        bars.append(row);
      });
      card1.append(bars);
      chartSec.append(card1);
    }

    if (article.charts.themes) {
      const card2 = document.createElement('div');
      card2.className = 'news-chart-card';
      card2.append(textElement('span', 'THEMATIC MATRIX · TABLE 2', 'ad-label'), textElement('h3', article.charts.themesTitle));
      const grid2 = document.createElement('div');
      grid2.className = 'news-themes-grid';
      article.charts.themes.forEach(([title, desc], i) => {
        const box = document.createElement('div');
        box.className = 'news-theme-item';
        box.append(textElement('span', `0${i + 1}`, 'news-theme-num'), textElement('strong', title), textElement('p', desc));
        grid2.append(box);
      });
      card2.append(grid2);
      chartSec.append(card2);
    }
    body.append(chartSec);
  }

  if (article.highlights && article.highlights.length) {
    const takeBox = document.createElement('div');
    takeBox.className = 'news-takeaways-box';
    takeBox.append(textElement('h3', 'Key Takeaways'));
    const ul = document.createElement('ul');
    article.highlights.forEach((item) => ul.append(textElement('li', item)));
    takeBox.append(ul);
    body.append(takeBox);
  }

  if (article.quote) {
    const quote = textElement('blockquote', `“${article.quote}”`, 'profile-advice');
    quote.append(textElement('cite', `${article.author} · The Rise Newsroom`));
    body.append(quote);
  }

  if (article.journal) {
    const jBox = document.createElement('div');
    jBox.className = 'news-journal-box';
    jBox.append(
      textElement('span', 'PUBLISHED RESEARCH & JOURNAL LINK', 'ad-label'),
      textElement('h3', article.journal.name),
      textElement('p', `${article.journal.volume} · ${article.journal.publisher}`, 'news-journal-meta'),
      textElement('p', article.journal.citation, 'news-journal-cite')
    );
    const jLinks = document.createElement('div');
    jLinks.className = 'news-journal-actions';
    const doiBtn = textElement('a', `DOI: ${article.journal.doiUrl.replace('https://doi.org/', '')} →`, 'button navy');
    doiBtn.href = article.journal.doiUrl;
    doiBtn.target = '_blank';
    doiBtn.rel = 'noopener noreferrer';
    const jBtn = textElement('a', 'Visit Journal Homepage →', 'button outline-dark');
    jBtn.href = article.journal.journalUrl;
    jBtn.target = '_blank';
    jBtn.rel = 'noopener noreferrer';
    jLinks.append(doiBtn, jBtn);
    jBox.append(jLinks);
    body.append(jBox);
  }
  var articleSources = riseSourcesSection(article);
  if (articleSources) body.append(articleSources);
  body.append(articleAdSlot('article_end'));
  body.append(buildEditorialTrustNote());
  mainCol.append(body);

  const sidebar = document.createElement('aside');
  sidebar.className = 'story-sidebar';
  const factsCard = document.createElement('div');
  factsCard.className = 'story-facts-card';
  factsCard.append(textElement('span', 'DISPATCH INFO', 'ad-label'), textElement('h3', article.topic));
  const dl = document.createElement('dl');
  dl.className = 'story-facts-list';
  [
    ['Author', article.author],
    ['Role', article.affiliation],
    ['Published', article.date]
  ].forEach(([k, v]) => dl.append(textElement('dt', k), textElement('dd', v)));
  factsCard.append(dl);

  const sidebarAd = document.createElement('a');
  sidebarAd.className = 'ad-slot story-sidebar-ad article-sidebar-ad';
  sidebarAd.dataset.articleSidebarAd = 'true';
  sidebarAd.hidden = true;
  sidebarAd.setAttribute('aria-label', 'Advertisement');

  sidebar.append(factsCard, sidebarAd);

  layout.append(mainCol, sidebar);
  root.replaceChildren(layout);

  const moreGrid = select('#more-articles-grid');
  if (moreGrid) {
    moreGrid.replaceChildren();
    newsArticles.filter((a) => a.id !== article.id).slice(0, 3).forEach((item) => {
      const card = document.createElement('article');
      card.className = 'news-card';
      const media = document.createElement('a');
      media.className = 'news-card-media';
      media.href = RiseArticleUrl(item);
      const img = document.createElement('img');
      img.src = RiseSafeMediaUrl(item.image || '');
      img.alt = item.headline;
      img.loading = 'lazy';
      media.append(img, textElement('span', item.topic, `news-topic-tag ${RiseSafeClass(item.badgeClass)}`));
      const cBody = document.createElement('div');
      cBody.className = 'news-card-body';
      const titleLink = document.createElement('a');
      titleLink.className = 'news-card-title';
      titleLink.href = RiseArticleUrl(item);
      titleLink.textContent = item.headline;
      cBody.append(
        textElement('div', `${item.date} · ${item.readTime}`, 'news-card-meta'),
        titleLink,
        textElement('p', item.dek, 'news-card-dek')
      );
      card.append(media, cBody);
      moreGrid.append(card);
    });
  }
});

/* Dedicated Article Submission Form Page (submit-article.html) */
(function () {
  const form = select('#article-submit-form');
  if (!form) return;

  const bodyInput = select('#art-body');
  const wordCountEl = select('#art-word-count');
  const imagesInput = select('#art-images');
  const imagesPreview = select('#art-images-preview');
  const errorEl = select('#art-error');
  const resultEl = select('#art-result');
  const summaryBox = select('#art-summary-box');
  const sendEmailBtn = select('#art-send-email');
  const sendWaBtn = select('#art-send-whatsapp');
  const copyBtn = select('#art-copy-btn');
  const copyStatus = select('#art-copy-status');

  let coverFiles = [];
  let lastManuscriptText = '';

  function refreshCoverPreviews() {
    if (!imagesPreview) return;
    imagesPreview.replaceChildren();
    coverFiles.forEach((file, idx) => {
      const card = document.createElement('div');
      card.className = 'upload-thumb-card';
      const img = document.createElement('img');
      img.alt = file.name;
      const url = URL.createObjectURL(file);
      img.src = url;
      img.onload = () => URL.revokeObjectURL(url);
      const meta = document.createElement('div');
      meta.className = 'upload-thumb-meta';
      const kb = (file.size / 1024).toFixed(1) + ' KB';
      meta.append(textElement('span', file.name, 'upload-thumb-name'), textElement('small', kb, 'upload-thumb-size'));
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'upload-thumb-remove';
      removeBtn.setAttribute('aria-label', `Remove ${file.name}`);
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', () => {
        coverFiles.splice(idx, 1);
        refreshCoverPreviews();
      });
      card.append(img, meta, removeBtn);
      imagesPreview.append(card);
    });
  }

  if (imagesInput) {
    imagesInput.addEventListener('change', () => {
      const incoming = [...imagesInput.files].filter((f) => f.type.startsWith('image/'));
      coverFiles = coverFiles.concat(incoming);
      imagesInput.value = '';
      refreshCoverPreviews();
    });
  }

  if (bodyInput && wordCountEl) {
    bodyInput.addEventListener('input', () => {
      const words = bodyInput.value.trim() ? bodyInput.value.trim().split(/\s+/).length : 0;
      wordCountEl.textContent = `${words} ${words === 1 ? 'word' : 'words'}`;
    });
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (errorEl) errorEl.textContent = '';
    if (!form.reportValidity()) {
      if (errorEl) errorEl.textContent = 'Please complete all required fields highlighted above.';
      return;
    }

    const author = select('#art-author').value.trim();
    const whatsapp = select('#art-whatsapp').value.trim();
    const email = select('#art-email').value.trim();
    const affiliation = select('#art-affiliation').value.trim();
    const topic = select('#art-topic').value;
    const city = select('#art-city').value.trim();
    const headline = select('#art-headline').value.trim();
    const summary = select('#art-summary').value.trim();
    const articleBody = select('#art-body').value.trim();
    const sources = select('#art-sources').value.trim();
    const imgNames = coverFiles.length ? coverFiles.map((f) => f.name).join(', ') : 'None attached';

    if (!window.RiseNewsroom || typeof window.RiseNewsroom.submitArticle !== 'function') {
      if (errorEl) errorEl.textContent = 'Submission could not be saved right now. Please try again shortly.';
      return;
    }
    {
      try { await window.RiseNewsroom.submitArticle({
        files: coverFiles.map(f => ({ file: f, purpose: "photo" })),
        author,
        whatsapp,
        email,
        affiliation,
        topic,
        city,
        headline,
        summary,
        bodyText: articleBody,
        sources,
        imageNames: imgNames
      }); } catch (err) { if (errorEl) errorEl.textContent = err.message; return; }
    }

    lastManuscriptText = [
      'THE RISE NEWSROOM — ARTICLE SUBMISSION FOR REVIEW',
      '=================================================',
      `Author: ${author} (${affiliation})`,
      `Location: ${city}`,
      `Email: ${email}`,
      `WhatsApp: ${whatsapp}`,
      `Topic / Section: ${topic}`,
      `Headline: ${headline}`,
      `Summary: ${summary}`,
      sources ? `References / Sources: ${sources}` : '',
      `Cover / Diagram Images (${coverFiles.length}): ${imgNames}`,
      '',
      'FULL ARTICLE TEXT:',
      articleBody
    ].filter(Boolean).join('\n');

    if (summaryBox) {
      summaryBox.replaceChildren();
      [
        ['Author', `${author} (${affiliation})`],
        ['Topic', topic],
        ['Headline', headline],
        ['Email / WhatsApp', `${email} · ${whatsapp}`],
        ['Images', `${coverFiles.length} file(s): ${imgNames}`]
      ].forEach(([label, value]) => {
        const row = document.createElement('div');
        row.className = 'nom-summary-row';
        row.append(textElement('strong', `${label}:`), textElement('span', value));
        summaryBox.append(row);
      });
    }

    const subject = `The Rise Article Submission — ${topic}: ${headline}`;
    if (sendEmailBtn) {
      sendEmailBtn.href = `mailto:hello@therisebd.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lastManuscriptText)}`;
    }
    if (sendWaBtn) {
      sendWaBtn.href = `https://wa.me/8801643442518?text=${encodeURIComponent(lastManuscriptText)}`;
    }
    if (resultEl) {
      riseFixResultCopy(resultEl);
      resultEl.hidden = false;
      resultEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });

  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      if (!lastManuscriptText) return;
      try {
        await navigator.clipboard.writeText(lastManuscriptText);
        if (copyStatus) copyStatus.textContent = 'Full article manuscript copied to clipboard!';
      } catch (e) {
        if (copyStatus) copyStatus.textContent = 'Could not auto-copy — please use Email or WhatsApp above.';
      }
    });
  }
})();

/* Contributor / Author Profile Page (author.html?id=...) */
(function (render) { window.RiseRenderers.push(render); render(); })(function () {
  const root = select('#author-profile-root');
  if (!root) return;
  const TEAM_FALLBACK_AUTHORS = {
    akif: {
      id: 'akif',
      name: 'Mohammed Ahanaf Akif Rahman',
      photo: 'team-ahanaf.jpg',
      location: 'Dhaka, Bangladesh',
      role: 'Research & Editorial Lead — MSc in Cyber Security, DIU',
      bio: 'Mohammed Ahanaf Akif Rahman is a Dhaka-based researcher and MSc candidate in Cyber Security at Daffodil International University. Alongside his work in cybersecurity and digital systems, he collaborates with interdisciplinary teams across Bangladeshi universities on climate governance, institutional policy, and sustainable development research.',
      history: [
        'Research & Editorial Lead — The Rise Newsroom',
        'Co-Author — "Climate Governance and Local Sustainable Development: Institutional Capacity and Policy Implementation in Bangladesh" (British Journal of Arts and Humanities, 8(5), 819–833, 2026)',
        'MSc in Cyber Security — Daffodil International University, Dhaka, Bangladesh'
      ],
      links: [
        { label: 'View Published Paper (DOI)', url: 'https://doi.org/10.34104/bjah.02608190833' },
        { label: 'Journal Homepage (UniversePG)', url: 'https://www.universepg.com/journal/bjah' }
      ]
    },
    nasir: {
      id: 'nasir',
      name: 'Nasir Uddin',
      photo: 'team-nasir.jpg',
      location: 'Dhaka, Bangladesh',
      role: 'Content Executive — The Rise | BM&DC-Registered Medical Assistant & Public Health Professional',
      bio: 'Healthcare and public health professional with 6+ years of experience in clinical support, TB control, epidemic response, and maternal & child health, alongside serving as Content Executive at The Rise. Demonstrated success in screening 24,500+ presumptive TB cases, confirming and referring 262 patients, and supporting 10,000+ households during COVID-19 interventions.',
      history: [
        'Content Executive — The Rise Newsroom & Editorial Desk',
        'Programme Field Assistant — icddr,b, Dhaka (Jan 2026 – Present)',
        'Medical Assistant & Volunteer Coordinator — Global Street Connect, Dhaka (Apr 2025 – Present)',
        'Community Health Assistant (Vaccine Research Project) — icddr,b (Oct 2025 – Dec 2025)',
        'Programme Field Assistant (USAID ACTB Project) — icddr,b (May 2024 – Apr 2025)',
        'Community Support Team — FAO Bangladesh (Feb 2020 – Jul 2022)',
        'Education — BPH, Canadian University of Bangladesh (Ongoing); DMF, Trauma Center Medical Institute (2022)'
      ],
      links: [
        { label: 'LinkedIn Profile', url: 'https://www.linkedin.com/in/nasir-medicalassistant/' },
        { label: 'Explore Spotlights', url: 'spotlights.html' }
      ]
    }
  };
  const params = new URLSearchParams(window.location.search);
  const reqId = params.get('id') || 'akif';
  /* Team fallback seeds only before a successful authors pull and never
     for a deleted author; afterwards the cloud author list decides. */
  const author = newsAuthors[reqId] ||
    (riseSeedAllowed('authors', 'deletedAuthorIds', reqId) ? TEAM_FALLBACK_AUTHORS[reqId] : undefined);
  root.replaceChildren();
  if (!author) { root.append(textElement('h1', 'Author not found')); return; }
  document.title = `${author.name} — Contributor Profile · The Rise`;

  const card = document.createElement('section');
  card.className = 'author-hero-card';

  const avatarWrap = document.createElement('div');
  avatarWrap.className = 'author-avatar-wrap';
  /* A photoless author gets a monogram — never Akif's or Nasir's photo.
     (Cloud rows historically defaulted photo_url to akif-profile.jpg.) */
  const rawPhoto = String(author.photo || '').trim();
  const foreignPhoto = (/akif-profile|team-ahanaf/i.test(rawPhoto) && author.id !== 'akif') ||
    (/team-nasir|nasir%20/i.test(rawPhoto) && author.id !== 'nasir');
  const authorMonogram = () => textElement('span',
    String(author.name || 'TR').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase(),
    'author-avatar-monogram');
  if (rawPhoto && !foreignPhoto) {
    const img = document.createElement('img');
    img.src = RiseSafeMediaUrl(rawPhoto);
    img.alt = author.name;
    img.onerror = () => img.replaceWith(authorMonogram());
    avatarWrap.append(img);
  } else {
    avatarWrap.append(authorMonogram());
  }

  const info = document.createElement('div');
  info.className = 'author-hero-info';
  info.append(
    textElement('span', 'THE RISE CONTRIBUTOR PROFILE', 'ad-label'),
    textElement('h1', author.name),
    textElement('p', `${author.role} · ${author.location}`, 'author-role-line'),
    textElement('p', author.bio, 'author-bio-text')
  );

  if (author.links && author.links.length) {
    const linksRow = document.createElement('div');
    linksRow.className = 'author-links-row';
    author.links.forEach((l, idx) => {
      const a = textElement('a', `${l.label} →`, idx === 0 ? 'button navy' : 'button outline-dark');
      a.href = RiseSafeUrl(l.url);
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      linksRow.append(a);
    });
    info.append(linksRow);
  }

  card.append(avatarWrap, info);

  const historyCard = document.createElement('section');
  historyCard.className = 'author-history-card';
  historyCard.append(textElement('span', 'BACKGROUND & PUBLICATIONS', 'ad-label'), textElement('h2', 'Academic & Editorial History'));
  const ul = document.createElement('ul');
  ul.className = 'author-history-list';
  (author.history || []).forEach((h) => ul.append(textElement('li', h)));
  historyCard.append(ul);

  const pubsSec = document.createElement('section');
  pubsSec.className = 'author-articles-section';
  const authoredArticles = newsArticles.filter((a) => a.authorId === author.id);
  if (authoredArticles.length) {
    pubsSec.append(textElement('span', 'PUBLISHED ON THE RISE', 'ad-label'), textElement('h2', `Articles by ${author.name}`));
    const grid = document.createElement('div');
    grid.className = 'news-grid';
    authoredArticles.forEach((art) => {
      const aCard = document.createElement('article');
      aCard.className = 'news-card';
      const media = document.createElement('a');
      media.className = 'news-card-media';
      media.href = RiseArticleUrl(art);
      const aImg = document.createElement('img');
      aImg.src = RiseSafeMediaUrl(art.image || '');
      aImg.alt = art.headline;
      media.append(aImg, textElement('span', art.topic, `news-topic-tag ${RiseSafeClass(art.badgeClass)}`));
      const cBody = document.createElement('div');
      cBody.className = 'news-card-body';
      const tLink = textElement('a', art.headline, 'news-card-title');
      tLink.href = RiseArticleUrl(art);
      cBody.append(textElement('div', `${art.date} · ${art.readTime}`, 'news-card-meta'), tLink, textElement('p', art.dek, 'news-card-dek'));
      aCard.append(media, cBody);
      grid.append(aCard);
    });
    pubsSec.append(grid);
  } else {
    pubsSec.append(textElement('span', 'EDITORIAL CONTRIBUTION', 'ad-label'), textElement('h2', `Work by ${author.name}`));
    pubsSec.append(textElement('p', `${author.name} collaborates with The Rise editorial desk to review submissions, verify records, and publish community spotlights and dispatches.`, 'news-card-dek'));
  }

  root.replaceChildren(card, historyCard, pubsSec);
});

/* Auto-updating Impact Counters (index.html & about.html) */
(function () {
  var spotlightCount = typeof stories !== 'undefined' ? stories.length : 0;
  var articleCount = typeof newsArticles !== 'undefined' ? newsArticles.length : 0;
  var totalCount = spotlightCount + articleCount;
  document.querySelectorAll('[data-stat-spotlights]').forEach(function (el) { el.textContent = String(spotlightCount); });
  document.querySelectorAll('[data-stat-articles]').forEach(function (el) { el.textContent = String(articleCount); });
})();

/* Refresh keeps your place: save scroll position and restore it on reload.
   Why this used to jump to the top: site-bootstrap.js awaits the cloud
   pull and only then dynamically loads script.js, so the window 'load'
   event can fire BEFORE this file runs -- a restore registered only on
   'load' then never runs at all. Lenis also starts with an internal
   target of 0, and cloud-sync re-renders change the page height after
   any early restore (the browser clamps scroll, sometimes to the top).
   So: restore immediately, retry, and re-restore after cloud sync and
   fonts -- but stop the moment the user scrolls themselves. */
(function () {
  try { if ('scrollRestoration' in history) history.scrollRestoration = 'manual'; } catch (e) {}
  var key = 'rise-scroll:' + location.pathname + location.search;
  var isReload = false;
  try {
    var nav = performance.getEntriesByType('navigation')[0];
    isReload = !!nav && nav.type === 'reload';
  } catch (e) {}
  if (!isReload && performance.navigation) { isReload = performance.navigation.type === 1; }
  var saved = 0;
  if (isReload && !location.hash) {
    try { saved = parseInt(sessionStorage.getItem(key) || '0', 10) || 0; } catch (e) {}
  }
  /* While a restore is pending, scroll events are mostly our own restore
     or the browser clamping to a still-short page. Saving those would
     overwrite the real position with 0/a clamped value, so saving is
     suppressed until the user takes over or the restore window ends. */
  var restorePending = saved > 0;
  var userTookOver = false;
  var restoreDeadline = Date.now() + 12000;
  var timers = [];

  function currentY() {
    /* Lenis glides: its target/animated value is where the user is
       heading, window.scrollY lags behind it mid-glide. */
    var lenis = window.__lenis;
    if (lenis && typeof lenis.targetScroll === 'number' && isFinite(lenis.targetScroll)) {
      return Math.round(lenis.targetScroll);
    }
    if (lenis && typeof lenis.animatedScroll === 'number' && isFinite(lenis.animatedScroll)) {
      return Math.round(lenis.animatedScroll);
    }
    return Math.round(window.scrollY || window.pageYOffset || 0);
  }
  function saveScroll() {
    if (restorePending && !userTookOver) return;
    try { sessionStorage.setItem(key, String(currentY())); } catch (e) {}
  }
  var saveTimer = null;
  function queueSave() {
    if (saveTimer) return;
    saveTimer = setTimeout(function () { saveTimer = null; saveScroll(); }, 100);
  }
  window.addEventListener('scroll', queueSave, { passive: true });
  if (window.__lenis && typeof window.__lenis.on === 'function') {
    window.__lenis.on('scroll', queueSave);
  }
  window.addEventListener('beforeunload', saveScroll);
  window.addEventListener('pagehide', saveScroll);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') saveScroll();
  });

  if (!restorePending) return;

  function cancelRestore() {
    restorePending = false;
    timers.forEach(function (t) { clearTimeout(t); });
    timers = [];
  }
  function userScrollIntent(event) {
    if (event && event.type === 'keydown') {
      var t = event.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].indexOf(event.key) === -1) return;
    }
    userTookOver = true;
    cancelRestore();
    saveScroll();
  }
  window.addEventListener('wheel', userScrollIntent, { passive: true });
  window.addEventListener('touchstart', userScrollIntent, { passive: true });
  window.addEventListener('touchmove', userScrollIntent, { passive: true });
  window.addEventListener('keydown', userScrollIntent);

  function restore() {
    if (!restorePending || userTookOver) return;
    if (Date.now() > restoreDeadline) { cancelRestore(); return; }
    var maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    var target = Math.min(saved, maxY);
    if (window.__lenis) { window.__lenis.scrollTo(target, { immediate: true, force: true }); }
    window.scrollTo(0, target);
  }
  function scheduleRetries(delays) {
    delays.forEach(function (ms) { timers.push(setTimeout(restore, ms)); });
  }
  /* Immediately (load may already have fired), then as layout settles. */
  restore();
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(restore);
  scheduleRetries([50, 120, 350, 800, 1500, 2500, 4000]);
  if (document.readyState !== 'complete') {
    window.addEventListener('load', function () { restore(); scheduleRetries([120, 350, 800]); });
  }
  if (document.fonts && document.fonts.ready && document.fonts.ready.then) {
    document.fonts.ready.then(function () { restore(); scheduleRetries([120, 350]); });
  }
  /* Hydration/cloud sync re-renders sections and changes page height;
     re-assert the position after each sync inside the restore window.
     The cloud-synced handler that re-renders is registered later in
     this file, so deferring to rAF/timeouts runs after it. */
  window.addEventListener('rise:cloud-synced', function () {
    if (!restorePending || userTookOver || Date.now() > restoreDeadline) return;
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(restore);
    scheduleRetries([0, 120, 350, 800]);
  });
  /* End of the restore window: resume normal saving of wherever the
     user actually is. */
  timers.push(setTimeout(function () { cancelRestore(); saveScroll(); }, 12000));
})();

/* Enforce Light mode & English across all visitors */
(function () {
  var root = document.documentElement;
  root.removeAttribute('data-theme');
  root.setAttribute('lang', 'en');
  try {
    localStorage.removeItem('rise-theme');
    localStorage.removeItem('rise-lang');
  } catch (e) {}
})();

/* Live Site Hydration: Featured Spotlight, Custom Ads, Timed Popup & Custom Sections */
(function (render) { window.RiseRenderers.push(render); render(); })(function renderPublicWidgets() {
  var nr = window.RiseNewsroom;
  if (!nr || document.getElementById('nr-lock-screen')) return;
  var path = window.RisePagePath();

  var state = nr.load();
  document.querySelectorAll('.custom-nr-section').forEach(function (el) { el.remove(); });
  document.querySelectorAll('.ad-slot[data-cloud-ad]').forEach(function (el) { el.innerHTML = el._riseOriginalHtml || ''; el.href = el._riseOriginalHref || 'advertise.html'; el.onclick = null; delete el.dataset.cloudAd; });
  var lower = document.getElementById('nr-lower-ad-slot'); if (lower) lower.remove();

  /* 1. Featured Spotlight Sync on Homepage */
  var dualSpot = document.querySelector('#editors-pick .dual-spotlight-card');
  if (dualSpot) dualSpot.hidden = !stories.length;
  if (dualSpot && typeof stories !== 'undefined' && stories.length) {
    var feat = riseFeaturedStory(stories, state);
    if (feat) {
      var storyUrl = RiseStoryUrl(feat);
      var imgWrap = dualSpot.querySelector('.dual-cover-media');
      var img = dualSpot.querySelector('.dual-cover-media img');
      var h3Link = dualSpot.querySelector('#home-featured-spotlight h3 a');
      var dekEl = dualSpot.querySelector('#home-featured-spotlight .dual-dek');
      var linkEl = dualSpot.querySelector('.dual-btn-article');
      if (imgWrap) imgWrap.href = storyUrl;
      if (img) {
        var featPhoto = feat.localImage || feat.image || '';
        img.hidden = !featPhoto;
        if (featPhoto) { img.src = RiseSafeMediaUrl(featPhoto); img.alt = feat.alt || feat.name; img.onerror = function () { this.hidden = true; }; }
      }
      if (h3Link) { h3Link.textContent = feat.name; h3Link.href = storyUrl; }
      if (dekEl) dekEl.textContent = feat.summary || feat.headline || '';
      if (linkEl) linkEl.href = storyUrl;
    }
  }

  /* 2. Custom Ad Placements (Top Leaderboard & Secondary Banner) */
  function applyAdToSlot(slotEl, cfg) {
    if (!slotEl || !cfg || RiseAdsHidden()) return;
    slotEl.dataset.directAd = 'true'; slotEl.classList.remove('ad-rental');
    if (cfg.disabled) { slotEl.style.display = 'none'; return; }
    if (cfg.href) { slotEl.href = RiseSafeUrl(cfg.href); }
    var left = slotEl.querySelector('.ad-row-left, .rental-stamp');
    var copy = slotEl.querySelector('.ad-row-copy, .rental-copy');
    var cta = slotEl.querySelector('.ad-cta');
    if (cfg.mediaType === 'image' && cfg.mediaUrl) {
      slotEl.innerHTML = '<div style="width:100%;display:flex;align-items:center;gap:18px;flex-wrap:wrap">' +
        '<img src="' + RiseEscape(RiseSafeMediaUrl(cfg.mediaUrl)) + '" alt="' + RiseEscape(cfg.title || 'Sponsored') + '" style="max-height:110px;width:auto;max-width:340px;border-radius:10px;object-fit:cover">' +
        '<div style="flex:1;min-width:200px"><span class="ad-label">SPONSORED</span><p class="ad-title" style="margin:4px 0">' + RiseEscape(cfg.title || '') + '</p><p class="ad-text">' + RiseEscape(cfg.text || '') + '</p></div>' +
        '<div class="ad-contact"><span class="ad-button ad-cta">' + RiseEscape(cfg.cta || 'Learn More →') + '</span></div></div>';
      return;
    }
    if (cfg.mediaType === 'video' && cfg.mediaUrl) {
      slotEl.innerHTML = '<div style="width:100%;display:flex;align-items:center;gap:18px;flex-wrap:wrap">' +
        '<video src="' + RiseEscape(RiseSafeUrl(cfg.mediaUrl)) + '" autoplay muted loop playsinline style="max-height:120px;max-width:320px;border-radius:10px"></video>' +
        '<div style="flex:1;min-width:200px"><span class="ad-label">SPONSORED VIDEO</span><p class="ad-title" style="margin:4px 0">' + RiseEscape(cfg.title || '') + '</p><p class="ad-text">' + RiseEscape(cfg.text || '') + '</p></div>' +
        '<div class="ad-contact"><span class="ad-button ad-cta">' + RiseEscape(cfg.cta || 'Visit Sponsor →') + '</span></div></div>';
      return;
    }
    if (copy) {
      var tEl = copy.querySelector('.ad-title');
      var dEl = copy.querySelector('.ad-text');
      if (tEl && cfg.title) tEl.textContent = cfg.title;
      if (dEl && cfg.text) dEl.textContent = cfg.text;
    }
    if (cta && cfg.cta) cta.textContent = cfg.cta;
    if (left && cfg.label) {
      var lEl = left.querySelector('.ad-label');
      if (lEl) lEl.textContent = cfg.label;
    }
  }

  var placements = RiseAdsHidden() ? {} : (state.adPlacements || {});
  if (placements.top_leaderboard) {
    applyAdToSlot(document.querySelector('.ad-fullrow'), placements.top_leaderboard);
  }
  if (placements.inline_banner) {
    applyAdToSlot(document.querySelector('.ad-inline-banner, .ad-leaderboard:not(.ad-fullrow)'), placements.inline_banner);
  }

  /* 3. Custom Homepage Sections */
  var newsletterSec = document.getElementById('newsletter');
  if (newsletterSec && Array.isArray(state.customSections) && state.customSections.length) {
    state.customSections.forEach(function (sec) {
      var s = document.createElement('section');
      s.className = 'section wrap custom-nr-section theme-' + (sec.theme || 'violet');
      s.setAttribute('data-custom-sec', sec.id);
      s.innerHTML = '<div class="custom-nr-inner">' +
        '<p class="eyebrow"></p><h2></h2><p class="custom-nr-body"></p>' +
        '<a class="button navy custom-nr-cta" href="#"></a></div>';
      s.querySelector('.eyebrow').textContent = sec.eyebrow || 'FEATURED';
      s.querySelector('h2').textContent = sec.title || '';
      s.querySelector('.custom-nr-body').textContent = sec.body || '';
      var a = s.querySelector('.custom-nr-cta');
      a.textContent = sec.ctaText || 'Explore →';
      a.href = RiseSafeUrl(sec.ctaHref || 'articles.html');
      newsletterSec.parentNode.insertBefore(s, newsletterSec);
    });
  }

  /* 4. Timed Site-Wide Popup */
  function hydratePopupAndAds() {
  var freshState = nr.load();
  var pop = freshState.popup;
  var existingPop = document.querySelector('.rise-popup-overlay');
  /* Naive datetimes from the dashboard are Asia/Dhaka wall time (UTC+6,
     no DST), not the visitor's local timezone. */
  function parseDhaka(value, isEnd) {
    if (!value) return isEnd ? Infinity : 0;
    var text = String(value).trim();
    var naive = text.match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2})?))?$/);
    if (naive) {
      var time = naive[2] ? (naive[2].length === 5 ? naive[2] + ':00' : naive[2]) : (isEnd ? '23:59:59' : '00:00:00');
      return Date.parse(naive[1] + 'T' + time + '+06:00');
    }
    var parsed = Date.parse(text);
    return isNaN(parsed) ? (isEnd ? Infinity : 0) : parsed;
  }
  clearTimeout(window.__risePopupTimer);
  if (!(pop && pop.active && pop.title)) {
    if (existingPop) existingPop.remove();
  } else {
    var now = Date.now();
    var startMs = parseDhaka(pop.startAt, false);
    var endMs = parseDhaka(pop.endAt, true);
    /* Boundary timer: appear at startAt / disappear after endAt without
       needing a reload or another cloud sync. */
    var nextBoundary = [startMs, endMs === Infinity ? Infinity : endMs + 1]
      .filter(function (t) { return t > now; }).sort(function (a, b) { return a - b; })[0];
    if (nextBoundary && nextBoundary !== Infinity) {
      window.__risePopupTimer = setTimeout(hydratePopupAndAds,
        Math.min(2147483647, nextBoundary - now + 30));
    }
    /* Dismissal is keyed by popup version: updatedAt/version plus a content
       hash, so an edited popup shows again even if updatedAt is unchanged. */
    var versionSource = [pop.version || '', pop.updatedAt || '', pop.title || '', pop.message || '',
      pop.startAt || '', pop.endAt || '', pop.ctaText || '', pop.ctaHref || '', pop.imageUrl || ''].join('|');
    var hash = 0;
    for (var i = 0; i < versionSource.length; i++) { hash = ((hash << 5) - hash + versionSource.charCodeAt(i)) | 0; }
    var popupVersion = (pop.version || pop.updatedAt || '1') + '_' + (hash >>> 0).toString(36);
    var dismissedKey = 'rise_popup_dismissed_' + popupVersion;
    var alreadyClosed = false;
    try { alreadyClosed = sessionStorage.getItem(dismissedKey) === '1'; } catch (e) {}

    if (alreadyClosed || now < startMs || now > endMs) {
      if (existingPop) existingPop.remove();
    } else if (existingPop && existingPop.dataset.popupVersion === popupVersion) {
      /* Already open with current content: leave it untouched. */
    } else {
      /* New popup, or a cloud-synced edit of the open one: (re)build it. */
      if (existingPop) existingPop.remove();
      var overlay = document.createElement('div');
      overlay.className = 'rise-popup-overlay';
      overlay.dataset.popupVersion = popupVersion;
      overlay.innerHTML = '<div class="rise-popup-card" role="dialog" aria-modal="true">' +
        '<button type="button" class="rise-popup-close" aria-label="Close popup">×</button>' +
        (pop.imageUrl ? '<img class="rise-popup-img" src="" alt="">' : '') +
        '<div class="rise-popup-content"><span class="eyebrow">ANNOUNCEMENT</span><h3></h3><p></p>' +
        '<div class="rise-popup-actions"><a class="button navy rise-popup-cta" href="#"></a></div></div></div>';
      if (pop.imageUrl) {
        var pImg = overlay.querySelector('.rise-popup-img');
        pImg.src = RiseSafeMediaUrl(pop.imageUrl);
        pImg.alt = pop.title;
      }
      overlay.querySelector('h3').textContent = pop.title;
      overlay.querySelector('p').textContent = pop.message || '';
      var pCta = overlay.querySelector('.rise-popup-cta');
      if (pop.ctaText && pop.ctaHref) {
        pCta.textContent = pop.ctaText;
        pCta.href = RiseSafeUrl(pop.ctaHref);
      } else {
        pCta.style.display = 'none';
      }
      function closePop() {
        try { sessionStorage.setItem(dismissedKey, '1'); } catch (e) {}
        overlay.remove();
      }
      overlay.querySelector('.rise-popup-close').addEventListener('click', closePop);
      overlay.addEventListener('click', function (e) { if (e.target === overlay) closePop(); });
      document.body.appendChild(overlay);
    }
  }

  /* 5. TV-Style Slow English Latest News Headlines Ticker */
  var tickerTrack = document.querySelector('.ticker-track');
  if (tickerTrack) {
    var tickerEntries = [];
    if (typeof newsArticles !== 'undefined' && Array.isArray(newsArticles)) {
      newsArticles.filter(function (a) { return a && a.badgeClass !== 'editorial'; }).forEach(function (art) {
        var hl = String(art && art.headline || '').trim();
        if (!hl) return;
        tickerEntries.push({
          text: (art.topic ? String(art.topic).toUpperCase() + ' · ' : '') + hl,
          href: RiseArticleUrl(art)
        });
      });
    }
    if (Array.isArray(state.tickerItems) && state.tickerItems.length) {
      state.tickerItems.forEach(function (t) {
        var cleanT = String(t || '').trim();
        if (cleanT) {
          tickerEntries.push({ text: cleanT, href: 'articles.html' });
        }
      });
    }
    if (!tickerEntries.length && typeof stories !== 'undefined' && Array.isArray(stories)) {
      stories.slice(0, 5).forEach(function (st) {
        var label = String(st && (st.headline || (st.name + ' — ' + st.achievement)) || '').trim();
        if (label) {
          tickerEntries.push({
            text: (st.category ? String(st.category).toUpperCase() + ' · ' : '') + label,
            href: RiseStoryUrl(st)
          });
        }
      });
    }
    if (tickerEntries.length) {
      var half = tickerEntries.slice();
      while (half.length < 6) { half = half.concat(tickerEntries); }
      var loopItems = half.concat(half);
      tickerTrack.innerHTML = loopItems.map(function (entry) {
        return '<a class="ticker-item" href="' + RiseEscape(entry.href) + '">' +
          '<span class="ticker-sep" aria-hidden="true">✦</span>' +
          '<span>' + RiseEscape(entry.text) + '</span>' +
        '</a>';
      }).join('');
    } else if (state.cloudLoaded && (state.cloudLoaded.site_settings || state.cloudLoaded.news_articles || state.cloudLoaded.spotlights)) {
      tickerTrack.innerHTML = '<span class="ticker-item"><span class="ticker-sep" aria-hidden="true">✦</span><span>No announcements right now.</span></span>';
    }
    /* Cloud never loaded: keep the static ticker as the first-visit fallback. */
  }

  document.querySelectorAll('[data-ad-placement],[data-article-sidebar-ad]').forEach(function (slot) { slot.hidden = true; slot.replaceChildren(); slot.onclick = null; delete slot.dataset.cloudAd; });
  document.querySelectorAll('.ad-slot[data-cloud-ad]').forEach(function (sl) {
    if (sl.id === 'nr-lower-ad-slot') { sl.remove(); return; }
    if (sl._riseOriginalHtml !== undefined) {
      sl.innerHTML = sl._riseOriginalHtml;
      sl.href = sl._riseOriginalHref || '#';
    }
    sl.onclick = null;
    delete sl.dataset.cloudAd;
  });

  /* 6. Meta-Style Section-Wise Ad Campaign Targeting & Live Impression/Click Tracking */
  var nowTs = Date.now();
  var activeCamps = RiseAdsHidden() ? [] : (freshState.adCampaigns || []).filter(function (c) {
    if (c.status !== 'active') return false;
    var s = c.startAt ? Date.parse(c.startAt) : 0;
    var e = c.endAt ? Date.parse(c.endAt) : Infinity;
    return nowTs >= s && nowTs <= e;
  });

  function renderTargetedCampaign(slotEl, camp) {
    if (!slotEl || !camp || RiseAdsHidden()) return;
    if (!slotEl.dataset.cloudAd) { slotEl._riseOriginalHtml = slotEl.innerHTML; slotEl._riseOriginalHref = slotEl.href; }
    slotEl.dataset.cloudAd = camp.id; slotEl.classList.remove('ad-rental');
    slotEl.hidden = false;
    slotEl.href = RiseSafeUrl(camp.href || 'https://therisebd.com');
    slotEl.target = '_blank';
    slotEl.rel = 'noopener noreferrer';
    var maxH = camp.bannerSize === '728x90' ? '90px' : (camp.bannerSize === '300x250' ? '250px' : '120px');
    var mediaHtml = '';
    if (camp.mediaType === 'image' && camp.mediaUrl) {
      mediaHtml = '<img class="ad-camp-media" src="' + RiseEscape(RiseSafeMediaUrl(camp.mediaUrl)) + '" alt="' + RiseEscape(camp.title || camp.name || '') + '" style="max-height:' + maxH + ';width:auto;max-width:340px;border-radius:10px;object-fit:cover">';
    } else if (camp.mediaType === 'video' && camp.mediaUrl) {
      mediaHtml = '<video class="ad-camp-media" src="' + RiseEscape(RiseSafeUrl(camp.mediaUrl)) + '" autoplay muted loop playsinline style="max-height:' + maxH + ';max-width:320px;border-radius:10px"></video>';
    }
    slotEl.innerHTML = '<div class="ad-camp-row" style="width:100%;display:flex;align-items:center;gap:18px;flex-wrap:wrap">' +
      mediaHtml +
      '<div class="ad-camp-copy" style="flex:1;min-width:200px"><span class="ad-label">SPONSORED · ' + RiseEscape(camp.advertiser || 'PARTNER') + '</span>' +
      '<p class="ad-title" style="margin:4px 0">' + RiseEscape(camp.title || camp.name || '') + '</p>' +
      '<p class="ad-text">' + RiseEscape(camp.text || '') + '</p></div>' +
      '<div class="ad-contact"><span class="ad-button ad-cta">' + RiseEscape(camp.cta || 'Learn More →') + '</span></div></div>';
    nr.recordAdImpression(camp.id);
    slotEl.onclick = function () { nr.recordAdClick(camp.id); };
  }

  function findCampaignFor(targetKey, groupKey) {
    return activeCamps.find(function (c) { return Array.isArray(c.targets) && c.targets.indexOf(targetKey) !== -1; }) ||
      (groupKey && activeCamps.find(function (c) { return Array.isArray(c.targets) && c.targets.indexOf(groupKey) !== -1; })) ||
      activeCamps.find(function (c) { return Array.isArray(c.targets) && c.targets.indexOf('all_pages') !== -1; });
  }

  var allPagesCamp = findCampaignFor('all_pages');
  if (allPagesCamp) {
    document.querySelectorAll('.ad-slot:not([data-ad-placement]):not([data-article-sidebar-ad])').forEach(function (sl) {
      renderTargetedCampaign(sl, allPagesCamp);
    });
  }
  if (path === 'index.html' || path === '') {
    var topCamp = findCampaignFor('home_top');
    var midCamp = findCampaignFor('home_mid');
    var sideCamp = findCampaignFor('home_sidebar');
    var lowerCamp = findCampaignFor('home_lower');
    var homeFullrows = document.querySelectorAll('#main > .ad-fullrow:not(.ad-prefooter)');
    if (topCamp && homeFullrows[0]) renderTargetedCampaign(homeFullrows[0], topCamp);
    if (midCamp) {
      if (homeFullrows[1]) renderTargetedCampaign(homeFullrows[1], midCamp);
      document.querySelectorAll('#main .ad-row .ad-box').forEach(function (box) { renderTargetedCampaign(box, midCamp); });
    }
    if (sideCamp) {
      document.querySelectorAll('#faq .ad-skyscraper').forEach(function (sky) { renderTargetedCampaign(sky, sideCamp); });
    }
    if (lowerCamp) {
      var prefooter = document.querySelector('#main > .ad-prefooter');
      if (prefooter) {
        renderTargetedCampaign(prefooter, lowerCamp);
      } else {
        var targetLower = document.querySelector('#newsletter');
        var existingLower = document.getElementById('nr-lower-ad-slot');
        if (targetLower && !existingLower) {
          var lowerSlot = document.createElement('a');
          lowerSlot.id = 'nr-lower-ad-slot';
          lowerSlot.className = 'ad-slot ad-leaderboard ad-fullrow wrap';
          targetLower.parentNode.insertBefore(lowerSlot, targetLower);
          renderTargetedCampaign(lowerSlot, lowerCamp);
        } else if (existingLower) {
          renderTargetedCampaign(existingLower, lowerCamp);
        }
      }
    }
  } else if (path === 'article.html') {
    document.querySelectorAll('[data-ad-placement]').forEach(function (slot) {
      var camp = findCampaignFor(slot.dataset.adPlacement, 'article_inside');
      if (camp) renderTargetedCampaign(slot, camp);
    });
    var artSidebarSlot = document.querySelector('[data-article-sidebar-ad]');
    var artSidebarCamp = findCampaignFor('article_sidebar', 'article_inside');
    if (artSidebarSlot && artSidebarCamp) renderTargetedCampaign(artSidebarSlot, artSidebarCamp);
  } else if (path === 'story.html') {
    var stInlineCamp = findCampaignFor('story_inline', 'story_all');
    var stEndCamp = findCampaignFor('story_end', 'story_all');
    var stSideCamp = findCampaignFor('story_sidebar', 'story_all');
    if (stInlineCamp) document.querySelectorAll('.story-inline-ad').forEach(function (sl) { renderTargetedCampaign(sl, stInlineCamp); });
    if (stEndCamp) document.querySelectorAll('.story-bottom-ad').forEach(function (sl) { renderTargetedCampaign(sl, stEndCamp); });
    if (stSideCamp) document.querySelectorAll('.story-sidebar-ad').forEach(function (sl) { renderTargetedCampaign(sl, stSideCamp); });
  } else if (path === 'articles.html') {
    document.querySelectorAll('[data-articles-ad]').forEach(function (sl) {
      var key = sl.getAttribute('data-articles-ad') || 'articles_front';
      var camp = findCampaignFor(key, 'articles_front');
      if (camp) renderTargetedCampaign(sl, camp);
    });
    document.querySelectorAll('.ad-slot:not([data-articles-ad])').forEach(function (sl) {
      var frontCamp = findCampaignFor('articles_front');
      if (frontCamp) renderTargetedCampaign(sl, frontCamp);
    });
  } else if (path === 'spotlights.html') {
    var spotCamp = findCampaignFor('spotlights_page');
    if (spotCamp) document.querySelectorAll('.ad-slot').forEach(function (sl) { renderTargetedCampaign(sl, spotCamp); });
  } else if (path === 'categories.html') {
    var catCamp = findCampaignFor('categories_page');
    if (catCamp) document.querySelectorAll('.ad-slot').forEach(function (sl) { renderTargetedCampaign(sl, catCamp); });
  }
  }
  hydratePopupAndAds();
  clearTimeout(window.__riseCampaignTimer);
  var now = Date.now();
  var boundaries = (state.adCampaigns || []).filter(function (c) { return c.status === 'active'; }).flatMap(function (c) { return [Date.parse(c.startAt), Date.parse(c.endAt)]; }).filter(function (t) { return t > now; });
  if (boundaries.length) window.__riseCampaignTimer = setTimeout(renderPublicWidgets, Math.min(2147483647, Math.min.apply(null, boundaries) - now + 30));
  if (typeof window.RiseDecorateAds === 'function') window.RiseDecorateAds();
  if (typeof window.__riseSyncFaqAd === 'function') window.__riseSyncFaqAd();

});

/* Homepage Latest News Articles (First 3 + See More) */
(function () {
  var grid = document.getElementById('home-news-grid');
  if (!grid || typeof newsArticles === 'undefined') return;
  var seeMoreRow = document.getElementById('home-news-see-more-row');
  var seeMoreBtn = document.getElementById('home-news-see-more');
  var expanded = false;

  function renderHomeNews() {
    var list = expanded ? newsArticles : newsArticles.slice(0, 3);
    grid.innerHTML = list.map(function (art) {
      return '<article class="news-card">' +
        '<a class="news-card-media" href="' + RiseEscape(RiseArticleUrl(art)) + '">' +
        '<img src="' + RiseEscape(RiseSafeMediaUrl(art.image || '')) + '" alt="' + RiseEscape(art.headline || '') + '" loading="lazy">' +
        '<span class="news-topic-tag ' + RiseSafeClass(art.badgeClass, 'policy') + '">' + RiseEscape(art.topic || 'News') + '</span></a>' +
        '<div class="news-card-body"><div class="news-card-meta"><span>' + RiseEscape(art.date || '') + '</span><span>· ' + RiseEscape(art.readTime || '5 min read') + '</span></div>' +
        '<a class="news-card-title" href="' + RiseEscape(RiseArticleUrl(art)) + '">' + RiseEscape(art.headline) + '</a>' +
        '<p class="news-card-dek">' + RiseEscape(art.dek) + '</p>' +
        '<div class="news-card-foot"><span class="news-card-author">By ' + RiseEscape(art.author) + '</span>' +
        '<a class="news-card-link" href="' + RiseEscape(RiseArticleUrl(art)) + '">Read article →</a></div></div></article>';
    }).join('');
    if (seeMoreRow) seeMoreRow.hidden = newsArticles.length <= 3;
    if (seeMoreBtn) seeMoreBtn.textContent = expanded ? 'Show fewer articles' : 'See more articles (' + (newsArticles.length - 3) + ' more)';
  }

  if (seeMoreBtn) {
    seeMoreBtn.addEventListener('click', function () {
      expanded = !expanded;
      renderHomeNews();
    });
  }
  renderHomeNews();
  window.addEventListener('rise:cloud-synced', function () {
    if (typeof newsArticles !== 'undefined') window.RiseNewsroom.hydrateArticles(newsArticles);
    renderHomeNews();
  });
})();

/* Site-Wide Social Links Sync + Article Share Bar + Category Dropdown + Reader Follow Strip */
(function () {
  var nr = window.RiseNewsroom;
  var SOCIAL_DEFAULTS = {
    facebook: 'https://www.facebook.com/',
    linkedin: 'https://www.linkedin.com/',
    instagram: 'https://www.instagram.com/',
    youtube: 'https://www.youtube.com/',
    x: 'https://x.com/'
  };
  var links = SOCIAL_DEFAULTS;
  function effectiveSocialLinks() {
    var st = nr ? nr.load() : {};
    var configured = st.socialLinks || {};
    var hasAny = Object.keys(configured).some(function (k) { return Boolean(String(configured[k] || '').trim()); });
    var known = hasAny || Boolean(st.cloudLoaded && st.cloudLoaded.site_settings);
    return known ? configured : SOCIAL_DEFAULTS;
  }
  function socialItems() {
    return [
      ['Facebook', links.facebook, 'facebook'],
      ['LinkedIn', links.linkedin, 'linkedin'],
      ['Instagram', links.instagram, 'instagram'],
      ['YouTube', links.youtube, 'youtube'],
      ['X', links.x, 'x']
    ].filter(function (x) { return Boolean(String(x[1] || '').trim()); });
  }

  /* Footer + contact use exactly the same rule: configured links show,
     empty links hide (once settings are known). Re-run on cloud sync. */
  function renderSocialLinks() {
    links = effectiveSocialLinks();
    try {
      var sameAs = socialItems().map(function (x) { return String(x[1]).trim(); })
        .filter(function (u) { return /^https?:\/\/[^/]+\/.+/.test(u); });
      document.querySelectorAll('script[type="application/ld+json"]').forEach(function (el) {
        try {
          var data = JSON.parse(el.textContent);
          var graph = data['@graph'] || [data];
          graph.forEach(function (node) {
            if (node && node['@type'] === 'Organization') {
              if (sameAs.length) node.sameAs = sameAs; else delete node.sameAs;
            }
          });
          el.textContent = JSON.stringify(data);
        } catch (e) {}
      });
    } catch (e) {}
    [['facebook', links.facebook], ['linkedin', links.linkedin], ['instagram', links.instagram],
     ['youtube', links.youtube], ['x', links.x]].forEach(function (pair) {
      document.querySelectorAll('.site-footer a[href*="' + pair[0] + '.com"], .site-footer a[data-social-' + pair[0] + '], .clean-menu a[data-social-' + pair[0] + ']').forEach(function (a) {
        var val = String(pair[1] || '').trim();
        if (val) { a.href = RiseSafeUrl(val); a.hidden = false; a.style.display = ''; }
        else { a.hidden = true; a.style.display = 'none'; }
      });
    });
    var contactSoc = document.getElementById('contact-social-links');
    if (contactSoc) {
      contactSoc.innerHTML = socialItems().map(function (x) {
        return '<a href="' + RiseEscape(RiseSafeUrl(x[1])) + '" target="_blank" rel="noopener noreferrer">' + x[0] + '</a>';
      }).join('');
    }
  }
  renderSocialLinks();
  window.RiseRenderers.push(renderSocialLinks);

  /* Contact Page Form */
  var copyEmailBtn = document.getElementById('ct-copy-email');
  if (copyEmailBtn) {
    copyEmailBtn.addEventListener('click', function () {
      if (navigator.clipboard) navigator.clipboard.writeText('hello@therisebd.com');
      copyEmailBtn.textContent = 'Copied!';
      setTimeout(function () { copyEmailBtn.textContent = 'Copy Email'; }, 2000);
    });
  }
  var contactForm = document.getElementById('contact-page-form');
  if (contactForm) {
    contactForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      var ctStatus = document.getElementById('ct-status');
      ctStatus.textContent = 'Sending your message…';
      try {
        if (!nr || typeof nr.submitAd !== 'function') throw new Error('Please try again shortly.');
        var result = await nr.submitAd({ name: document.getElementById('ct-name').value.trim(), company: document.getElementById('ct-email').value.trim(), slot: 'General Contact Message', message: document.getElementById('ct-message').value.trim() });
        ctStatus.textContent = result.warning || 'Your message has been saved for the Newsroom team.';
        contactForm.reset();
      } catch (err) { ctStatus.textContent = 'Message was not saved. ' + err.message; }
    });
  }

  /* Same SVG paths as the footer social icons (see footer icon pass
     near the end of this file); duplicated here because that pass runs
     in its own scope. Icon-only links: the platform name lives in
     aria-label/title, never as visible text. */
  var FOLLOW_ICONS = {
    facebook: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M14 9h3V6h-3c-2.2 0-4 1.8-4 4v2H8v3h2v7h3v-7h3l1-3h-4v-2c0-.6.4-1 1-1z"/></svg>',
    linkedin: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6.5 8.5a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zM5 10h3v9H5v-9zm5 0h2.9v1.3h.1c.4-.8 1.4-1.6 3-1.6 3.2 0 3.8 2.1 3.8 4.8V19h-3v-4c0-1 0-2.2-1.4-2.2s-1.6 1-1.6 2.1V19h-3v-9z"/></svg>',
    instagram: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7.5 3h9A4.5 4.5 0 0 1 21 7.5v9a4.5 4.5 0 0 1-4.5 4.5h-9A4.5 4.5 0 0 1 3 16.5v-9A4.5 4.5 0 0 1 7.5 3zm0 2A2.5 2.5 0 0 0 5 7.5v9A2.5 2.5 0 0 0 7.5 19h9a2.5 2.5 0 0 0 2.5-2.5v-9A2.5 2.5 0 0 0 16.5 5h-9zM12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8zm0 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm5.2-3a1 1 0 1 1 0 2 1 1 0 0 1 0-2z"/></svg>',
    youtube: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M21.6 7.2a2.8 2.8 0 0 0-2-2C17.8 4.7 12 4.7 12 4.7s-5.8 0-7.6.5a2.8 2.8 0 0 0-2 2C2 9 2 12 2 12s0 3 .4 4.8a2.8 2.8 0 0 0 2 2c1.8.5 7.6.5 7.6.5s5.8 0 7.6-.5a2.8 2.8 0 0 0 2-2c.4-1.8.4-4.8.4-4.8s0-3-.4-4.8zM10 15.2V8.8L15.5 12 10 15.2z"/></svg>',
    x: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M18.2 4h2.9l-6.3 7.2L22 20h-5.8l-4.5-5.9L6.5 20H3.6l6.7-7.7L2 4h5.9l4.1 5.4L18.2 4zm-1 14.4h1.6L7.1 5.5H5.4l11.8 12.9z"/></svg>'
  };

  function buildFollowBox() {
    var items = socialItems();
    if (!items.length) {
      // No social links configured in settings yet: show the five logos
      // with platform home links instead of hiding the whole box, so
      // readers always see Follow The Rise. Configured links replace these.
      items = [['Facebook', SOCIAL_DEFAULTS.facebook, 'facebook'],
        ['LinkedIn', SOCIAL_DEFAULTS.linkedin, 'linkedin'],
        ['Instagram', SOCIAL_DEFAULTS.instagram, 'instagram'],
        ['YouTube', SOCIAL_DEFAULTS.youtube, 'youtube'],
        ['X', SOCIAL_DEFAULTS.x, 'x']];
    }
    var box = document.createElement('section');
    box.className = 'reader-follow-box';
    box.setAttribute('aria-label', 'Follow The Rise');
    var copy = document.createElement('div');
    copy.className = 'reader-follow-copy';
    var heading = document.createElement('strong');
    heading.textContent = 'Follow The Rise';
    var sub = document.createElement('p');
    sub.textContent = 'Stay updated with our latest stories, research & spotlights.';
    copy.append(heading, sub);
    var linksRow = document.createElement('div');
    linksRow.className = 'reader-follow-links';
    items.forEach(function (x) {
      var a = document.createElement('a');
      a.className = 'reader-follow-icon';
      a.href = RiseSafeUrl(x[1]);
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.setAttribute('aria-label', 'Follow The Rise on ' + x[0]);
      a.title = 'Follow The Rise on ' + x[0];
      a.innerHTML = FOLLOW_ICONS[x[2]] || '';
      linksRow.append(a);
    });
    box.append(copy, linksRow);
    return box;
  }

  /* ---- Reader comments (article.html + story.html spotlight) ----
     Public read: article_comments_public view (visible rows only, no
     email column) through RiseSupabase.restFetch, which sends the
     publishable/anon key from supabase-bridge.js. Submit: POST
     /api/submit kind 'comment' via RiseNewsroom.submitComment
     (public-forms.js) is the ONLY insert path -- no direct anon insert
     fallback (that bypassed rate limits/moderation). Any failure is
     reported honestly and nothing is shown as posted.
     The article/story root is rebuilt on every cloud sync, so list,
     draft and notice are cached here per target and re-rendered into
     the fresh DOM instead of refetching or losing typed text. */
  var riseCommentCache = {};

  function commentTarget(rootEl, targetType) {
    /* Resolve ONLY from the URL: ?id=, ?slug=, or the pretty path
       /article/<slug> | /story/<slug>. Match against the item's id and
       its canonical slug (stored slug preferred, unique-suffix rule).
       NEVER fall back to the newest/first item -- that attached pretty-
       URL comments to the wrong article. Unresolved returns null and
       the caller shows an unavailable note with no posting form. */
    var params = new URLSearchParams(window.location.search);
    var requestedId = params.get('id');
    var kind = targetType === 'article' ? 'article' : 'story';
    var requestedSlug = (params.get('slug') || RisePathSlug(kind) || '').toLowerCase();
    var list = targetType === 'article'
      ? (typeof newsArticles !== 'undefined' ? newsArticles : [])
      : (typeof stories !== 'undefined' ? stories : []);
    var item = null;
    if (requestedId) {
      item = list.find(function (x) { return x && String(x.id) === String(requestedId); }) || null;
    } else if (requestedSlug) {
      item = list.find(function (x) {
        if (!x) return false;
        var slug = targetType === 'article' ? RiseArticleSlug(x) : RiseStorySlug(x);
        return slug === requestedSlug || String(x.id) === requestedSlug ||
          (x.slug && RiseSlugify(x.slug) === requestedSlug);
      }) || null;
    }
    if (!item) return null;
    var title = (targetType === 'article' ? item.headline : item.name) || document.title || '';
    return { type: targetType, id: String(item.id), title: String(title) };
  }

  function commentCacheFor(target) {
    var key = target.type + ':' + target.id;
    if (!riseCommentCache[key]) {
      riseCommentCache[key] = {
        key: key, target: target, status: 'idle', items: [],
        draft: { name: '', email: '', comment: '' },
        notice: '', noticeKind: '', submitting: false, loading: false, loadedAt: 0
      };
    }
    riseCommentCache[key].target = target;
    return riseCommentCache[key];
  }

  function formatCommentDate(value) {
    var d = new Date(value);
    if (isNaN(d.getTime())) return '';
    try {
      return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(d);
    } catch (_) { return d.toDateString(); }
  }

  function renderCommentList(entry, section) {
    var countEl = section.querySelector('.rise-comments-count');
    var listEl = section.querySelector('.rise-comments-list');
    if (countEl) {
      countEl.textContent = entry.status === 'ready' ? '(' + entry.items.length + ')' : '';
    }
    if (!listEl) return;
    listEl.replaceChildren();
    function stateNote(text) {
      var p = document.createElement('p');
      p.className = 'rise-comments-state';
      p.textContent = text;
      listEl.append(p);
    }
    if (entry.status === 'idle' || entry.status === 'loading') {
      stateNote('Loading comments…');
      return;
    }
    if (entry.status === 'error') {
      stateNote('Comments are being set up. Please check back soon.');
      return;
    }
    if (!entry.items.length) {
      stateNote('No comments yet. Be the first to share your thoughts.');
      return;
    }
    entry.items.forEach(function (item) {
      var article = document.createElement('article');
      article.className = 'rise-comment';
      var head = document.createElement('div');
      head.className = 'rise-comment-head';
      var name = document.createElement('strong');
      name.className = 'rise-comment-name';
      name.textContent = item.name; // textContent only: never render email, never inject HTML
      head.append(name);
      var dateText = formatCommentDate(item.created_at);
      if (dateText) {
        var time = document.createElement('time');
        time.className = 'rise-comment-date';
        time.textContent = dateText;
        if (item.created_at) time.dateTime = String(item.created_at);
        head.append(time);
      }
      var body = document.createElement('p');
      body.className = 'rise-comment-body';
      body.textContent = item.comment;
      article.append(head, body);
      listEl.append(article);
    });
  }

  function refreshCommentSection(entry) {
    document.querySelectorAll('.rise-comments').forEach(function (section) {
      if (section.dataset.commentKey !== entry.key) return;
      renderCommentList(entry, section);
      var status = section.querySelector('.rise-comments-status');
      if (status) {
        status.textContent = entry.notice || '';
        status.className = 'rise-comments-status' + (entry.noticeKind ? ' is-' + entry.noticeKind : '');
      }
      var btn = section.querySelector('.rise-comments-submit');
      if (btn) {
        btn.disabled = entry.submitting;
        btn.textContent = entry.submitting ? 'Posting…' : 'Post Comment';
      }
    });
  }

  function loadComments(entry) {
    var now = Date.now();
    if (entry.loading || entry.submitting) return;
    if (entry.status === 'ready' && now - entry.loadedAt < 60000) return;
    if (entry.status === 'error' && now - entry.loadedAt < 30000) return;
    var sb = window.RiseSupabase;
    if (!sb || typeof sb.restFetch !== 'function') {
      entry.status = entry.items.length ? 'ready' : 'error';
      entry.loadedAt = now;
      refreshCommentSection(entry);
      return;
    }
    entry.loading = true;
    if (entry.status === 'idle') entry.status = 'loading';
    var path = 'article_comments_public?select=id,target_type,target_id,name,comment,created_at' +
      '&target_type=eq.' + encodeURIComponent(entry.target.type) +
      '&target_id=eq.' + encodeURIComponent(entry.target.id) +
      '&order=created_at.asc';
    sb.restFetch(path).then(function (rows) {
      if (!Array.isArray(rows)) throw new Error('Unexpected comments response.');
      entry.items = rows.filter(function (r) {
        return r && String(r.comment || '').trim();
      }).map(function (r) {
        return {
          name: String(r.name || '').trim() || 'Reader',
          comment: String(r.comment || ''),
          created_at: r.created_at || ''
        };
      });
      entry.status = 'ready';
    }).catch(function () {
      // View missing / offline: degrade honestly, keep any comment the
      // reader just posted locally instead of wiping it.
      entry.status = entry.items.length ? 'ready' : 'error';
    }).then(function () {
      entry.loading = false;
      entry.loadedAt = Date.now();
      refreshCommentSection(entry);
    });
  }

  async function postComment(payload) {
    var newsroom = window.RiseNewsroom;
    if (!newsroom || typeof newsroom.submitComment !== 'function') {
      throw new Error('Comments are being set up. Please try again later.');
    }
    return newsroom.submitComment(payload);
  }

  function buildCommentsSection(target) {
    var entry = commentCacheFor(target);
    var section = document.createElement('section');
    section.className = 'rise-comments';
    section.dataset.commentKey = entry.key;
    section.setAttribute('aria-labelledby', 'rise-comments-title');

    var heading = document.createElement('h2');
    heading.id = 'rise-comments-title';
    heading.className = 'rise-comments-title';
    heading.append(document.createTextNode('Comments '));
    var count = document.createElement('span');
    count.className = 'rise-comments-count';
    heading.append(count);
    section.append(heading);

    var list = document.createElement('div');
    list.className = 'rise-comments-list';
    section.append(list);

    var form = document.createElement('form');
    form.className = 'rise-comments-form';
    form.noValidate = true;

    function field(labelText, input) {
      var wrap = document.createElement('div');
      wrap.className = 'rise-comments-field';
      var label = document.createElement('label');
      label.htmlFor = input.id;
      label.textContent = labelText;
      wrap.append(label, input);
      return wrap;
    }
    var nameInput = document.createElement('input');
    nameInput.id = 'rise-comment-name';
    nameInput.name = 'name';
    nameInput.type = 'text';
    nameInput.autocomplete = 'name';
    nameInput.maxLength = 80;
    nameInput.required = true;
    nameInput.placeholder = 'Your name';
    nameInput.value = entry.draft.name;

    var emailInput = document.createElement('input');
    emailInput.id = 'rise-comment-email';
    emailInput.name = 'email';
    emailInput.type = 'email';
    emailInput.autocomplete = 'email';
    emailInput.required = true;
    emailInput.placeholder = 'you@example.com';
    emailInput.value = entry.draft.email;

    var fields = document.createElement('div');
    fields.className = 'rise-comments-fields';
    fields.append(field('Name', nameInput), field('Email', emailInput));
    form.append(fields);

    var commentInput = document.createElement('textarea');
    commentInput.id = 'rise-comment-text';
    commentInput.name = 'comment';
    commentInput.rows = 4;
    commentInput.maxLength = 2000;
    commentInput.required = true;
    commentInput.placeholder = 'Share your thoughts…';
    commentInput.value = entry.draft.comment;
    form.append(field('Comment', commentInput));

    // Honeypot: hidden from people, tempting to bots. A filled value
    // is rejected politely below; it is never sent to the server.
    var honeypotWrap = document.createElement('div');
    honeypotWrap.className = 'rise-comments-honeypot';
    honeypotWrap.setAttribute('aria-hidden', 'true');
    var honeypotLabel = document.createElement('label');
    honeypotLabel.htmlFor = 'rise-comment-website';
    honeypotLabel.textContent = 'Website';
    var honeypot = document.createElement('input');
    honeypot.id = 'rise-comment-website';
    honeypot.name = 'website';
    honeypot.type = 'text';
    honeypot.tabIndex = -1;
    honeypot.autocomplete = 'off';
    honeypotWrap.append(honeypotLabel, honeypot);
    form.append(honeypotWrap);

    var privacy = document.createElement('p');
    privacy.className = 'rise-comments-privacy';
    privacy.textContent = 'Your email will not be shown publicly.';
    form.append(privacy);

    var actions = document.createElement('div');
    actions.className = 'rise-comments-actions';
    var submitBtn = document.createElement('button');
    submitBtn.type = 'submit';
    submitBtn.className = 'rise-comments-submit';
    submitBtn.textContent = entry.submitting ? 'Posting…' : 'Post Comment';
    submitBtn.disabled = entry.submitting;
    var status = document.createElement('p');
    status.className = 'rise-comments-status' + (entry.noticeKind ? ' is-' + entry.noticeKind : '');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.textContent = entry.notice || '';
    actions.append(submitBtn, status);
    form.append(actions);
    section.append(form);

    [['name', nameInput], ['email', emailInput], ['comment', commentInput]].forEach(function (pair) {
      pair[1].addEventListener('input', function () { entry.draft[pair[0]] = pair[1].value; });
    });

    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      if (entry.submitting) return;
      var name = nameInput.value.trim();
      var email = emailInput.value.trim();
      var comment = commentInput.value.trim();
      function fail(message) {
        entry.notice = message;
        entry.noticeKind = 'error';
        refreshCommentSection(entry);
      }
      if (honeypot.value.trim()) { fail('Sorry, that comment could not be posted. Please try again.'); return; }
      if (name.length < 2 || name.length > 80) { fail('Please enter your name (2–80 characters).'); nameInput.focus(); return; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { fail('Please enter a valid email address.'); emailInput.focus(); return; }
      if (comment.length < 2 || comment.length > 2000) { fail('Please write a comment (2–2000 characters).'); commentInput.focus(); return; }

      entry.submitting = true;
      entry.notice = 'Posting your comment…';
      entry.noticeKind = '';
      refreshCommentSection(entry);
      try {
        await postComment({
          targetType: target.type,
          targetId: target.id,
          targetTitle: target.title,
          name: name,
          email: email,
          comment: comment,
          website: honeypot.value
        });
      } catch (err) {
        entry.submitting = false;
        var msg = String((err && err.message) || '').trim().slice(0, 200);
        fail('Your comment was not posted.' + (msg ? ' ' + msg : ' Please try again in a moment.'));
        return;
      }
      // Only after the server confirms: show it, clear the form, thank.
      entry.submitting = false;
      entry.items.push({ name: name, comment: comment, created_at: new Date().toISOString() });
      entry.status = 'ready';
      entry.loadedAt = Date.now();
      entry.draft = { name: '', email: '', comment: '' };
      entry.notice = 'Thank you — your comment has been posted.';
      entry.noticeKind = 'success';
      document.querySelectorAll('.rise-comments').forEach(function (live) {
        if (live.dataset.commentKey !== entry.key) return;
        live.querySelectorAll('#rise-comment-name, #rise-comment-email, #rise-comment-text')
          .forEach(function (input) { input.value = ''; });
      });
      refreshCommentSection(entry);
    });

    renderCommentList(entry, section);
    loadComments(entry);
    return section;
  }

  function copyTextSafely(text) {
    var copied = false;
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      copied = document.execCommand('copy');
      ta.remove();
    } catch (_) {}
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).catch(function () {});
        copied = true;
      }
    } catch (_) {}
    return copied;
  }

  function attachShareWidgets(rootEl, labelNoun, includeCatDropdown, targetType) {
    if (!rootEl) return;
    if (!rootEl.querySelector('.story-page-body')) {
      /* Article/story did not resolve: remove the static placeholder
         form and show unavailable -- never a postable form. */
      document.querySelectorAll('.rise-comments-static,.reader-follow-static').forEach(function (el) { el.remove(); });
      if (!rootEl.querySelector('.rise-comments-unavailable')) {
        var unavailable = document.createElement('section');
        unavailable.className = 'rise-comments rise-comments-unavailable';
        unavailable.setAttribute('aria-label', 'Comments');
        var uHead = document.createElement('h2');
        uHead.className = 'rise-comments-title';
        uHead.textContent = 'Comments';
        var uNote = document.createElement('p');
        uNote.className = 'rise-comments-state';
        uNote.textContent = 'Comments are unavailable for this page right now.';
        unavailable.append(uHead, uNote);
        rootEl.append(unavailable);
      }
      return;
    }
    var canonEl = document.head.querySelector('link[rel="canonical"]');
    var pageUrl = (canonEl && /\/(article|story)\//.test(canonEl.href)) ? canonEl.href : window.location.href;
    var h1El = rootEl.querySelector('h1');
    var pageTitle = (h1El && h1El.textContent.trim()) || document.title || 'The Rise';

    var shareBar = document.createElement('section');
    shareBar.className = 'art-share-bar';
    shareBar.innerHTML =
      '<div><strong>Share this ' + labelNoun + '</strong><p style="font-size:12px;color:var(--muted)">Send via social media or copy the link</p></div>' +
      '<div class="art-share-btns">' +
      '<a class="art-share-btn" href="mailto:?subject=' + encodeURIComponent(pageTitle) + '&body=' + encodeURIComponent(pageTitle + '\n' + pageUrl) + '">✉ Email</a>' +
      '<a class="art-share-btn" href="https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(pageUrl) + '" target="_blank" rel="noopener noreferrer">Facebook</a>' +
      '<a class="art-share-btn" href="https://www.linkedin.com/sharing/share-offsite/?url=' + encodeURIComponent(pageUrl) + '" target="_blank" rel="noopener noreferrer">LinkedIn</a>' +
      '<a class="art-share-btn" href="https://wa.me/?text=' + encodeURIComponent(pageTitle + ' ' + pageUrl) + '" target="_blank" rel="noopener noreferrer">WhatsApp</a>' +
      '<a class="art-share-btn" href="https://twitter.com/intent/tweet?text=' + encodeURIComponent(pageTitle) + '&url=' + encodeURIComponent(pageUrl) + '" target="_blank" rel="noopener noreferrer">X</a>' +
      '<button type="button" class="art-share-btn" data-copy-ig="1">Instagram (Copy)</button>' +
      '<button type="button" class="art-share-btn" id="art-copy-link-btn" data-copy-link="1">🔗 Copy Link</button>' +
      '</div>';

    /* Comments sit at the bottom of the rendered article/story layout
       (after the Dispatch Info / At a Glance sidebar in that layout)
       and directly before the Share bar. */
    var target = commentTarget(rootEl, targetType);
    document.querySelectorAll('.rise-comments-static,.reader-follow-static').forEach(function (el) { el.remove(); });
    if (target) {
      rootEl.append(buildCommentsSection(target));
    } else {
      var unavailable = document.createElement('section');
      unavailable.className = 'rise-comments rise-comments-unavailable';
      unavailable.setAttribute('aria-label', 'Comments');
      var uHead = document.createElement('h2');
      uHead.className = 'rise-comments-title';
      uHead.textContent = 'Comments';
      var uNote = document.createElement('p');
      uNote.className = 'rise-comments-state';
      uNote.textContent = 'Comments are unavailable for this page right now. Please open the article or story link again and try later.';
      unavailable.append(uHead, uNote);
      rootEl.append(unavailable);
    }
    rootEl.append(shareBar);

    if (includeCatDropdown) {
      var catJump = document.createElement('div');
      catJump.className = 'art-cat-jump';
      var cats = RiseDashboardCategories();
      catJump.innerHTML = '<label for="art-cat-select" style="font-size:13px;font-weight:700">Browse Category:</label>' +
        '<select id="art-cat-select"><option value="">Select any category…</option>' +
        cats.map(function (c) { return '<option value="' + RiseEscape(c) + '">' + RiseEscape(c) + '</option>'; }).join('') +
        '</select>';
      rootEl.append(catJump);
      var catSel = document.getElementById('art-cat-select');
      if (catSel) {
        catSel.addEventListener('change', function () {
          if (catSel.value) window.location.href = RisePageUrl('articles.html?category=' + encodeURIComponent(catSel.value));
        });
      }
    }

    var followBox = buildFollowBox();
    if (followBox) rootEl.append(followBox);

    /* Compact inline share icons right inside the top byline bar */
    var bylineBar = rootEl.querySelector('.story-byline-bar');
    if (bylineBar && !bylineBar.querySelector('.art-top-share')) {
      var topShare = document.createElement('div');
      topShare.className = 'art-top-share';
      topShare.innerHTML =
        '<a href="https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(pageUrl) + '" target="_blank" rel="noopener noreferrer" title="Share on Facebook" aria-label="Share on Facebook">f</a>' +
        '<a href="https://twitter.com/intent/tweet?text=' + encodeURIComponent(pageTitle) + '&url=' + encodeURIComponent(pageUrl) + '" target="_blank" rel="noopener noreferrer" title="Share on X" aria-label="Share on X">𝕏</a>' +
        '<a href="https://www.linkedin.com/sharing/share-offsite/?url=' + encodeURIComponent(pageUrl) + '" target="_blank" rel="noopener noreferrer" title="Share on LinkedIn" aria-label="Share on LinkedIn">in</a>' +
        '<a href="https://wa.me/?text=' + encodeURIComponent(pageTitle + ' ' + pageUrl) + '" target="_blank" rel="noopener noreferrer" title="Share on WhatsApp" aria-label="Share on WhatsApp">💬</a>' +
        '<button type="button" id="art-top-copy-btn" data-copy-top="1" title="Copy link" aria-label="Copy link">🔗</button>';
      bylineBar.appendChild(topShare);
    }

    var copyBtn = rootEl.querySelector('[data-copy-link]');
    if (copyBtn) {
      copyBtn.addEventListener('click', function () {
        copyTextSafely(pageUrl);
        copyBtn.classList.add('is-copied');
        copyBtn.textContent = '✓ Link Copied!';
        setTimeout(function () {
          copyBtn.classList.remove('is-copied');
          copyBtn.textContent = '🔗 Copy Link';
        }, 2200);
      });
    }

    var igBtn = rootEl.querySelector('[data-copy-ig]');
    if (igBtn) {
      igBtn.addEventListener('click', function () {
        copyTextSafely(pageUrl);
        igBtn.classList.add('is-copied');
        igBtn.textContent = '✓ Copied for Instagram!';
        setTimeout(function () {
          igBtn.classList.remove('is-copied');
          igBtn.textContent = 'Instagram (Copy)';
        }, 2400);
      });
    }

    var topCopyBtn = rootEl.querySelector('[data-copy-top]');
    if (topCopyBtn) {
      topCopyBtn.addEventListener('click', function () {
        copyTextSafely(pageUrl);
        topCopyBtn.classList.add('is-copied');
        topCopyBtn.textContent = '✓';
        setTimeout(function () {
          topCopyBtn.classList.remove('is-copied');
          topCopyBtn.textContent = '🔗';
        }, 2000);
      });
    }
  }

  function renderReaderExtras() {
    links = effectiveSocialLinks();
    document.querySelectorAll('.art-share-bar,.art-cat-jump,.reader-follow-box:not(.reader-follow-static),.art-top-share,.rise-comments:not(.rise-comments-static)').forEach(function (el) { el.remove(); });
    attachShareWidgets(document.getElementById('article-page-root'), 'article', true, 'article');
    attachShareWidgets(document.getElementById('story-article-root'), 'spotlight', false, 'spotlight');
  }
  renderReaderExtras();
  window.RiseRenderers.push(renderReaderExtras);
})();

/* Dynamic FAQ <-> Right Skyscraper Ad Height Sync (scales entire ad proportionally so nothing ever clips) */
(function () {
  var faqSection = document.getElementById('faq');
  if (!faqSection) return;
  var faqList = faqSection.querySelector('.faq-list');
  var adBox = faqSection.querySelector('.ad-skyscraper');
  if (!faqList || !adBox) return;

  function syncFaqAdHeight() {
    var inner = adBox.querySelector('.ad-camp-row');
    if (window.innerWidth <= 960) {
      adBox.style.removeProperty('height');
      adBox.style.removeProperty('max-height');
      adBox.classList.remove('is-compact', 'is-ultra-compact');
      if (inner) inner.style.removeProperty('transform');
      return;
    }
    var h = Math.round(faqList.getBoundingClientRect().height);
    if (h <= 0) return;

    adBox.style.height = h + 'px';
    adBox.style.maxHeight = h + 'px';
    adBox.classList.toggle('is-ultra-compact', h < 190);
    adBox.classList.toggle('is-compact', h >= 190 && h < 340);

    if (inner) {
      inner.style.transform = '';
      inner.style.transformOrigin = 'center center';
      var cs = window.getComputedStyle(adBox);
      var padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      var availH = Math.max(40, h - padY - 4);
      var naturalH = inner.scrollHeight;
      if (naturalH > availH) {
        var scale = Math.max(0.45, Math.min(1, availH / naturalH));
        inner.style.transform = 'scale(' + scale.toFixed(3) + ')';
      }
      var mediaImg = inner.querySelector('img');
      if (mediaImg && !mediaImg.dataset.faqBound) {
        mediaImg.dataset.faqBound = '1';
        mediaImg.addEventListener('load', syncFaqAdHeight, { once: true });
      }
    }
  }

  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(syncFaqAdHeight).observe(faqList);
  }
  faqList.addEventListener('toggle', function () {
    requestAnimationFrame(syncFaqAdHeight);
  }, true);
  window.addEventListener('resize', syncFaqAdHeight);
  window.__riseSyncFaqAd = syncFaqAdHeight;
  if (window.RiseRenderers) window.RiseRenderers.push(syncFaqAdHeight);
  syncFaqAdHeight();
})();

/* Homepage 4-Card Select Grids (The Rise Select + Featured Spotlights + Latest Published Articles) */
(function (render) { window.RiseRenderers.push(render); render(); })(function () {
  function renderSelectGrid(containerId, items) {
    var grid = document.getElementById(containerId);
    if (!grid) return;
    grid.innerHTML = items.slice(0, 4).map(function (item, i) {
      var visual = item.img
        ? '<img src="' + RiseEscape(RiseSafeMediaUrl(item.img)) + '" alt="' + RiseEscape(item.title || '') + '" loading="lazy" data-rise-mono="' + RiseEscape(RiseSafeMonogram(item.monogram, item.title)) + '" data-rise-color="' + RiseEscape(RiseSafeColor(item.color)) + '">'
        : '<div class="rise-select-mono" style="background:' + RiseSafeColor(item.color) + '">' + RiseEscape(RiseSafeMonogram(item.monogram, item.title)) + '</div>';
      return '<a class="rise-select-card" href="' + RiseEscape(item.href) + '">' +
        '<span class="rise-select-num">0' + (i + 1) + '</span>' +
        visual +
        '<div class="rise-select-copy"><span class="rise-select-cat">' + RiseEscape(item.cat || '') + '</span>' +
        '<h3>' + RiseEscape(item.title || '') + '</h3></div></a>';
    }).join('');
  }

  function mapStory(st) {
    return {
      cat: st.category || 'Spotlight',
      title: st.headline || (st.name + ' — ' + st.achievement),
      img: st.localImage || st.image || '',
      monogram: st.monogram || '',
      color: st.color || '#111827',
      href: RiseStoryUrl(st)
    };
  }

  function mapArticle(art) {
    return {
      cat: art.topic || 'Newsroom',
      title: art.headline,
      img: art.image || '',
      monogram: 'TR',
      color: '#0f2040',
      href: RiseArticleUrl(art)
    };
  }

  /* 0. Hero Newspaper Front Page (latest published articles & spotlights) */
  var npBody = document.getElementById('hero-newspaper-body');
  if (npBody) {
    var npItems = [];
    if (typeof newsArticles !== 'undefined') {
      newsArticles.filter(function (a) { return a && a.badgeClass !== 'editorial'; }).slice(0, 3).forEach(function (a) {
        npItems.push({
          kicker: (a.topic || 'Newsroom') + ' · Article',
          headline: a.headline || 'Latest Report',
          summary: RisePlainText(a.dek || (Array.isArray(a.body) && a.body[0]), 240),
          byline: (a.author || 'The Rise Desk') + (a.date ? ' · ' + a.date : ''),
          img: a.image || '',
          monogram: 'TR',
          color: '#0f2040',
          href: RiseArticleUrl(a)
        });
      });
    }
    if (typeof stories !== 'undefined') {
      stories.slice(0, 3).forEach(function (s) {
        npItems.push({
          kicker: (s.category || 'Spotlight') + ' · Spotlight',
          headline: s.headline || (s.name + ' — ' + s.achievement),
          summary: RisePlainText(s.summary || s.achievement || (Array.isArray(s.body) && s.body[0]), 240),
          byline: (s.name || 'Spotlight') + (s.featuredDate ? ' · ' + s.featuredDate : ''),
          img: s.localImage || s.image || '',
          monogram: s.monogram || 'TR',
          color: s.color || '#111827',
          href: RiseStoryUrl(s)
        });
      });
    }

    if (!npItems.length) {
      npBody.innerHTML = '<p class="np-loading">New stories coming soon to The Rise.</p>';
    } else {
      var lead = npItems[0];
      var subItems = npItems.slice(1, 3);
      var leadMedia = lead.img
        ? '<img src="' + RiseEscape(RiseSafeMediaUrl(lead.img)) + '" alt="' + RiseEscape(lead.headline) + '" onerror="this.style.display=\'none\'">'
        : '<div class="np-lead-mono" style="background:' + RiseSafeColor(lead.color) + '">' + RiseEscape(RiseSafeMonogram(lead.monogram, lead.headline)) + '</div>';
      var colsHtml = subItems.length
        ? '<div class="np-cols">' + subItems.map(function (it) {
            return '<a class="np-col-item" href="' + RiseEscape(it.href) + '">' +
              '<span class="np-kicker">' + RiseEscape(it.kicker) + '</span>' +
              '<h4>' + RiseEscape(it.headline) + '</h4>' +
              '<p class="np-col-meta">' + RiseEscape(it.byline) + '</p>' +
            '</a>';
          }).join('') + '</div>'
        : '';

      npBody.innerHTML =
        '<a class="np-lead" href="' + RiseEscape(lead.href) + '">' +
          '<span class="np-kicker">' + RiseEscape(lead.kicker) + '</span>' +
          '<h3 class="np-lead-head">' + RiseEscape(lead.headline) + '</h3>' +
          '<div class="np-lead-grid">' +
            '<div class="np-lead-media">' + leadMedia + '</div>' +
            '<div class="np-lead-copy">' +
              '<p>' + RiseEscape(lead.summary) + '</p>' +
              '<div class="np-byline">' + RiseEscape(lead.byline) + '</div>' +
              '<span class="np-read-more">Read Full Story →</span>' +
            '</div>' +
          '</div>' +
        '</a>' +
        colsHtml;
    }
  }

  /* 1. The Rise Select (Strictly Admin-selected 1–4 items; hidden when 0 selected — never auto-fills) */
  var nr = window.RiseNewsroom;
  var selected = nr && Array.isArray(nr.load().riseSelectIds) ? nr.load().riseSelectIds : [];
  var riseSelectItems = [];
  var usedKeys = {};

  selected.forEach(function (sel) {
    if (riseSelectItems.length >= 4 || !sel || !sel.id) return;
    if (sel.type === 'article' && typeof newsArticles !== 'undefined') {
      var a = newsArticles.find(function (x) { return x.id === sel.id; });
      if (a && !usedKeys['article:' + a.id]) { riseSelectItems.push(mapArticle(a)); usedKeys['article:' + a.id] = true; }
    } else if (sel.type === 'story' && typeof stories !== 'undefined') {
      var s = stories.find(function (x) { return x.id === sel.id; });
      if (s && !usedKeys['story:' + s.id]) { riseSelectItems.push(mapStory(s)); usedKeys['story:' + s.id] = true; }
    }
  });

  var rsSec = document.getElementById('rise-select');
  if (rsSec) rsSec.hidden = riseSelectItems.length === 0;
  renderSelectGrid('home-rise-select-grid', riseSelectItems);

  /* 2. Spotlights Showcase: Hanging ID/Polaroid Cards on a Catenary Wire with Drag-to-Scroll */
  var spRoot = document.getElementById('home-select-spotlights');
  if (spRoot) {
    var spState = nr ? nr.load() : {};
    /* One source of truth: `stories` is already hydrated and, when the
       cloud list is empty, seed-filled by ensureSeedSpotlights() minus
       deleted ids. Using publishedStories here instead is what made the
       homepage show 0 while other counts/cards disagreed. */
    var activeSpList = (typeof stories !== 'undefined' ? stories : []).filter(function (st) {
      return st && (spState.deletedStoryIds || []).indexOf(st.id) === -1;
    });
    var spCountEl = document.getElementById('sp-hanging-count');
    if (spCountEl) {
      var nStr = String(activeSpList.length).padStart(2, '0');
      spCountEl.textContent = '● ' + nStr + ' PEOPLE, ONE MISSION';
    }
    if (!activeSpList.length) {
      spRoot.innerHTML = '<div class="sp-empty-box"><p>Our next spotlight is on its way. Know someone whose work deserves to be seen?</p><a class="sp-start-btn" href="nominate.html">Nominate an achiever →</a></div>';
    } else {
      var spTints = ['#F3E8FF', '#EDE9FE', '#FEF3C7', '#E0F2FE', '#FCE7F3', '#DCFCE7'];
      var spTilts = ['-2.6deg', '2.1deg', '-1.5deg', '2.4deg', '-2.2deg', '1.8deg'];
      var spDrops = ['0px', '28px', '-8px', '18px', '6px', '24px'];
      /* Same single deterministic featured pick as the featured card. */
      var featuredPick = riseFeaturedStory(activeSpList, spState);
      var orderedStories = activeSpList.slice().sort(function (a, b) {
        return (b === featuredPick ? 1 : 0) - (a === featuredPick ? 1 : 0);
      });
      var cardsHtml = orderedStories.map(function (st, idx) {
        var name = st.name || st.headline || 'Spotlight';
        var demoMatch = (typeof defaultSpotlightDemos !== 'undefined')
          ? defaultSpotlightDemos.find(function (d) { return d.id === st.id; })
          : null;
        var photo = RiseSafeMediaUrl(st.localImage || st.image || st.cutoutImage || (demoMatch && (demoMatch.localImage || demoMatch.cutoutImage)) || '');
        var num = '#' + String(idx + 1).padStart(2, '0');
        var tint = spTints[idx % spTints.length];
        var tilt = spTilts[idx % spTilts.length];
        var drop = spDrops[idx % spDrops.length];
        var catText = (st.category || 'Spotlight').toUpperCase() + ' · SPOTLIGHT';
        var photoHtml = '<span class="sp-hang-mono">' + RiseEscape(st.monogram || name.slice(0, 2).toUpperCase()) + '</span>' +
          (photo ? '<img src="' + RiseEscape(photo) + '" alt="' + RiseEscape(name) + '" decoding="async" draggable="false" onerror="this.remove()">' : '');

        return '<div class="sp-hang-slot" style="--sp-tilt:' + tilt + ';--sp-drop:' + drop + '">' +
          '<span class="sp-hang-pin" aria-hidden="true"></span>' +
          '<span class="sp-hang-cord" aria-hidden="true"></span>' +
          '<a class="sp-hang-card" data-sp-id="' + RiseEscape(st.id) + '" href="' + RiseStoryUrl(st) + '" draggable="false" aria-label="View spotlight for ' + RiseEscape(name) + '">' +
            '<span class="sp-hang-clip" aria-hidden="true"></span>' +
            '<div class="sp-hang-card-top"><span>' + RiseEscape(catText) + '</span><span>' + num + '</span></div>' +
            '<div class="sp-hang-photo-box" style="background:' + tint + '">' + photoHtml + '</div>' +
            '<div class="sp-hang-card-body">' +
              '<h3 class="sp-hang-name">' + RiseEscape(name) + '</h3>' +
              '<p class="sp-hang-role">' + RiseEscape(st.achievement || st.category || 'Achiever') + '</p>' +
              '<div class="sp-hang-card-foot">' +
                '<span class="sp-hang-view">VIEW PROFILE</span>' +
                '<span class="sp-hang-arrow" aria-hidden="true">↗</span>' +
              '</div>' +
            '</div>' +
          '</a>' +
        '</div>';
      }).join('');

      var stageWidth = Math.max(1120, orderedStories.length * 290);
      spRoot.innerHTML =
        '<div class="sp-hang-viewport" id="sp-hang-viewport" role="region" aria-label="Featured people">' +
          '<div class="sp-hang-stage" style="min-width:' + stageWidth + 'px">' +
            '<svg class="sp-wire-svg" viewBox="0 0 1200 74" preserveAspectRatio="none" aria-hidden="true">' +
              '<path d="M 0 18 Q 600 66 1200 14" fill="none" stroke="#B6BAC4" stroke-width="2.2" stroke-linecap="round"/>' +
            '</svg>' +
            '<div class="sp-hang-track" id="sp-hang-track">' + cardsHtml + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="sp-hang-footer-bar">' +
          '<span class="sp-hang-foot-left">THE PEOPLE MAKE THE WORK.</span>' +
          '<div class="sp-hang-nav-wrap">' +
            '<span class="sp-hang-foot-hint">DRAG RIGHT TO LEFT · CLICK TO VIEW PROFILE</span>' +
            '<button type="button" class="sp-hang-nav-btn" id="sp-hang-prev" aria-label="Previous spotlights">← Prev</button>' +
            '<button type="button" class="sp-hang-nav-btn" id="sp-hang-next" aria-label="Next spotlights">Next →</button>' +
          '</div>' +
        '</div>';

      var vp = document.getElementById('sp-hang-viewport');
      var prevBtn = document.getElementById('sp-hang-prev');
      var nextBtn = document.getElementById('sp-hang-next');
      if (vp) {
        var isDown = false, startX = 0, scrollStart = 0, didDrag = false;
        vp.addEventListener('mousedown', function (e) {
          if (e.button !== 0) return;
          isDown = true;
          didDrag = false;
          startX = e.pageX;
          scrollStart = vp.scrollLeft;
          vp.classList.add('is-dragging');
        });
        window.addEventListener('mousemove', function (e) {
          if (!isDown) return;
          var dx = e.pageX - startX;
          if (Math.abs(dx) > 5) didDrag = true;
          vp.scrollLeft = scrollStart - dx * 1.25;
        });
        window.addEventListener('mouseup', function () {
          if (!isDown) return;
          isDown = false;
          vp.classList.remove('is-dragging');
        });
        vp.addEventListener('click', function (e) {
          if (didDrag) {
            e.preventDefault();
            e.stopPropagation();
            didDrag = false;
          }
        }, true);
        if (prevBtn) prevBtn.addEventListener('click', function () { vp.scrollBy({ left: -300, behavior: 'smooth' }); });
        if (nextBtn) nextBtn.addEventListener('click', function () { vp.scrollBy({ left: 300, behavior: 'smooth' }); });
      }
    }
  }

  /* 3. Editorial Section (Bongo Wiki-matched Lead Highlight Card + 4 Stacked Rows, below Spotlights) */
  var edRoot = document.getElementById('home-editorial-body');
  if (edRoot && typeof newsArticles !== 'undefined') {
    var edItems = newsArticles.filter(function (a) { return a && a.badgeClass === 'editorial'; });
    if (!edItems.length) {
      edRoot.innerHTML =
        '<div class="ed-empty-box">' +
          '<p>Our first editorial is being prepared. Meanwhile, explore the latest verified dispatches from the Newsroom.</p>' +
          '<a class="ed-empty-btn" href="articles.html">Read Latest Articles <span aria-hidden="true">→</span></a>' +
        '</div>';
    } else {
      var edLead = edItems[0];
      var edLeadHref = RiseArticleUrl(edLead);
      var edLeadTopic = edLead.topic || 'Analysis & Insights';
      var edLeadDek = RisePlainText(edLead.dek || (Array.isArray(edLead.body) ? edLead.body[0] : ''), 260);
      var edLeadAuthor = edLead.author || 'The Rise Editorial Desk';
      var edLeadRead = edLead.readTime || '5 min read';

      var edSide = edItems.slice(1, 5);
      var sideHtml = edSide.length
        ? '<div class="ed-list">' + edSide.map(function (it) {
            var itHref = RiseArticleUrl(it);
            var itTopic = it.topic || 'Opinion & Commentary';
            var itImg = it.image || '';
            var itAuthor = it.author || 'The Rise Editorial Desk';
            var itRead = it.readTime || '5 min read';
            var thumb = itImg
              ? '<img src="' + RiseEscape(RiseSafeMediaUrl(itImg)) + '" alt="' + RiseEscape(it.headline || '') + '" loading="lazy" decoding="async" onerror="this.style.display=\'none\'">'
              : '<span class="ed-row-mono">TR</span>';
            return '<a class="ed-row" href="' + itHref + '">' +
              '<span class="ed-row-thumb">' + thumb + '</span>' +
              '<div class="ed-row-copy">' +
                '<p class="ed-row-title"><span class="ed-row-kicker">' + RiseEscape(itTopic) + ' · </span><strong>' + RiseEscape(it.headline || '') + '</strong></p>' +
                '<p class="ed-row-meta"><strong>' + RiseEscape(itAuthor) + '</strong><span class="ed-dot" aria-hidden="true">·</span><span>' + RiseEscape(itRead) + '</span></p>' +
              '</div>' +
            '</a>';
          }).join('') + '</div>'
        : '';

      edRoot.innerHTML =
        '<div class="ed-grid' + (edSide.length ? '' : ' ed-grid-single') + '">' +
          '<article class="ed-lead-card">' +
            '<div>' +
              '<div class="ed-lead-title-wrap">' +
                '<a class="ed-lead-link" href="' + edLeadHref + '">' +
                  '<span class="ed-lead-highlight"><span class="ed-lead-kicker">' + RiseEscape(edLeadTopic) + ' · </span>' + RiseEscape(edLead.headline || '') + '</span>' +
                '</a>' +
              '</div>' +
              (edLeadDek ? '<p class="ed-lead-dek">' + RiseEscape(edLeadDek) + '</p>' : '') +
            '</div>' +
            '<div class="ed-lead-footer"><strong>' + RiseEscape(edLeadAuthor) + '</strong><span class="ed-dot" aria-hidden="true">·</span><span>' + RiseEscape(edLeadRead) + '</span></div>' +
          '</article>' +
          sideHtml +
        '</div>';
    }
  }
});

/* Newsletter 2x2 Topic Selector Logic */
(function () {
  var box = document.getElementById('nl-topic-cards');
  var countEl = document.getElementById('nl-selected-count');
  var selectAllBtn = document.getElementById('nl-select-all');
  var chooseBtn = document.getElementById('nl-choose-topics-btn');
  var chooseDrawer = document.getElementById('nl-topics-drawer');
  var chooseBadge = document.getElementById('nl-choose-badge');
  if (!box) return;

  function syncCount() {
    var boxes = box.querySelectorAll('input[type="checkbox"]');
    var checked = 0;
    var labels = [];
    boxes.forEach(function (cb) {
      cb.closest('.nl-topic-card').classList.toggle('active', cb.checked);
      if (cb.checked) {
        checked += 1;
        labels.push(cb.value);
      }
    });
    if (countEl) countEl.textContent = checked + ' of ' + boxes.length + ' selected';
    if (selectAllBtn) selectAllBtn.textContent = checked === boxes.length ? 'Clear all' : 'Select all';
    if (chooseBadge) {
      chooseBadge.textContent = !labels.length || (labels.length === 1 && labels[0] === 'All Topics')
        ? 'All Topics'
        : (labels.length === 1 ? labels[0] : labels.length + ' topics');
    }
  }

  if (chooseBtn && chooseDrawer) {
    chooseBtn.addEventListener('click', function () {
      var willOpen = chooseDrawer.hidden;
      chooseDrawer.hidden = !willOpen;
      chooseBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      chooseBtn.classList.toggle('is-open', willOpen);
      if (willOpen) {
        chooseDrawer.classList.remove('is-opening');
        void chooseDrawer.offsetWidth;
        chooseDrawer.classList.add('is-opening');
      }
    });
  }

  box.addEventListener('change', syncCount);
  if (selectAllBtn) {
    selectAllBtn.addEventListener('click', function () {
      var boxes = box.querySelectorAll('input[type="checkbox"]');
      var allChecked = Array.prototype.every.call(boxes, function (cb) { return cb.checked; });
      boxes.forEach(function (cb) { cb.checked = !allChecked; });
      syncCount();
    });
  }
  syncCount();
})();


/* Job circular cards (reference design): shared renderer + Save bookmark.
   Saved state persists in localStorage; missing fields are omitted, never invented. */
(function () {
  var KEY = 'rise_saved_jobs_v1';
  function savedSet() { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) { return []; } }
  function isSaved(id) { return savedSet().indexOf(String(id)) !== -1; }
  function syncSaveBtn(btn) {
    var on = isSaved(btn.getAttribute('data-save-id'));
    btn.classList.toggle('saved', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.setAttribute('aria-label', (on ? 'Saved: ' : 'Save: ') + (btn.getAttribute('data-save-title') || 'this circular'));
    var lbl = btn.querySelector('.job-save-label'); if (lbl) lbl.textContent = on ? 'Saved' : 'Save';
  }
  window.RiseSyncJobSaves = function (scope) {
    (scope || document).querySelectorAll('.job-save-btn').forEach(syncSaveBtn);
  };
  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('.job-save-btn');
    if (!btn) return;
    var id = String(btn.getAttribute('data-save-id') || '');
    if (!id) return;
    var arr = savedSet(); var i = arr.indexOf(id);
    if (i === -1) arr.push(id); else arr.splice(i, 1);
    try { localStorage.setItem(KEY, JSON.stringify(arr)); } catch (err) {}
    window.RiseSyncJobSaves(document);
  });
  document.addEventListener('DOMContentLoaded', function () { window.RiseSyncJobSaves(document); });

  function daysAgo(item) {
    var raw = item && (item.createdAt || item.postedAt || item.date);
    var ts = raw ? Date.parse(raw) : NaN;
    if (isNaN(ts) && item && item.id) {
      var m = String(item.id).match(/(\d{12,})/);
      if (m) ts = parseInt(m[1], 10);
    }
    if (!ts || isNaN(ts)) return '';
    var d = Math.floor((Date.now() - ts) / 86400000);
    if (d < 0) return '';
    if (d === 0) return 'today';
    if (d === 1) return '1 day ago';
    if (d < 30) return d + ' days ago';
    var mo = Math.floor(d / 30);
    return mo === 1 ? '1 month ago' : mo + ' months ago';
  }
  window.RiseJobDaysAgo = daysAgo;

  /* opts: id,title,org,logo,pills[],desc,pay,sub,applyHtml,item(for date) */
  window.RiseJobCardHTML = function (o) {
    var esc = window.RiseEscape || function (x) { return String(x == null ? '' : x); };
    var org = o.org || 'The Rise';
    var logoHtml;
    if (o.logo) logoHtml = '<img src="' + esc(o.logo) + '" alt="" loading="lazy">';
    else if (org === 'The Rise') logoHtml = '<img src="favicon-orange.png?v=20261218-cvfield1" alt="" loading="lazy">';
    else logoHtml = esc(org.trim().charAt(0).toUpperCase() || 'R');
    var ago = o.ago !== undefined ? o.ago : daysAgo(o.item || {});
    var pills = (o.pills || []).filter(Boolean).slice(0, 3).map(function (p) {
      return '<span class="job-pill">' + esc(p) + '</span>';
    }).join('');
    if (o.category) {
      pills = '<span class="job-pill job-pill-cat job-pill-cat-' + esc(o.category) + '">' +
        esc(window.RiseCircCatLabel ? window.RiseCircCatLabel(o.category) : o.category) + '</span>' + pills;
    }
    return '<article class="job-card circular-card"' + (o.category ? ' data-category="' + esc(o.category) + '"' : '') + (o.detailId ? ' data-circular-id="' + esc(o.detailId) + '" tabindex="0" role="button" aria-label="View details: ' + esc(o.title || '') + '"' : '') + '>' +
      '<div class="job-card-top"><span class="job-card-logo" aria-hidden="true">' + logoHtml + '</span>' +
      '<span class="job-card-actions">' +
      (o.badge ? '<span class="job-card-badge' + (o.badge === 'Closed' ? ' is-closed' : '') + '">' + esc(o.badge) + '</span>' : '') +
      '<button type="button" class="job-save-btn" data-save-id="' + esc(o.id || o.title || '') + '" data-save-title="' + esc(o.title || '') + '" aria-pressed="false">' +
      '<span class="job-save-label">Save</span><svg viewBox="0 0 12 14" aria-hidden="true"><path d="M1.5 1h9v12L6 9.6 1.5 13z"/></svg></button></span></div>' +
      '<div class="job-card-org">' + esc(org) + (ago ? ' <span class="job-card-ago">' + esc(ago) + '</span>' : '') + '</div>' +
      '<h3>' + esc(o.title || '') + '</h3>' +
      (pills ? '<div class="job-card-pills">' + pills + '</div>' : '') +
      (o.desc ? '<p class="job-card-desc">' + esc(o.desc) + '</p>' : '') +
      '<div class="job-card-foot"><div>' +
      (o.pay ? '<div class="job-card-pay">' + esc(o.pay) + '</div>' : '') +
      (o.sub ? '<div class="job-card-sub">' + esc(o.sub) + '</div>' : '') +
      '</div>' + (o.applyHtml || '') + '</div></article>';
  };
})();


/* Circular detail modal: full job/volunteer/ambassador details. */
(function () {
  window.RiseCircularRegistry = window.RiseCircularRegistry || {};
  function esc(x) { return window.RiseEscape ? window.RiseEscape(x) : String(x == null ? '' : x); }
  function bullets(text) {
    var lines = String(text || '').split(/\n|•/).map(function (x) { return x.trim().replace(/^[-*]\s*/, ''); }).filter(Boolean);
    return lines.length ? '<ul class="circ-detail-list">' + lines.map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + '</ul>' : '';
  }
  function section(title, body) { return body ? '<section class="circ-detail-sec"><h4>' + esc(title) + '</h4>' + body + '</section>' : ''; }
  function paras(text) {
    return String(text || '').split(/\n{2,}/).map(function (p) { return p.trim(); }).filter(Boolean)
      .map(function (p) { return '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>'; }).join('');
  }
  window.RiseCircularClosed = function (item) {
    return String((item && item.status) || 'Open') === 'Closed' || (window.RiseDeadlineExpired ? RiseDeadlineExpired(item && item.deadline) : false);
  };
  window.RiseCircularPay = function (item) {
    if (!item) return '';
    if (item.salary) {
      var t = { monthly: '/month', hourly: '/hour', negotiable: ' (negotiable)', volunteer: '' }[item.salaryType] || '';
      return item.salary + t;
    }
    if (item.salaryType === 'negotiable') return 'Negotiable';
    if (item.salaryType === 'volunteer' || item.category === 'Volunteer' || item.type === 'Volunteer') return 'Volunteer';
    return item.stipend || '';
  };
  window.RiseOpenCircularDetail = function (id) {
    var entry = window.RiseCircularRegistry[String(id)];
    if (!entry) return;
    var item = entry.item, closed = window.RiseCircularClosed(item);
    var old = document.getElementById('circ-detail-modal');
    if (old) { var oc = old.querySelector('.circ-detail-close'); if (oc) oc.click(); else old.remove(); }
    var meta = [
      ['Category', item.category], ['Department', item.department],
      ['Location', item.location || item.campus], ['Work mode', item.workMode],
      ['Employment type', item.type], ['Vacancies', item.vacancies],
      ['Salary / stipend', window.RiseCircularPay(item)],
      ['Experience', item.experience], ['Education', item.education],
      ['Deadline', item.deadline], ['Status', closed ? 'Closed' : 'Open']
    ].filter(function (r) { return r[1] !== '' && r[1] != null; });
    var contact = [item.contactEmail, item.contactPhone].filter(Boolean).join(' · ');
    var applyHtml;
    if (closed) applyHtml = '<button type="button" class="job-apply-btn circ-detail-apply" disabled>Applications closed</button>';
    else if (item.applyLink && /^https?:\/\//i.test(item.applyLink)) applyHtml = '<a class="job-apply-btn circ-detail-apply" href="' + esc(item.applyLink) + '" target="_blank" rel="noopener noreferrer">Apply now</a>';
    else if (item.applyLink && /@/.test(item.applyLink)) applyHtml = '<a class="job-apply-btn circ-detail-apply" href="mailto:' + esc(item.applyLink) + '">Apply by email</a>';
    else applyHtml = '<button type="button" class="job-apply-btn circ-detail-apply" data-circ-apply>Apply now</button>';
    var wrap = document.createElement('div');
    wrap.id = 'circ-detail-modal'; wrap.className = 'circ-detail-backdrop';
    wrap.setAttribute('data-lenis-prevent', '');
    wrap.innerHTML = '<div class="circ-detail-card" data-lenis-prevent role="dialog" aria-modal="true" aria-label="' + esc(item.title || 'Circular details') + '">' +
      '<button type="button" class="circ-detail-close" aria-label="Close details">✕</button>' +
      '<p class="circ-detail-org">The Rise' + (item.featured ? ' · Featured' : '') + (closed ? ' · Closed' : '') + '</p>' +
      '<h3>' + esc(item.title || '') + '</h3>' +
      '<dl class="circ-detail-meta">' + meta.map(function (r) { return '<div><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>'; }).join('') + '</dl>' +
      section('Job description', paras(item.description)) +
      section('Responsibilities', bullets(item.responsibilities)) +
      section('Requirements / qualifications', bullets(item.requirements)) +
      section('Benefits / perks', bullets(item.benefits || String(item.perks || '').split(',').join('\n'))) +
      section('How to apply', paras(item.applicationProcess)) +
      (contact ? section('Contact', '<p>' + esc(contact) + '</p>') : '') +
      '<div class="circ-detail-foot">' + applyHtml + '</div></div>';
    document.body.appendChild(wrap);
    document.body.classList.add('circ-detail-open');
    /* Lock the page (stops Lenis) so the wheel/touch scrolls the popup
       card itself, not the page behind it. */
    if (window.riseLockPageScroll) window.riseLockPageScroll();
    var closedOnce = false;
    function close() {
      if (closedOnce) return; closedOnce = true;
      wrap.remove(); document.body.classList.remove('circ-detail-open');
      document.removeEventListener('keydown', onKey);
      if (window.riseUnlockPageScroll) window.riseUnlockPageScroll();
    }
    /* Laptop/desktop mouse wheel: Lenis smooth-wheel used to swallow it.
       Capture-phase handler scrolls the card directly and keeps the
       event away from Lenis. Touch uses native card scrolling. */
    wrap.addEventListener('wheel', function (e) {
      var card = wrap.querySelector('.circ-detail-card');
      if (!card) return;
      var max = card.scrollHeight - card.clientHeight;
      e.preventDefault(); e.stopPropagation();
      if (max <= 0) return;
      var dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? card.clientHeight : 1);
      card.scrollTop = Math.max(0, Math.min(max, card.scrollTop + dy));
    }, { passive: false, capture: true });
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    wrap.addEventListener('click', function (e) { if (e.target === wrap || e.target.closest('.circ-detail-close')) close(); });
    var applyBtn = wrap.querySelector('[data-circ-apply]');
    if (applyBtn) applyBtn.addEventListener('click', function () { close(); if (entry.onApply) entry.onApply(); });
    var closeBtn = wrap.querySelector('.circ-detail-close'); if (closeBtn) closeBtn.focus();
  };
  document.addEventListener('click', function (e) {
    if (e.target.closest('.job-save-btn') || e.target.closest('#circ-detail-modal')) return;
    var card = e.target.closest && e.target.closest('[data-circular-id]');
    if (card) window.RiseOpenCircularDetail(card.getAttribute('data-circular-id'));
  });
  document.addEventListener('keydown', function (e) {
    if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.matches && e.target.matches('[data-circular-id]')) {
      e.preventDefault(); window.RiseOpenCircularDetail(e.target.getAttribute('data-circular-id'));
    }
  });
})();

/* Supabase Cloud Sync Hooks for Public Forms & Live Content Pull */
(function () {
  var sb = window.RiseSupabase;
  var nr = window.RiseNewsroom;
  if (!sb || !nr) return;

  function pruneDeletedFromDom() {
    var st = nr.load();
    var delS = st.deletedStoryIds || [];
    var delA = st.deletedArticleIds || [];
    (st.recycleBin || []).forEach(function (entry) {
      if (entry.kind === 'story' && entry.item && entry.item.id && delS.indexOf(entry.item.id) === -1) delS.push(entry.item.id);
      if (entry.kind === 'article' && entry.item && entry.item.id && delA.indexOf(entry.item.id) === -1) delA.push(entry.item.id);
    });
    delS.forEach(function (did) {
      document.querySelectorAll('a[href*="story.html?id=' + did + '"], a[data-sp-id="' + did + '"]').forEach(function (a) {
        var card = a.closest('article, .spotlight-card, .dual-card, .story-card');
        if (card) card.remove();
      });
    });
    delA.forEach(function (did) {
      document.querySelectorAll('a[href*="article.html?id=' + did + '"]').forEach(function (a) {
        var card = a.closest('article, .news-card');
        if (card) card.remove();
      });
    });
    var sg = document.getElementById('story-grid');
    if (sg) {
      /* Recompute every count (filter status, reset pill, see-more pill)
         from the final card list. Overwriting all .count-pill elements
         with one visible count here made the pills disagree with the
         cards actually shown. */
      cards = [...sg.querySelectorAll('.spotlight-card')];
      filterStories();
      if (!cards.length) {
        var fs = document.getElementById('filter-status');
        if (fs) fs.textContent = 'No spotlights published right now.';
      }
    }
  }
  pruneDeletedFromDom();

  /* Pull latest cloud content on public pages */
  var path = window.RisePagePath();
  if (!document.getElementById('nr-lock-screen')) {
    function renderCloudLists() {
      var st = nr.load();
      if (typeof newsArticles !== 'undefined') nr.hydrateArticles(newsArticles);
      if (typeof stories !== 'undefined') { nr.hydrateStories(stories); ensureSeedSpotlights(); }
      if (typeof newsAuthors !== 'undefined') nr.hydrateAuthors(newsAuthors);
      pruneDeletedFromDom();
      if (path === 'index.html' || path === '' || path === '/') {
        /* Hero-adjacent hiring strip: latest open circulars, combined
           Job/Volunteer/Campus Ambassador/Internship, featured + newest
           first, max 4. Hidden completely when nothing is open. */
        var hireSection = document.getElementById('home-hiring');
        var hireGrid = document.getElementById('home-hiring-grid');
        if (hireSection && hireGrid) {
          var seenHire = {};
          var hireCirc = []
            .concat((st.jobCirculars || []).map(function (j) { return { item: j, source: 'job' }; }))
            .concat((st.ambassadorCirculars || []).map(function (j) { return { item: j, source: 'amb' }; }))
            .filter(function (e) {
              if (!e.item || String(e.item.status || 'Open') === 'Draft') return false;
              if (window.RiseCircularClosed(e.item)) return false;
              var key = String(e.item.id || e.item.title || '');
              if (!key || seenHire[key]) return false;
              seenHire[key] = true; return true;
            })
            .sort(function (x, y) {
              var ts = function (it) {
                var raw = it.createdAt || it.postedAt || it.date;
                var t = raw ? Date.parse(raw) : NaN;
                if (isNaN(t) && it.id) { var m = String(it.id).match(/(\d{12,})/); if (m) t = parseInt(m[1], 10); }
                return isNaN(t) ? 0 : t;
              };
              return ((y.item.featured ? 1 : 0) - (x.item.featured ? 1 : 0)) || (ts(y.item) - ts(x.item));
            })
            .slice(0, 4);
          hireSection.hidden = !hireCirc.length;
          hireGrid.innerHTML = hireCirc.map(function (e) {
            var job = e.item;
            var cat = window.RiseCircCategory(job, e.source);
            var loc = job.location || job.campus || '';
            var mode = job.workMode || (/remote/i.test(loc) ? 'Remote' : (/hybrid/i.test(loc) ? 'Hybrid' : (/office|dhaka/i.test(loc) ? 'In office' : '')));
            var pay = window.RiseCircularPay(job);
            var sub = [pay ? loc : '', job.vacancies ? job.vacancies + (job.vacancies == 1 ? ' vacancy' : ' vacancies') : '', job.deadline ? 'Apply by ' + job.deadline : ''].filter(Boolean).join(' · ');
            window.RiseCircularRegistry[String(job.id || job.title)] = { item: job, onApply: function () {
              location.href = RisePageUrl('careers.html?apply=' + encodeURIComponent(window.RiseCircGroup(cat)) + '&opening=' + encodeURIComponent(job.title || '') + '#apply');
            } };
            return window.RiseJobCardHTML({
              id: job.id || job.title, detailId: job.id || job.title, item: job, title: job.title || '',
              category: cat,
              org: job.organization || job.org || 'The Rise', logo: job.logo || '',
              badge: job.featured ? 'Featured' : '',
              pills: [job.type || '', mode, job.department || ''],
              desc: job.description || '',
              pay: pay || loc || '',
              sub: sub,
              applyHtml: '<button class="job-apply-btn" type="button" aria-label="View details and apply for ' + window.RiseEscape(job.title || '').replace(/"/g, '&quot;') + '">Apply now</button>'
            });
          }).join('');
          if (window.RiseSyncJobSaves) window.RiseSyncJobSaves(hireGrid);
        }
      }
      if (path === 'careers.html' && st.cloudLoaded.site_settings) {
        var cGrid = document.querySelector('#circulars .circular-grid');
        /* ONE combined list: job circulars + ambassador/volunteer calls,
           every category (Job, Internship, Volunteer, Campus Ambassador)
           in a single grid — no separate duplicate lists. */
        var seenCirc = {};
        var allCirc = []
          .concat((st.jobCirculars || []).map(function (j) { return { item: j, source: 'job' }; }))
          .concat((st.ambassadorCirculars || []).map(function (j) { return { item: j, source: 'amb' }; }))
          .filter(function (e) {
            if (!e.item || String(e.item.status || 'Open') === 'Draft') return false;
            var key = String(e.item.id || e.item.title || '');
            if (!key || seenCirc[key]) return false;
            seenCirc[key] = true; return true;
          })
          .sort(function (x, y) {
            return ((y.item.featured ? 1 : 0) - (x.item.featured ? 1 : 0)) ||
              ((window.RiseCircularClosed(x.item) ? 1 : 0) - (window.RiseCircularClosed(y.item) ? 1 : 0));
          });
        var openCirc = allCirc.filter(function (e) { return !window.RiseCircularClosed(e.item); });
        if (cGrid && !allCirc.length) {
          cGrid.innerHTML = '<article class="circular-card"><h3>No open roles right now</h3><p>There are no current openings. You can still send an open application below.</p></article>';
        }
        if (cGrid && allCirc.length) {
          cGrid.innerHTML = allCirc.map(function (e) {
            var job = e.item;
            var cat = window.RiseCircCategory(job, e.source);
            var loc = job.location || job.campus || '';
            var mode = job.workMode || (/remote/i.test(loc) ? 'Remote' : (/hybrid/i.test(loc) ? 'Hybrid' : (/office|dhaka/i.test(loc) ? 'In office' : '')));
            var closed = window.RiseCircularClosed(job);
            var pay = window.RiseCircularPay(job);
            var sub = [pay ? loc : '', job.vacancies ? job.vacancies + (job.vacancies == 1 ? ' vacancy' : ' vacancies') : '', job.deadline ? 'Apply by ' + job.deadline : ''].filter(Boolean).join(' · ');
            window.RiseCircularRegistry[String(job.id || job.title)] = { item: job, onApply: function () {
              if (window.RisePreselectCareer) window.RisePreselectCareer(window.RiseCircGroup(cat), job.title || '');
            } };
            return window.RiseJobCardHTML({
              id: job.id || job.title, detailId: job.id || job.title, item: job, title: job.title || '',
              category: cat,
              org: job.organization || job.org || 'The Rise', logo: job.logo || '',
              badge: closed ? 'Closed' : (job.featured ? 'Featured' : ''),
              pills: [job.type || '', mode, job.department || ''],
              desc: job.description || '',
              pay: pay || loc || '',
              sub: sub,
              applyHtml: '<button class="job-apply-btn" type="button" aria-label="View details and apply for ' + window.RiseEscape(job.title || '').replace(/"/g, '&quot;') + '">' + (closed ? 'Closed' : 'Apply now') + '</button>'
            });
          }).join('');
          if (window.RiseSyncJobSaves) window.RiseSyncJobSaves(cGrid);
        }
        if (window.RiseCareersSetOpenings) {
          window.RiseCareersSetOpenings(openCirc.map(function (e) {
            return { title: e.item.title || '', cat: window.RiseCircCategory(e.item, e.source) };
          }), true);
        }
        if (window.RiseSetCircFilter) {
          var activeChip = document.querySelector('[data-circ-filter].is-active');
          window.RiseSetCircFilter(activeChip ? activeChip.getAttribute('data-circ-filter') : 'all');
        }
      }
      if (path === 'ambassador.html' && st.cloudLoaded.site_settings) {
        var tGrid = document.querySelector('.ambassador-page .standards-grid');
        var trSel = document.getElementById('amb-track');
        var allTracks = (st.ambassadorCirculars || []).filter(function (tr) { return tr && String(tr.status || 'Open') !== 'Draft'; })
          .sort(function (a, b) { return ((b.featured ? 1 : 0) - (a.featured ? 1 : 0)) || ((window.RiseCircularClosed(a) ? 1 : 0) - (window.RiseCircularClosed(b) ? 1 : 0)); });
        var openTracks = allTracks.filter(function (tr) { return !window.RiseCircularClosed(tr); });
        if (tGrid && !allTracks.length) {
          tGrid.innerHTML = '<article class="standard-card"><span class="eyebrow">BANGLADESH</span><h3>No open tracks right now</h3><p>There are no current ambassador tracks. You can still send an open application below.</p></article>';
        }
        if (tGrid && allTracks.length) {
          tGrid.innerHTML = allTracks.map(function (tr) {
            var isVol = tr.category === 'Volunteer' || /volunteer/i.test(tr.title || '');
            var closed = window.RiseCircularClosed(tr);
            var pay = window.RiseCircularPay(tr) || 'Volunteer';
            var sub = [tr.location || tr.campus || '', tr.vacancies ? tr.vacancies + (tr.vacancies == 1 ? ' vacancy' : ' vacancies') : '', tr.deadline ? 'Apply by ' + tr.deadline : ''].filter(Boolean).join(' · ');
            window.RiseCircularRegistry[String(tr.id || tr.title)] = { item: tr, onApply: function () {
              if (window.RisePreselectAmbassador) window.RisePreselectAmbassador(tr.title || '');
            } };
            return window.RiseJobCardHTML({
              id: tr.id || tr.title, detailId: tr.id || tr.title, item: tr, title: tr.title || '',
              category: window.RiseCircCategory(tr, 'amb'),
              org: tr.organization || tr.org || 'The Rise', logo: tr.logo || '',
              badge: closed ? 'Closed' : (tr.featured ? 'Featured' : ''),
              pills: [tr.type || '', tr.workMode || 'Remote', tr.department || ''],
              desc: tr.description || '',
              pay: pay,
              sub: sub,
              applyHtml: '<button class="job-apply-btn" type="button" aria-label="View details and apply for ' + window.RiseEscape(tr.title || '').replace(/"/g, '&quot;') + '">' + (closed ? 'Closed' : 'Apply now') + '</button>'
            });
          }).join('');
          if (window.RiseSyncJobSaves) window.RiseSyncJobSaves(tGrid);
        }
        if (trSel) {
          var previousTrack = trSel.value;
          /* Keep the standard ambassador/volunteer tracks alongside any
             custom dashboard track calls, so track_type stays meaningful. */
          trSel.replaceChildren(new Option('Choose a track', ''),
            new Option('Campus Ambassador', 'Campus Ambassador'),
            new Option('Community & Editorial Volunteer', 'Community & Editorial Volunteer'),
            new Option('Both (Campus Ambassador & Volunteer)', 'Both Campus Ambassador & Volunteer'),
            new Option('Open application', 'Open application'));
          openTracks.forEach(function (tr) {
            if (!Array.from(trSel.options).some(function (o) { return o.value === tr.title; })) {
              var opt = document.createElement('option');
              opt.value = tr.title;
              opt.textContent = tr.title;
              trSel.appendChild(opt);
            }
          });
          var requestedId = new URLSearchParams(location.search).get('track');
          var requestedTrack = openTracks.find(function (tr) { return String(tr.id) === requestedId; });
          var selectedTrack = Array.from(trSel.options).some(function (o) { return o.value === previousTrack; }) ? previousTrack : '';
          if (!trSel.dataset.cloudInitialized && requestedTrack) selectedTrack = requestedTrack.title;
          trSel.dataset.cloudInitialized = 'true';
          trSel.value = selectedTrack;
        }
      }
    }
    renderCloudLists();
    window.RiseRenderers.push(renderCloudLists);

    var params = new URLSearchParams(window.location.search);
    sb.restFetch('analytics_events', {
      method: 'POST',
      body: { page: path, item_id: params.get('id') || '', event_type: 'pageview' }
    }).catch(function () {});

    // Live Reach & Impressions telemetry (anonymous daily visitor ID + visible cards)
    try {
      var vid = localStorage.getItem('rise_vid_v1');
      if (!vid) {
        vid = 'v_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
        localStorage.setItem('rise_vid_v1', vid);
      }
      var todayTag = new Date().toISOString().slice(0, 10);
      if (localStorage.getItem('rise_reach_day') !== todayTag) {
        localStorage.setItem('rise_reach_day', todayTag);
        sb.restFetch('analytics_events', {
          method: 'POST',
          body: { page: path, item_id: vid, event_type: 'reach' }
        }).catch(function () {});
      }
      var impCount = document.querySelectorAll((RiseAdsHidden() ? '' : '.ad-slot, ') + '.spotlight-card, .news-card, .dual-card, .edition-card, .rise-select-card').length || 3;
      sb.restFetch('analytics_events', {
        method: 'POST',
        body: { page: path, item_id: String(impCount), event_type: 'impression' }
      }).catch(function () {});
    } catch (_) {}
  }
})();

if (!window.__riseCloudSyncBound) {
  window.__riseCloudSyncBound = true;
  var cloudRenderRunning = false, cloudRenderQueued = false;
  window.addEventListener('rise:cloud-synced', function () {
    if (cloudRenderRunning) { cloudRenderQueued = true; return; }
    cloudRenderRunning = true;
    try {
      do {
        cloudRenderQueued = false;
        RiseNewsroom.hydrateArticles(newsArticles); RiseNewsroom.hydrateStories(stories); ensureSeedSpotlights(); RiseNewsroom.hydrateAuthors(newsAuthors);
        window.RiseRenderers.forEach(function (render) { render(); });
      } while (cloudRenderQueued);
    } finally { cloudRenderRunning = false; }
  });
}

(function () {
  var socialIcons = {
    facebook: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 9h3V6h-3c-2.2 0-4 1.8-4 4v2H8v3h2v7h3v-7h3l1-3h-4v-2c0-.6.4-1 1-1z"/></svg>',
    linkedin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 8.5a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zM5 10h3v9H5v-9zm5 0h2.9v1.3h.1c.4-.8 1.4-1.6 3-1.6 3.2 0 3.8 2.1 3.8 4.8V19h-3v-4c0-1 0-2.2-1.4-2.2s-1.6 1-1.6 2.1V19h-3v-9z"/></svg>',
    instagram: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 3h9A4.5 4.5 0 0 1 21 7.5v9a4.5 4.5 0 0 1-4.5 4.5h-9A4.5 4.5 0 0 1 3 16.5v-9A4.5 4.5 0 0 1 7.5 3zm0 2A2.5 2.5 0 0 0 5 7.5v9A2.5 2.5 0 0 0 7.5 19h9a2.5 2.5 0 0 0 2.5-2.5v-9A2.5 2.5 0 0 0 16.5 5h-9zM12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8zm0 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm5.2-3a1 1 0 1 1 0 2 1 1 0 0 1 0-2z"/></svg>',
    youtube: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21.6 7.2a2.8 2.8 0 0 0-2-2C17.8 4.7 12 4.7 12 4.7s-5.8 0-7.6.5a2.8 2.8 0 0 0-2 2C2 9 2 12 2 12s0 3 .4 4.8a2.8 2.8 0 0 0 2 2c1.8.5 7.6.5 7.6.5s5.8 0 7.6-.5a2.8 2.8 0 0 0 2-2c.4-1.8.4-4.8.4-4.8s0-3-.4-4.8zM10 15.2V8.8L15.5 12 10 15.2z"/></svg>',
    x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18.2 4h2.9l-6.3 7.2L22 20h-5.8l-4.5-5.9L6.5 20H3.6l6.7-7.7L2 4h5.9l4.1 5.4L18.2 4zm-1 14.4h1.6L7.1 5.5H5.4l11.8 12.9z"/></svg>'
  };
  var footerLinks = [];
  ['facebook','linkedin','instagram','youtube','x'].forEach(function (platform) {
    document.querySelectorAll('.site-footer a[href*="' + platform + '.com"]').forEach(function (link) {
      link.classList.add('footer-social-btn');
      var label = platform === 'x' ? 'X (Twitter)' : platform.charAt(0).toUpperCase() + platform.slice(1);
      link.setAttribute('aria-label', label);
      link.setAttribute('title', label);
      if (socialIcons[platform]) link.innerHTML = socialIcons[platform];
      var parentCol = link.parentElement;
      if (parentCol && !parentCol.querySelector('.footer-social-icons')) {
        var iconRow = document.createElement('div');
        iconRow.className = 'footer-social-icons';
        parentCol.appendChild(iconRow);
      }
      if (parentCol) {
        var row = parentCol.querySelector('.footer-social-icons');
        if (row && link.parentElement !== row) row.appendChild(link);
      }
      footerLinks.push({ link: link, platform: platform });
    });
  });
  // Ensure every footer has:
  // 1) Balanced 2 columns for Submit & Join + About & Legal (identical tight vertical spacing like Explore)
  // 2) Circular social buttons (including X/Twitter) moved down to the bottom-right HONK!-style bar
  document.querySelectorAll('.site-footer').forEach(function (footer) {
    var wrap = footer.querySelector('.wrap');
    var top = footer.querySelector('.footer-top');
    if (!wrap || !top) return;

    var cols = Array.from(top.children);
    var submitCol = cols[2];
    var followCol = cols[3];

    if (submitCol && !top.querySelector('[data-legal-col]')) {
      var allLinks = Array.from(submitCol.querySelectorAll('a'));
      if (allLinks.length > 5) {
        var legalCol = document.createElement('div');
        legalCol.setAttribute('data-legal-col', '1');
        var legalH2 = document.createElement('h2');
        legalH2.textContent = 'About & Legal';
        legalCol.appendChild(legalH2);
        allLinks.slice(5).forEach(function (a) { legalCol.appendChild(a); });
        top.insertBefore(legalCol, followCol || null);
      }
    }

    var row = footer.querySelector('.footer-social-icons');
    if (!row) {
      row = document.createElement('div');
      row.className = 'footer-social-icons';
    }
    var existingX = footer.querySelector('a[data-social-x], a[href*="x.com"], a[href*="twitter.com"]');
    if (!existingX) {
      existingX = document.createElement('a');
      existingX.href = 'https://x.com/';
      existingX.target = '_blank';
      existingX.rel = 'noopener noreferrer';
      row.appendChild(existingX);
    } else if (existingX.parentElement !== row) {
      row.appendChild(existingX);
    }
    existingX.setAttribute('data-social-x', '1');
    existingX.classList.add('footer-social-btn');
    existingX.setAttribute('aria-label', 'X (Twitter)');
    existingX.setAttribute('title', 'X (Twitter)');
    existingX.innerHTML = socialIcons.x;
    if (!footerLinks.some(function (e) { return e.link === existingX; })) {
      footerLinks.push({ link: existingX, platform: 'x' });
    }

    var honkBar = wrap.querySelector('.footer-honk-bar');
    if (!honkBar) {
      honkBar = document.createElement('div');
      honkBar.className = 'footer-honk-bar';
      var copySpan = document.createElement('span');
      copySpan.className = 'footer-honk-copy';
      copySpan.textContent = '© 2026 The Rise. All rights reserved.';
      honkBar.appendChild(copySpan);
      honkBar.appendChild(row);
      top.insertAdjacentElement('afterend', honkBar);
    }
    if (followCol) {
      followCol.hidden = true;
      followCol.style.display = 'none';
    }
  });
  function renderTail() {
    var st = RiseNewsroom.load();
    var links = st.socialLinks || {};
    var hasAnyConfigured = Object.keys(links).some(function (k) { return Boolean(String(links[k] || '').trim()); });
    footerLinks.forEach(function (entry) {
      var val = String(links[entry.platform] || '').trim();
      if (val) {
        entry.link.href = RiseSafeUrl(val);
        entry.link.hidden = false;
        entry.link.style.display = '';
      } else if (hasAnyConfigured || (st.cloudLoaded && st.cloudLoaded.site_settings)) {
        entry.link.hidden = true;
        entry.link.style.display = 'none';
      } else {
        entry.link.hidden = false;
        entry.link.style.display = '';
      }
    });
    document.querySelectorAll('[data-stat-spotlights]').forEach(function (el) { el.textContent = stories.length; });
    document.querySelectorAll('[data-stat-articles]').forEach(function (el) { el.textContent = newsArticles.length; });
    document.querySelectorAll('[data-stat-total]').forEach(function (el) { el.textContent = stories.length + newsArticles.length; });
    /* Website Under Construction / Maintenance Mode Overlay for Live Visitors */
    (function renderMaintenanceGate() {
      if (document.getElementById('nr-lock-screen') || /newsroom-secret/i.test(location.pathname)) return;
      var params = new URLSearchParams(location.search);
      var forcePreview = params.get('maintenance') === '1';
      var isLocalDesktop = location.protocol === 'file:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
      var fallback = st.partnershipConfig && st.partnershipConfig.maintenanceMode;
      var m = Object.assign({ enabled: false, launchDate: '', headline: '', message: '' }, fallback || {}, st.maintenanceMode || {});
      var dhakaToday = '';
      try {
        dhakaToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      } catch (_) { dhakaToday = new Date().toISOString().slice(0, 10); }
      // A chosen date is inclusive in Asia/Dhaka: maintenance stays on
      // through that date and the site opens automatically the next day.
      var dateStillActive = !m.launchDate || m.launchDate >= dhakaToday;
      var hasAdminSession = false;
      try {
        hasAdminSession = Object.keys(localStorage).some(function (key) {
          return /^sb-.*-auth-token$/.test(key) && Boolean(localStorage.getItem(key));
        });
      } catch (_) {}
      var shouldBlock = forcePreview || (Boolean(m.enabled) && dateStillActive && !isLocalDesktop && !hasAdminSession);
      var existing = document.getElementById('rise-maintenance-overlay');
      if (window.__riseMaintenanceTimer) {
        clearTimeout(window.__riseMaintenanceTimer);
        window.__riseMaintenanceTimer = null;
      }
      if (!shouldBlock) {
        if (existing) existing.remove();
        var criticalOff = document.getElementById('rise-maintenance-critical');
        if (criticalOff) criticalOff.remove();
        document.documentElement.classList.remove('rise-maint-active');
        return;
      }
      if (m.launchDate && dateStillActive) {
        var expiry = new Date(m.launchDate + 'T00:00:00+06:00').getTime() + 24 * 60 * 60 * 1000;
        var delay = expiry - Date.now() + 1000;
        if (delay > 0 && delay <= 2147483647) {
          window.__riseMaintenanceTimer = setTimeout(function () { renderTail(); }, delay);
        }
      }
      // Critical rules also cover pages without redesign-theme.css (epaper).
      if (!document.getElementById('rise-maintenance-critical')) {
        var critical = document.createElement('style');
        critical.id = 'rise-maintenance-critical';
        critical.textContent =
          'html.rise-maint-active,html.rise-maint-active body{overflow:hidden!important}' +
          'html.rise-maint-active body>*:not(#rise-maintenance-overlay){display:none!important}' +
          '#rise-maintenance-overlay{position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;padding:24px;overflow-y:auto;background:linear-gradient(155deg,#FAF8F5 0%,#FFF2E8 55%,#FFE4D1 100%)}';
        document.head.appendChild(critical);
      }
      if (!existing) {
        existing = document.createElement('div');
        existing.id = 'rise-maintenance-overlay';
        existing.className = 'rise-maint-overlay';
        existing.setAttribute('role', 'dialog');
        existing.setAttribute('aria-modal', 'true');
        existing.setAttribute('aria-label', 'Website Under Construction');
        document.body.appendChild(existing);
      }
      document.documentElement.classList.add('rise-maint-active');
      var dateStr = '';
      if (m.launchDate) {
        try {
          var parsed = new Date(m.launchDate + 'T00:00:00');
          dateStr = isNaN(parsed.getTime()) ? m.launchDate : parsed.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
        } catch (_) { dateStr = m.launchDate; }
      }
      var headline = m.headline || 'Website is Under Construction.';
      var bodyMsg = m.message || 'We are currently upgrading The Rise with a cleaner, faster reading experience. Our new edition will be published very soon.';
      existing.innerHTML =
        '<div class="rise-maint-card">' +
          '<img class="rise-maint-logo" src="logo-lockup.png?v=20261214" alt="The Rise.">' +
          '<span class="rise-maint-pill">UNDER CONSTRUCTION · MAINTENANCE</span>' +
          '<h1>' + RiseEscape(headline) + '</h1>' +
          '<p class="rise-maint-lead">' + RiseEscape(bodyMsg) + '</p>' +
          (dateStr ? '<div class="rise-maint-date-box"><span>UNDER MAINTENANCE UNTIL</span><strong>' + RiseEscape(dateStr) + '</strong></div>' : '') +
          '<div class="rise-maint-about">' +
            '<h2>About The Rise</h2>' +
            '<p>The Rise is an independent, Bangladesh-first digital magazine — stories, news, articles and the people behind the work. Every story is verified against primary proof—rooted in Bangladesh, open to the world.</p>' +
          '</div>' +
          '<div class="rise-maint-foot">' +
            '<span>Editorial &amp; Partnerships: <a href="mailto:hello@therisebd.com">hello@therisebd.com</a></span>' +
            (forcePreview ? '<button type="button" class="rise-maint-close-preview" onclick="this.closest(\'#rise-maintenance-overlay\').remove();document.documentElement.classList.remove(\'rise-maint-active\');">Exit Preview</button>' : '') +
          '</div>' +
        '</div>';
    })();
    /* Dynamic Category Sync: Homepage Bento Grid + Newsletter topics + Submit Article topic dropdown */
    if (window.RiseNewsroom && window.RiseNewsroom.getCategories) {
      var liveCats = window.RiseNewsroom.getCategories();
      var bentoGrid = document.getElementById('home-cat-bento-grid');
      if (bentoGrid && liveCats.length) {
        var pickCategoryEmoji = function (name) {
          var n = String(name || '').toLowerCase();
          if (/tech|ai|cyber|code|software|digital/.test(n)) return '🤖';
          if (/policy|gov|law|politic|society|civic/.test(n)) return '🏛️';
          if (/science|research|lab|bio|med|physics/.test(n)) return '🔬';
          if (/climate|env|green|earth|eco/.test(n)) return '🌱';
          if (/startup|business|entrepren|founder|econ|finance|market/.test(n)) return '🚀';
          if (/educat|career|scholar|campus|uni|student/.test(n)) return '🎓';
          if (/health|public|doctor|clinic/.test(n)) return '🩺';
          if (/cultur|youth|art|film|music|book/.test(n)) return '🎨';
          if (/world|diplom|global|inter/.test(n)) return '🌍';
          if (/sport|cricket|foot|game/.test(n)) return '🏆';
          if (/opinion|analy|edit|essay/.test(n)) return '✍️';
          return '✨';
        };
        var themes = ['is-orange', 'is-white', 'is-white', 'is-dark'];
        var normTopic = function (v) { return String(v || '').trim().replace(/\s+/g, ' ').replace(/\band\b/gi, '&').toLocaleLowerCase(); };
        var topicCounts = {};
        (typeof newsArticles !== 'undefined' ? newsArticles : []).forEach(function (a) {
          if (a && a.badgeClass !== 'editorial' && a.topic) {
            var k = normTopic(a.topic);
            topicCounts[k] = (topicCounts[k] || 0) + 1;
          }
        });
        bentoGrid.innerHTML = liveCats.map(function (cat, idx) {
          var line1 = String(cat);
          var n = topicCounts[normTopic(cat)] || 0;
          var line2 = n === 1 ? '1 article' : n + ' articles';
          var theme = themes[idx % themes.length];
          var emoji = pickCategoryEmoji(cat);
          return '<a class="home-cat-bento-card ' + theme + '" href="articles.html?category=' + encodeURIComponent(cat) + '">' +
            '<div class="home-cat-bento-copy">' +
              '<h3><strong>' + RiseEscape(line1) + '</strong><span>' + RiseEscape(line2) + '</span></h3>' +
              '<span class="home-cat-bento-cta"><i aria-hidden="true">↗</i> EXPLORE MORE</span>' +
            '</div>' +
            '<div class="home-cat-bento-visual" aria-hidden="true"><span>' + emoji + '</span></div>' +
          '</a>';
        }).join('');
      }
      var homeNlCards = document.getElementById('nl-topic-cards');
      if (homeNlCards && liveCats.length) {
        var allTopicOpts = ['All Topics'].concat(liveCats);
        var prevChecked = Array.from(homeNlCards.querySelectorAll('input[name="nl-topic"]:checked')).map(function (c) { return c.value; })
          .filter(function (v) { return allTopicOpts.indexOf(v) !== -1; });
        if (!prevChecked.length) prevChecked = ['All Topics'];
        homeNlCards.innerHTML = allTopicOpts.map(function (t) {
          var isOn = prevChecked.indexOf(t) !== -1;
          return '<label class="nl-topic-card' + (isOn ? ' active' : '') + '"><input type="checkbox" name="nl-topic" value="' + RiseEscape(t) + '"' + (isOn ? ' checked' : '') + '><div><strong>' + RiseEscape(t) + '</strong></div></label>';
        }).join('');
        var cntEl = document.getElementById('nl-selected-count');
        if (cntEl) cntEl.textContent = prevChecked.length + ' of ' + allTopicOpts.length + ' selected';
      }
      var subTopicSel = document.getElementById('art-topic');
      if (subTopicSel && liveCats.length) {
        var prevSub = subTopicSel.value;
        subTopicSel.innerHTML = liveCats.map(function (c) { return '<option value="' + RiseEscape(c) + '">' + RiseEscape(c) + '</option>'; }).join('');
        if (prevSub && liveCats.indexOf(prevSub) !== -1) subTopicSel.value = prevSub;
      }
    }
    (function initCalendarWidget() {
      var timeEl = document.getElementById('today');
      if (!timeEl || timeEl.dataset.calEnhanced) return;
      timeEl.dataset.calEnhanced = '1';
      var wrap = document.createElement('div');
      wrap.className = 'rise-cal-wrap';
      var badge = document.createElement('div');
      badge.className = 'rise-cal-badge';
      badge.setAttribute('aria-hidden', 'true');
      var dow = document.createElement('span');
      dow.className = 'rise-cal-dow';
      var dayNum = document.createElement('span');
      dayNum.className = 'rise-cal-day';
      badge.appendChild(dow);
      badge.appendChild(dayNum);
      var meta = document.createElement('div');
      meta.className = 'rise-cal-meta';
      var clock = document.createElement('span');
      clock.className = 'rise-cal-time';
      timeEl.parentNode.insertBefore(wrap, timeEl);
      meta.appendChild(timeEl);
      meta.appendChild(clock);
      wrap.appendChild(badge);
      wrap.appendChild(meta);
      function tickCal() {
        var now = new Date();
        try {
          dow.textContent = now.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'Asia/Dhaka' });
          dayNum.textContent = now.toLocaleDateString('en-US', { day: 'numeric', timeZone: 'Asia/Dhaka' });
          clock.textContent = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dhaka' }) + ' BST';
        } catch (_) {
          dow.textContent = now.toLocaleDateString('en-US', { weekday: 'short' });
          dayNum.textContent = String(now.getDate());
        }
      }
      tickCal();
      setInterval(tickCal, 30000);
    })();

    /* Subpage Newsletter Modal Popup: stay on current page instead of redirecting to index.html#newsletter */
    (function initSubpageNewsletterModal() {
      if (window.__riseNlModalBound) return;
      window.__riseNlModalBound = true;
      var modal = null;
      function buildModalTopicsHtml() {
        var allItems = ['All Topics'].concat(RiseDashboardCategories());
        return allItems.map(function (topic, idx) {
          var checked = idx === 0 ? ' checked' : '';
          var activeCls = idx === 0 ? ' active' : '';
          return '<label class="rise-nl-chip' + activeCls + '"><input type="checkbox" name="rise-nl-modal-topic" value="' + RiseEscape(topic) + '"' + checked + '><span>' + RiseEscape(topic) + '</span></label>';
        }).join('');
      }
      function ensureModal() {
        if (modal) {
          var chipBoxExisting = modal.querySelector('#rise-nl-modal-topics');
          if (chipBoxExisting) chipBoxExisting.innerHTML = buildModalTopicsHtml();
          return modal;
        }
        modal = document.createElement('div');
        modal.id = 'rise-nl-modal';
        modal.className = 'rise-nl-modal-backdrop';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'rise-nl-modal-title');
        modal.innerHTML =
          '<div class="rise-nl-modal-card">' +
            '<button type="button" class="rise-nl-modal-close" aria-label="Close newsletter signup">✕</button>' +
            '<div class="rise-nl-modal-hero" aria-hidden="true">' +
              '<svg viewBox="0 0 260 190" fill="none" xmlns="http://www.w3.org/2000/svg">' +
                '<path d="M22 76 L130 14 L238 76 L238 172 Q238 184 226 184 L34 184 Q22 184 22 172 Z" fill="#FFFFFF"/>' +
                '<rect x="46" y="42" width="168" height="114" rx="10" fill="#F8FAFC" stroke="#E5E7EB" stroke-width="1.5"/>' +
                '<circle cx="66" cy="64" r="7" fill="#E2E8F0"/>' +
                '<rect x="82" y="59" width="108" height="8" rx="4" fill="#E2E8F0"/>' +
                '<rect x="58" y="82" width="144" height="7" rx="3.5" fill="#EDF2F7"/>' +
                '<rect x="58" y="98" width="124" height="7" rx="3.5" fill="#EDF2F7"/>' +
                '<path d="M22 76 L130 144 L238 76 L238 172 Q238 184 226 184 L34 184 Q22 184 22 172 Z" fill="#FFFFFF" stroke="#F1F5F9" stroke-width="1.5"/>' +
                '<path d="M26 178 L112 122 Q130 110 148 122 L234 178" fill="#FFFFFF" stroke="#F1F5F9" stroke-width="1.5"/>' +
              '</svg>' +
            '</div>' +
            '<div class="rise-nl-modal-body">' +
              '<h2 id="rise-nl-modal-title">Sign Up For<br>Our Newsletter</h2>' +
              '<p class="rise-nl-modal-sub">Pick the categories you want delivered straight to your inbox.</p>' +
              '<div class="rise-nl-modal-topics" id="rise-nl-modal-topics">' + buildModalTopicsHtml() + '</div>' +
              '<form id="rise-nl-modal-form" class="rise-nl-modal-form">' +
                '<label class="sr-only" for="rise-nl-modal-email">Your Email</label>' +
                '<input id="rise-nl-modal-email" type="email" placeholder="Your Email" required autocomplete="email">' +
                '<button type="submit" class="rise-nl-modal-submit">Sign up</button>' +
              '</form>' +
              '<p id="rise-nl-modal-status" class="rise-nl-modal-status" role="status"></p>' +
              '<p class="rise-nl-modal-note">Don’t worry, we won’t send you spam or sell your data.</p>' +
            '</div>' +
          '</div>';
        document.body.appendChild(modal);
        modal.addEventListener('change', function (ev) {
          var cb = ev.target;
          if (!cb || cb.name !== 'rise-nl-modal-topic') return;
          var allBoxes = Array.from(modal.querySelectorAll('input[name="rise-nl-modal-topic"]'));
          if (cb.value === 'All Topics' && cb.checked) {
            allBoxes.forEach(function (x) { if (x !== cb) { x.checked = false; x.parentElement.classList.remove('active'); } });
          } else if (cb.value !== 'All Topics' && cb.checked) {
            var allCb = allBoxes.find(function (x) { return x.value === 'All Topics'; });
            if (allCb) { allCb.checked = false; allCb.parentElement.classList.remove('active'); }
          }
          cb.parentElement.classList.toggle('active', cb.checked);
        });
        var closeBtn = modal.querySelector('.rise-nl-modal-close');
        var closeModal = function () {
          if (!modal.classList.contains('is-open')) return;
          modal.classList.remove('is-open');
          riseUnlockPageScroll();
        };
        modal._riseClose = closeModal;
        closeBtn.addEventListener('click', closeModal);
        modal.addEventListener('click', function (ev) { if (ev.target === modal) closeModal(); });
        document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && modal.classList.contains('is-open')) closeModal(); });
        var form = modal.querySelector('#rise-nl-modal-form');
        var statusEl = modal.querySelector('#rise-nl-modal-status');
        form.addEventListener('submit', async function (ev) {
          ev.preventDefault();
          if (!form.reportValidity()) return;
          var emailEl = modal.querySelector('#rise-nl-modal-email');
          var addr = emailEl ? emailEl.value.trim() : '';
          var chosen = Array.from(modal.querySelectorAll('input[name="rise-nl-modal-topic"]:checked')).map(function (c) { return c.value; });
          var activeTopics = chosen.length ? chosen : ['All Topics'];
          var btn = form.querySelector('button[type="submit"]');
          if (btn) btn.disabled = true;
          if (statusEl) statusEl.textContent = 'Subscribing…';
          try {
            if (!window.RiseNewsroom || typeof window.RiseNewsroom.addSubscriber !== 'function') {
              throw new Error('Subscription could not be saved right now. Please try again shortly.');
            }
            var subscribed = await window.RiseNewsroom.addSubscriber(addr, window.RisePagePath(), activeTopics);
            var warningMsg = subscribed && typeof subscribed === 'object' ? (subscribed.warning || '') : '';
            form.reset();
            if (statusEl) statusEl.textContent = '';
            closeModal();
            if (typeof showNewsletterSuccessPopup === 'function') {
              showNewsletterSuccessPopup(addr, activeTopics, warningMsg);
            }
          } catch (err) {
            if (statusEl) statusEl.textContent = (err && err.message) || 'Could not save subscription. Please try again.';
          } finally {
            if (btn) btn.disabled = false;
          }
        });
        return modal;
      }
      /* Capture phase + stopPropagation: the Lenis anchor handler and the
         menu/sidebar anchor handlers are bound on the link itself, so a
         bubble-phase document handler ran after them -- the popup opened
         AND the page behind it scrolled to #newsletter. Intercepting in
         capture phase means no anchor handler ever sees this click. */
      document.addEventListener('click', function (ev) {
        var link = ev.target && ev.target.closest ? ev.target.closest('a[href="#newsletter"], a[href*="index.html#newsletter"]') : null;
        if (!link) return;
        ev.preventDefault();
        ev.stopPropagation();
        /* A subscribe link inside a menu: close the menu (which stopped
           Lenis) before locking, so unlock cannot strand a stopped page. */
        if (link.closest('#site-menu') && typeof hideSiteMenu === 'function') hideSiteMenu();
        if (link.closest('#mobile-sidebar') && typeof hideMobileSidebar === 'function') hideMobileSidebar();
        var m = ensureModal();
        if (!m.classList.contains('is-open')) {
          riseLockPageScroll();
          m.classList.add('is-open');
        }
        var inp = m.querySelector('#rise-nl-modal-email');
        if (inp) setTimeout(function () { inp.focus({ preventScroll: true }); }, 80);
      }, true);
    })();
    (function initMobileTopicMore() {
      var btn = document.getElementById('home-cat-more-btn');
      var grid = document.getElementById('home-cat-bento-grid');
      if (!btn || !grid || btn.dataset.bound) return;
      btn.dataset.bound = '1';
      btn.addEventListener('click', function () {
        var open = grid.classList.toggle('is-expanded');
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
        btn.textContent = open ? 'Show less ↑' : 'More topics ↓';
      });
    })();
    var leadSection = document.getElementById('leadership');
    if (leadSection) {
      var lcfg = st.aboutLeadershipConfig || { hideSection: false, hiddenIds: [] };
      var hiddenMap = {};
      (Array.isArray(lcfg.hiddenIds) ? lcfg.hiddenIds : []).forEach(function (id) { hiddenMap[id] = true; });
      var cards = Array.from(leadSection.querySelectorAll('[data-leader-id]'));
      var visibleCards = 0;
      cards.forEach(function (card) {
        var cid = card.getAttribute('data-leader-id');
        var isHidden = Boolean(lcfg.hideSection || hiddenMap[cid]);
        card.hidden = isHidden;
        card.style.display = isHidden ? 'none' : '';
        if (!isHidden) visibleCards += 1;
      });
      var hideWhole = Boolean(lcfg.hideSection || (cards.length > 0 && visibleCards === 0));
      leadSection.hidden = hideWhole;
      leadSection.style.display = hideWhole ? 'none' : '';
    }
    var hideAds = Boolean(st && (st.hideAdPlacements || (st.partnershipConfig && st.partnershipConfig.hideAdPlacements)))
      && window.RisePagePath() !== 'newsroom-secret.html';
    document.documentElement.classList.toggle('rise-ads-hidden', hideAds);
    document.querySelectorAll(
      '.ad-slot, .ad-row, [data-ad-placement], [data-article-sidebar-ad], [data-articles-ad], ' +
      '.story-inline-ad, .story-bottom-ad, .story-sidebar-ad, #nr-lower-ad-slot'
    ).forEach(function (el) {
      if (hideAds) {
        el.setAttribute('data-rise-ad-hidden', '1');
        el.hidden = true;
        el.style.setProperty('display', 'none', 'important');
      } else if (el.getAttribute('data-rise-ad-hidden') === '1') {
        el.removeAttribute('data-rise-ad-hidden');
        el.style.removeProperty('display');
        // Managed article/story slots stay hidden while they have no active
        // campaign content; unhiding must not reveal an empty box.
        var isManagedSlot = el.hasAttribute('data-ad-placement') || el.hasAttribute('data-article-sidebar-ad');
        var hasContent = el.childElementCount > 0 || (el.textContent || '').trim().length > 0;
        el.hidden = isManagedSlot && !hasContent;
      }
    });
    if (typeof window.__RiseRefreshReveals === 'function') window.__RiseRefreshReveals();
  }
  window.RiseRenderers.push(renderTail);
  renderTail();
})();

/* Inside The Rise nav dropdown: hover (desktop) + click, outside/Esc closes */
(function () {
  var dropdowns = document.querySelectorAll('.nav-inside-dropdown');
  if (!dropdowns.length) return;
  dropdowns.forEach(function (dropdown) {
    var btn = dropdown.querySelector('.nav-drop-btn');
    if (!btn) return;
    var closeTimer = null;
    var pinned = false;
    var menu = dropdown.querySelector('.nav-drop-menu');
    function placeMenu() {
      /* Mobile: the link row scrolls sideways (overflow-x:auto), which
         clips an absolutely-positioned menu to invisibility. Anchor the
         menu fixed to the viewport under the button instead. */
      if (!menu) return;
      if (window.innerWidth <= 768) {
        var rect = btn.getBoundingClientRect();
        menu.style.setProperty('--rise-drop-top', Math.round(rect.bottom + 8) + 'px');
      } else {
        menu.style.removeProperty('--rise-drop-top');
      }
    }
    function open() {
      if (closeTimer) { window.clearTimeout(closeTimer); closeTimer = null; }
      placeMenu();
      dropdown.classList.add('is-open');
      btn.setAttribute('aria-expanded', 'true');
    }
    function close() {
      pinned = false;
      dropdown.classList.remove('is-open');
      btn.setAttribute('aria-expanded', 'false');
    }
    function scheduleClose() {
      if (pinned) return;
      closeTimer = window.setTimeout(close, 180);
    }
    dropdown.addEventListener('mouseenter', function () {
      if (window.innerWidth > 580) open();
    });
    dropdown.addEventListener('mouseleave', function () {
      if (window.innerWidth > 580) scheduleClose();
    });
    btn.addEventListener('click', function (event) {
      event.stopPropagation();
      if (dropdown.classList.contains('is-open') && pinned) close();
      else { pinned = true; open(); }
    });
    dropdown.querySelectorAll('.nav-drop-menu a').forEach(function (link) {
      link.addEventListener('click', close);
    });
    document.addEventListener('click', function (event) {
      if (!dropdown.contains(event.target)) close();
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && dropdown.classList.contains('is-open')) {
        close();
        btn.focus();
      }
    });
    window.addEventListener('resize', function () {
      if (dropdown.classList.contains('is-open')) placeMenu();
    });
    window.addEventListener('scroll', function () {
      if (dropdown.classList.contains('is-open')) placeMenu();
    }, { passive: true });
  });
})();

/* Live visitor counter (privacy-light, own Supabase counter).
   A random 64-hex visitor id lives in localStorage -- no fingerprinting,
   no IP, no personal data. Counting happens ONLY on therisebd.com public
   pages (never localhost/file/newsroom admin), one record_visit RPC per
   page load; the database upserts per visitor per Asia/Dhaka day, so
   unique visitors count once a day while page_views keep rising.
   The stat card (homepage + About) reads site_visit_stats and polls
   every 30s + on focus. Before the migration runs, the card honestly
   shows "— / Visitor counting starts after setup." -- never fake numbers. */
(function () {
  var host = (location.hostname || '').toLowerCase();
  var isLiveSite = host === 'therisebd.com' || host === 'www.therisebd.com';
  var isAdmin = /newsroom/i.test(location.pathname);
  var isBot = /bot|crawl|spider|slurp|headless|lighthouse|pingdom|uptime/i.test(navigator.userAgent || '');
  var numEls = document.querySelectorAll('[data-stat-visitors]');
  var subEls = document.querySelectorAll('[data-stat-visitors-sub]');

  function fmt(n) {
    try { return Number(n).toLocaleString('en-US'); } catch (_) { return String(n); }
  }
  function showSetup() {
    numEls.forEach(function (el) { el.textContent = '—'; });
    subEls.forEach(function (el) { el.textContent = 'Visitor counting starts after setup.'; });
  }
  function showStats(stats) {
    if (!stats || stats.total_unique_visitors == null) { showSetup(); return; }
    numEls.forEach(function (el) {
      var target = Number(stats.total_unique_visitors);
      var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!el.dataset.counted && !reduce && target > 0) {
        el.dataset.counted = '1';
        var start = performance.now(), dur = 1250;
        var tick = function (now) {
          var p = Math.min(1, (now - start) / dur);
          var eased = 1 - Math.pow(1 - p, 3);
          el.textContent = fmt(Math.round(target * eased));
          if (p < 1) requestAnimationFrame(tick); else el.textContent = fmt(target);
        };
        requestAnimationFrame(tick);
      } else {
        el.textContent = fmt(stats.total_unique_visitors);
      }
    });
    subEls.forEach(function (el) {
      var parts = [fmt(stats.today_unique_visitors || 0) + ' today'];
      if (stats.month_unique_visitors != null) parts.push(fmt(stats.month_unique_visitors) + ' this month');
      el.textContent = parts.join(' · ') + ' · updated live';
    });
  }
  function bridge() {
    return (window.RiseSupabase && typeof window.RiseSupabase.restFetch === 'function')
      ? window.RiseSupabase : null;
  }
  function fetchStats() {
    var sb = bridge();
    if (!sb || !numEls.length) return Promise.resolve(null);
    return sb.restFetch('site_visit_stats?select=total_unique_visitors,today_unique_visitors,month_unique_visitors,total_page_views')
      .then(function (rows) { showStats(Array.isArray(rows) ? rows[0] : rows); })
      .catch(function () {
        /* Pre-v2 view has no month column yet: fall back to lifetime+today. */
        return sb.restFetch('site_visit_stats?select=total_unique_visitors,today_unique_visitors,total_page_views')
          .then(function (rows) { showStats(Array.isArray(rows) ? rows[0] : rows); })
          .catch(function () { showSetup(); });
      });
  }
  function visitorHash() {
    var key = 'rise-visitor-id';
    try {
      var existing = localStorage.getItem(key);
      if (existing && /^[a-f0-9]{64}$/.test(existing)) return existing;
      var bytes = new Uint8Array(32);
      (window.crypto || {}).getRandomValues
        ? window.crypto.getRandomValues(bytes)
        : bytes.forEach(function (_, i) { bytes[i] = Math.floor(Math.random() * 256); });
      var hex = Array.from(bytes, function (b) { return b.toString(16).padStart(2, '0'); }).join('');
      localStorage.setItem(key, hex);
      return hex;
    } catch (_) { return null; }
  }
  function recordVisit() {
    var sb = bridge();
    if (!sb || !isLiveSite || isAdmin || isBot) return Promise.resolve(null);
    var hash = visitorHash();
    if (!hash) return Promise.resolve(null);
    return sb.restFetch('rpc/record_visit', {
      method: 'POST', body: { p_visitor_hash: hash }
    }).catch(function () { /* counting not set up yet: stay silent */ });
  }

  recordVisit().then(fetchStats);
  if (numEls.length) {
    setInterval(function () { if (!document.hidden) fetchStats(); }, 30000);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) fetchStats();
    });
    window.addEventListener('focus', fetchStats);
  }
})();


/* ===== Pro1: live search overlay, mobile bottom nav, image rules ===== */
(function () {
  if (/newsroom-secret/.test(location.pathname)) return;
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function norm(v) { return String(v || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, ''); }
  function highlight(text, q) {
    var t = String(text || ''), i = norm(t).indexOf(norm(q));
    if (!q || i < 0) return esc(t);
    return esc(t.slice(0, i)) + '<mark>' + esc(t.slice(i, i + q.length)) + '</mark>' + esc(t.slice(i + q.length));
  }
  function categories() { return RiseDashboardCategories(); }
  function plain(v) { return String(v == null ? '' : v).replace(/<[^>]+>/g, ' '); }
  function tagText(item) {
    return Array.isArray(item.tags) ? item.tags.join(' ') : plain(item.tags || '');
  }
  function sourceText(item) {
    if (!Array.isArray(item.sources)) return plain(item.sources || '');
    return item.sources.map(function (s) { return s && typeof s === 'object' ? (s.label || '') : plain(s); }).join(' ');
  }
  function searchIndex() {
    var items = [];
    (typeof newsArticles !== 'undefined' ? newsArticles : []).forEach(function (a) {
      items.push({ kind: 'Article', title: a.headline || '', sub: [a.topic, a.author].filter(Boolean).join(' · '),
        href: RiseArticleUrl(a),
        hay: norm(plain([a.headline, a.dek, a.topic, a.author, a.affiliation, tagText(a),
          (a.body || []).join(' '), sourceText(a)].join(' '))) });
    });
    (typeof stories !== 'undefined' ? stories : []).forEach(function (st) {
      items.push({ kind: 'Spotlight', title: st.name || '', sub: [st.category, st.achievement].filter(Boolean).join(' · '),
        href: RiseStoryUrl(st),
        hay: norm(plain([st.name, st.headline, st.category, st.cats, st.achievement, st.summary,
          tagText(st), (st.body || []).join(' '), sourceText(st)].join(' '))) });
    });
    var authors = (typeof newsAuthors !== 'undefined' && newsAuthors) ? newsAuthors : {};
    Object.keys(authors).forEach(function (id) {
      var au = authors[id] || {};
      if (!au.name) return;
      items.push({ kind: 'Author', title: au.name, sub: [au.role, au.location || au.institution].filter(Boolean).join(' · '),
        href: 'author.html?id=' + encodeURIComponent(au.id || id),
        hay: norm(plain([au.name, au.role, au.location, au.institution, au.bio,
          (au.history || []).join(' ')].join(' '))) });
    });
    categories().forEach(function (c) {
      items.push({ kind: 'Category', title: c, sub: 'Browse articles in this category',
        href: 'articles.html?category=' + encodeURIComponent(c), hay: norm(c) });
    });
    return items;
  }
  function runSearch(q) {
    q = String(q || '').trim();
    if (!q) return [];
    var terms = norm(q).split(/\s+/).filter(Boolean);
    return searchIndex().map(function (item) {
      var score = 0, title = norm(item.title);
      for (var i = 0; i < terms.length; i++) {
        var term = terms[i];
        if (title.indexOf(term) === 0) score += 5;
        else if (title.indexOf(term) > -1) score += 3;
        else if (item.hay.indexOf(term) > -1) score += 1;
        else return null; /* every term must match somewhere */
      }
      return { item: item, score: score };
    }).filter(Boolean)
      .sort(function (a, b) { return b.score - a.score; })
      .slice(0, 12).map(function (r) { return r.item; });
  }
  window.RiseSearch = { run: runSearch, slugify: RiseSlugify };

  /* --- overlay --- */
  var overlay = document.createElement('div');
  overlay.className = 'rise-search-overlay'; overlay.hidden = true;
  overlay.innerHTML =
    '<div class="rise-search-backdrop" data-close="1"></div>' +
    '<div class="rise-search-box" role="dialog" aria-modal="true" aria-label="Search The Rise">' +
    '<div class="rise-search-head"><span aria-hidden="true">⌕</span>' +
    '<input type="search" id="rise-live-search" placeholder="Search articles, spotlights, categories…" autocomplete="off" aria-label="Search The Rise">' +
    '<button type="button" class="rise-search-close" data-close="1" aria-label="Close search">✕</button></div>' +
    '<div class="rise-search-results" id="rise-search-results" role="listbox"></div></div>';
  document.body.appendChild(overlay);
  var input = overlay.querySelector('#rise-live-search');
  var resultsBox = overlay.querySelector('#rise-search-results');
  var activeIdx = -1, currentResults = [], debounce = null, lastFocus = null;

  function recentSearches() {
    try { return JSON.parse(localStorage.getItem('rise-recent-searches') || '[]'); } catch (e) { return []; }
  }
  function saveRecent(q) {
    if (!q) return;
    try {
      var list = recentSearches().filter(function (x) { return norm(x) !== norm(q); });
      list.unshift(q); localStorage.setItem('rise-recent-searches', JSON.stringify(list.slice(0, 6)));
    } catch (e) {}
  }
  function renderSuggestions() {
    currentResults = []; activeIdx = -1;
    var recent = recentSearches();
    var latest = (typeof newsArticles !== 'undefined' ? newsArticles : []).slice(0, 3);
    var html = '';
    if (recent.length) {
      html += '<p class="rise-search-label">Recent searches</p><div class="rise-search-chips">' +
        recent.map(function (q) { return '<button type="button" class="rise-search-chip" data-q="' + esc(q) + '">' + esc(q) + '</button>'; }).join('') + '</div>';
    }
    html += '<p class="rise-search-label">Popular categories</p><div class="rise-search-chips">' +
      categories().slice(0, 8).map(function (c) { return '<button type="button" class="rise-search-chip" data-q="' + esc(c) + '">' + esc(c) + '</button>'; }).join('') + '</div>';
    if (latest.length) {
      html += '<p class="rise-search-label">Latest articles</p>' + latest.map(function (a) {
        return '<a class="rise-search-item" href="' + esc(RiseArticleUrl(a)) + '"><span class="rise-search-kind">Article</span><span class="rise-search-text"><strong>' + esc(a.headline) + '</strong><small>' + esc(a.topic || '') + '</small></span></a>';
      }).join('');
    }
    resultsBox.innerHTML = html;
    resultsBox.querySelectorAll('[data-q]').forEach(function (chip) {
      chip.addEventListener('click', function () { input.value = chip.getAttribute('data-q'); renderResults(); input.focus(); });
    });
  }
  function renderResults() {
    var q = input.value.trim();
    if (!q) { renderSuggestions(); return; }
    currentResults = runSearch(q); activeIdx = currentResults.length ? 0 : -1;
    if (!currentResults.length) {
      resultsBox.innerHTML = '<div class="rise-search-empty"><strong>No results for “' + esc(q) + '”</strong><p>Try a name, topic or category — for example “Health” or “Nasir”.</p></div>';
      return;
    }
    resultsBox.innerHTML = currentResults.map(function (item, i) {
      return '<a class="rise-search-item' + (i === activeIdx ? ' active' : '') + '" role="option" href="' + esc(item.href) + '">' +
        '<span class="rise-search-kind">' + esc(item.kind) + '</span>' +
        '<span class="rise-search-text"><strong>' + highlight(item.title, q) + '</strong><small>' + highlight(item.sub, q) + '</small></span></a>';
    }).join('');
    resultsBox.querySelectorAll('.rise-search-item').forEach(function (el) {
      el.addEventListener('click', function () { saveRecent(q); });
    });
  }
  function setActive(i) {
    var items = resultsBox.querySelectorAll('.rise-search-item');
    if (!items.length) return;
    activeIdx = (i + items.length) % items.length;
    items.forEach(function (el, idx) { el.classList.toggle('active', idx === activeIdx); });
    items[activeIdx].scrollIntoView({ block: 'nearest' });
  }
  function openSearch(prefill) {
    lastFocus = document.activeElement;
    overlay.hidden = false;
    document.body.classList.add('rise-search-open');
    if (typeof prefill === 'string') input.value = prefill;
    renderResults();
    setTimeout(function () { input.focus(); input.select(); }, 30);
  }
  function closeSearch() {
    overlay.hidden = true;
    document.body.classList.remove('rise-search-open');
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  window.RiseOpenSearch = openSearch;
  overlay.querySelectorAll('[data-close]').forEach(function (el) { el.addEventListener('click', closeSearch); });
  input.addEventListener('input', function () {
    clearTimeout(debounce); debounce = setTimeout(renderResults, 120);
  });
  input.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(activeIdx + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(activeIdx - 1); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      var items = resultsBox.querySelectorAll('.rise-search-item');
      if (items[activeIdx]) { saveRecent(input.value.trim()); location.href = items[activeIdx].getAttribute('href'); }
    } else if (e.key === 'Escape') closeSearch();
  });
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openSearch(''); }
    else if (e.key === 'Escape' && !overlay.hidden) closeSearch();
  });
  var toggle = document.querySelector('#search-toggle');
  if (toggle) toggle.addEventListener('click', function (e) {
    e.preventDefault(); e.stopImmediatePropagation(); openSearch('');
  }, true);
  ['#menu-search', '#mobile-sidebar-search'].forEach(function (sel) {
    var el = document.querySelector(sel);
    if (el) el.addEventListener('focus', function () {
      var menu = document.querySelector('#site-menu'), side = document.querySelector('#mobile-sidebar');
      if (menu) menu.hidden = true;
      if (side) { side.hidden = true; side.classList.remove('open'); }
      var bd = document.querySelector('#mobile-sidebar-backdrop'); if (bd) bd.hidden = true;
      document.body.classList.remove('menu-open', 'mobile-sidebar-open');
      openSearch(el.value || '');
    });
  });

  /* --- mobile bottom nav --- */
  var page = (location.pathname.split('/').pop() || 'index.html').toLowerCase();
  if (/^\/(article|story)\//.test(location.pathname)) page = location.pathname.split('/')[1] + '.html';
  function navItem(href, label, icon, match) {
    var active = match.indexOf(page) > -1;
    return '<a class="rise-bottom-item' + (active ? ' active' : '') + '" href="' + href + '"' +
      (active ? ' aria-current="page"' : '') + '><span aria-hidden="true">' + icon + '</span><small>' + label + '</small></a>';
  }
  var bar = document.createElement('nav');
  bar.className = 'rise-bottom-nav'; bar.setAttribute('aria-label', 'Mobile navigation');
  bar.innerHTML =
    navItem('index.html', 'Home', '⌂', ['index.html', '']) +
    navItem('articles.html', 'Articles', '▤', ['articles.html', 'article.html']) +
    navItem('spotlights.html', 'Spotlights', '★', ['spotlights.html', 'story.html']) +
    '<button type="button" class="rise-bottom-item" id="rise-bottom-search"><span aria-hidden="true">⌕</span><small>Search</small></button>' +
    '<button type="button" class="rise-bottom-item" id="rise-bottom-menu"><span aria-hidden="true">☰</span><small>Menu</small></button>';
  document.body.appendChild(bar);
  bar.querySelector('#rise-bottom-search').addEventListener('click', function () { openSearch(''); });
  bar.querySelector('#rise-bottom-menu').addEventListener('click', function () {
    var mt = document.querySelector('#menu-toggle');
    if (mt) mt.click();
  });

  /* --- image rules --- */
  function enhanceImages(root) {
    (root || document).querySelectorAll('img:not([data-rise-img])').forEach(function (img) {
      img.setAttribute('data-rise-img', '1');
      var isBrand = /logo|favicon|masthead/i.test((img.className || '') + ' ' + (img.getAttribute('src') || ''));
      if (!img.hasAttribute('loading')) img.loading = isBrand ? 'eager' : 'lazy';
      img.decoding = 'async';
      if (!img.getAttribute('alt')) {
        var card = img.closest('article, figure, section');
        var head = card && card.querySelector('h1,h2,h3');
        img.alt = head ? head.textContent.trim().slice(0, 140) : 'The Rise';
      }
      var inCard = img.closest('.news-card-media, .latest-card, .home-dispatch-media, .cat-article-media, .news-card, .sp-hang-card');
      if (inCard && !img.hasAttribute('width')) { img.setAttribute('width', '1600'); img.setAttribute('height', '900'); }
      img.addEventListener('error', function () {
        img.classList.add('rise-img-broken');
        var wrap = img.closest('.news-card-media, .spotlight-portrait, figure');
        if (wrap) wrap.classList.add('rise-img-fallback');
        img.remove();
      }, { once: true });
      var fig = img.closest('figure');
      if (fig && img.dataset.credit && !fig.querySelector('.rise-img-credit')) {
        var credit = document.createElement('span');
        credit.className = 'rise-img-credit'; credit.textContent = img.dataset.credit;
        (fig.querySelector('figcaption') || fig).appendChild(credit);
      }
    });
  }
  enhanceImages(document);
  if (window.MutationObserver) {
    var pending = false;
    new MutationObserver(function () {
      if (pending) return; pending = true;
      setTimeout(function () { pending = false; enhanceImages(document); }, 250);
    }).observe(document.body, { childList: true, subtree: true });
  }
  if (window.RiseRenderers) window.RiseRenderers.push(function () { setTimeout(function () { enhanceImages(document); }, 50); });
})();
