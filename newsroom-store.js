"use strict";

/* The Rise BD Newsroom — Unified Local Store, Publishing & Analytics */
(function () {
  // A public tab must not overwrite an editor's queues or paused campaigns.
  var adminCache = !!document.getElementById('nr-lock-screen');
  var STORAGE_KEY = adminCache ? 'rise_newsroom_admin_v2' : 'rise_newsroom_v1';
  function cacheStorage() { return adminCache ? sessionStorage : localStorage; }
  var SESSION_VISITED_KEY = 'rise_session_visited_v1';

  function todayIso() {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    } catch (e) {
      return new Date().toISOString().slice(0, 10);
    }
  }

  function formatDisplayDate(iso) {
    try {
      return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Dhaka' }).format(iso ? new Date(iso) : new Date());
    } catch (e) {
      return new Date().toDateString();
    }
  }

  function defaultState() {
    return {
      articlesQueue: [],
      nominationsQueue: [],
      adsQueue: [],
      subscribers: [],
      publishedArticles: [],
      publishedStories: [],
      deletedArticleIds: [],
      deletedStoryIds: [],
      featuredSpotlightId: 'nasir',
      customAuthors: {},
      deletedAuthorIds: [],
      adPlacements: {},
      adCampaigns: [],
      tickerItems: [],
      auditLog: [],
      riseSelectIds: [],
      partnershipConfig: {
        stats: [
          { val: 'Bangladesh-First', lbl: 'Youth, Researchers & Builders' },
          { val: '100% Verified', lbl: 'Human-Checked Editorial Context' },
          { val: 'Web + Social', lbl: 'Website, Facebook, LinkedIn & IG' },
          { val: 'Direct Desk', lbl: 'Fast Email & WhatsApp Booking' }
        ],
        collabs: null
      },
      socialLinks: {
        facebook: 'https://www.facebook.com/',
        linkedin: 'https://www.linkedin.com/',
        instagram: 'https://www.instagram.com/',
        youtube: 'https://www.youtube.com/',
        x: 'https://x.com/'
      },
      popup: null,
      customSections: [],
      campaigns: [],
      team: [],
      analytics: {
        totalVisits: 0,
        totalImpressions: 0,
        uniqueVisitors: 0,
        daily: {},
        pageViews: {},
        articleReads: {},
        storyReads: {}
      },
      recycleBin: [],
      jobCirculars: [],
      ambassadorCirculars: [],
      aboutLeadershipConfig: { hideSection: false, hiddenIds: [] },
      hideAdPlacements: false,
      articleCategories: null,
      maintenanceMode: { enabled: false, launchDate: '', headline: '', message: '' },
      cloudLoaded: {}
    };
  }

  var draft = null;
  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function load() {
    if (draft) return clone(draft);
    try {
      var raw = cacheStorage().getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      var parsed = JSON.parse(raw);
      if (!adminCache) ['articlesQueue','nominationsQueue','adsQueue','subscribers','team','recycleBin','auditLog','campaigns'].forEach(function (key) { parsed[key] = []; });
      var def = defaultState();
      return {
        articlesQueue: Array.isArray(parsed.articlesQueue) ? parsed.articlesQueue : [],
        nominationsQueue: Array.isArray(parsed.nominationsQueue) ? parsed.nominationsQueue : [],
        adsQueue: Array.isArray(parsed.adsQueue) ? parsed.adsQueue : [],
        subscribers: Array.isArray(parsed.subscribers) ? parsed.subscribers : [],
        publishedArticles: Array.isArray(parsed.publishedArticles) ? parsed.publishedArticles : [],
        publishedStories: Array.isArray(parsed.publishedStories) ? parsed.publishedStories : [],
        deletedArticleIds: Array.isArray(parsed.deletedArticleIds) ? parsed.deletedArticleIds : [],
        deletedStoryIds: Array.isArray(parsed.deletedStoryIds) ? parsed.deletedStoryIds : [],
        featuredSpotlightId: parsed.featuredSpotlightId || '',
        customAuthors: parsed.customAuthors && typeof parsed.customAuthors === 'object' ? parsed.customAuthors : {},
        deletedAuthorIds: Array.isArray(parsed.deletedAuthorIds) ? parsed.deletedAuthorIds : [],
        adPlacements: parsed.adPlacements && typeof parsed.adPlacements === 'object' ? parsed.adPlacements : {},
        adCampaigns: Array.isArray(parsed.adCampaigns) ? parsed.adCampaigns : [],
        tickerItems: Array.isArray(parsed.tickerItems) ? parsed.tickerItems : [],
        auditLog: Array.isArray(parsed.auditLog) ? parsed.auditLog : [],
        riseSelectIds: Array.isArray(parsed.riseSelectIds) ? parsed.riseSelectIds : [],
        partnershipConfig: parsed.partnershipConfig && typeof parsed.partnershipConfig === 'object' ? parsed.partnershipConfig : def.partnershipConfig,
        socialLinks: parsed.socialLinks && typeof parsed.socialLinks === 'object' ? Object.assign(def.socialLinks, parsed.socialLinks) : def.socialLinks,
        popup: parsed.popup || null,
        customSections: Array.isArray(parsed.customSections) ? parsed.customSections : [],
        campaigns: Array.isArray(parsed.campaigns) ? parsed.campaigns : [],
        team: Array.isArray(parsed.team) ? parsed.team.map(function (t) { var clean = Object.assign({}, t); delete clean.password; return clean; }) : [],
        analytics: Object.assign(def.analytics, parsed.analytics || {}),
        recycleBin: Array.isArray(parsed.recycleBin) ? parsed.recycleBin : [],
        jobCirculars: Array.isArray(parsed.jobCirculars) ? parsed.jobCirculars : [],
        ambassadorCirculars: Array.isArray(parsed.ambassadorCirculars) ? parsed.ambassadorCirculars : [],
        aboutLeadershipConfig: parsed.aboutLeadershipConfig && typeof parsed.aboutLeadershipConfig === 'object' ? parsed.aboutLeadershipConfig : def.aboutLeadershipConfig,
        hideAdPlacements: !!parsed.hideAdPlacements,
        articleCategories: Array.isArray(parsed.articleCategories) ? parsed.articleCategories : null,
        maintenanceMode: parsed.maintenanceMode && typeof parsed.maintenanceMode === 'object' ? parsed.maintenanceMode : def.maintenanceMode,
        cloudLoaded: parsed.cloudLoaded || {}
      };
    } catch (e) {
      return defaultState();
    }
  }

  function save(state) {
    if (draft) { draft = clone(state); return true; }
    try {
      cacheStorage().setItem(STORAGE_KEY, JSON.stringify(state));
      return true;
    } catch (e) {
      return false;
    }
  }

  function slugify(str) {
    return String(str || 'item').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || ('item-' + Date.now());
  }

  /* Slug must stay stable across renames and unique across other items:
     preserve an existing slug, otherwise slugify and suffix -2, -3, ...
     until it does not collide with a different item's slug. */
  function uniqueSlug(base, selfId, list) {
    var root = slugify(base).slice(0, 80) || 'item';
    var taken = {};
    (list || []).forEach(function (x) { if (x && x.id !== selfId && x.slug) taken[String(x.slug)] = true; });
    if (!taken[root]) return root;
    for (var i = 2; i < 1000; i++) {
      var suffix = '-' + i;
      var cand = root.slice(0, 80 - suffix.length) + suffix;
      if (!taken[cand]) return cand;
    }
    return root.slice(0, 60) + '-' + Date.now();
  }

  function cleanSources(value) {
    var arr = Array.isArray(value) ? value : (value ? [{ label: 'Source / Reference', url: value }] : []);
    return arr.map(function (x) {
      if (!x) return null;
      if (typeof x === 'string') return x.trim() ? { label: 'Source / Reference', url: x.trim() } : null;
      var url = String(x.url || '').trim();
      if (!url) return null;
      return { label: String(x.label || 'Source / Reference').trim() || 'Source / Reference', url: url };
    }).filter(Boolean);
  }

  /* Public location from a nominator's full address: city/region only.
     Drops house/road/village/postal segments, keeps the last two
     remaining segments (e.g. "House 5, Road 2, Dhanmondi, Dhaka" -> "Dhaka";
     "Senbag, Noakhali" stays "Senbag, Noakhali"). */
  function publicLocation(address) {
    var parts = String(address || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
    var detailed = /\d|house|road|street|lane|avenue|block|sector|village|para|moholla|post\b|p\.o\.|holding|floor|flat|ward|union|upazila/i;
    var kept = parts.filter(function (x) { return !detailed.test(x); });
    if (!kept.length) kept = parts.slice(-1);
    var loc = kept.slice(-2).join(', ');
    return loc || 'Bangladesh';
  }
  function stripAddress(text, address, location) {
    var out = String(text || '');
    var full = String(address || '').trim();
    if (full && out.indexOf(full) !== -1) out = out.split(full).join(location);
    /* Also remove any detailed segment (house/road/...) quoted on its own. */
    full.split(',').map(function (x) { return x.trim(); }).filter(function (x) {
      return x.length > 3 && /\d|house|road|street|lane|holding|floor|flat/i.test(x);
    }).forEach(function (seg) {
      if (out.indexOf(seg) !== -1) out = out.split(seg).join(location);
    });
    return out;
  }

  function topicToBadge(topic) {
    var t = String(topic || '').toLowerCase();
    if (t.indexOf('ai') !== -1 || t.indexOf('tech') !== -1) return 'tech';
    if (t.indexOf('science') !== -1 || t.indexOf('climate') !== -1) return 'science';
    if (t.indexOf('startup') !== -1 || t.indexOf('business') !== -1) return 'business';
    if (t.indexOf('education') !== -1) return 'education';
    return 'policy';
  }

  function submitArticle(payload) {
    var state = load();
    var id = payload.id || crypto.randomUUID();
    var entry = {
      id: id,
      status: 'pending',
      submittedAt: new Date().toISOString(),
      author: payload.author || 'Anonymous',
      email: payload.email || '',
      whatsapp: payload.whatsapp || '',
      affiliation: payload.affiliation || 'Contributor · Bangladesh',
      topic: payload.topic || 'Policy & Society',
      city: payload.city || 'Dhaka',
      headline: payload.headline || 'Untitled Article',
      dek: payload.summary || '',
      bodyText: payload.bodyText || '',
      sources: payload.sources || '',
      imageNames: payload.imageNames || 'None attached'
    };
    state.articlesQueue.unshift(entry);
    save(state);
    return entry;
  }

  function submitNomination(payload) {
    var state = load();
    var id = payload.id || crypto.randomUUID();
    var entry = {
      id: id,
      status: 'pending',
      submittedAt: new Date().toISOString(),
      name: payload.name || 'Unnamed Achiever',
      email: payload.email || '',
      whatsapp: payload.whatsapp || '',
      address: payload.address || 'Bangladesh',
      category: payload.category || 'Research',
      achievement: payload.achievement || 'Community Recognition',
      headline: payload.headline || payload.name,
      bodyText: payload.bodyText || '',
      proofLink: payload.proofLink || '',
      photoNames: payload.photoNames || 'None',
      proofNames: payload.proofNames || 'None'
    };
    state.nominationsQueue.unshift(entry);
    save(state);
    return entry;
  }

  function submitAd(payload) {
    var state = load();
    var entry = {
      id: 'ad-' + Date.now(),
      status: 'new',
      submittedAt: new Date().toISOString(),
      name: payload.name || '',
      company: payload.company || '',
      slot: payload.slot || 'General Sponsorship',
      message: payload.message || ''
    };
    state.adsQueue.unshift(entry);
    save(state);
    return entry;
  }

  function addSubscriber(email, source, topics) {
    var clean = String(email || '').trim().toLowerCase();
    if (!clean) return null;
    var chosen = Array.isArray(topics) && topics.length ? topics : ['Latest Stories'];
    var state = load();
    var existing = state.subscribers.find(function (s) { return s.email === clean; });
    if (existing) {
      existing.topics = chosen;
    } else {
      state.subscribers.unshift({
        id: 'sub-' + Date.now(),
        email: clean,
        source: source || window.location.pathname,
        topics: chosen,
        subscribedAt: new Date().toISOString()
      });
    }
    save(state);
    return clean;
  }

  function acceptArticle(id) {
    var state = load();
    var item = state.articlesQueue.find(function (a) { return a.id === id; });
    if (!item) return false;
    item.status = 'published';
    item.reviewedAt = new Date().toISOString();

    var paragraphs = String(item.bodyText || '').split(/\n\s*\n/).map(function (p) { return p.trim(); }).filter(Boolean);
    if (!paragraphs.length) paragraphs = [item.dek || item.headline];
    var wordCount = String(item.bodyText || '').trim().split(/\s+/).filter(Boolean).length;
    var readMins = Math.max(2, Math.ceil(wordCount / 180));

    var priorPub = state.publishedArticles.find(function (p) { return p.id === item.id; });
    var published = {
      id: item.id,
      slug: (priorPub && priorPub.slug) ? priorPub.slug : uniqueSlug(item.headline, item.id, state.publishedArticles),
      topic: item.topic || 'Policy & Society',
      badgeClass: topicToBadge(item.topic),
      headline: item.headline,
      dek: item.dek || paragraphs[0],
      authorId: (priorPub && priorPub.authorId) || '',
      author: item.author,
      affiliation: item.affiliation || (item.city ? item.city + ', Bangladesh' : 'Bangladesh'),
      date: (priorPub && priorPub.date) || formatDisplayDate(),
      readTime: readMins + ' min read',
      image: item.image || (priorPub && priorPub.image) || 'https://images.unsplash.com/photo-1504711434969-e33886168f5c?auto=format&fit=crop&w=1200&q=80',
      imageCaption: (priorPub && priorPub.imageCaption) || 'Published via The Rise BD Newsroom.',
      body: paragraphs,
      sources: cleanSources(item.sources ? [{ label: 'Author Reference / Source', url: item.sources }] : [])
    };
    /* Re-accepting an edited submission updates the same published row. */
    if (priorPub) {
      Object.assign(priorPub, published);
    } else {
      state.publishedArticles.unshift(published);
      priorPub = published;
    }
    state.deletedArticleIds = (state.deletedArticleIds || []).filter(function (x) { return x !== item.id; });
    save(state);
    return priorPub;
  }

  function unpublishArticleFromState(state, id) {
    var wasPublished = state.publishedArticles.some(function (a) { return a.id === id; });
    state.publishedArticles = state.publishedArticles.filter(function (a) { return a.id !== id; });
    if (state.deletedArticleIds.indexOf(id) === -1) state.deletedArticleIds.push(id);
    state.riseSelectIds = (state.riseSelectIds || []).filter(function (x) { return !(x.type === 'article' && x.id === id); });
    return wasPublished;
  }
  function unpublishStoryFromState(state, id) {
    var wasPublished = state.publishedStories.some(function (x) { return x.id === id; });
    state.publishedStories = state.publishedStories.filter(function (x) { return x.id !== id; });
    if (state.deletedStoryIds.indexOf(id) === -1) state.deletedStoryIds.push(id);
    if (state.featuredSpotlightId === id) state.featuredSpotlightId = '';
    state.riseSelectIds = (state.riseSelectIds || []).filter(function (x) { return !(x.type === 'story' && x.id === id); });
    return wasPublished;
  }

  function rejectArticle(id) {
    var state = load();
    var item = state.articlesQueue.find(function (a) { return a.id === id; });
    if (!item) return false;
    item.status = 'rejected';
    item.reviewedAt = new Date().toISOString();
    /* Rejecting a published submission unpublishes it (row + tombstone). */
    unpublishArticleFromState(state, id);
    save(state);
    return true;
  }

  function deleteArticleSubmission(id) {
    var state = load();
    state.articlesQueue = state.articlesQueue.filter(function (a) { return a.id !== id; });
    unpublishArticleFromState(state, id);
    save(state);
    return true;
  }

  function acceptNomination(id) {
    var state = load();
    var item = state.nominationsQueue.find(function (n) { return n.id === id; });
    if (!item) return false;
    item.status = 'published';
    item.reviewedAt = new Date().toISOString();

    var location = publicLocation(item.address);
    var paragraphs = String(item.bodyText || '').split(/\n\s*\n/).map(function (p) { return stripAddress(p.trim(), item.address, location); }).filter(Boolean);
    if (!paragraphs.length) paragraphs = [item.achievement + ' — featured in The Rise BD.'];

    var priorStory = state.publishedStories.find(function (s) { return s.id === item.id; });
    var published = {
      id: item.id,
      slug: (priorStory && priorStory.slug) ? priorStory.slug : uniqueSlug(item.name, item.id, state.publishedStories),
      name: item.name,
      category: item.category || 'Research',
      cats: item.cats || (priorStory && priorStory.cats) || item.category || 'Research',
      achievement: item.achievement,
      color: (priorStory && priorStory.color) || '#FF4D1A',
      isFeatured: !!(priorStory && priorStory.isFeatured),
      cutoutImage: (priorStory && priorStory.cutoutImage) || '',
      localImage: item.localImage || (priorStory && priorStory.localImage) || '',
      sample: false,
      alt: item.name + ' — ' + item.achievement,
      /* City/region only — never the nominator's full address. */
      summary: stripAddress(item.achievement, item.address, location) + ' (' + location + ').',
      headline: item.headline || (priorStory && priorStory.headline) || (item.name + ': ' + item.achievement),
      monogram: (priorStory && priorStory.monogram) || '',
      featuredDate: (priorStory && priorStory.featuredDate) || formatDisplayDate(),
      journey: [
        ['Background', item.name + ' from ' + location + '.'],
        ['Achievement', stripAddress(item.achievement, item.address, location)],
        ['Verification', item.proofLink ? 'Verified via submitted documentation & reference link.' : 'Verified by The Rise BD Newsroom editors.']
      ],
      body: paragraphs,
      gallery: (priorStory && priorStory.gallery) || [],
      sources: cleanSources(item.proofLink ? [{ label: 'Verification Reference', url: item.proofLink }] : ((priorStory && priorStory.sources) || []))
    };
    /* Re-accepting an edited nomination updates the same published row. */
    if (priorStory) {
      Object.assign(priorStory, published);
    } else {
      state.publishedStories.unshift(published);
      priorStory = published;
    }
    state.deletedStoryIds = (state.deletedStoryIds || []).filter(function (x) { return x !== item.id; });
    save(state);
    return priorStory;
  }

  function rejectNomination(id) {
    var state = load();
    var item = state.nominationsQueue.find(function (n) { return n.id === id; });
    if (!item) return false;
    item.status = 'rejected';
    item.reviewedAt = new Date().toISOString();
    unpublishStoryFromState(state, id);
    save(state);
    return true;
  }

  function deleteNominationSubmission(id) {
    var state = load();
    state.nominationsQueue = state.nominationsQueue.filter(function (n) { return n.id !== id; });
    unpublishStoryFromState(state, id);
    save(state);
    return true;
  }

  function updateAdStatus(id, status) {
    var state = load();
    var item = state.adsQueue.find(function (a) { return a.id === id; });
    if (!item) return false;
    item.status = status;
    save(state);
    return true;
  }

  function deleteSubscriber(id) {
    var state = load();
    state.subscribers = state.subscribers.filter(function (s) { return s.id !== id; });
    save(state);
    return true;
  }

  function publishArticleDirect(payload) {
    var state = load();
    var id = payload.id || crypto.randomUUID();
    var bodyArr = [];
    if (payload.bodyHtml && String(payload.bodyHtml).trim()) {
      bodyArr = [String(payload.bodyHtml).trim()];
    } else {
      bodyArr = String(payload.bodyText || '').split(/\n\s*\n/).map(function (p) { return p.trim(); }).filter(Boolean);
    }
    if (!bodyArr.length) bodyArr = [payload.dek || payload.headline];
    var plainWords = String(payload.bodyText || payload.bodyHtml || '').replace(/<[^>]+>/g, ' ').trim().split(/\s+/).filter(Boolean).length;
    var readMins = Math.max(2, Math.ceil(plainWords / 180));
    var art = {
      id: id,
      slug: payload.slug ? uniqueSlug(payload.slug, id, state.publishedArticles) : uniqueSlug(payload.headline, id, state.publishedArticles),
      topic: payload.topic || 'Policy & Society',
      badgeClass: payload.badgeClass || topicToBadge(payload.topic),
      headline: payload.headline,
      dek: payload.dek || '',
      authorId: payload.authorId || '',
      author: payload.author || 'The Rise Editorial',
      affiliation: payload.affiliation || 'The Rise BD Newsroom · Dhaka',
      date: payload.date || formatDisplayDate(),
      readTime: payload.readTime || (readMins + ' min read'),
      image: payload.image || 'https://images.unsplash.com/photo-1504711434969-e33886168f5c?auto=format&fit=crop&w=1200&q=80',
      imageCaption: payload.imageCaption !== undefined ? payload.imageCaption : 'Published from The Rise BD Newsroom.',
      body: bodyArr,
      sources: cleanSources(payload.sources)
    };
    state.publishedArticles.unshift(art);
    save(state);
    return art;
  }

  function updatePublishedArticle(id, payload) {
    var state = load();
    var bodyArr = [];
    if (payload.bodyHtml && String(payload.bodyHtml).trim()) {
      bodyArr = [String(payload.bodyHtml).trim()];
    } else {
      bodyArr = String(payload.bodyText || '').split(/\n\s*\n/).map(function (p) { return p.trim(); }).filter(Boolean);
    }
    var plainWords = String(payload.bodyText || payload.bodyHtml || '').replace(/<[^>]+>/g, ' ').trim().split(/\s+/).filter(Boolean).length;
    var readMins = Math.max(2, Math.ceil(plainWords / 180));
    var existing = state.publishedArticles.find(function (x) { return x.id === id; });
    var updated = Object.assign({}, existing || { id: id }, {
      id: id,
      slug: (existing && existing.slug) || uniqueSlug(payload.headline, id, state.publishedArticles),
      topic: payload.topic || (existing && existing.topic) || 'Policy & Society',
      badgeClass: payload.badgeClass || ((existing && existing.badgeClass === 'editorial') ? 'editorial' : topicToBadge(payload.topic || (existing && existing.topic))),
      headline: payload.headline,
      dek: payload.dek !== undefined ? payload.dek : ((existing && existing.dek) || ''),
      authorId: payload.authorId !== undefined ? payload.authorId : ((existing && existing.authorId) || ''),
      author: payload.author || (existing && existing.author) || 'The Rise Editorial',
      affiliation: payload.affiliation || (existing && existing.affiliation) || 'The Rise BD Newsroom · Dhaka',
      date: payload.date || (existing && existing.date) || formatDisplayDate(),
      readTime: payload.readTime || (readMins + ' min read'),
      image: payload.image !== undefined ? payload.image : ((existing && existing.image) || ''),
      imageCaption: payload.imageCaption !== undefined ? payload.imageCaption : ((existing && existing.imageCaption) || 'Published from The Rise BD Newsroom.'),
      body: bodyArr.length ? bodyArr : ((existing && existing.body) || []),
      sources: payload.sources !== undefined ? cleanSources(payload.sources) : cleanSources((existing && existing.sources) || [])
    });
    var idx = state.publishedArticles.findIndex(function (x) { return x.id === id; });
    if (idx !== -1) state.publishedArticles[idx] = updated;
    else state.publishedArticles.unshift(updated);
    save(state);
    return updated;
  }

  function deletePublishedArticle(id) {
    var state = load();
    state.publishedArticles = state.publishedArticles.filter(function (a) { return a.id !== id; });
    if (state.deletedArticleIds.indexOf(id) === -1) state.deletedArticleIds.push(id);
    state.riseSelectIds = (state.riseSelectIds || []).filter(function (x) { return !(x.type === 'article' && x.id === id); });
    save(state);
    return true;
  }

  function publishSpotlightDirect(payload) {
    var state = load();
    var id = payload.id || crypto.randomUUID();
    var existing = state.publishedStories.find(function (s) { return s.id === id; });
    var cloudStoriesLoaded = !!(state.cloudLoaded && state.cloudLoaded.spotlights);
    if (payload.id && !existing && cloudStoriesLoaded && state.publishedStories.length) throw new Error('This spotlight no longer exists. Refresh the list before editing.');
    if (payload.id && state.deletedStoryIds.indexOf(payload.id) !== -1 && !existing) throw new Error('This spotlight was deleted. Restore it from the Recycle Bin before editing.');
    var seedSnapshot = (!existing && payload.existingSnapshot) ? payload.existingSnapshot : null;
    var prior = existing || seedSnapshot;
    var paragraphs = String(payload.bodyText || '').split(/\n\s*\n/).map(function (p) { return p.trim(); }).filter(Boolean);
    if (!paragraphs.length) paragraphs = [payload.summary || payload.achievement];
    var galleryList = Array.isArray(payload.galleryImages)
      ? payload.galleryImages.map(function (u, idx) {
          var src = typeof u === 'string' ? u.trim() : (u && u.src ? u.src : '');
          if (!src) return null;
          var previousPhoto = prior && (prior.gallery || []).find(function (g) { return g.src === src; });
          if (previousPhoto) return previousPhoto;
          return { src: src, alt: (payload.name || 'Spotlight') + ' photo ' + (idx + 1), caption: payload.achievement || '' };
        }).filter(Boolean)
      : [];
    var story = {
      id: id,
      slug: (prior && prior.slug) || uniqueSlug(payload.name, id, state.publishedStories),
      name: payload.name,
      category: payload.category || 'Research',
      cats: payload.cats !== undefined && payload.cats !== '' ? payload.cats : ((prior && payload.category && prior.category && payload.category !== prior.category && payload.cats === undefined) ? payload.category : ((prior && payload.cats === undefined && prior.cats) || payload.category || 'Research')),
      achievement: payload.achievement,
      color: payload.color || '#FF4D1A',
      isFeatured: !!payload.setFeatured,
      cutoutImage: payload.cutoutImage || '',
      localImage: payload.image || payload.cutoutImage || '',
      sample: false,
      alt: payload.name + ' — ' + payload.achievement,
      summary: payload.summary !== undefined && payload.summary !== '' ? payload.summary : ((prior && payload.summary === undefined && prior.summary) || payload.achievement),
      headline: payload.headline !== undefined && payload.headline !== '' ? payload.headline : ((prior && payload.headline === undefined && prior.headline) || (payload.name + ': ' + payload.achievement)),
      monogram: payload.monogram !== undefined ? payload.monogram : ((prior && prior.monogram) || ''),
      featuredDate: payload.featuredDate || (prior && prior.featuredDate) || formatDisplayDate(),
      journey: (prior && prior.journey) ? prior.journey : [
        ['Profile', payload.name + (payload.location ? ' (' + payload.location + ')' : '')],
        ['Recognition', payload.achievement],
        ['Published By', 'The Rise BD Newsroom']
      ],
      body: paragraphs,
      gallery: galleryList,
      sources: cleanSources(payload.sources !== undefined ? payload.sources : (payload.sourceLink ? [{ label: 'Reference', url: payload.sourceLink }] : ((prior && prior.sources) || [])))
    };
    if (prior) {
      story = Object.assign({}, prior, story);
      story.journey = (story.journey || []).map(function (row) {
        if (row[0] === 'Recognition' && row[1] === prior.achievement) return ['Recognition', payload.achievement];
        if (row[0] === 'Profile') {
          if (payload.location) return ['Profile', payload.name + ' (' + payload.location + ')'];
          if (prior.name && String(row[1]).startsWith(prior.name)) return ['Profile', payload.name + String(row[1]).slice(prior.name.length)];
        }
        return row;
      });
      if (existing) state.publishedStories[state.publishedStories.findIndex(function (s) { return s.id === id; })] = story;
      else state.publishedStories.unshift(story);
    } else state.publishedStories.unshift(story);
    if (payload.setFeatured) {
      state.featuredSpotlightId = id;
      state.publishedStories.forEach(function (s) { s.isFeatured = s.id === id; });
    } else if (state.featuredSpotlightId === id) state.featuredSpotlightId = '';
    save(state);
    return story;
  }

  function deletePublishedStory(id) {
    var state = load();
    state.publishedStories = state.publishedStories.filter(function (s) { return s.id !== id; });
    if (state.featuredSpotlightId === id) state.featuredSpotlightId = '';
    if (state.deletedStoryIds.indexOf(id) === -1) state.deletedStoryIds.push(id);
    state.riseSelectIds = (state.riseSelectIds || []).filter(function (x) { return !(x.type === 'story' && x.id === id); });
    save(state);
    return true;
  }

  function setFeaturedSpotlight(id) {
    var state = load();
    state.featuredSpotlightId = id || '';
    state.publishedStories.forEach(function (s) { s.isFeatured = !!id && s.id === id; });
    save(state);
    return true;
  }

  function saveCustomAuthor(payload) {
    var state = load();
    var id = payload.id || slugify(payload.name);
    if (!payload.id && state.customAuthors[id] && state.deletedAuthorIds.indexOf(id) === -1) {
      throw new Error('An author profile already exists for "' + state.customAuthors[id].name + '" (' + id + '). Edit that profile instead of creating a duplicate.');
    }
    var prev = state.customAuthors[id] || {};
    var links = Array.isArray(payload.links)
      ? payload.links
      : (payload.website ? [{ label: 'Profile / Website', url: payload.website }] : (Array.isArray(prev.links) ? prev.links : []));
    var history = Array.isArray(payload.history)
      ? payload.history
      : (Array.isArray(prev.history) ? prev.history : []);
    state.customAuthors[id] = {
      id: id,
      name: payload.name,
      role: payload.role || prev.role || 'Contributor · The Rise BD',
      institution: payload.institution || prev.institution || 'Dhaka, Bangladesh',
      location: payload.institution || prev.location || 'Dhaka, Bangladesh',
      photo: payload.photo || prev.photo || 'akif-profile.jpg',
      tagline: payload.tagline || prev.tagline || '',
      bio: payload.bio || '',
      email: payload.email || prev.email || 'hello@therisebd.com',
      history: history,
      links: links
    };
    state.deletedAuthorIds = state.deletedAuthorIds.filter(function (x) { return x !== id; });
    save(state);
    return state.customAuthors[id];
  }

  var DEFAULT_ARTICLE_CATEGORIES = [
    'Policy & Society',
    'AI & Tech',
    'Science & Research',
    'Climate & Environment',
    'Startups & Business',
    'Education & Careers',
    'Health & Public Policy',
    'Culture & Youth',
    'World & Diplomacy',
    'Analysis & Opinion'
  ];

  function getCategories() {
    var state = load();
    if (Array.isArray(state.articleCategories) && state.articleCategories.length) {
      return state.articleCategories.slice();
    }
    return DEFAULT_ARTICLE_CATEGORIES.slice();
  }

  function saveCategories(list) {
    var state = load();
    var cleaned = [];
    (Array.isArray(list) ? list : []).forEach(function (item) {
      var v = String(item || '').trim();
      if (v && cleaned.indexOf(v) === -1) cleaned.push(v);
    });
    state.articleCategories = cleaned.length ? cleaned : DEFAULT_ARTICLE_CATEGORIES.slice();
    save(state);
    return state.articleCategories.slice();
  }

  function deleteAuthor(id) {
    var state = load();
    delete state.customAuthors[id];
    if (state.deletedAuthorIds.indexOf(id) === -1) state.deletedAuthorIds.push(id);
    /* Clear broken author links; the printed byline name stays. */
    (state.publishedArticles || []).forEach(function (a) { if (a.authorId === id) a.authorId = ''; });
    save(state);
    return true;
  }

  function saveAdPlacement(slotKey, payload) {
    var state = load();
    state.adPlacements[slotKey] = Object.assign({ updatedAt: new Date().toISOString() }, payload);
    save(state);
    return state.adPlacements[slotKey];
  }

  function deleteAdPlacement(slotKey) {
    var state = load();
    delete state.adPlacements[slotKey];
    save(state);
    return true;
  }

  function savePopup(payload) {
    var state = load();
    var prev = (state.popup && typeof state.popup === 'object') ? state.popup : null;
    var next = Object.assign({}, payload);
    delete next.updatedAt; delete next.version;
    var prevComparable = prev ? Object.assign({}, prev) : null;
    if (prevComparable) { delete prevComparable.updatedAt; delete prevComparable.version; }
    function canonical(obj) {
      var out = {};
      Object.keys(obj || {}).sort().forEach(function (k) { out[k] = obj[k]; });
      return JSON.stringify(out);
    }
    if (prev && canonical(prevComparable) === canonical(next)) {
      state.popup = prev;
    } else {
      next.version = ((prev && Number(prev.version)) || 0) + 1;
      next.updatedAt = new Date().toISOString();
      state.popup = next;
    }
    save(state);
    return state.popup;
  }

  function clearPopup() {
    var state = load();
    state.popup = null;
    save(state);
    return true;
  }

  function addCustomSection(payload) {
    var state = load();
    var sec = {
      id: 'sec-' + Date.now(),
      eyebrow: payload.eyebrow || 'SPECIAL FEATURE',
      title: payload.title,
      body: payload.body || '',
      ctaText: payload.ctaText || 'Explore →',
      ctaHref: payload.ctaHref || 'articles.html',
      theme: payload.theme || 'violet',
      createdAt: new Date().toISOString()
    };
    state.customSections.push(sec);
    save(state);
    return sec;
  }

  function deleteCustomSection(id) {
    var state = load();
    state.customSections = state.customSections.filter(function (s) { return s.id !== id; });
    save(state);
    return true;
  }

  function saveCampaign(payload) {
    var state = load();
    var camp = {
      id: payload.id || ('camp-' + Date.now()),
      subject: payload.subject,
      headline: payload.headline,
      body: payload.body,
      topic: payload.topic || 'ALL',
      status: payload.status || 'sent',
      recipientCount: payload.recipientCount != null ? payload.recipientCount : state.subscribers.length,
      sentAt: payload.sentAt || new Date().toISOString()
    };
    var idx = state.campaigns.findIndex(function (c) { return c.id === camp.id; });
    if (idx !== -1) state.campaigns[idx] = Object.assign({}, state.campaigns[idx], camp);
    else state.campaigns.unshift(camp);
    save(state);
    return camp;
  }

  function saveTeamMember(payload) {
    var state = load();
    var existing = state.team.find(function (t) { return t.email === String(payload.email || "").trim().toLowerCase(); });
    var member = {
      id: payload.id || (existing && existing.id) || crypto.randomUUID(),
      name: payload.name,
      email: String(payload.email || '').trim().toLowerCase(),
      role: payload.role || 'Editor',
      createdAt: new Date().toISOString()
    };
    var existingIdx = state.team.findIndex(function (t) { return t.email === member.email; });
    if (existingIdx !== -1) {
      state.team[existingIdx] = Object.assign(state.team[existingIdx], member);
    } else {
      state.team.push(member);
    }
    save(state);
    return member;
  }

  function deleteTeamMember(id) {
    var state = load();
    if (state.team.length <= 1) return false;
    state.team = state.team.filter(function (t) { return t.id !== id; });
    save(state);
    return true;
  }

  function hydrateList(items, field, deleted, cloudKey) {
    if (!Array.isArray(items)) return;
    var state = load(), incoming = state[field] || [];
    var byId = new Map(incoming.map(function (item) { return [item.id, item]; }));
    var cloudAuthoritative = !!(state.cloudLoaded && state.cloudLoaded[cloudKey]);
    var nothingDeleted = !(state[deleted] && state[deleted].length);
    var keepSeed = !cloudAuthoritative && nothingDeleted;
    var next = keepSeed ? items.map(function (item) { return byId.get(item.id) || item; }) : incoming.slice();
    if (keepSeed) incoming.forEach(function (item) { if (!next.some(function (x) { return x.id === item.id; })) next.unshift(item); });
    items.splice.apply(items, [0, items.length].concat(next.filter(function (item) { return state[deleted].indexOf(item.id) === -1; })));
  }
  function hydrateStories(items) { hydrateList(items, 'publishedStories', 'deletedStoryIds', 'spotlights'); }
  function hydrateArticles(items) { hydrateList(items, 'publishedArticles', 'deletedArticleIds', 'news_articles'); }
  function hydrateAuthors(authors) {
    var state = load();
    var builtinIds = { akif: true, nasir: true };
    if (state.cloudLoaded.authors) {
      Object.keys(authors).forEach(function (id) {
        if (!builtinIds[id]) delete authors[id];
      });
    }
    Object.keys(state.customAuthors || {}).forEach(function (id) {
      var seedAuthor = authors[id] || {};
      authors[id] = Object.assign({}, seedAuthor, state.customAuthors[id]);
      if (!authors[id].tagline && seedAuthor.tagline) authors[id].tagline = seedAuthor.tagline;
      if ((!authors[id].history || !authors[id].history.length) && seedAuthor.history && seedAuthor.history.length) authors[id].history = seedAuthor.history;
    });
    state.deletedAuthorIds.forEach(function (id) { delete authors[id]; });
  }

  function trackPageView() {
    if (document.getElementById('nr-lock-screen')) return;
    var path = window.location.pathname.split('/').pop() || 'index.html';
    var state = load();
    var day = todayIso();
    var a = state.analytics;
    a.totalVisits += 1;
    var impressionsOnPage = document.querySelectorAll('.ad-slot, .spotlight-card, .news-card, .dual-card').length || 3;
    a.totalImpressions += impressionsOnPage;

    var isNewSession = false;
    try {
      if (!sessionStorage.getItem(SESSION_VISITED_KEY)) {
        sessionStorage.setItem(SESSION_VISITED_KEY, '1');
        isNewSession = true;
        a.uniqueVisitors += 1;
      }
    } catch (e) {}

    if (!a.daily[day]) a.daily[day] = { visits: 0, impressions: 0, unique: 0 };
    a.daily[day].visits += 1;
    a.daily[day].impressions += impressionsOnPage;
    if (isNewSession) a.daily[day].unique += 1;

    a.pageViews[path] = (a.pageViews[path] || 0) + 1;

    var params = new URLSearchParams(window.location.search);
    var itemId = params.get('id');
    if (path === 'article.html') {
      var artKey = itemId || 'climate-governance-bangladesh-local-capacity';
      a.articleReads[artKey] = (a.articleReads[artKey] || 0) + 1;
    } else if (path === 'story.html') {
      var storyKey = itemId || 'nasir';
      a.storyReads[storyKey] = (a.storyReads[storyKey] || 0) + 1;
    }

    save(state);
  }

  function createAdCampaign(payload) {
    var state = load();
    var camp = {
      id: payload.id || crypto.randomUUID(),
      name: payload.name || 'Sponsored Campaign',
      advertiser: payload.advertiser || 'Direct Sponsor',
      runBy: payload.runBy || 'Newsroom Admin',
      targets: Array.isArray(payload.targets) && payload.targets.length ? payload.targets : ['home_top'],
      bannerSize: payload.bannerSize || '1280x120',
      mediaType: payload.mediaType || 'image',
      mediaUrl: payload.mediaUrl || '',
      title: payload.title || '',
      text: payload.text || '',
      cta: payload.cta || 'Learn More →',
      href: payload.href || 'https://therisebd.com',
      startAt: payload.startAt || new Date().toISOString().slice(0, 16),
      endAt: payload.endAt || '',
      status: 'active',
      impressions: payload.impressions || 0,
      clicks: payload.clicks || 0,
      createdAt: new Date().toISOString()
    };
    state.adCampaigns.unshift(camp);
    state.auditLog.unshift({ actor: camp.runBy, action: 'Launched ad campaign: ' + camp.name, at: new Date().toISOString() });
    save(state);
    return camp;
  }

  function toggleAdCampaign(id) {
    var state = load();
    var c = state.adCampaigns.find(function (x) { return x.id === id; });
    if (!c) return false;
    c.status = c.status === 'active' ? 'paused' : 'active';
    save(state);
    return c.status;
  }

  function deleteAdCampaign(id) {
    var state = load();
    state.adCampaigns = state.adCampaigns.filter(function (x) { return x.id !== id; });
    save(state);
    return true;
  }

  function recordAdImpression(id) {
    var state = load();
    var c = state.adCampaigns.find(function (x) { return x.id === id; });
    if (!c) return;
    c.impressions = (c.impressions || 0) + 1;
    save(state);
  }

  function recordAdClick(id) {
    var state = load();
    var c = state.adCampaigns.find(function (x) { return x.id === id; });
    if (!c) return;
    c.clicks = (c.clicks || 0) + 1;
    save(state);
  }

  function updateAdCampaign(id, payload) {
    var state = load();
    var idx = (state.adCampaigns || []).findIndex(function (x) { return x.id === id; });
    if (idx === -1) return null;
    var cur = state.adCampaigns[idx];
    var updated = Object.assign({}, cur, {
      name: payload.name || cur.name,
      advertiser: payload.advertiser || cur.advertiser,
      bannerSize: payload.bannerSize || cur.bannerSize,
      mediaType: payload.mediaType || cur.mediaType,
      mediaUrl: payload.mediaUrl !== undefined ? payload.mediaUrl : cur.mediaUrl,
      title: payload.title || cur.title,
      text: payload.text !== undefined ? payload.text : cur.text,
      cta: payload.cta || cur.cta,
      href: payload.href || cur.href,
      targets: Array.isArray(payload.targets) && payload.targets.length ? payload.targets : cur.targets,
      startAt: payload.startAt !== undefined ? payload.startAt : cur.startAt,
      endAt: payload.endAt !== undefined ? payload.endAt : cur.endAt,
      impressions: payload.impressions !== undefined ? payload.impressions : (cur.impressions || 0),
      clicks: payload.clicks !== undefined ? payload.clicks : (cur.clicks || 0),
      status: payload.status || cur.status
    });
    state.adCampaigns[idx] = updated;
    save(state);
    return updated;
  }

  function saveTickerItems(itemsArr) {
    var state = load();
    state.tickerItems = itemsArr.filter(Boolean);
    save(state);
    return state.tickerItems;
  }

  function saveSocialLinks(links) {
    var state = load();
    state.socialLinks = Object.assign({}, state.socialLinks, links || {});
    save(state);
    return state.socialLinks;
  }

  function savePartnershipConfig(cfg) {
    var state = load();
    state.partnershipConfig = Object.assign({}, state.partnershipConfig || {}, cfg || {});
    save(state);
    return state.partnershipConfig;
  }

  function toggleRiseSelect(type, id) {
    var state = load();
    var list = Array.isArray(state.riseSelectIds) ? state.riseSelectIds.slice() : [];
    var idx = list.findIndex(function (x) { return x.type === type && x.id === id; });
    if (idx !== -1) {
      list.splice(idx, 1);
    } else {
      if (list.length >= 4) list.shift();
      list.push({ type: type, id: id });
    }
    state.riseSelectIds = list;
    save(state);
    return state.riseSelectIds;
  }

  function moveRiseSelect(type, id, delta) {
    var state = load();
    var list = Array.isArray(state.riseSelectIds) ? state.riseSelectIds.slice() : [];
    var idx = list.findIndex(function (x) { return x.type === type && x.id === id; });
    var next = idx + delta;
    if (idx === -1 || next < 0 || next >= list.length) return list;
    var item = list.splice(idx, 1)[0];
    list.splice(next, 0, item);
    state.riseSelectIds = list;
    save(state);
    return state.riseSelectIds;
  }

  function clearRiseSelect() {
    var state = load();
    state.riseSelectIds = [];
    save(state);
    return state.riseSelectIds;
  }

  function logAudit(actor, action) {
    var state = load();
    state.auditLog.unshift({ actor: actor || 'Admin', action: action, at: new Date().toISOString() });
    state.auditLog = state.auditLog.slice(0, 30);
    save(state);
  }

  window.RiseNewsroom = {
    beginDraft: function () { if (draft) throw new Error("A change is already in progress."); draft = load(); },
    endDraft: function () { var result = draft; draft = null; return result; },
    load: load,
    save: save,
    submitArticle: submitArticle,
    submitNomination: submitNomination,
    submitAd: submitAd,
    addSubscriber: addSubscriber,
    acceptArticle: acceptArticle,
    rejectArticle: rejectArticle,
    deleteArticleSubmission: deleteArticleSubmission,
    acceptNomination: acceptNomination,
    rejectNomination: rejectNomination,
    deleteNominationSubmission: deleteNominationSubmission,
    uniqueSlug: uniqueSlug,
    cleanSources: cleanSources,
    publicLocation: publicLocation,
    updateAdStatus: updateAdStatus,
    deleteSubscriber: deleteSubscriber,
    publishArticleDirect: publishArticleDirect,
    updatePublishedArticle: updatePublishedArticle,
    deletePublishedArticle: deletePublishedArticle,
    publishSpotlightDirect: publishSpotlightDirect,
    deletePublishedStory: deletePublishedStory,
    setFeaturedSpotlight: setFeaturedSpotlight,
    saveCustomAuthor: saveCustomAuthor,
    deleteAuthor: deleteAuthor,
    getCategories: getCategories,
    saveCategories: saveCategories,
    saveAdPlacement: saveAdPlacement,
    deleteAdPlacement: deleteAdPlacement,
    createAdCampaign: createAdCampaign,
    updateAdCampaign: updateAdCampaign,
    toggleAdCampaign: toggleAdCampaign,
    deleteAdCampaign: deleteAdCampaign,
    recordAdImpression: recordAdImpression,
    recordAdClick: recordAdClick,
    saveTickerItems: saveTickerItems,
    saveSocialLinks: saveSocialLinks,
    savePartnershipConfig: savePartnershipConfig,
    toggleRiseSelect: toggleRiseSelect,
    moveRiseSelect: moveRiseSelect,
    clearRiseSelect: clearRiseSelect,
    logAudit: logAudit,
    savePopup: savePopup,
    clearPopup: clearPopup,
    addCustomSection: addCustomSection,
    deleteCustomSection: deleteCustomSection,
    saveCampaign: saveCampaign,
    saveTeamMember: saveTeamMember,
    deleteTeamMember: deleteTeamMember,
    hydrateStories: hydrateStories,
    hydrateArticles: hydrateArticles,
    hydrateAuthors: hydrateAuthors,
    trackPageView: trackPageView
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', trackPageView);
  } else {
    trackPageView();
  }
})();
