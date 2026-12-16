"use strict";

/* The Rise BD — Supabase Cloud Bridge (Auth, Database & Storage) */
(function () {
  var SUPABASE_URL = 'https://ptomtfvwhhocaxgpvesg.supabase.co';
  var SUPABASE_KEY = 'sb_publishable_9kIM2Vb-1qj9fHWytOj-ag_xc5hcQG0';

  var client = null;
  function getClient() {
    if (client) return client;
    if (window.supabase && typeof window.supabase.createClient === 'function') {
      client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
    }
    return client;
  }

  /* Lightweight REST helper (works even on pages without CDN script) */
  async function restFetch(path, options) {
    var opts = options || {};
    var headers = Object.assign({ apikey: SUPABASE_KEY, 'Content-Type': 'application/json' }, opts.headers || {});
    if (opts.token) headers.Authorization = 'Bearer ' + opts.token;
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 15000);
    try {
      var res = await fetch(SUPABASE_URL + '/rest/v1/' + path, {
        method: opts.method || 'GET', headers: headers, signal: controller.signal, cache: 'no-store',
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
      });
      var text = await res.text(), data = null;
      try { data = text ? JSON.parse(text) : null; } catch (_) {}
      if (!res.ok) {
        var err = new Error((data && data.message) || ('Database request failed (' + res.status + ').'));
        err.status = res.status;
        throw err;
      }
      return data;
    } finally { clearTimeout(timer); }
  }

  async function readAll(path, token) {
    var all = [], offset = 0, batch;
    do {
      batch = await restFetch(path + (path.indexOf('?') < 0 ? '?' : '&') + 'limit=500&offset=' + offset, { token: token });
      if (!Array.isArray(batch)) throw new Error('Unexpected database response.');
      all = all.concat(batch); offset += batch.length;
    } while (batch.length > 0);
    return all;
  }

  function getAccessToken() {
    var sb = getClient();
    if (!sb) return Promise.resolve(null);
    return sb.auth.getSession().then(function (res) {
      return res && res.data && res.data.session ? res.data.session.access_token : null;
    }).catch(function () { return null; });
  }

  /* Defaults applied on every successful settings pull BEFORE rows are
     applied, so a setting deleted (or cleared) in the dashboard cannot
     survive in a visitor's cache. Social defaults are empty strings on
     purpose: generic facebook.com/linkedin.com/etc. homepages must never
     be presented as The Rise's own profiles. */
  var EMPTY_SOCIAL_LINKS = { facebook: '', linkedin: '', instagram: '', youtube: '', x: '' };
  function defaultPartnershipConfig() {
    return {
      stats: [
        { val: 'Bangladesh-First', lbl: 'Youth, Researchers & Builders' },
        { val: '100% Verified', lbl: 'Human-Checked Editorial Context' },
        { val: 'Web + Social', lbl: 'Website, Facebook, LinkedIn & IG' },
        { val: 'Direct Desk', lbl: 'Fast Email & WhatsApp Booking' }
      ],
      collabs: null
    };
  }
  function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  var pullInFlight = null;
  var hasDispatchedSync = false;

  /* Public: Pull published content & settings from Supabase into local cache.
     Concurrent callers (initial load, realtime, focus, polling) share one
     in-flight pull instead of each starting a duplicate full pull. */
  function pullPublicContent() {
    if (pullInFlight) return pullInFlight;
    pullInFlight = pullPublicContentOnce().then(function (result) {
      pullInFlight = null;
      return result;
    }, function (err) {
      pullInFlight = null;
      throw err;
    });
    return pullInFlight;
  }

  function pullPublicContentOnce() {
    return Promise.allSettled([
      readAll('news_articles?select=*&order=created_at.desc,id.asc'),
      readAll('spotlights?select=*&order=created_at.desc,id.asc'),
      readAll('authors?select=id,name,role,institution,photo_url,bio,history,links&order=id.asc'),
      readAll('ad_campaigns?select=*&status=eq.active&order=created_at.desc,id.asc'),
      readAll('site_settings?select=*&key=neq.recycleBin&order=key.asc')
    ]).then(function (results) {
      var nr = window.RiseNewsroom;
      if (!nr) return false;
      var state = nr.load();
      // Author email is private: never pull it (explicit select above) and
      // strip it from caches written by older builds.
      if (state.customAuthors && typeof state.customAuthors === 'object') {
        Object.keys(state.customAuthors).forEach(function (id) {
          if (state.customAuthors[id]) delete state.customAuthors[id].email;
        });
      }
      var before = JSON.stringify(state);
      var changed = false;
      state.cloudLoaded = state.cloudLoaded || {};
      window.RiseCloudErrors = results.filter(function (r) { return r.status === "rejected"; }).map(function (r) { return r.reason.message; });

      if (results[0].status === 'fulfilled' && Array.isArray(results[0].value)) {
        state.cloudLoaded.news_articles = true;
        state.publishedArticles = results[0].value.map(function (r) {
          return {
            id: r.id, slug: r.slug || '', topic: r.topic, badgeClass: r.badge_class || 'policy',
            headline: r.headline, dek: r.dek, authorId: r.author_id || '',
            author: r.author, affiliation: r.affiliation || '',
            publishedAt: r.created_at, date: r.date_label, readTime: r.read_time || '5 min read',
            image: r.image_url || '', imageCaption: r.image_caption || '',
            body: Array.isArray(r.body) ? r.body : [],
            tags: Array.isArray(r.tags) ? r.tags : (r.tags ? String(r.tags).split(/[,|]/).map(function (x) { return x.trim(); }).filter(Boolean) : []),
            sources: Array.isArray(r.sources) ? r.sources : []
          };
        });
        changed = true;
      }

      if (results[1].status === 'fulfilled' && Array.isArray(results[1].value)) {
        state.cloudLoaded.spotlights = true;
        state.featuredSpotlightId = (results[1].value.find(function (r) { return r.is_featured; }) || {}).id || '';
        state.publishedStories = results[1].value.map(function (r) {
          var rawSources = Array.isArray(r.sources) ? r.sources : [];
          var cutoutEntry = rawSources.find(function (s) { return s && s.label === '__rise_cutout' && s.url; });
          var galleryUrls = rawSources.filter(function (s) { return s && s.label === '__rise_gallery' && s.url; });
          var publicSources = rawSources.filter(function (s) { return s && s.label !== '__rise_cutout' && s.label !== '__rise_gallery'; });
          return {
            id: r.id, slug: r.slug || '', isFeatured: !!r.is_featured, name: r.name, category: r.category, cats: r.cats || r.category,
            achievement: r.achievement, localImage: r.image_url || '',
            cutoutImage: cutoutEntry ? cutoutEntry.url : '',
            gallery: galleryUrls.map(function (g, idx) {
              return { src: g.url, alt: (r.name || 'Spotlight') + ' photo ' + (idx + 1), caption: r.achievement || '' };
            }),
            monogram: r.monogram || '', color: r.color || '#FF4D1A',
            summary: r.summary, headline: r.headline, publishedAt: r.created_at, featuredDate: r.featured_date,
            imageCaption: r.image_caption || r.caption || '',
            tags: Array.isArray(r.tags) ? r.tags : (r.tags ? String(r.tags).split(/[,|]/).map(function (x) { return x.trim(); }).filter(Boolean) : []),
            journey: Array.isArray(r.journey) ? r.journey : [],
            body: Array.isArray(r.body) ? r.body : [],
            sources: publicSources
          };
        });
        changed = true;
      }

      if (results[2].status === 'fulfilled' && Array.isArray(results[2].value)) {
        state.cloudLoaded.authors = true;
        state.customAuthors = {};
        results[2].value.forEach(function (a) {
          state.customAuthors[a.id] = {
            id: a.id, name: a.name, role: a.role, institution: a.institution, location: a.institution || '',
            photo: a.photo_url || 'akif-profile.jpg', bio: a.bio || '',
            history: Array.isArray(a.history) ? a.history : [], links: Array.isArray(a.links) ? a.links : []
          };
        });
        changed = true;
      }

      if (results[3].status === 'fulfilled' && Array.isArray(results[3].value)) {
        state.cloudLoaded.ad_campaigns = true;
        state.adCampaigns = results[3].value.map(function (c) {
          return {
            id: c.id, name: c.name, advertiser: c.advertiser, runBy: c.run_by,
            targets: Array.isArray(c.targets) ? c.targets : ['home_top'],
            bannerSize: c.banner_size, mediaType: c.media_type, mediaUrl: c.media_url,
            title: c.title, text: c.description, cta: c.cta, href: c.href,
            startAt: c.start_at, endAt: c.end_at, status: c.status,
            impressions: c.impressions, clicks: c.clicks, createdAt: c.created_at
          };
        });
        changed = true;
      }

      if (results[4].status === 'fulfilled' && Array.isArray(results[4].value)) {
        state.cloudLoaded.site_settings = true;
        ['tickerItems','customSections','riseSelectIds','jobCirculars','ambassadorCirculars','deletedArticleIds','deletedStoryIds','deletedAuthorIds'].forEach(function (key) { state[key] = []; });
        state.popup = null;
        state.hideAdPlacements = false;
        state.maintenanceMode = { enabled: false, launchDate: '', headline: '', message: '' };
        // Reset object/array settings too: previously these kept whatever
        // was cached, so deleting or clearing them in the dashboard never
        // reached returning visitors.
        state.socialLinks = Object.assign({}, EMPTY_SOCIAL_LINKS);
        state.partnershipConfig = defaultPartnershipConfig();
        state.aboutLeadershipConfig = { hideSection: false, hiddenIds: [] };
        state.articleCategories = null;
        var directHideAdPlacements = null;
        var partnershipHideAdPlacements = null;
        var directMaintenanceMode = null;
        var partnershipMaintenanceMode = null;
        results[4].value.forEach(function (row) {
          if (row.key === 'socialLinks' && isPlainObject(row.value)) {
            // Merge over EMPTY defaults (never generic homepages, never the
            // stale cache): a platform cleared in the dashboard stays ''.
            state.socialLinks = Object.assign({}, EMPTY_SOCIAL_LINKS);
            Object.keys(EMPTY_SOCIAL_LINKS).forEach(function (platform) {
              if (typeof row.value[platform] === 'string') state.socialLinks[platform] = row.value[platform];
            });
          }
          /* Cleared popup is stored as false (value column is NOT NULL). */
          if (row.key === 'popup') state.popup = isPlainObject(row.value) ? row.value : null;
          if (row.key === 'tickerItems' && Array.isArray(row.value)) state.tickerItems = row.value;
          if (row.key === 'customSections' && Array.isArray(row.value)) state.customSections = row.value;
          if (row.key === 'riseSelectIds' && Array.isArray(row.value)) state.riseSelectIds = row.value;
          if (row.key === 'partnershipConfig' && isPlainObject(row.value)) {
            state.partnershipConfig = row.value;
            if (Object.prototype.hasOwnProperty.call(row.value, 'hideAdPlacements')) {
              partnershipHideAdPlacements = !!row.value.hideAdPlacements;
            }
            if (row.value.maintenanceMode && typeof row.value.maintenanceMode === 'object') {
              partnershipMaintenanceMode = row.value.maintenanceMode;
            }
          }
          if (row.key === 'aboutLeadershipConfig' && isPlainObject(row.value)) {
            state.aboutLeadershipConfig = {
              hideSection: !!row.value.hideSection,
              hiddenIds: Array.isArray(row.value.hiddenIds) ? row.value.hiddenIds : []
            };
          }
          if (row.key === 'hideAdPlacements') directHideAdPlacements = !!row.value;
          // Non-array/missing row leaves the null default (built-in list).
          if (row.key === 'articleCategories' && Array.isArray(row.value)) state.articleCategories = row.value;
          if (row.key === 'maintenanceMode' && row.value && typeof row.value === 'object') directMaintenanceMode = row.value;
          if (row.key === 'deletedAuthorIds' && Array.isArray(row.value)) state.deletedAuthorIds = row.value;
          if (row.key === 'jobCirculars' && Array.isArray(row.value)) state.jobCirculars = row.value;
          if (row.key === 'ambassadorCirculars' && Array.isArray(row.value)) state.ambassadorCirculars = row.value;
          if (row.key === 'deletedArticleIds' && Array.isArray(row.value)) state.deletedArticleIds = row.value;
          if (row.key === 'deletedStoryIds' && Array.isArray(row.value)) state.deletedStoryIds = row.value;
        });
        // The dedicated key is canonical once its public-read policy is applied.
        // partnershipConfig is already public-readable, so it carries the same
        // flag as a fallback and keeps the admin toggle working before then.
        state.hideAdPlacements = directHideAdPlacements !== null
          ? directHideAdPlacements
          : !!partnershipHideAdPlacements;
        // Same fallback for maintenance mode: the dedicated key was missing
        // from the public-read RLS whitelist, so visitors never received it.
        state.maintenanceMode = Object.assign(
          { enabled: false, launchDate: '', headline: '', message: '' },
          directMaintenanceMode || partnershipMaintenanceMode || {}
        );
        if (state.partnershipConfig && typeof state.partnershipConfig === 'object') {
          state.partnershipConfig = Object.assign({}, state.partnershipConfig, {
            hideAdPlacements: state.hideAdPlacements,
            maintenanceMode: state.maintenanceMode
          });
        }
        try { localStorage.setItem('rise_hide_ads_v1', state.hideAdPlacements ? '1' : '0'); } catch (_) {}
        changed = true;
      }

      changed = changed && before !== JSON.stringify(state);
      if (changed) nr.save(state);
      // Notify on change, and once after the first pull even when the cache
      // already matched the cloud: page renderers that wait for synced
      // state (e.g. advertise.html partnership config) must not be left
      // showing static placeholders just because nothing changed.
      if (changed || !hasDispatchedSync) {
        hasDispatchedSync = true;
        try { window.dispatchEvent(new CustomEvent('rise:cloud-synced')); } catch (e) {}
      }
      return changed;
    }).catch(function () { return false; });
  }

  // Cross-tab notification contains no editorial or private records.
  function announceContentChange() {
    try { localStorage.setItem('rise_content_changed', Date.now() + ':' + Math.random()); } catch (_) {}
    window.dispatchEvent(new CustomEvent('rise:content-committed'));
  }
  async function contentVersion() {
    var rows = await restFetch('site_content_version?select=revision&id=eq.1');
    if (!rows || !rows[0]) throw new Error('Live content version is unavailable.');
    return String(rows[0].revision);
  }
  function subscribeContentChanges(onChange) {
    var sb = getClient();
    if (!sb || typeof sb.channel !== 'function') return null;
    return sb.channel('rise-public-content')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'site_content_version' }, onChange)
      .subscribe(function (status) { if (status === 'SUBSCRIBED') onChange(); });
  }

  async function resolveMember(session) {
    if (!session || !session.user) return null;
    var rows = await restFetch('team_roles?select=id,name,email,role&email=eq.' + encodeURIComponent(session.user.email), { token: session.access_token });
    var role = rows && rows[0];
    if (!role || ['Admin', 'Editor', 'Moderator'].indexOf(role.role) < 0) throw new Error('This account is not an authorised Newsroom member.');
    return { id: session.user.id, name: role.name, email: role.email, role: role.role };
  }
  async function signIn(email, password) {
    var sb = getClient();
    if (!sb) throw new Error('Login service could not load. Please reload and try again.');
    var result = await sb.auth.signInWithPassword({ email: email, password: password });
    if (result.error) throw result.error;
    try { return await resolveMember(result.data.session); }
    catch (err) { await sb.auth.signOut(); throw err; }
  }
  async function getCurrentSession() {
    var sb = getClient();
    if (!sb) return null;
    var result = await sb.auth.getSession();
    if (result.error) throw result.error;
    return resolveMember(result.data.session);
  }
  async function signOut() {
    var sb = getClient();
    if (sb) { var result = await sb.auth.signOut(); if (result.error) throw result.error; }
    var nr = window.RiseNewsroom;
    if (nr) { var state = nr.load(); ['articlesQueue','nominationsQueue','adsQueue','subscribers','team','recycleBin','auditLog','campaigns'].forEach(function (key) { state[key] = []; }); nr.save(state); }
  }

  function uploadMedia(file) {
    var sb = getClient();
    if (!sb || !file) return Promise.reject(new Error('Upload service is unavailable.'));
    var video = /^video\/(mp4|webm)$/.test(file.type);
    if ((!/^image\/(jpeg|png|webp|gif)$/.test(file.type) && !video) || file.size > (video ? 20 : 8) * 1024 * 1024) return Promise.reject(new Error('Use a JPG, PNG, WebP or GIF up to 8 MB, or an MP4/WebM video up to 20 MB.'));
    var safeName = Date.now() + '-' + file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    return sb.storage.from('newsroom-media').upload(safeName, file, { upsert: true }).then(function (res) {
      if (res.error) throw res.error;
      var pub = sb.storage.from('newsroom-media').getPublicUrl(safeName);
      return pub && pub.data ? pub.data.publicUrl : null;
    });
  }

  async function sendPasswordReset(email) {
    var sb = getClient();
    if (!sb) throw new Error('Login service could not load. Please reload and try again.');
    var redirectTo = window.location.origin + '/newsroom-secret';
    var result = await sb.auth.resetPasswordForEmail(email, { redirectTo: redirectTo });
    if (result.error) throw result.error;
    return true;
  }
  async function updatePassword(newPassword) {
    var sb = getClient();
    if (!sb) throw new Error('Login service could not load. Please reload and try again.');
    var result = await sb.auth.updateUser({ password: newPassword });
    if (result.error) throw result.error;
    return getCurrentSession();
  }
  function onAuthStateChange(callback) {
    var sb = getClient();
    if (!sb || !sb.auth || typeof sb.auth.onAuthStateChange !== 'function') return null;
    return sb.auth.onAuthStateChange(callback);
  }

  window.RiseSupabase = {
    url: SUPABASE_URL,
    key: SUPABASE_KEY,
    getClient: getClient,
    restFetch: restFetch,
    announceContentChange: announceContentChange,
    contentVersion: contentVersion,
    subscribeContentChanges: subscribeContentChanges,
    readAll: readAll,
    getAccessToken: getAccessToken,
    pullPublicContent: pullPublicContent,
    signIn: signIn,
    getCurrentSession: getCurrentSession,
    signOut: signOut,
    sendPasswordReset: sendPasswordReset,
    updatePassword: updatePassword,
    onAuthStateChange: onAuthStateChange,
    uploadMedia: uploadMedia
  };
})();
