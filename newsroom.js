"use strict";

(function () {
  var nr = window.RiseNewsroom;
  if (!nr) return;

  var SESSION_USER_KEY = 'rise_nr_session_user';
  var lockScreen = document.getElementById('nr-lock-screen');
  var workspace = document.getElementById('nr-workspace');
  var lockForm = document.getElementById('nr-lock-form');
  var emailInput = document.getElementById('nr-login-email');
  var passInput = document.getElementById('nr-passcode-input');
  var lockError = document.getElementById('nr-lock-error');

  var ROLE_TABS = {
    Admin: ['insights', 'riseselect', 'articles', 'comments', 'editorial', 'spotlights', 'authors', 'ads', 'newsletter', 'sections', 'team', 'recruitment', 'contacts', 'photocards', 'collage', 'recyclebin', 'settings', 'log'],
    Editor: ['insights', 'riseselect', 'articles', 'comments', 'editorial', 'spotlights', 'authors', 'recruitment', 'contacts', 'photocards', 'collage', 'recyclebin'],
    Moderator: ['insights', 'articles', 'comments', 'editorial', 'spotlights', 'newsletter', 'recruitment', 'contacts', 'photocards', 'collage', 'recyclebin']
  };

  var currentUser = null;
  var firstSyncDone = false;
  /* Last known site_content_version revision (from the sync pull, updated
     after every successful commit). Sent as expected_revision to
     newsroom_apply_changes_v2 so a concurrent editor's save can never be
     silently overwritten. */
  var syncRevision = null;
  var applyV2Unavailable = false; /* set when the v2 RPC is not deployed yet */
  var syncInProgress = false;
  var dashboardDirty = false; /* unsaved form edits on screen */
  function isModerator() { return roleOf() === 'Moderator'; }
  function requireNotModerator(what) {
    if (isModerator()) throw new Error('Moderators cannot ' + what + '. Ask an Admin or Editor.');
  }
  function isDashboardDirty() {
    if (dashboardDirty) return true;
    return ['nr-art-edit-id', 'nr-ed-edit-id', 'nr-spot-edit-id', 'nr-auth-edit-id', 'nr-ac-edit-id', 'nr-cat-edit-old']
      .some(function (id) { var el = document.getElementById(id); return el && String(el.value || '').trim(); });
  }
  if (workspace) {
    workspace.addEventListener('input', function (e) {
      var t = e.target;
      if (t && /nr-comments-search|nr-log-|nr-pc-|nr-camp-/.test(t.id || '')) return;
      dashboardDirty = true;
      updateForceSyncState();
    });
    workspace.addEventListener('change', function () { dashboardDirty = true; updateForceSyncState(); });
  }
  function updateForceSyncState() {
    var btn = document.getElementById('nr-force-sync-btn');
    if (!btn) return;
    btn.disabled = !!(transaction || syncInProgress);
    btn.title = transaction ? 'Wait for the current save to finish.'
      : syncInProgress ? 'Sync already in progress.'
      : isDashboardDirty() ? 'You have unsaved edits — Force Sync will ask before discarding them.'
      : '';
  }
  function roleOf() { return currentUser ? currentUser.role : ''; }
  function canRestoreKind(kind) {
    var role = roleOf();
    if (role === 'Admin') return true;
    if (['adCampaign', 'teamMember', 'customSection', 'collab'].indexOf(kind) !== -1) return false;
    if (['article', 'story', 'author', 'jobCircular', 'ambassadorCircular'].indexOf(kind) !== -1) return role === 'Editor';
    return !!role;
  }
  function gateButton(btn, allowed, note) {
    if (!btn) return;
    btn.disabled = !allowed;
    if (!allowed) btn.title = note; else if (btn.title === note) btn.removeAttribute('title');
  }
  function applyRoleGating() {
    if (!currentUser) return;
    var isAdmin = roleOf() === 'Admin';
    var canCirculars = roleOf() === 'Admin' || roleOf() === 'Editor';
    gateButton(document.getElementById('nr-job-submit-btn'), canCirculars, 'Only Admins and Editors can save recruitment circulars.');
    gateButton(document.getElementById('nr-amb-submit-btn'), canCirculars, 'Only Admins and Editors can save recruitment circulars.');
    gateButton(document.getElementById('nr-empty-bin-btn'), isAdmin, 'Only Admins can permanently empty the Recycle Bin.');
    document.querySelectorAll('[data-edit-job],[data-del-job],[data-edit-amb],[data-del-amb]').forEach(function (b) {
      gateButton(b, canCirculars, 'Only Admins and Editors can save recruitment circulars.');
    });
    document.querySelectorAll('[data-bin-restore]').forEach(function (b) {
      gateButton(b, canRestoreKind(b.getAttribute('data-bin-kind')), 'Your role cannot restore this item type. Ask an Admin.');
    });
    document.querySelectorAll('[data-bin-purge]').forEach(function (b) {
      gateButton(b, isAdmin, 'Only Admins can permanently delete Recycle Bin items.');
    });
    /* Moderators review/hide only: no publish, unpublish, delete, send,
       export or taxonomy changes (mirrors the hidden direct-publish forms). */
    var isMod = isModerator();
    ['nr-export-subs', 'nr-cat-submit-btn', 'nr-camp-submit-btn', 'nr-iv-send'].forEach(function (id) {
      gateButton(document.getElementById(id), !isMod, 'Moderators cannot use this. Ask an Admin or Editor.');
    });
    var campFormEl = document.getElementById('nr-campaign-form');
    if (campFormEl) campFormEl.querySelectorAll('button[type="submit"]').forEach(function (b) {
      gateButton(b, !isMod, 'Moderators cannot send newsletter campaigns.');
    });
    var catFormEl = document.getElementById('nr-category-form');
    if (catFormEl) catFormEl.querySelectorAll('input,button').forEach(function (b) {
      gateButton(b, !isMod, 'Moderators cannot change categories.');
    });
    document.querySelectorAll('[data-accept-art],[data-accept-nom],[data-sel-art],[data-sel-story],' +
      '[data-del-art-q],[data-del-nom-q],[data-del-sub],[data-edit-cat],[data-del-cat],' +
      '[data-feature-story],[data-del-app],[data-del-ct],[data-reject-published]')
      .forEach(function (b) {
        if (isMod) { b.hidden = true; b.disabled = true; }
      });
  }
  function isAuthError(err) {
    return !!err && (err.status === 401 || /jwt|access token|session (has )?expired|sign in again|unauthorized|not authenticated/i.test(String(err.message || err)));
  }

  function applyRolePermissions(user) {
    currentUser = user;
    var allowed = ROLE_TABS[user.role] || ROLE_TABS.Moderator;
    var uName = document.getElementById('nr-user-name');
    var uEmail = document.getElementById('nr-user-email');
    var uRole = document.getElementById('nr-user-role');
    var uAvatar = document.getElementById('nr-user-avatar');
    if (uName) afterCommit(function () { uName.textContent = user.name || 'Admin'; });
    if (uEmail) afterCommit(function () { uEmail.textContent = user.email || ''; });
    if (uRole) afterCommit(function () { uRole.textContent = String(user.role || 'ADMIN').toUpperCase(); });
    if (uAvatar) afterCommit(function () { uAvatar.textContent = (user.name || 'A').charAt(0).toUpperCase(); });

    document.querySelectorAll('[data-nr-tab]').forEach(function (btn) {
      var tab = btn.getAttribute('data-nr-tab');
      btn.style.display = allowed.indexOf(tab) !== -1 ? '' : 'none';
    });
    /* Activity Log is Admin-only (database RLS enforces it too). */
    if (window.RiseAdminLog) window.RiseAdminLog.applyLogTabVisibility(user.role);

    /* Moderators can review queues but cannot direct-publish or delete live items */
    var isMod = user.role === 'Moderator';
    var directArt = document.getElementById('nr-direct-article-form');
    var directEd = document.getElementById('nr-editorial-form');
    var directSpot = document.getElementById('nr-direct-spotlight-form');
    if (directArt) directArt.closest('.nr-panel').style.display = isMod ? 'none' : '';
    if (directEd) directEd.closest('.nr-panel').style.display = isMod ? 'none' : '';
    if (directSpot) directSpot.closest('.nr-panel').style.display = isMod ? 'none' : '';
    /* Ambassador applications hold personal data: Admin/Editor only.
       Moderators never see the panel (RLS enforces it in the database). */
    var ambPanel = document.getElementById('nr-amb-applicants-panel');
    if (ambPanel) ambPanel.style.display = isMod ? 'none' : '';
    if (isMod && typeof clearAmbassadorCache === 'function') clearAmbassadorCache();
    applyRoleGating();
  }

  function sbReady() {
    return window.RiseSupabase || null;
  }

  var transaction = null;
  function afterCommit(effect) { if (transaction) transaction.effects.push(effect); else effect(); }
  function showActionError(error) {
    var el = document.getElementById('nr-save-status');
    if (!el) { el = document.createElement('p'); el.id = 'nr-save-status'; el.className = 'rise-service-status'; el.setAttribute('role', 'alert'); workspace.prepend(el); }
    afterCommit(function () { el.textContent = 'Changes were not saved. ' + (error.message || 'Please try again.'); });
  }
  function showSaveWarning(text) {
    var el = document.getElementById('nr-save-warning');
    if (!el) {
      el = document.createElement('p');
      el.id = 'nr-save-warning'; el.className = 'rise-service-status'; el.setAttribute('role', 'alert');
      if (workspace) workspace.prepend(el);
    }
    el.textContent = text;
  }
  /* Concurrency conflict: stop, warn, offer reload/force-sync. The local
     change was NOT saved and fresh data is NOT auto-loaded over the
     editor's screen — they choose when to reload. */
  function showRevisionConflict() {
    var old = document.getElementById('nr-revision-conflict');
    if (old) old.remove();
    var box = document.createElement('div');
    box.id = 'nr-revision-conflict'; box.className = 'rise-service-status'; box.setAttribute('role', 'alert');
    box.innerHTML = '<strong>⚠ Someone else saved changes since your last sync.</strong> ' +
      'Your last change was <strong>not saved</strong> (nothing was overwritten). ' +
      'Reload the fresh data, review it, then re-apply your change. ' +
      '<button type="button" class="nr-btn nr-btn-primary nr-sm" id="nr-conflict-reload">Reload fresh data (Force Sync)</button> ' +
      '<button type="button" class="nr-btn nr-btn-ghost nr-sm" id="nr-conflict-dismiss">Keep my screen for now</button>';
    if (workspace) workspace.prepend(box);
    document.getElementById('nr-conflict-dismiss').addEventListener('click', function () { box.remove(); });
    document.getElementById('nr-conflict-reload').addEventListener('click', async function () {
      if (isDashboardDirty() && !window.confirm('Reloading fresh data will discard the unsaved edits on this screen. Continue?')) return;
      box.remove();
      dashboardDirty = false;
      await forceSyncNow();
    });
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  async function runAction(callback, target, event) {
    if (transaction) { if (event) event.preventDefault(); return; }
    if (!currentUser) return callback.call(target, event);
    if (!firstSyncDone) {
      if (event) event.preventDefault();
      showActionError(new Error('Newsroom data has not finished syncing yet. Wait for sync to succeed (or use Force Sync) before editing.'));
      return;
    }
    if (syncInProgress) {
      if (event) event.preventDefault();
      showActionError(new Error('A sync is in progress. Wait for it to finish before editing.'));
      return;
    }
    var before = { articles: JSON.parse(JSON.stringify(newsArticles)), stories: JSON.parse(JSON.stringify(stories)), authors: JSON.parse(JSON.stringify(newsAuthors)) };
    var originalState = JSON.stringify(nr.load());
    var beforeState = null;
    try { beforeState = JSON.parse(originalState); } catch (e) {}
    nr.beginDraft();
    transaction = { operations: [], effects: [] };
    workspace.inert = true; document.body.classList.add('nr-saving');
    updateForceSyncState();
    var errorBox = document.getElementById('nr-save-status'); if (errorBox) errorBox.remove();
    try {
      await callback.call(target, event);
      var tx = transaction;
      var commitResult = null;
      if (tx.operations.length) {
        workspace.inert = true; document.body.classList.add('nr-saving');
        commitResult = await commitOperations(tx.operations);
      }
      var state = nr.endDraft(); transaction = null;
      if (!nr.save(state)) throw new Error('Saved to the database, but this browser could not refresh its cache. Reload the page.');
      if (tx.operations.length) {
        sbReady().announceContentChange();
        if (commitResult && commitResult.revision != null) {
          syncRevision = String(commitResult.revision);
        } else if (typeof sbReady().contentVersion === 'function') {
          syncRevision = await sbReady().contentVersion().catch(function () { return syncRevision; });
        }
        dashboardDirty = false;
        /* Activity Log: derive entries from the exact operations that
           just committed. Fire-and-forget; failures are silent and can
           never affect the save that already succeeded. */
        if (window.RiseAdminLog) window.RiseAdminLog.logOperations(tx.operations, beforeState);
      }
      tx.effects.forEach(function (effect) { effect(); });
      if (!(commitResult && commitResult.slugStripped)) {
        var warnEl = document.getElementById('nr-save-warning');
        if (warnEl) warnEl.remove();
      }
      if (commitResult && commitResult.slugStripped) {
        showSaveWarning('⚠ Saved, but without article/spotlight slugs: the database slug column is not there yet (migration pending). Pretty URLs keep working from headlines until then; re-save after the migration to store slugs.');
      }
      if (tx.needsRender || tx.operations.length || JSON.stringify(state) !== originalState) renderAll();
    } catch (err) {
      nr.endDraft(); transaction = null;
      newsArticles.splice.apply(newsArticles, [0, newsArticles.length].concat(before.articles));
      stories.splice.apply(stories, [0, stories.length].concat(before.stories));
      Object.keys(newsAuthors).forEach(function (id) { delete newsAuthors[id]; }); Object.assign(newsAuthors, before.authors);
      renderAll();
      if (err && err.revisionConflict) {
        showRevisionConflict();
      } else {
        showActionError(err);
      }
      if (isAuthError(err)) {
        lock();
        if (lockError) lockError.textContent = 'Your session has expired. Please sign in again to continue editing.';
      }
    } finally { workspace.inert = false; document.body.classList.remove('nr-saving'); updateForceSyncState(); }
  }

  /* ---- Commit: v2 RPC with expected_revision, graceful v1 fallback ---- */
  function isMissingV2Error(err) {
    var m = String((err && err.message) || err || '');
    return (err && err.status === 404) ||
      /newsroom_apply_changes_v2|PGRST202|could not find the function|function .* does not exist/i.test(m);
  }
  function isSlugColumnError(err) {
    var m = String((err && err.message) || err || '');
    return /slug/i.test(m) && /column|schema cache|PGRST204|42703|does not exist|could not find/i.test(m);
  }
  function isRevisionConflictError(err) {
    return /REVISION_CONFLICT/.test(String((err && err.message) || err || ''));
  }
  function stripSlugFromOps(operations) {
    return operations.map(function (op) {
      var copy = Object.assign({}, op);
      if (copy.data && typeof copy.data === 'object' && 'slug' in copy.data) {
        copy.data = Object.assign({}, copy.data);
        delete copy.data.slug;
      }
      return copy;
    });
  }
  function revisionConflictError() {
    var e = new Error('Newsroom content changed since your last sync (another editor saved first). Your change was not saved and nothing was overwritten.');
    e.revisionConflict = true;
    return e;
  }
  async function commitOperations(operations) {
    var sb = sbReady();
    var token = await sb.getAccessToken();
    if (!token) throw new Error('Please sign in again.');
    if (syncRevision === null && typeof sb.contentVersion === 'function') {
      syncRevision = await sb.contentVersion().then(function (r) { return String(r); }).catch(function () { return null; });
    }
    var slugStripped = false;
    async function attempt(ops) {
      /* Preferred: atomic v2 with the revision we last saw. */
      if (!applyV2Unavailable && syncRevision !== null) {
        var expected = /^\d+$/.test(String(syncRevision)) ? Number(syncRevision) : syncRevision;
        try {
          var res = await sb.restFetch('rpc/newsroom_apply_changes_v2', {
            method: 'POST', token: token,
            body: { operations: ops, expected_revision: expected }
          });
          var revision = null;
          if (res && typeof res === 'object') {
            if (res.revision != null) revision = res.revision;
            else if (Array.isArray(res) && res[0] && res[0].revision != null) revision = res[0].revision;
          }
          return { revision: revision };
        } catch (err) {
          if (isRevisionConflictError(err)) throw revisionConflictError();
          if (!isMissingV2Error(err)) throw err;
          /* Migration not deployed yet: fall through to v1 below. */
          applyV2Unavailable = true;
        }
      }
      /* v1 fallback (pre-migration): client-side revision pre-check, then
         the original RPC. Still never a silent overwrite on mismatch. */
      if (syncRevision !== null && typeof sb.contentVersion === 'function') {
        var current = await sb.contentVersion().catch(function () { return syncRevision; });
        if (String(current) !== String(syncRevision)) throw revisionConflictError();
      }
      await sb.restFetch('rpc/newsroom_apply_changes', { method: 'POST', token: token, body: { operations: ops } });
      return { revision: null };
    }
    try {
      var out = await attempt(operations);
      out.slugStripped = false;
      return out;
    } catch (err) {
      /* Pre-migration database has no slug column: retry once without it. */
      if (isSlugColumnError(err) && operations.some(function (op) { return op.data && 'slug' in op.data; })) {
        slugStripped = true;
        if (window.console) console.warn('Slug column missing in database; retrying save without slug.', err);
        var retry = await attempt(stripSlugFromOps(operations));
        retry.slugStripped = slugStripped;
        return retry;
      }
      throw err;
    }
  }
  function guarded(callback) {
    return function (event) { if (event && event.type === 'submit') event.preventDefault(); return runAction(callback, this, event); };
  }
  function sbRest(path, opts) {
    opts = opts || {};
    if (!transaction) throw new Error('Database changes must run inside a Newsroom action.');
    var url = new URL(path, 'https://database.invalid/');
    var table = url.pathname.slice(1);
    var match = url.searchParams.get('id');
    transaction.operations.push({ table: table, method: opts.method || 'POST', id: match ? match.slice(3) : null, conflict: url.searchParams.get('on_conflict') || 'id', data: opts.body || {} });
    return Promise.resolve();
  }

  function sbSaveSetting(key, value) {
    return sbRest((['recycleBin','campaigns'].includes(key) ? 'newsroom_settings' : 'site_settings') + '?on_conflict=key', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates' },
      /* site_settings.value is NOT NULL: null (e.g. cleared popup) saves as false. */
      body: { key: key, value: value === null ? false : value, updated_at: new Date().toISOString() }
    });
  }

  function slugifyLocal(str) {
    return String(str || 'item').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'item';
  }
  /* Preserve an existing slug on rename; unique-ify against other items
     (local state + the in-memory published lists) when creating one. */
  function resolveSlug(item, baseText, stateList, globalList) {
    var others = (stateList || []).concat(globalList || []);
    if (item.slug) {
      var clash = others.some(function (x) { return x && x.id !== item.id && x.slug === item.slug; });
      if (!clash) return item.slug;
    }
    if (nr.uniqueSlug) return nr.uniqueSlug(item.slug || baseText, item.id, others);
    return slugifyLocal(item.slug || baseText);
  }
  function parseSourcesText(text) {
    return String(text || '').split(/\r?\n/).map(function (line) {
      var t = line.trim();
      if (!t) return null;
      var idx = t.indexOf('|');
      if (idx === -1) return /^https?:\/\//i.test(t) ? { label: 'Reference', url: t } : null;
      var label = t.slice(0, idx).trim();
      var url = t.slice(idx + 1).trim();
      return url ? { label: label || 'Reference', url: url } : null;
    }).filter(Boolean);
  }
  function sourcesToText(sources) {
    return (Array.isArray(sources) ? sources : []).map(function (x) {
      return x && x.url ? ((x.label || 'Reference') + ' | ' + x.url) : '';
    }).filter(Boolean).join('\n');
  }
  function isUuid(v) { return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || '')); }

  function sbUpsertArticle(art) {
    if (!art) return;
    art.slug = resolveSlug(art, art.headline, nr.load().publishedArticles, typeof newsArticles !== 'undefined' ? newsArticles : []);
    sbRest('news_articles?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates' },
      body: {
        id: art.id, slug: art.slug, topic: art.topic || 'Policy & Society', badge_class: art.badgeClass || 'policy',
        headline: art.headline, dek: art.dek || '', author_id: art.authorId || '',
        author: art.author || 'The Rise Editorial Desk', affiliation: art.affiliation || '',
        date_label: art.date || 'Today', read_time: art.readTime || '5 min read',
        image_url: art.image || '', image_caption: art.imageCaption || '',
        body: art.body || [], sources: nr.cleanSources ? nr.cleanSources(art.sources) : (art.sources || [])
      }
    });
  }

  function sbUpsertSpotlight(story, isFeatured) {
    if (!story) return;
    if (isFeatured) {
      var featState = nr.load();
      (featState.publishedStories || []).forEach(function (other) {
        if (other.id !== story.id && other.isFeatured) {
          other.isFeatured = false;
          if (featState.cloudLoaded && featState.cloudLoaded.spotlights) {
            sbRest('spotlights?id=eq.' + encodeURIComponent(other.id), { method: 'PATCH', body: { is_featured: false } });
          }
        }
      });
      featState.featuredSpotlightId = story.id;
      nr.save(featState);
      if (typeof stories !== 'undefined') stories.forEach(function (other) { if (other.id !== story.id) other.isFeatured = false; });
    } else {
      var unfeatState = nr.load();
      if (unfeatState.featuredSpotlightId === story.id) { unfeatState.featuredSpotlightId = ''; nr.save(unfeatState); }
    }
    var cleanSources = (Array.isArray(story.sources) ? story.sources : []).filter(function (s) {
      return s && s.label !== '__rise_cutout' && s.label !== '__rise_gallery';
    });
    if (story.cutoutImage) cleanSources.push({ label: '__rise_cutout', url: story.cutoutImage });
    if (Array.isArray(story.gallery)) {
      story.gallery.forEach(function (g) {
        var u = typeof g === 'string' ? g : (g && g.src ? g.src : '');
        if (u) cleanSources.push({ label: '__rise_gallery', url: u });
      });
    }
    story.slug = resolveSlug(story, story.name, nr.load().publishedStories, typeof stories !== 'undefined' ? stories : []);
    sbRest('spotlights?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates' },
      body: {
        id: story.id, slug: story.slug, name: story.name, category: story.category || 'Research',
        cats: story.cats || story.category || 'Research', achievement: story.achievement || '',
        image_url: story.localImage || '', monogram: story.monogram || '', color: story.color || '#FF4D1A',
        summary: story.summary || '', headline: story.headline || story.name,
        featured_date: story.featuredDate || 'Featured', journey: story.journey || [],
        body: story.body || [], sources: cleanSources, is_featured: !!isFeatured
      }
    });
  }

  function syncAdminFromSupabase() {
    var sb = sbReady();
    if (!sb) return Promise.resolve(false);
    if (syncInProgress) return Promise.resolve(false);
    syncInProgress = true;
    updateForceSyncState();
    return sb.getAccessToken().then(function (tok) {
      if (!tok) return false;
      return Promise.allSettled([
        sb.pullPublicContent(),
        sb.readAll('article_submissions?select=*&order=submitted_at.desc,id.asc', tok),
        sb.readAll('nomination_submissions?select=*&order=submitted_at.desc,id.asc', tok),
        sb.readAll('ad_inquiries?select=*&order=submitted_at.desc,id.asc', tok),
        sb.readAll('newsletter_subscribers?select=*&order=subscribed_at.desc,id.asc', tok),
        sb.readAll('team_roles?select=*&order=created_at.asc,id.asc', tok),
        sb.readAll('ad_campaigns?select=*&order=created_at.desc,id.asc', tok),
        sb.restFetch('analytics_events?select=*&order=created_at.desc&limit=2000', { token: tok }),
        sb.restFetch('newsroom_settings?select=*', { token: tok })
      ]).then(function (res) {
        if (res.slice(1).some(function (r) { return r.status === "rejected"; })) throw new Error("Some Newsroom data could not load. Apply the database migration and reload before editing.");
        if (res[0].status === "rejected" || (window.RiseCloudErrors && window.RiseCloudErrors.length)) throw new Error("Published content could not load from the cloud. Reload before editing so seed content is not mistaken for live content.");
        var state = nr.load();
        if (res[8].status === "fulfilled") res[8].value.forEach(function (row) { if (row.key === "recycleBin" || row.key === "campaigns") state[row.key] = row.value; });
        if (res[1].status === 'fulfilled' && Array.isArray(res[1].value)) {
          state.articlesQueue = res[1].value.map(function (r) {
            return {
              id: r.id, status: r.status, author: r.author, email: r.email,
              whatsapp: r.whatsapp, affiliation: r.affiliation, topic: r.topic,
              city: r.city, headline: r.headline, dek: r.dek, bodyText: r.body_text,
              sources: r.sources, image: r.image_url || '', attachments: r.attachments || [], submittedAt: r.submitted_at
            };
          });
        }
        if (res[2].status === 'fulfilled' && Array.isArray(res[2].value)) {
          state.nominationsQueue = res[2].value.map(function (r) {
            return {
              id: r.id, status: r.status, name: r.name, email: r.email,
              whatsapp: r.whatsapp, address: r.address, category: r.category,
              achievement: r.achievement, headline: r.headline, bodyText: r.body_text,
              proofLink: r.proof_link, localImage: r.image_url || '', attachments: r.attachments || [], submittedAt: r.submitted_at
            };
          });
        }
        if (res[3].status === 'fulfilled' && Array.isArray(res[3].value)) {
          var adRows = res[3].value;
          if (currentUser && currentUser.role === 'Moderator') {
            adRows = adRows.filter(function (r) { return String(r.slot || '').indexOf('AMBASSADOR:') !== 0; });
          }
          state.adsQueue = adRows.map(function (r) {
            return {
              id: r.id, status: r.status, name: r.name, company: r.company,
              slot: r.slot, message: r.message, attachments: r.attachments || [],
              submittedAt: r.submitted_at
            };
          });
        }
        if (res[4].status === 'fulfilled' && Array.isArray(res[4].value)) {
          state.subscribers = res[4].value.map(function (r) {
            return {
              id: r.id, email: r.email, source: r.source,
              topics: Array.isArray(r.topics) ? r.topics : ['Latest Stories'],
              subscribedAt: r.subscribed_at
            };
          });
        }
        if (res[5].status === 'fulfilled' && Array.isArray(res[5].value)) {
          state.team = res[5].value.map(function (r) {
            return { id: r.id, name: r.name, email: r.email, role: r.role };
          });
        }
        if (res[6].status === 'fulfilled' && Array.isArray(res[6].value)) {
          var localCamps = {};
          (state.adCampaigns || []).forEach(function (c) { localCamps[c.id] = c; });
          state.adCampaigns = res[6].value.map(function (c) {
            var localCamp = localCamps[c.id] || {};
            return {
              id: c.id, name: c.name, advertiser: c.advertiser, runBy: c.run_by,
              targets: Array.isArray(c.targets) ? c.targets : ['home_top'],
              bannerSize: c.banner_size, mediaType: c.media_type, mediaUrl: c.media_url,
              title: c.title, text: c.description, cta: c.cta, href: c.href,
              startAt: c.start_at, endAt: c.end_at, status: c.status,
              impressions: c.impressions != null ? c.impressions : (localCamp.impressions || 0),
              clicks: c.clicks != null ? c.clicks : (localCamp.clicks || 0),
              createdAt: c.created_at
            };
          });
        }
        if (res[7].status === 'fulfilled' && Array.isArray(res[7].value)) {
          var rawEvents = res[7].value;
          var pageViews = {};
          var storyViews = {}, articleReads = {}, storyReads = {};
          var daily = {};
          var uniqueSet = {};
          var totalVisits = 0, totalImpressions = 0;
          rawEvents.forEach(function (ev) {
            var pg = ev.page || ev.target_id;
            var day = (ev.created_at || '').slice(0, 10);
            if (day && !daily[day]) daily[day] = { visits: 0, impressions: 0, unique: 0 };
            if (ev.event_type === 'pageview' && pg) {
              totalVisits += 1;
              pageViews[pg] = (pageViews[pg] || 0) + 1;
              if (day) daily[day].visits += 1;
            } else if (ev.event_type === 'reach' && ev.item_id) {
              uniqueSet[ev.item_id] = true;
              if (day) daily[day].unique += 1;
            } else if (ev.event_type === 'impression') {
              var nImp = Math.max(1, parseInt(ev.item_id, 10) || 1);
              totalImpressions += nImp;
              if (day) daily[day].impressions += nImp;
            }
            if (ev.event_type === 'pageview' && ev.item_id) {
              var sid = ev.item_id || ev.target_id;
              storyViews[sid] = (storyViews[sid] || 0) + 1;
              if (pg === 'article.html' || pg === 'article') articleReads[sid] = (articleReads[sid] || 0) + 1;
              if (pg === 'story.html' || pg === 'story') storyReads[sid] = (storyReads[sid] || 0) + 1;
            }
          });
          var uniqueCount = Object.keys(uniqueSet).length;
          state.analytics = {
            totalVisits: totalVisits,
            uniqueVisitors: uniqueCount,
            totalImpressions: totalImpressions,
            pageViews: pageViews,
            storyViews: storyViews,
            articleReads: articleReads,
            storyReads: storyReads,
            daily: daily,
            events: rawEvents
          };
        }
        var binStories = (state.recycleBin || []).filter(function (e) { return e.kind === 'story' && e.item && e.item.id; }).map(function (e) { return e.item.id; });
        var binArticles = (state.recycleBin || []).filter(function (e) { return e.kind === 'article' && e.item && e.item.id; }).map(function (e) { return e.item.id; });
        state.deletedStoryIds = Array.from(new Set((state.deletedStoryIds || []).concat(binStories)));
        state.deletedArticleIds = Array.from(new Set((state.deletedArticleIds || []).concat(binArticles)));
        state.publishedStories = (state.publishedStories || []).filter(function (s) { return state.deletedStoryIds.indexOf(s.id) === -1; });
        state.publishedArticles = (state.publishedArticles || []).filter(function (a) { return state.deletedArticleIds.indexOf(a.id) === -1; });
        nr.save(state);

        if (typeof newsArticles !== 'undefined') nr.hydrateArticles(newsArticles);
        if (typeof stories !== 'undefined') nr.hydrateStories(stories);
        if (typeof newsAuthors !== 'undefined') nr.hydrateAuthors(newsAuthors);
        renderAll();
        firstSyncDone = true;
        applyV2Unavailable = false; /* re-probe v2 after each sync (migration may have landed) */
        dashboardDirty = false;
        if (typeof syncPopupForm === 'function') syncPopupForm(true);
        updateForceSyncState();
        if (typeof sb.contentVersion === 'function') {
          /* Track last known revision from the site_content_version pull. */
          return sb.contentVersion().then(function (rev) { syncRevision = String(rev); return true; }).catch(function () { syncRevision = null; return true; });
        }
        return true;
      });
    }).then(function (ok) { syncInProgress = false; updateForceSyncState(); return ok; })
    .catch(function (err) {
      syncInProgress = false; updateForceSyncState();
      showActionError(err);
      if (isAuthError(err)) {
        lock();
        if (lockError) lockError.textContent = 'Your session has expired. Please sign in again to continue editing.';
      }
      return false;
    });
  }

  function unlock(user) {
    firstSyncDone = false; syncRevision = null;
    if (lockScreen) lockScreen.hidden = true;
    if (workspace) workspace.hidden = false;

  try { sessionStorage.setItem(SESSION_USER_KEY, JSON.stringify(user)); } catch (e) {}
    applyRolePermissions(user);
    switchTab('insights');
    renderAll();
    if (window.RiseAdminLog) window.RiseAdminLog.onUnlock(user);
  }

  function lock() {
    if (window.RiseAdminLog) window.RiseAdminLog.onLock();

  try { sessionStorage.removeItem(SESSION_USER_KEY); } catch (e) {}
    currentUser = null; firstSyncDone = false; syncRevision = null;
    if (workspace) workspace.hidden = true;
    if (lockScreen) lockScreen.hidden = false;
    if (passInput) passInput.value = '';
  }

  var recoveryForm = document.getElementById('nr-recovery-form');
  var recoveryError = document.getElementById('nr-recovery-error');
  var forgotBtn = document.getElementById('nr-forgot-btn');
  var isRecoveryFlow = /[?#&]type=(recovery|invite)\b/i.test(window.location.href);

  function showRecoveryMode() {
    if (workspace) workspace.hidden = true;
    if (lockScreen) lockScreen.hidden = false;
    if (lockForm) lockForm.hidden = true;
    if (recoveryForm) recoveryForm.hidden = false;
    if (recoveryError) recoveryError.textContent = '';
  }

  /* Protected route check: verify active Supabase Auth session on load */
  (async function checkProtectedSession() {
    try {
      var sb = sbReady();
      if (sb && typeof sb.onAuthStateChange === 'function') {
        sb.onAuthStateChange(function (event) {
          if (event === 'PASSWORD_RECOVERY') {
            isRecoveryFlow = true;
            showRecoveryMode();
          }
        });
      }
      if (isRecoveryFlow) {
        showRecoveryMode();
        return;
      }
      var user = await sb.getCurrentSession();
      if (!user) return lock();
      unlock(user); workspace.inert = true;
      await syncAdminFromSupabase();
    } catch (_) { lock(); }
    finally { workspace.inert = false; }
  })();

  if (forgotBtn) {
    forgotBtn.addEventListener('click', function () {
      var em = emailInput ? emailInput.value.trim() : '';
      if (!em || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
        if (lockError) lockError.textContent = 'Enter your Newsroom email above first, then click Forgot or reset password.';
        return;
      }
      var sb = sbReady();
      if (!sb || typeof sb.sendPasswordReset !== 'function') return;
      if (lockError) lockError.textContent = 'Sending password reset link…';
      sb.sendPasswordReset(em).then(function () {
        if (lockError) lockError.textContent = 'Password reset link sent to ' + em + '. Check your inbox.';
      }).catch(function (err) {
        if (lockError) lockError.textContent = (err && err.message) || 'Could not send reset email.';
      });
    });
  }

  if (recoveryForm) {
    recoveryForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var p1 = document.getElementById('nr-new-password') ? document.getElementById('nr-new-password').value : '';
      var p2 = document.getElementById('nr-confirm-password') ? document.getElementById('nr-confirm-password').value : '';
      if (p1.length < 8) {
        if (recoveryError) recoveryError.textContent = 'Password must be at least 8 characters.';
        return;
      }
      if (p1 !== p2) {
        if (recoveryError) recoveryError.textContent = 'Passwords do not match.';
        return;
      }
      var sb = sbReady();
      if (!sb || typeof sb.updatePassword !== 'function') return;
      if (recoveryError) recoveryError.textContent = 'Updating password…';
      sb.updatePassword(p1).then(function (user) {
        isRecoveryFlow = false;
        recoveryForm.hidden = true;
        if (lockForm) lockForm.hidden = false;
        if (window.history && window.history.replaceState) {
          window.history.replaceState(null, '', window.location.pathname);
        }
        if (!user) return lock();
        unlock(user);
        workspace.inert = true; syncAdminFromSupabase().finally(function () { workspace.inert = false; });
      }).catch(function (err) {
        if (recoveryError) recoveryError.textContent = (err && err.message) || 'Could not update password. Request a new reset link.';
      });
    });
  }

  if (lockForm) {
    lockForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var em = emailInput ? emailInput.value.trim() : '';
      var pw = passInput ? passInput.value : '';
      var sb = sbReady();
      if (sb && typeof sb.signIn === 'function') {
        if (lockError) afterCommit(function () { lockError.textContent = 'Signing in via Supabase Auth…'; });
        sb.signIn(em, pw).then(function (user) {
          if (lockError) afterCommit(function () { lockError.textContent = ''; });
          unlock(user);
          workspace.inert = true; syncAdminFromSupabase().finally(function () { workspace.inert = false; });
        }).catch(function (err) {
          if (lockError) {
            afterCommit(function () { lockError.textContent = (err && err.message ? err.message : 'Invalid email or password.') +
              ' (Ensure supabase-schema.sql is run & user exists in Supabase Auth -> Users)'; });
          }
        });
      } else { if (lockError) afterCommit(function () { lockError.textContent = 'Login service unavailable. Please reload.'; }); }
    });
  }

  var logoutBtn = document.getElementById('nr-logout-btn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', function () {
      var sb = sbReady();
      var endLog = window.RiseAdminLog
        ? window.RiseAdminLog.endSession('logout')
        : Promise.resolve();
      Promise.resolve(endLog).finally(function () {
        if (sb && typeof sb.signOut === 'function') {
          sb.signOut().finally(lock);
        } else {
          lock();
        }
      });
    });
  }

  function switchTab(target) {
    if (target === 'log' && roleOf() !== 'Admin') target = 'insights';
    document.querySelectorAll('[data-nr-tab]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-nr-tab') === target);
    });
    document.querySelectorAll('.nr-tab-panel').forEach(function (panel) {
      var match = panel.id === 'nr-tab-' + target;
      panel.hidden = !match;
      panel.classList.toggle('active', match);
    });
    /* Comments load lazily on first open (and refresh on every open), so a
       missing article_comments table can never block dashboard sync. */
    if (target === 'comments' && typeof loadComments === 'function') loadComments();
    if (target === 'log' && window.RiseAdminLog) window.RiseAdminLog.loadLog(true);
  }

  document.querySelectorAll('[data-nr-tab]').forEach(function (btn) {
    btn.addEventListener('click', guarded(function () {
      switchTab(btn.getAttribute('data-nr-tab'));
    }));
  });

  function esc(str) {
    return String(str || '').replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtDate(iso) {

  try {
      return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
    } catch (e) {
      return iso || '';
    }
  }

  var PAGE_NAMES = {
    'index.html': 'Homepage',
    'articles.html': 'Articles & Newsroom',
    'article.html': 'Article Reader',
    'spotlights.html': 'Achiever Spotlights',
    'story.html': 'Spotlight Story Reader',
    'advertise.html': 'Advertise With Us',
    'about.html': 'About The Rise',
    'nominate.html': 'Submit a Nomination',
    'submit-article.html': 'Submit an Article',
    'author.html': 'Author Profiles',
    'careers.html': 'Careers & Jobs',
    'ambassador.html': 'Campus Ambassador',
    'standards.html': 'Editorial Standards'
  };

  function friendlyPageName(path) {
    var clean = String(path || '').split('/').pop() || 'index.html';
    return PAGE_NAMES[clean] || clean.replace('.html', '').replace(/-/g, ' ');
  }

  var TARGET_LABELS = {
    home_top: 'Homepage · Top Leaderboard',
    home_mid: 'Homepage · Middle & Dual Boxes',
    home_sidebar: 'Homepage · FAQ Column',
    home_lower: 'Homepage · Lower Banner',
    article_inside: 'Article · All positions',
    article_inline_1: 'Article · First reading break',
    article_inline_2: 'Article · Second reading break',
    article_sidebar: 'Article · Sidebar beside story',
    article_end: 'Article · End of story',
    articles_front: 'Articles Page · All Slots',
    articles_mid: 'Articles Page · Mid-Feed Banner',
    articles_sidebar: 'Articles Page · Sidebar Box',
    articles_lower: 'Articles Page · Bottom Leaderboard',
    spotlights_page: 'Achiever Spotlights Page',
    categories_page: 'Categories Directory Page',
    story_all: 'Spotlight · All positions',
    story_inline: 'Spotlight · Inside story',
    story_sidebar: 'Spotlight · Sidebar beside story',
    story_end: 'Spotlight · End of story',
    all_pages: 'All Pages'
  };

  function renderPills(state) {
    var set = function (id, val) { var el = document.getElementById(id); if (el) afterCommit(function () { el.textContent = String(val); }); };
    var allArts = typeof newsArticles !== 'undefined' ? newsArticles : (state.publishedArticles || []);
    var artCount = allArts.filter(function (a) { return a && a.badgeClass !== 'editorial'; }).length;
    var edCount = allArts.filter(function (a) { return a && a.badgeClass === 'editorial'; }).length;
    var spotCount = typeof stories !== 'undefined' ? stories.length : (state.publishedStories || []).length;
    var activeAdsCount = (state.adCampaigns || []).filter(function (c) { return c.status === 'active'; }).length + (state.popup && state.popup.active ? 1 : 0);
    var recruitCount = (state.adsQueue || []).filter(function (x) {
      return String(x.slot || '').indexOf('CAREER:') === 0 || String(x.slot || '').indexOf('AMBASSADOR:') === 0;
    }).length;
    var contactsCount = (state.adsQueue || []).filter(function (x) { return x.slot === 'General Contact Message'; }).length;
    set('nr-pill-articles', artCount);
    set('nr-pill-editorial', edCount);
    set('nr-pill-nominations', spotCount);
    set('nr-pill-ads', activeAdsCount);
    set('nr-pill-subs', (state.subscribers || []).length);
    set('nr-pill-recruit', recruitCount);
    set('nr-pill-contacts', contactsCount);
    set('nr-pill-bin', (state.recycleBin || []).length);
  }

  function showConfirmModal(opts, onConfirm) {
    var modal = document.getElementById('nr-confirm-modal');
    if (!modal) {
      if (window.confirm(opts.message || 'Are you sure?')) onConfirm();
      return;
    }
    var titleEl = document.getElementById('nr-modal-title');
    var msgEl = document.getElementById('nr-modal-msg');
    var okBtn = document.getElementById('nr-modal-ok');
    var cancelBtn = document.getElementById('nr-modal-cancel');
    if (titleEl) afterCommit(function () { titleEl.textContent = opts.title || 'Confirm Action'; });
    if (msgEl) afterCommit(function () { msgEl.textContent = opts.message || ''; });
    if (okBtn) afterCommit(function () { okBtn.textContent = opts.confirmText || 'OK'; });
    modal.hidden = false;

    function close() {
      modal.hidden = true;
      okBtn.removeEventListener('click', handleOk);
      cancelBtn.removeEventListener('click', close);
      modal.removeEventListener('click', handleBackdrop);
    }
    function handleOk() { close(); return runAction(onConfirm); }
    function handleBackdrop(e) { if (e.target === modal) close(); }

    okBtn.addEventListener('click', handleOk);
    cancelBtn.addEventListener('click', close);
    modal.addEventListener('click', handleBackdrop);
  }

  function confirmDelete(label, onConfirm) {
    showConfirmModal({
      title: 'Move to Recycle Bin?',
      message: 'Are you sure you want to delete "' + (label || 'this item') + '"? It will be moved to the Recycle Bin so you can restore it anytime.',
      confirmText: 'Move to Bin'
    }, onConfirm);
  }

  function moveToRecycleBin(kind, label, sub, item) {
    var st = nr.load();
    if (!Array.isArray(st.recycleBin)) st.recycleBin = [];
    /* Dedupe: re-deleting the same item replaces its old bin entry. */
    if (item && item.id) {
      st.recycleBin = st.recycleBin.filter(function (e) {
        return !(e.kind === kind && e.item && e.item.id === item.id);
      });
    }
    st.recycleBin.unshift({
      id: 'bin-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      kind: kind,
      label: label || 'Deleted Item',
      sub: sub || '',
      item: item,
      deletedAt: new Date().toISOString(),
      deletedBy: currentUser ? currentUser.name : 'Admin'
    });
    nr.save(st);
    sbSaveSetting('recycleBin', st.recycleBin);
  }

  function restoreFromRecycleBin(binId) {
    var st = nr.load();
    if (!Array.isArray(st.recycleBin)) return;
    var idx = st.recycleBin.findIndex(function (x) { return x.id === binId; });
    if (idx === -1) return;
    var entry = st.recycleBin.splice(idx, 1)[0];
    var it = entry.item;
    if (entry.kind === 'article' && it) {
      if (!Array.isArray(st.publishedArticles)) st.publishedArticles = [];
      st.publishedArticles = st.publishedArticles.filter(function (x) { return x.id !== it.id; });
      st.publishedArticles.unshift(it);
      st.deletedArticleIds = (st.deletedArticleIds || []).filter(function (x) { return x !== it.id; });
      if (typeof newsArticles !== 'undefined' && !newsArticles.some(function (x) { return x.id === it.id; })) newsArticles.unshift(it);
      sbSaveSetting('deletedArticleIds', st.deletedArticleIds);
      sbUpsertArticle(it);
    } else if (entry.kind === 'story' && it) {
      if (!Array.isArray(st.publishedStories)) st.publishedStories = [];
      st.publishedStories = st.publishedStories.filter(function (x) { return x.id !== it.id; });
      st.publishedStories.unshift(it);
      st.deletedStoryIds = (st.deletedStoryIds || []).filter(function (x) { return x !== it.id; });
      if (typeof stories !== 'undefined' && !stories.some(function (x) { return x.id === it.id; })) stories.unshift(it);
      sbSaveSetting('deletedStoryIds', st.deletedStoryIds);
      sbUpsertSpotlight(it, !!it.isFeatured);
      if (it.isFeatured) {
        st.featuredSpotlightId = it.id;
        st.publishedStories.forEach(function (other) { other.isFeatured = other.id === it.id; });
      } else if (st.featuredSpotlightId === it.id) st.featuredSpotlightId = '';
    } else if (entry.kind === 'author' && it) {
      st.customAuthors = st.customAuthors || {};
      st.customAuthors[it.id] = it;
      st.deletedAuthorIds = st.deletedAuthorIds.filter(function (id) { return id !== it.id; });
      sbSaveSetting('deletedAuthorIds', st.deletedAuthorIds);
      if (typeof newsAuthors !== 'undefined') newsAuthors[it.id] = it;
      sbRest('authors?on_conflict=id', {
        method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' },
        body: { id: it.id, name: it.name, role: it.role, institution: it.institution || '', photo_url: it.photo || '', bio: it.bio || '', email: it.email || '', history: it.history || [], links: it.links || [] }
      });
    } else if (entry.kind === 'adCampaign' && it) {
      if (!Array.isArray(st.adCampaigns)) st.adCampaigns = [];
      st.adCampaigns = st.adCampaigns.filter(function (x) { return x.id !== it.id; });
      st.adCampaigns.unshift(it);
      sbRest('ad_campaigns?on_conflict=id', {
        method: 'POST',
        body: {
          id: it.id, start_at: it.startAt || null, end_at: it.endAt || null, name: it.name, advertiser: it.advertiser, run_by: it.runBy, targets: it.targets || ['home_top'],
          banner_size: it.bannerSize, media_type: it.mediaType, media_url: it.mediaUrl, title: it.title,
          description: it.text, cta: it.cta, href: it.href, status: it.status || 'active',
          impressions: it.impressions || 0, clicks: it.clicks || 0
        }
      });
    } else if (entry.kind === 'subscriber' && it) {
      if (!Array.isArray(st.subscribers)) st.subscribers = [];
      st.subscribers = st.subscribers.filter(function (x) { return x.id !== it.id && x.email !== it.email; });
      st.subscribers.unshift(it);
      sbRest('newsletter_subscribers?on_conflict=email', {
        method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' },
        body: { id: it.id, email: it.email, source: it.source || 'index.html', topics: it.topics || ['Latest Stories'] }
      });
    } else if (entry.kind === 'customSection' && it) {
      if (!Array.isArray(st.customSections)) st.customSections = [];
      if (!st.customSections.some(function (x) { return x.id === it.id; })) st.customSections.push(it);
      sbSaveSetting('customSections', st.customSections);
    } else if (entry.kind === 'teamMember' && it) {
      if (!Array.isArray(st.team)) st.team = [];
      if (!st.team.some(function (x) { return x.id === it.id || x.email === it.email; })) st.team.push(it);
      sbRest('team_roles?on_conflict=email', {
        method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' },
        body: { id: it.id, name: it.name, email: it.email, role: it.role }
      });
    } else if (entry.kind === 'collab' && it) {
      st.partnershipConfig = st.partnershipConfig || {};
      if (!Array.isArray(st.partnershipConfig.collabs)) st.partnershipConfig.collabs = [];
      st.partnershipConfig.collabs = st.partnershipConfig.collabs.filter(function (x) {
        return !(x.tab === it.tab && x.title === it.title);
      });
      st.partnershipConfig.collabs.unshift(it);
      sbSaveSetting('partnershipConfig', st.partnershipConfig);
    } else if (entry.kind === 'jobCircular' && it) {
      if (!Array.isArray(st.jobCirculars)) st.jobCirculars = [];
      st.jobCirculars = st.jobCirculars.filter(function (x) { return x.id !== it.id; });
      st.jobCirculars.unshift(it);
      sbSaveSetting('jobCirculars', st.jobCirculars);
    } else if (entry.kind === 'ambassadorCircular' && it) {
      if (!Array.isArray(st.ambassadorCirculars)) st.ambassadorCirculars = [];
      st.ambassadorCirculars = st.ambassadorCirculars.filter(function (x) { return x.id !== it.id; });
      st.ambassadorCirculars.unshift(it);
      sbSaveSetting('ambassadorCirculars', st.ambassadorCirculars);
    } else if (entry.kind === 'applicant' && it) {
      if (!Array.isArray(st.adsQueue)) st.adsQueue = [];
      st.adsQueue = st.adsQueue.filter(function (x) { return x.id !== it.id; });
      st.adsQueue.unshift(it);
      sbRest('ad_inquiries?on_conflict=id', {
        method: 'POST',
        body: { id: it.id, name: it.name, company: it.company || '', slot: it.slot || '', message: it.message || '', status: it.status || 'new' }
      });
    } else if ((entry.kind === 'submission' || entry.kind === 'articleSubmission') && it) {
      if (!Array.isArray(st.articlesQueue)) st.articlesQueue = [];
      st.articlesQueue = st.articlesQueue.filter(function (x) { return x.id !== it.id; });
      if (it.status === 'published') it = Object.assign({}, it, { status: 'pending' });
      st.articlesQueue.unshift(it);
      sbRest('article_submissions?on_conflict=id', {
        method: 'POST',
        body: {
          id: it.id, status: it.status || 'pending', author: it.author || '', email: it.email || '',
          whatsapp: it.whatsapp || '', affiliation: it.affiliation || '', topic: it.topic || '',
          city: it.city || '', headline: it.headline || '', dek: it.dek || '', body_text: it.bodyText || '',
          sources: it.sources || '', image_url: it.image || '', attachments: it.attachments || [],
          submitted_at: it.submittedAt || new Date().toISOString()
        }
      });
    } else if ((entry.kind === 'nominationSubmission' || entry.kind === 'nomination') && it) {
      if (!Array.isArray(st.nominationsQueue)) st.nominationsQueue = [];
      st.nominationsQueue = st.nominationsQueue.filter(function (x) { return x.id !== it.id; });
      if (it.status === 'published') it = Object.assign({}, it, { status: 'pending' });
      st.nominationsQueue.unshift(it);
      sbRest('nomination_submissions?on_conflict=id', {
        method: 'POST',
        body: {
          id: it.id, status: it.status || 'pending', name: it.name || '', email: it.email || '',
          whatsapp: it.whatsapp || '', address: it.address || '', category: it.category || '',
          achievement: it.achievement || '', headline: it.headline || '', body_text: it.bodyText || '',
          proof_link: it.proofLink || '', image_url: it.localImage || '', attachments: it.attachments || [],
          submitted_at: it.submittedAt || new Date().toISOString()
        }
      });
    } else {
      throw new Error('This Recycle Bin item type (' + (entry.kind || 'unknown') + ') cannot be restored automatically. It has been kept in the Recycle Bin.');
    }
    nr.save(st);
    sbSaveSetting('recycleBin', st.recycleBin);
  }

  var analyticsRange = 'weekly';
  var rangeBar = document.getElementById('nr-analytics-range-bar');
  if (rangeBar) {
    rangeBar.querySelectorAll('[data-analytics-range]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        analyticsRange = btn.getAttribute('data-analytics-range') || 'weekly';
        rangeBar.querySelectorAll('[data-analytics-range]').forEach(function (b) {
          var active = b === btn;
          b.classList.toggle('nr-btn-primary', active);
          b.classList.toggle('nr-btn-ghost', !active);
        });
        renderInsights(nr.load());
      });
    });
  }

  function renderInsights(state) {
    var rawA = state.analytics || {};
    var allEvents = Array.isArray(rawA.events) ? rawA.events : [];
    var nowMs = Date.now();
    var rangeDaysMap = { daily: 1, weekly: 7, monthly: 30, yearly: 365, all: 99999 };
    var rangeNames = { daily: 'Last 24 Hours (Daily)', weekly: 'Last 7 Days (Weekly)', monthly: 'Last 30 Days (Monthly)', yearly: 'Last 12 Months (Yearly)', all: 'All Recorded Time' };
    var cutoffMs = analyticsRange === 'all' ? 0 : nowMs - (rangeDaysMap[analyticsRange] || 7) * 86400000;
    var rangeLbl = document.getElementById('nr-analytics-range-label');
    if (rangeLbl) rangeLbl.textContent = 'Showing live telemetry for: ' + (rangeNames[analyticsRange] || 'Last 7 Days');

    var a;
    var dailyCount = 0, weeklyCount = 0, monthlyCount = 0, yearlyCount = 0;
    if (allEvents.length) {
      var pageViews = {}, articleReads = {}, storyReads = {}, daily = {}, uniqueSet = {};
      var totalVisits = 0, totalImpressions = 0;
      allEvents.forEach(function (ev) {
        var ts = Date.parse(ev.created_at || '') || 0;
        if (ev.event_type === 'pageview') {
          if (ts >= nowMs - 86400000) dailyCount += 1;
          if (ts >= nowMs - 7 * 86400000) weeklyCount += 1;
          if (ts >= nowMs - 30 * 86400000) monthlyCount += 1;
          if (ts >= nowMs - 365 * 86400000) yearlyCount += 1;
        }
        if (cutoffMs && ts < cutoffMs) return;
        var pg = ev.page || ev.target_id;
        var day = (ev.created_at || '').slice(0, 10);
        if (day && !daily[day]) daily[day] = { visits: 0, impressions: 0, unique: 0 };
        if (ev.event_type === 'pageview' && pg) {
          totalVisits += 1;
          pageViews[pg] = (pageViews[pg] || 0) + 1;
          if (day) daily[day].visits += 1;
          if (ev.item_id) {
            if (pg === 'article.html' || pg === 'article') articleReads[ev.item_id] = (articleReads[ev.item_id] || 0) + 1;
            if (pg === 'story.html' || pg === 'story') storyReads[ev.item_id] = (storyReads[ev.item_id] || 0) + 1;
          }
        } else if (ev.event_type === 'reach' && ev.item_id) {
          uniqueSet[ev.item_id] = true;
          if (day) daily[day].unique += 1;
        } else if (ev.event_type === 'impression') {
          var nImp = Math.max(1, parseInt(ev.item_id, 10) || 1);
          totalImpressions += nImp;
          if (day) daily[day].impressions += nImp;
        }
      });
      var uniqueVal = Object.keys(uniqueSet).length;
      a = {
        totalVisits: totalVisits,
        uniqueVisitors: uniqueVal,
        totalImpressions: totalImpressions,
        hasLiveImpressions: totalImpressions > 0,
        hasLiveReach: uniqueVal > 0,
        pageViews: pageViews,
        articleReads: articleReads,
        storyReads: storyReads,
        daily: daily
      };
    } else {
      a = {
        totalVisits: rawA.totalVisits || 0,
        uniqueVisitors: rawA.uniqueVisitors || 0,
        totalImpressions: rawA.totalImpressions || 0,
        hasLiveImpressions: Boolean(rawA.totalImpressions),
        hasLiveReach: Boolean(rawA.uniqueVisitors),
        pageViews: rawA.pageViews || {},
        articleReads: rawA.articleReads || {},
        storyReads: rawA.storyReads || {},
        daily: rawA.daily || {}
      };
    }

    var pubCount = (typeof stories !== 'undefined' ? stories.length : 0) + (typeof newsArticles !== 'undefined' ? newsArticles.length : 0);
    var pendingCount = state.articlesQueue.filter(function (x) { return x.status === 'pending'; }).length +
      state.nominationsQueue.filter(function (x) { return x.status === 'pending'; }).length;

    /* 5-Column KPI Row matching reference */
    var kpiGrid = document.getElementById('nr-kpi-grid');
    if (kpiGrid) {
      var viewsSub = allEvents.length
        ? ('D:' + dailyCount + ' · W:' + weeklyCount + ' · M:' + monthlyCount + ' · Y:' + yearlyCount)
        : 'Live event log';
      var kpis = [
        { label: 'Page Views (' + analyticsRange.toUpperCase() + ')', value: a.totalVisits || 0, badge: 'Live', pos: true, sub: viewsSub },
        { label: 'Unique Reach', value: a.uniqueVisitors || 0, badge: a.hasLiveReach ? 'Live Tracked' : 'Ready', pos: a.hasLiveReach, sub: a.hasLiveReach ? 'Real unique visitors' : 'Starts on new visits' },
        { label: 'Impressions', value: a.totalImpressions || 0, badge: a.hasLiveImpressions ? 'Live Tracked' : 'Ready', pos: a.hasLiveImpressions, sub: a.hasLiveImpressions ? 'Real card/page views' : 'Starts on new views' },
        { label: 'Published Items', value: pubCount, badge: pendingCount + ' pending', pos: pendingCount === 0, sub: 'Articles + Spotlights' },
        { label: 'Mail Subscribers', value: state.subscribers.length, badge: 'Active List', pos: true, sub: 'Newsletter reach' }
      ];
      kpiGrid.innerHTML = kpis.map(function (k) {
        return '<div class="nr-kpi">' +
          '<span class="nr-kpi-lbl">' + esc(k.label) + '</span>' +
          '<strong class="nr-kpi-num">' + esc(k.value) + '</strong>' +
          '<div class="nr-kpi-foot"><span class="nr-trend ' + (k.pos ? 'up' : 'warn') + '">' + esc(k.badge) + '</span><span>' + esc(k.sub) + '</span></div>' +
          '</div>';
      }).join('');
    }

    /* Smooth SVG Line Chart */
    var lineBox = document.getElementById('nr-line-chart');
    if (lineBox) {
      var days = Object.keys(a.daily || {}).sort().slice(-7);
      if (!days.length) {
        lineBox.innerHTML = '<p class="nr-empty">No daily telemetry yet. Browse pages to see the live trend line.</p>';
      } else {
        if (days.length === 1) {
          var only = days[0];
          days = ['Prev', only];
          a.daily['Prev'] = { visits: 0, impressions: 0 };
        }
        var w = 540, h = 190, padX = 28, padY = 20;
        var maxY = Math.max.apply(null, days.map(function (d) { return Math.max(a.daily[d].impressions || 0, a.daily[d].visits || 0, 5); }));
        var ptsV = [], ptsI = [];
        days.forEach(function (d, idx) {
          var x = padX + (idx * (w - padX * 2)) / (days.length - 1);
          var yV = h - padY - ((a.daily[d].visits || 0) / maxY) * (h - padY * 2);
          var yI = h - padY - ((a.daily[d].impressions || 0) / maxY) * (h - padY * 2);
          ptsV.push(x.toFixed(1) + ',' + yV.toFixed(1));
          ptsI.push(x.toFixed(1) + ',' + yI.toFixed(1));
        });
        var circlesV = ptsV.map(function (pt, idx) {
          var xy = pt.split(',');
          return '<circle cx="' + xy[0] + '" cy="' + xy[1] + '" r="4" fill="#111827" stroke="#fff" stroke-width="2"><title>' + esc(days[idx]) + ': ' + (a.daily[days[idx]].visits || 0) + ' visits</title></circle>';
        }).join('');
        var xLabels = days.map(function (d, idx) {
          var x = padX + (idx * (w - padX * 2)) / (days.length - 1);
          return '<text x="' + x.toFixed(1) + '" y="' + (h - 2) + '" text-anchor="middle" font-size="10" fill="#9CA3AF">' + esc(d === 'Prev' ? 'Start' : d.slice(5)) + '</text>';
        }).join('');
        lineBox.innerHTML =
          '<div class="nr-chart-meta"><span><i class="nr-dot dark"></i> Visits</span><span><i class="nr-dot purple"></i> Impressions</span></div>' +
          '<svg viewBox="0 0 ' + w + ' ' + h + '" class="nr-svg-chart">' +
          '<line x1="' + padX + '" y1="' + (h - padY) + '" x2="' + (w - padX) + '" y2="' + (h - padY) + '" stroke="#ECEEF2" stroke-width="1"/>' +
          '<line x1="' + padX + '" y1="' + (h / 2) + '" x2="' + (w - padX) + '" y2="' + (h / 2) + '" stroke="#F3F4F6" stroke-dasharray="4 4" stroke-width="1"/>' +
          '<polyline fill="none" stroke="#8B5CF6" stroke-width="2" stroke-dasharray="5 4" points="' + ptsI.join(' ') + '"/>' +
          '<polyline fill="none" stroke="#111827" stroke-width="2.5" points="' + ptsV.join(' ') + '"/>' +
          circlesV + xLabels +
          '</svg>';
      }
    }

    /* Top Performing Content (only live published items; excludes deleted/recycled) */
    var deletedArtSet = {};
    (state.deletedArticleIds || []).forEach(function (id) { deletedArtSet[id] = true; });
    var deletedStorySet = {};
    (state.deletedStoryIds || []).forEach(function (id) { deletedStorySet[id] = true; });
    (state.recycleBin || []).forEach(function (entry) {
      if (entry && entry.item && entry.item.id) {
        if (entry.kind === 'article') deletedArtSet[entry.item.id] = true;
        if (entry.kind === 'story') deletedStorySet[entry.item.id] = true;
      }
    });

    var topReads = document.getElementById('nr-top-reads');
    if (topReads) {
      var rows = [];
      Object.keys(a.articleReads || {}).forEach(function (id) {
        if (deletedArtSet[id]) return;
        var f = typeof newsArticles !== 'undefined' ? newsArticles.find(function (x) { return x.id === id; }) : null;
        if (!f) return;
        rows.push({ title: f.headline, tag: 'ART', color: '#6335EB', reads: a.articleReads[id], href: 'article.html?id=' + encodeURIComponent(id) });
      });
      Object.keys(a.storyReads || {}).forEach(function (id) {
        if (deletedStorySet[id]) return;
        var s = typeof stories !== 'undefined' ? stories.find(function (x) { return x.id === id; }) : null;
        if (!s) return;
        rows.push({ title: s.name, tag: 'SPT', color: '#10B981', reads: a.storyReads[id], href: 'story.html?id=' + encodeURIComponent(id) });
      });
      rows.sort(function (x, y) { return y.reads - x.reads; });
      if (!rows.length) {
        topReads.innerHTML = '<p class="nr-empty">Open any article or spotlight to track live read weights.</p>';
      } else {
        var totalR = rows.reduce(function (sum, r) { return sum + r.reads; }, 0) || 1;
        topReads.innerHTML = rows.slice(0, 5).map(function (r) {
          var pct = Math.round((r.reads / totalR) * 100);
          return '<div class="nr-holding-row">' +
            '<div class="nr-holding-left"><span class="nr-icon-circle" style="background:' + r.color + '">' + r.tag + '</span>' +
            '<a href="' + esc(r.href) + '" target="_blank">' + esc(r.title) + '</a></div>' +
            '<div class="nr-holding-right"><span class="nr-weight-bar"><i style="width:' + pct + '%;background:' + r.color + '"></i></span><strong>' + r.reads + '</strong><span class="nr-pct-chip">' + pct + '%</span></div>' +
            '</div>';
        }).join('');
      }
    }

    /* Donut Chart (Content Mix) */
    var donutBox = document.getElementById('nr-donut-chart');
    if (donutBox) {
      var artN = typeof newsArticles !== 'undefined' ? newsArticles.length : 1;
      var spotN = typeof stories !== 'undefined' ? stories.length : 1;
      var subN = state.subscribers.length;
      var adN = state.adsQueue.length;
      var sum = artN + spotN + subN + adN || 1;
      var p1 = Math.round((spotN / sum) * 100);
      var p2 = Math.round((artN / sum) * 100);
      var p3 = Math.max(0, 100 - p1 - p2);
      donutBox.innerHTML =
        '<div class="nr-donut" style="background:conic-gradient(#1F2937 0% ' + p1 + '%, #F59E0B ' + p1 + '% ' + (p1 + p2) + '%, #8B5CF6 ' + (p1 + p2) + '% 100%)"><div class="nr-donut-hole"><strong>' + sum + '</strong><small>Total</small></div></div>' +
        '<div class="nr-donut-legend">' +
        '<div><span><i style="background:#1F2937"></i>Spotlights</span><strong>' + spotN + '</strong></div>' +
        '<div><span><i style="background:#F59E0B"></i>Articles</span><strong>' + artN + '</strong></div>' +
        '<div><span><i style="background:#8B5CF6"></i>Subscribers &amp; Ads</span><strong>' + (subN + adN) + '</strong></div>' +
        '</div>';
    }

    /* Most Read Topics / Categories */
    var topicBreak = document.getElementById('nr-topic-breakdown');
    if (topicBreak) {
      var topicCounts = {};
      Object.keys(a.articleReads || {}).forEach(function (id) {
        if (deletedArtSet[id]) return;
        var f = typeof newsArticles !== 'undefined' ? newsArticles.find(function (x) { return x.id === id; }) : null;
        if (!f) return;
        var t = f.topic || 'General Newsroom';
        topicCounts[t] = (topicCounts[t] || 0) + a.articleReads[id];
      });
      Object.keys(a.storyReads || {}).forEach(function (id) {
        if (deletedStorySet[id]) return;
        var s = typeof stories !== 'undefined' ? stories.find(function (x) { return x.id === id; }) : null;
        if (!s) return;
        var t = s.category || s.topic || 'Achiever Spotlights';
        topicCounts[t] = (topicCounts[t] || 0) + a.storyReads[id];
      });
      var topics = Object.keys(topicCounts).map(function (t) { return { topic: t, reads: topicCounts[t] }; }).sort(function (x, y) { return y.reads - x.reads; });
      topicBreak.innerHTML = topics.length
        ? topics.slice(0, 6).map(function (tp) { return '<div class="nr-clean-row"><span><strong>' + esc(tp.topic) + '</strong></span><strong>' + tp.reads + ' reads</strong></div>'; }).join('')
        : '<p class="nr-empty">No topic read data in this range yet.</p>';
    }

    /* Page Traffic */
    var pageBreak = document.getElementById('nr-page-breakdown');
    if (pageBreak) {
      var pages = Object.keys(a.pageViews || {}).map(function (p) { return { page: p, count: a.pageViews[p] }; }).sort(function (x, y) { return y.count - x.count; });
      pageBreak.innerHTML = pages.length
        ? pages.slice(0, 6).map(function (p) { return '<div class="nr-clean-row"><span><strong>' + esc(friendlyPageName(p.page)) + '</strong></span><strong>' + p.count + ' views</strong></div>'; }).join('')
        : '<p class="nr-empty">No page visits recorded yet.</p>';
    }

    /* Activity Feed */
    var feed = document.getElementById('nr-activity-feed');
    if (feed) {
      var items = [];
      state.articlesQueue.slice(0, 2).forEach(function (x) { items.push({ tag: 'ARTICLE', text: x.headline, time: fmtDate(x.submittedAt) }); });
      state.nominationsQueue.slice(0, 2).forEach(function (x) { items.push({ tag: 'NOMINATION', text: x.name + ' — ' + x.achievement, time: fmtDate(x.submittedAt) }); });
      state.adsQueue.slice(0, 2).forEach(function (x) { items.push({ tag: 'AD ENQUIRY', text: x.company || x.name, time: fmtDate(x.submittedAt) }); });
      feed.innerHTML = items.length
        ? items.slice(0, 4).map(function (it) { return '<div class="nr-feed-item"><span class="nr-feed-tag">' + esc(it.tag) + '</span><p>' + esc(it.text) + '</p><small>' + esc(it.time) + '</small></div>'; }).join('')
        : '<p class="nr-empty">No recent submissions yet.</p>';
    }
  }

  /* Reject/delete of a published submission: delete the published DB row
     and write the tombstone so it disappears publicly and stays gone. */
  function unpublishArticleRow(id) {
    var st = nr.load();
    sbSaveSetting('deletedArticleIds', st.deletedArticleIds || []);
    sbSaveSetting('riseSelectIds', st.riseSelectIds || []);
    sbRest('news_articles?id=eq.' + encodeURIComponent(id), { method: 'DELETE' });
    if (typeof newsArticles !== 'undefined') {
      var idx = newsArticles.findIndex(function (x) { return x.id === id; });
      if (idx !== -1) newsArticles.splice(idx, 1);
    }
  }
  function unpublishStoryRow(id) {
    var st = nr.load();
    sbSaveSetting('deletedStoryIds', st.deletedStoryIds || []);
    sbSaveSetting('riseSelectIds', st.riseSelectIds || []);
    sbRest('spotlights?id=eq.' + encodeURIComponent(id), { method: 'DELETE' });
    if (typeof stories !== 'undefined') {
      var idx = stories.findIndex(function (x) { return x.id === id; });
      if (idx !== -1) stories.splice(idx, 1);
    }
  }
  function rejectArticleSubmission(id) {
    var item = (nr.load().articlesQueue || []).find(function (x) { return x.id === id; });
    var wasPublished = !!(item && item.status === 'published') ||
      (nr.load().publishedArticles || []).some(function (x) { return x.id === id; });
    if (wasPublished) requireNotModerator('unpublish a live article');
    nr.rejectArticle(id); /* store removes published copy + tombstone */
    sbRest('article_submissions?id=eq.' + encodeURIComponent(id), { method: 'PATCH', body: { status: 'rejected' } });
    if (wasPublished) unpublishArticleRow(id);
  }
  function rejectNominationSubmission(id) {
    var item = (nr.load().nominationsQueue || []).find(function (x) { return x.id === id; });
    var wasPublished = !!(item && item.status === 'published') ||
      (nr.load().publishedStories || []).some(function (x) { return x.id === id; });
    if (wasPublished) requireNotModerator('unpublish a live spotlight');
    nr.rejectNomination(id);
    sbRest('nomination_submissions?id=eq.' + encodeURIComponent(id), { method: 'PATCH', body: { status: 'rejected' } });
    if (wasPublished) unpublishStoryRow(id);
  }

  function renderArticlesTab(state) {
    if (typeof renderCategoriesManager === 'function') renderCategoriesManager();
    /* Author select dropdown */
    var sel = document.getElementById('nr-art-author-select');
    if (sel && typeof newsAuthors !== 'undefined') {
      nr.hydrateAuthors(newsAuthors);
      var prevAuthorSel = sel.value;
      var opts = Object.keys(newsAuthors).map(function (id) {
        return '<option value="' + esc(id) + '">' + esc(newsAuthors[id].name) + '</option>';
      }).join('');
      sel.innerHTML = opts + '<option value="">The Rise Editorial Desk</option>';
      if (Array.from(sel.options).some(function (o) { return o.value === prevAuthorSel; })) sel.value = prevAuthorSel;
    }

    /* Queue */
    var qBox = document.getElementById('nr-articles-list');
    if (qBox) {
      if (!state.articlesQueue.length) {
        qBox.innerHTML = '<p class="nr-empty">No pending article submissions.</p>';
      } else {
        qBox.innerHTML = state.articlesQueue.map(function (item) {
          var revBtn = '<button type="button" class="nr-btn nr-btn-ghost nr-sm" data-review-art="' + esc(item.id) + '">👁 Review &amp; Edit</button>';
          var delBtn = '<button type="button" class="nr-btn nr-btn-danger nr-sm" data-del-art-q="' + esc(item.id) + '">Delete</button>';
          var actions = item.status === 'pending'
            ? revBtn +
              '<button type="button" class="nr-btn nr-btn-primary nr-sm" data-accept-art="' + esc(item.id) + '">Accept &amp; Publish</button>' +
              '<button type="button" class="nr-btn nr-btn-ghost nr-sm" data-reject-art="' + esc(item.id) + '">Reject</button>' +
              delBtn
            : item.status === 'published'
              ? revBtn +
                '<button type="button" class="nr-btn nr-btn-primary nr-sm" data-accept-art="' + esc(item.id) + '">Re-publish Edits</button>' +
                '<button type="button" class="nr-btn nr-btn-ghost nr-sm" data-reject-published="1" data-reject-art="' + esc(item.id) + '">Reject &amp; Unpublish</button>' +
                '<span class="nr-pill-soft">PUBLISHED</span>' +
                delBtn
              : revBtn +
                '<button type="button" class="nr-btn nr-btn-primary nr-sm" data-accept-art="' + esc(item.id) + '">Accept &amp; Publish</button>' +
                '<span class="nr-pill-soft">' + esc(item.status.toUpperCase()) + '</span>' +
                delBtn;
          return '<div class="nr-q-card"><div><strong>' + esc(item.headline) + '</strong><p class="nr-sub-caption">By ' + esc(item.author) + (item.affiliation ? ' (' + esc(item.affiliation) + ')' : '') + ' · ' + esc(item.topic) + (item.city ? ' · ' + esc(item.city) : '') + (item.submittedAt ? ' · ' + esc(fmtDate(item.submittedAt)) : '') + '</p></div><div class="nr-row-actions">' + actions + '</div></div>';
        }).join('');
        qBox.querySelectorAll('[data-review-art]').forEach(function (b) {
          b.addEventListener('click', guarded(function () { openSubmissionReview('article', b.getAttribute('data-review-art')); }));
        });
        qBox.querySelectorAll('[data-accept-art]').forEach(function (b) {
          b.addEventListener('click', guarded(function () {
            requireNotModerator('publish articles');
            publishAcceptedArticle(b.getAttribute('data-accept-art'));
            renderAll();
          }));
        });
        qBox.querySelectorAll('[data-reject-art]').forEach(function (b) {
          b.addEventListener('click', guarded(function () {
            rejectArticleSubmission(b.getAttribute('data-reject-art'));
            renderAll();
          }));
        });
        qBox.querySelectorAll('[data-del-art-q]').forEach(function (b) {
          b.addEventListener('click', guarded(function () {
            var id = b.getAttribute('data-del-art-q');
            var item = nr.load().articlesQueue.find(function (x) { return x.id === id; });
            confirmDelete(item ? item.headline : 'this submitted article', function () {
              requireNotModerator('delete submissions');
              var wasPublished = !!(item && item.status === 'published') ||
                (nr.load().publishedArticles || []).some(function (x) { return x.id === id; });
              if (item) moveToRecycleBin('submission', item.headline || 'Submitted Article', 'By ' + (item.author || 'Guest'), Object.assign({}, item));
              nr.deleteArticleSubmission(id); /* also unpublishes */
              sbRest('article_submissions?id=eq.' + encodeURIComponent(id), { method: 'DELETE' });
              if (wasPublished) unpublishArticleRow(id);
              renderAll();
            });
          }));
        });
      }
    }

    /* Published Articles Manage, Rise Select & Delete */
    var pubBox = document.getElementById('nr-published-articles-list');
    if (pubBox && typeof newsArticles !== 'undefined') {
      var list = newsArticles.filter(function (a) { return a && a.badgeClass !== 'editorial'; });
      var selList = state.riseSelectIds || [];
      pubBox.innerHTML = list.length ? list.map(function (art) {
        var inSelect = selList.some(function (x) { return x.type === 'article' && x.id === art.id; });
        var selBtn = '<button type="button" class="nr-btn ' + (inSelect ? 'nr-btn-primary' : 'nr-btn-ghost') + ' nr-sm" data-sel-art="' + esc(art.id) + '">' + (inSelect ? '★ In Rise Select' : '+ Rise Select') + '</button>';
        var editBtn = currentUser && currentUser.role !== 'Moderator'
          ? '<button type="button" class="nr-btn nr-btn-ghost nr-sm" data-edit-pub-art="' + esc(art.id) + '">Edit</button>'
          : '';
        var delBtn = currentUser && currentUser.role !== 'Moderator'
          ? '<button type="button" class="nr-btn nr-btn-danger nr-sm" data-del-pub-art="' + esc(art.id) + '">Delete</button>'
          : '';
        return '<div class="nr-clean-row"><div><a href="article.html?id=' + encodeURIComponent(art.id) + '" target="_blank"><strong>' + esc(art.headline) + '</strong></a><br><small>' + esc(art.author) + ' · ' + esc(art.topic) + ' · ' + esc(art.date) + '</small></div><div class="nr-row-actions">' + selBtn + editBtn + delBtn + '</div></div>';
      }).join('') : '<p class="nr-empty">No published articles.</p>';

      pubBox.querySelectorAll('[data-edit-pub-art]').forEach(function (b) {
        b.addEventListener('click', guarded(function () {
          var id = b.getAttribute('data-edit-pub-art');
          var art = newsArticles.find(function (x) { return x.id === id; });
          if (!art) return;
          var editIdEl = document.getElementById('nr-art-edit-id');
          if (editIdEl) editIdEl.value = art.id;
          document.getElementById('nr-art-headline').value = art.headline || '';
          document.getElementById('nr-art-dek').value = art.dek || '';
          document.getElementById('nr-art-topic').value = art.topic || 'Policy & Society';
          var authSel = document.getElementById('nr-art-author-select');
          var authCustom = document.getElementById('nr-art-author-custom');
          if (authSel && art.authorId && Array.from(authSel.options).some(function (o) { return o.value === art.authorId; })) {
            authSel.value = art.authorId;
            if (authCustom) authCustom.value = (art.author && newsAuthors[art.authorId] && art.author !== newsAuthors[art.authorId].name) ? art.author : '';
          } else {
            if (authSel) authSel.value = '';
            /* Guest / deleted-author byline is preserved, not converted. */
            if (authCustom) authCustom.value = (art.author && art.author !== 'The Rise Editorial Desk') ? art.author : '';
          }
          var dateEl = document.getElementById('nr-art-date');
          if (dateEl) dateEl.value = art.date || '';
          var rtEl = document.getElementById('nr-art-readtime');
          if (rtEl) rtEl.value = art.readTime || '';
          var capEl = document.getElementById('nr-art-caption');
          if (capEl) capEl.value = art.imageCaption || '';
          var srcEl = document.getElementById('nr-art-sources');
          if (srcEl) srcEl.value = sourcesToText(art.sources);
          document.getElementById('nr-art-image').value = art.image || '';
          setArticleBlocksFromBody(art.body || []);
          var subBtn = document.getElementById('nr-art-submit-btn');
          var canBtn = document.getElementById('nr-art-cancel-edit');
          if (subBtn) afterCommit(function () { subBtn.textContent = 'Save Article Changes →'; });
          if (canBtn) canBtn.hidden = false;
          var form = document.getElementById('nr-direct-article-form');
          if (form) form.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }));
      });

      pubBox.querySelectorAll('[data-sel-art]').forEach(function (b) {
        b.addEventListener('click', guarded(function () {
          nr.toggleRiseSelect('article', b.getAttribute('data-sel-art'));
          sbSaveSetting('riseSelectIds', nr.load().riseSelectIds || []);
          renderAll();
        }));
      });

      pubBox.querySelectorAll('[data-del-pub-art]').forEach(function (b) {
        b.addEventListener('click', guarded(function () {
          var id = b.getAttribute('data-del-pub-art');
          var art = newsArticles.find(function (x) { return x.id === id; });
          confirmDelete(art ? art.headline : 'this article', function () {
            if (art) moveToRecycleBin('article', art.headline, (art.author || '') + ' · ' + (art.topic || ''), Object.assign({}, art));
            nr.deletePublishedArticle(id);
            sbSaveSetting('deletedArticleIds', nr.load().deletedArticleIds || []);
            sbSaveSetting('riseSelectIds', nr.load().riseSelectIds || []);
            sbRest('news_articles?id=eq.' + encodeURIComponent(id), { method: 'DELETE' });
            var idx = newsArticles.findIndex(function (x) { return x.id === id; });
            if (idx !== -1) newsArticles.splice(idx, 1);
            renderAll();
          });
        }));
      });
    }
  }

  function renderEditorialTab(state) {
    var sel = document.getElementById('nr-ed-author-select');
    if (sel && typeof newsAuthors !== 'undefined') {
      nr.hydrateAuthors(newsAuthors);
      var prevEdAuthorSel = sel.value;
      var opts = Object.keys(newsAuthors).map(function (id) {
        return '<option value="' + esc(id) + '">' + esc(newsAuthors[id].name) + '</option>';
      }).join('');
      sel.innerHTML = opts + '<option value="">Custom / Guest Author</option>';
      if (Array.from(sel.options).some(function (o) { return o.value === prevEdAuthorSel; })) sel.value = prevEdAuthorSel;
    }

    var edBox = document.getElementById('nr-published-editorials-list');
    if (!edBox || typeof newsArticles === 'undefined') return;
    var edList = newsArticles.filter(function (a) { return a && a.badgeClass === 'editorial'; });
    var selList = state.riseSelectIds || [];

    edBox.innerHTML = edList.length ? edList.map(function (art, idx) {
      var slotTag = idx === 0 ? 'LEAD CARD' : (idx <= 4 ? ('ROW #' + idx) : 'ARCHIVE');
      var inSelect = selList.some(function (x) { return x.type === 'article' && x.id === art.id; });
      var selBtn = '<button type="button" class="nr-btn ' + (inSelect ? 'nr-btn-primary' : 'nr-btn-ghost') + ' nr-sm" data-sel-art="' + esc(art.id) + '">' + (inSelect ? '★ In Rise Select' : '+ Rise Select') + '</button>';
      var editBtn = currentUser && currentUser.role !== 'Moderator'
        ? '<button type="button" class="nr-btn nr-btn-ghost nr-sm" data-edit-pub-ed="' + esc(art.id) + '">Edit</button>'
        : '';
      var delBtn = currentUser && currentUser.role !== 'Moderator'
        ? '<button type="button" class="nr-btn nr-btn-danger nr-sm" data-del-pub-ed="' + esc(art.id) + '">Delete</button>'
        : '';
      return '<div class="nr-clean-row"><div><span class="nr-pill-soft" style="margin-right:6px">' + esc(slotTag) + '</span><a href="article.html?id=' + encodeURIComponent(art.id) + '" target="_blank"><strong>' + esc(art.headline) + '</strong></a><br><small>' + esc(art.topic || 'Analysis & Insights') + ' · ' + esc(art.author) + (art.readTime ? ' · ' + esc(art.readTime) : '') + '</small></div><div class="nr-row-actions">' + selBtn + editBtn + delBtn + '</div></div>';
    }).join('') : '<p class="nr-empty">No editorials published yet. Publish one on the left to populate the homepage Editorial section.</p>';

    edBox.querySelectorAll('[data-edit-pub-ed]').forEach(function (b) {
      b.addEventListener('click', guarded(function () {
        var id = b.getAttribute('data-edit-pub-ed');
        var art = newsArticles.find(function (x) { return x.id === id; });
        if (!art) return;
        var editIdEl = document.getElementById('nr-ed-edit-id');
        if (editIdEl) editIdEl.value = art.id;
        document.getElementById('nr-ed-headline').value = art.headline || '';
        document.getElementById('nr-ed-dek').value = art.dek || '';
        var topicSel = document.getElementById('nr-ed-topic');
        if (topicSel && art.topic) {
          var hasOpt = Array.from(topicSel.options).some(function (o) { return o.value === art.topic; });
          if (!hasOpt) {
            var opt = document.createElement('option');
            opt.value = art.topic;
            opt.textContent = art.topic;
            topicSel.appendChild(opt);
          }
          topicSel.value = art.topic;
        }
        var rtEl = document.getElementById('nr-ed-readtime');
        if (rtEl) rtEl.value = art.readTime || '';
        var authSel = document.getElementById('nr-ed-author-select');
        var authCustom = document.getElementById('nr-ed-author-custom');
        if (authSel && art.authorId && Array.from(authSel.options).some(function (o) { return o.value === art.authorId; })) {
          authSel.value = art.authorId;
          if (authCustom) authCustom.value = (art.author && newsAuthors[art.authorId] && art.author !== newsAuthors[art.authorId].name) ? art.author : '';
        } else if (authSel) {
          authSel.value = '';
          if (authCustom) authCustom.value = art.author || '';
        }
        var dateEl = document.getElementById('nr-ed-date');
        if (dateEl) dateEl.value = art.date || '';
        document.getElementById('nr-ed-image').value = art.image || '';
        var capEl = document.getElementById('nr-ed-caption');
        if (capEl) capEl.value = art.imageCaption || '';
        var srcEl = document.getElementById('nr-ed-sources');
        if (srcEl) srcEl.value = sourcesToText(art.sources);
        var bodyEl = document.getElementById('nr-ed-body');
        if (bodyEl) {
          /* Rich body: keep the stored HTML so formatting survives editing. */
          bodyEl.innerHTML = (art.body || []).map(function (p) {
            var t = String(p || '').trim();
            return /^<[a-z]/i.test(t) ? t : '<p>' + esc(t) + '</p>';
          }).join('');
        }
        var subBtn = document.getElementById('nr-ed-submit-btn');
        var canBtn = document.getElementById('nr-ed-cancel-edit');
        if (subBtn) afterCommit(function () { subBtn.textContent = 'Save Editorial Changes →'; });
        if (canBtn) canBtn.hidden = false;
        var form = document.getElementById('nr-editorial-form');
        if (form) form.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }));
    });

    edBox.querySelectorAll('[data-sel-art]').forEach(function (b) {
      b.addEventListener('click', guarded(function () {
        nr.toggleRiseSelect('article', b.getAttribute('data-sel-art'));
        sbSaveSetting('riseSelectIds', nr.load().riseSelectIds || []);
        renderAll();
      }));
    });

    edBox.querySelectorAll('[data-del-pub-ed]').forEach(function (b) {
      b.addEventListener('click', guarded(function () {
        var id = b.getAttribute('data-del-pub-ed');
        var art = newsArticles.find(function (x) { return x.id === id; });
        confirmDelete(art ? art.headline : 'this editorial', function () {
          if (art) moveToRecycleBin('article', art.headline, (art.author || '') + ' · ' + (art.topic || ''), Object.assign({}, art));
          nr.deletePublishedArticle(id);
          sbSaveSetting('deletedArticleIds', nr.load().deletedArticleIds || []);
          sbSaveSetting('riseSelectIds', nr.load().riseSelectIds || []);
          sbRest('news_articles?id=eq.' + encodeURIComponent(id), { method: 'DELETE' });
          var idx = newsArticles.findIndex(function (x) { return x.id === id; });
          if (idx !== -1) newsArticles.splice(idx, 1);
          renderAll();
        });
      }));
    });
  }

  function renderSpotlightsTab(state) {
    var qBox = document.getElementById('nr-nominations-list');
    if (qBox) {
      if (!state.nominationsQueue.length) {
        qBox.innerHTML = '<p class="nr-empty">No pending nominations.</p>';
      } else {
        qBox.innerHTML = state.nominationsQueue.map(function (item) {
          var revBtn = '<button type="button" class="nr-btn nr-btn-ghost nr-sm" data-review-nom="' + esc(item.id) + '">👁 Review &amp; Edit</button>';
          var delBtn = '<button type="button" class="nr-btn nr-btn-danger nr-sm" data-del-nom-q="' + esc(item.id) + '">Delete</button>';
          var actions = item.status === 'pending'
            ? revBtn +
              '<button type="button" class="nr-btn nr-btn-primary nr-sm" data-accept-nom="' + esc(item.id) + '">Accept &amp; Publish</button>' +
              '<button type="button" class="nr-btn nr-btn-danger nr-sm" data-reject-nom="' + esc(item.id) + '">Reject</button>' + delBtn
            : item.status === 'published'
              ? revBtn +
                '<button type="button" class="nr-btn nr-btn-primary nr-sm" data-accept-nom="' + esc(item.id) + '">Re-publish Edits</button>' +
                '<button type="button" class="nr-btn nr-btn-danger nr-sm" data-reject-published="1" data-reject-nom="' + esc(item.id) + '">Reject &amp; Unpublish</button>' +
                '<span class="nr-pill-soft">PUBLISHED</span>' + delBtn
              : revBtn +
                '<button type="button" class="nr-btn nr-btn-primary nr-sm" data-accept-nom="' + esc(item.id) + '">Accept &amp; Publish</button>' +
                '<span class="nr-pill-soft">' + esc(item.status.toUpperCase()) + '</span>' + delBtn;
          return '<div class="nr-q-card"><div><strong>' + esc(item.name) + '</strong><p class="nr-sub-caption">' + esc(item.achievement) + (item.headline ? '<br><strong>Headline:</strong> ' + esc(item.headline) : '') + (item.category ? ' · ' + esc(item.category) : '') + (item.submittedAt ? ' · ' + esc(fmtDate(item.submittedAt)) : '') + '</p></div><div class="nr-row-actions">' + actions + '</div></div>';
        }).join('');
        qBox.querySelectorAll('[data-review-nom]').forEach(function (b) {
          b.addEventListener('click', guarded(function () { openSubmissionReview('nomination', b.getAttribute('data-review-nom')); }));
        });
        qBox.querySelectorAll('[data-accept-nom]').forEach(function (b) {
          b.addEventListener('click', guarded(function () {
            requireNotModerator('publish spotlights');
            publishAcceptedNomination(b.getAttribute('data-accept-nom'));
            renderAll();
          }));
        });
        qBox.querySelectorAll('[data-reject-nom]').forEach(function (b) {
          b.addEventListener('click', guarded(function () {
            rejectNominationSubmission(b.getAttribute('data-reject-nom'));
            renderAll();
          }));
        });
        qBox.querySelectorAll('[data-del-nom-q]').forEach(function (b) {
          b.addEventListener('click', guarded(function () {
            var id = b.getAttribute('data-del-nom-q');
            var item = nr.load().nominationsQueue.find(function (x) { return x.id === id; });
            confirmDelete(item ? item.name : 'this nomination', function () {
              requireNotModerator('delete nominations');
              var wasPublished = !!(item && item.status === 'published') ||
                (nr.load().publishedStories || []).some(function (x) { return x.id === id; });
              if (item) moveToRecycleBin('nominationSubmission', item.name || 'Nomination', item.achievement || '', Object.assign({}, item));
              nr.deleteNominationSubmission(id); /* also unpublishes */
              sbRest('nomination_submissions?id=eq.' + encodeURIComponent(id), { method: 'DELETE' });
              if (wasPublished) unpublishStoryRow(id);
              renderAll();
            });
          }));
        });
      }
    }

    var pubBox = document.getElementById('nr-published-stories-list');
    if (pubBox && typeof stories !== 'undefined') {
      var selListS = state.riseSelectIds || [];
      pubBox.innerHTML = stories.map(function (s) {
        var inSel = selListS.some(function (x) { return x.type === 'story' && x.id === s.id; });
        var selBtn = '<button type="button" class="nr-btn ' + (inSel ? 'nr-btn-primary' : 'nr-btn-ghost') + ' nr-sm" data-sel-story="' + esc(s.id) + '">' + (inSel ? '★ In Rise Select' : '+ Rise Select') + '</button>';
        var delBtn = currentUser && currentUser.role !== 'Moderator'
          ? '<button type="button" class="nr-btn nr-btn-danger nr-sm" data-del-story="' + esc(s.id) + '">Delete</button>'
          : '';
        var editBtn = currentUser && currentUser.role !== 'Moderator'
          ? '<button type="button" class="nr-btn nr-btn-ghost nr-sm" data-edit-story="' + esc(s.id) + '">Edit</button>'
          : '';
        var featBtn = currentUser && currentUser.role !== 'Moderator'
          ? '<button type="button" class="nr-btn ' + (s.isFeatured ? 'nr-btn-primary' : 'nr-btn-ghost') + ' nr-sm" data-feature-story="' + esc(s.id) + '">' + (s.isFeatured ? '★ Featured — Clear' : 'Set Featured') + '</button>'
          : '';
        return '<div class="nr-clean-row"><div><a href="story.html?id=' + encodeURIComponent(s.id) + '" target="_blank"><strong>' + esc(s.name) + '</strong></a><br><small>' + esc(s.achievement) + '</small></div><div class="nr-row-actions">' + featBtn + selBtn + editBtn + delBtn + '</div></div>';
      }).join('');
      pubBox.querySelectorAll('[data-edit-story]').forEach(function (b) {
        b.addEventListener('click', function () {
          var item = nr.load().publishedStories.find(function (s) { return s.id === b.getAttribute('data-edit-story'); }) || stories.find(function (s) { return s.id === b.getAttribute('data-edit-story'); });
          if (!item) return;
          document.getElementById('nr-spot-edit-id').value = item.id;
          document.getElementById('nr-spot-name').value = item.name || '';
          document.getElementById('nr-spot-achievement').value = item.achievement || '';
          document.getElementById('nr-spot-image').value = item.localImage || '';
          document.getElementById('nr-spot-cutout').value = item.cutoutImage || '';
          document.getElementById('nr-spot-body').value = (item.body || []).join('\n\n');
          document.getElementById('nr-spot-gallery').value = (item.gallery || []).map(function (g) { return typeof g === 'string' ? g : g.src; }).join('\n');
          document.getElementById('nr-spot-location').value = '';
          var setVal = function (id, v) { var el = document.getElementById(id); if (el) el.value = v || ''; };
          setVal('nr-spot-summary', item.summary);
          setVal('nr-spot-headline', item.headline);
          setVal('nr-spot-monogram', item.monogram);
          setVal('nr-spot-featured-date', item.featuredDate);
          setVal('nr-spot-cats', item.cats);
          document.getElementById('nr-spot-featured').checked = !!item.isFeatured;
          ['category', 'color'].forEach(function (key) {
            var select = document.getElementById('nr-spot-' + key);
            var value = item[key] || (key === 'color' ? '#FF4D1A' : 'Research');
            if (!Array.from(select.options).some(function (o) { return o.value === value; })) select.add(new Option(value, value));
            select.value = value;
          });
          document.getElementById('nr-spot-form-title').textContent = 'Edit Spotlight';
          document.getElementById('nr-spot-submit-btn').textContent = 'Update Spotlight →';
          document.getElementById('nr-spot-cancel-edit').hidden = false;
          document.getElementById('nr-spot-pub-msg').textContent = '';
          document.getElementById('nr-spot-name').focus();
        });
      });
      pubBox.querySelectorAll('[data-feature-story]').forEach(function (b) {
        b.addEventListener('click', guarded(function () {
          requireNotModerator('change the featured spotlight');
          var id = b.getAttribute('data-feature-story');
          var st = nr.load();
          var target = (st.publishedStories || []).find(function (x) { return x.id === id; }) ||
            (typeof stories !== 'undefined' ? stories.find(function (x) { return x.id === id; }) : null);
          var clearing = !!(target && target.isFeatured) || st.featuredSpotlightId === id;
          /* Clearing leaves NO featured spotlight (no fallback to first). */
          (st.publishedStories || []).forEach(function (other) {
            var next = !clearing && other.id === id;
            if (!!other.isFeatured !== next && isUuid(other.id)) {
              sbRest('spotlights?id=eq.' + encodeURIComponent(other.id), { method: 'PATCH', body: { is_featured: next } });
            }
            other.isFeatured = next;
          });
          if (typeof stories !== 'undefined') stories.forEach(function (other) { other.isFeatured = !clearing && other.id === id; });
          st.featuredSpotlightId = clearing ? '' : id;
          nr.save(st);
          renderAll();
        }));
      });
      pubBox.querySelectorAll('[data-sel-story]').forEach(function (b) {
        b.addEventListener('click', guarded(function () {
          nr.toggleRiseSelect('story', b.getAttribute('data-sel-story'));
          sbSaveSetting('riseSelectIds', nr.load().riseSelectIds || []);
          renderAll();
        }));
      });
      pubBox.querySelectorAll('[data-del-story]').forEach(function (b) {
        b.addEventListener('click', guarded(function () {
          var id = b.getAttribute('data-del-story');
          var stObj = stories.find(function (x) { return x.id === id; });
          confirmDelete(stObj ? stObj.name : 'this spotlight', function () {
            if (stObj) moveToRecycleBin('story', stObj.name, stObj.achievement || '', Object.assign({}, stObj));
            nr.deletePublishedStory(id);
            sbSaveSetting('deletedStoryIds', nr.load().deletedStoryIds || []);
            sbSaveSetting('riseSelectIds', nr.load().riseSelectIds || []);
            sbRest('spotlights?id=eq.' + encodeURIComponent(id), { method: 'DELETE' });
            var idx = stories.findIndex(function (x) { return x.id === id; });
            if (idx !== -1) stories.splice(idx, 1);
            var featSt = nr.load();
            if (featSt.featuredSpotlightId === id) { featSt.featuredSpotlightId = ''; nr.save(featSt); }
            renderAll();
          });
        }));
      });
    }
  }

  function renderAuthorsTab() {
    if (typeof renderLeadershipVisibility === 'function') renderLeadershipVisibility();
    if (typeof renderHideAdsControl === 'function') renderHideAdsControl();
    var box = document.getElementById('nr-authors-list');
    if (!box || typeof newsAuthors === 'undefined') return;
    nr.hydrateAuthors(newsAuthors);
    var keys = Object.keys(newsAuthors);
    box.innerHTML = keys.length ? keys.map(function (id) {
      var au = newsAuthors[id];
      return '<div class="nr-clean-row"><div><a href="author.html?id=' + encodeURIComponent(id) + '" target="_blank"><strong>' + esc(au.name) + '</strong></a><br><small>' + esc(au.role || '') + (au.institution || au.location ? ' · ' + esc(au.institution || au.location) : '') + '</small></div>' +
        '<div class="nr-row-actions">' +
        '<button type="button" class="nr-btn nr-btn-ghost nr-sm" data-edit-author="' + esc(id) + '">Edit</button>' +
        '<button type="button" class="nr-btn nr-btn-danger nr-sm" data-del-author="' + esc(id) + '">Delete</button>' +
        '</div></div>';
    }).join('') : '<p class="nr-empty">No authors yet.</p>';
    box.querySelectorAll('[data-edit-author]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-edit-author');
        var au = newsAuthors[id];
        if (!au) return;
        var editIdEl = document.getElementById('nr-auth-edit-id');
        if (editIdEl) editIdEl.value = id;
        document.getElementById('nr-auth-name').value = au.name || '';
        document.getElementById('nr-auth-role').value = au.role || '';
        document.getElementById('nr-auth-inst').value = au.institution || au.location || '';
        document.getElementById('nr-auth-email').value = au.email || '';
        document.getElementById('nr-auth-photo').value = au.photo || '';
        var firstLink = Array.isArray(au.links) && au.links[0] ? au.links[0].url : '';
        document.getElementById('nr-auth-web').value = firstLink || '';
        document.getElementById('nr-auth-bio').value = au.bio || '';
        var histEl = document.getElementById('nr-auth-history');
        if (histEl) histEl.value = Array.isArray(au.history) ? au.history.join('\n') : '';
        var titleEl = document.getElementById('nr-auth-form-title');
        if (titleEl) titleEl.textContent = 'Edit Author Profile';
        var subBtn = document.getElementById('nr-auth-submit-btn');
        if (subBtn) subBtn.textContent = 'Update Author Profile →';
        var cancelBtn = document.getElementById('nr-auth-cancel-edit');
        if (cancelBtn) cancelBtn.hidden = false;
        document.getElementById('nr-auth-name').focus();
      });
    });
    box.querySelectorAll('[data-del-author]').forEach(function (b) {
      b.addEventListener('click', guarded(function () {
        var id = b.getAttribute('data-del-author');
        var au = newsAuthors[id];
        confirmDelete(au ? au.name : 'this author', function () {
          var linked = (nr.load().publishedArticles || []).filter(function (a) { return a.authorId === id; });
          if (linked.length > 45) throw new Error('This author is linked to too many articles to clear in one save (50-change limit). Nothing was deleted.');
          if (au) moveToRecycleBin('author', au.name, (au.role || '') + ' · ' + (au.institution || ''), Object.assign({}, au));
          nr.deleteAuthor(id); /* store clears authorId links, keeps byline */
          sbSaveSetting('deletedAuthorIds', nr.load().deletedAuthorIds);
          sbRest('authors?id=eq.' + encodeURIComponent(id), { method: 'DELETE' });
          linked.forEach(function (a) {
            if (isUuid(a.id)) sbRest('news_articles?id=eq.' + encodeURIComponent(a.id), { method: 'PATCH', body: { author_id: '' } });
          });
          if (typeof newsArticles !== 'undefined') newsArticles.forEach(function (a) { if (a.authorId === id) a.authorId = ''; });
          delete newsAuthors[id];
          renderAll();
        });
      }));
    });
  }

  function dhakaInputValue(iso) {
    if (!iso) return '';
    var raw = String(iso);
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) return raw;
    var d = new Date(raw);
    if (isNaN(d.getTime())) return raw.slice(0, 16);
    try {
      var parts = {};
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        .formatToParts(d).forEach(function (part) { parts[part.type] = part.value; });
      return parts.year + '-' + parts.month + '-' + parts.day + 'T' + parts.hour + ':' + parts.minute;
    } catch (e) { return raw.slice(0, 16); }
  }
  function dhakaInputToIso(value) {
    if (!value) return '';
    var raw = String(value).trim();
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) return new Date(raw + ':00+06:00').toISOString();
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(raw)) return new Date(raw + '+06:00').toISOString();
    var d = new Date(raw);
    return isNaN(d.getTime()) ? raw : d.toISOString();
  }

  function renderAdsTab(state) {
    var sumBox = document.getElementById('nr-ads-summary-bar');
    if (sumBox) {
      var allCamps = state.adCampaigns || [];
      var activeCamps = allCamps.filter(function (x) { return x.status === 'active'; }).length;
      var totImps = allCamps.reduce(function (acc, x) { return acc + (x.impressions || 0); }, 0);
      var totClicks = allCamps.reduce(function (acc, x) { return acc + (x.clicks || 0); }, 0);
      var avgCtr = totImps ? ((totClicks / totImps) * 100).toFixed(1) : '0.0';
      var estReach = 'Not measured';
      var popActive = state.popup && state.popup.active ? 'ON' : 'OFF';
      sumBox.innerHTML = [
        { lbl: 'Active Campaigns', val: activeCamps + ' / ' + allCamps.length },
        { lbl: 'Impressions (this browser)', val: totImps },
        { lbl: 'Est. Ad Reach', val: estReach },
        { lbl: 'Clicks & CTR (this browser)', val: totClicks + ' (' + avgCtr + '%)' },
        { lbl: 'Site-Wide Popup', val: popActive }
      ].map(function (k) {
        return '<div class="nr-kpi"><span class="nr-kpi-lbl">' + esc(k.lbl) + '</span><strong class="nr-kpi-num" style="font-size:20px">' + esc(k.val) + '</strong></div>';
      }).join('');
    }

    var campBox = document.getElementById('nr-ad-campaigns-table');
    if (campBox) {
      var camps = state.adCampaigns || [];
      campBox.innerHTML = camps.length ? camps.map(function (c) {
        var imps = c.impressions || 0;
        var clicks = c.clicks || 0;
        var ctr = imps ? ((clicks / imps) * 100).toFixed(1) : '0.0';
        var startMs = c.startAt ? Date.parse(c.startAt) : Date.parse(c.createdAt);
        var daysRunning = Math.max(1, Math.ceil((Date.now() - startMs) / 86400000));
        var targetsText = (c.targets || []).map(function (t) { return TARGET_LABELS[t] || t; }).join(', ');
        return '<div class="nr-clean-row" style="flex-wrap:wrap">' +
          '<div style="min-width:220px;flex:1"><strong>' + esc(c.name) + '</strong> <span class="nr-trend ' + (c.status === 'active' ? 'up' : 'warn') + '">' + esc(c.status.toUpperCase()) + '</span>' +
          '<br><small>Sponsor: <strong>' + esc(c.advertiser) + '</strong> · Run by: ' + esc(c.runBy) + ' · ' + esc(c.bannerSize) + ' (' + esc(c.mediaType) + ')</small>' +
          '<br><small>Targets: ' + esc(targetsText) + ' · Running: <strong>' + daysRunning + ' day(s)</strong></small></div>' +
          '<div class="nr-row-actions">' +
          '<span class="nr-pill-soft">' + imps + ' Imps</span>' +
          '<span class="nr-pill-soft">' + clicks + ' Clicks (' + ctr + '% CTR)</span>' +
          '<button type="button" class="nr-btn nr-btn-ghost nr-sm" data-detail-camp="' + esc(c.id) + '">Details</button>' +
          '<button type="button" class="nr-btn nr-btn-ghost nr-sm" data-edit-camp="' + esc(c.id) + '">Edit</button>' +
          '<button type="button" class="nr-btn nr-btn-ghost nr-sm" data-toggle-camp="' + esc(c.id) + '">' + (c.status === 'active' ? 'Pause' : 'Resume') + '</button>' +
          '<button type="button" class="nr-btn nr-btn-danger nr-sm" data-del-camp="' + esc(c.id) + '">Delete</button>' +
          '</div></div>';
      }).join('') : '<p class="nr-empty">No active ad campaigns yet. Launch your first targeted ad above.</p>';

      campBox.querySelectorAll('[data-detail-camp]').forEach(function (b) {
        b.addEventListener('click', guarded(function () {
          var id = b.getAttribute('data-detail-camp');
          var camp = (nr.load().adCampaigns || []).find(function (x) { return x.id === id; });
          if (!camp) return;
          var dModal = document.getElementById('nr-camp-detail-modal');
          if (!dModal) return;
          var imps = camp.impressions || 0;
          var clicks = camp.clicks || 0;
          var ctr = imps ? ((clicks / imps) * 100).toFixed(1) : '0.0';
          var reach = 'Not measured';
          var startMs = camp.startAt ? Date.parse(camp.startAt) : Date.parse(camp.createdAt);
          var daysRunning = Math.max(1, Math.ceil((Date.now() - startMs) / 86400000));
          var targetsText = (camp.targets || []).map(function (t) { return TARGET_LABELS[t] || t; }).join(', ');
          afterCommit(function () { document.getElementById('nr-cd-status').textContent = String(camp.status || 'active').toUpperCase() + ' CAMPAIGN'; });
          afterCommit(function () { document.getElementById('nr-cd-title').textContent = camp.name || 'Campaign Details'; });
          var mediaHtml = '';
          if (camp.mediaUrl && camp.mediaType === 'video') {
            mediaHtml = '<video class="nr-detail-preview" src="' + esc(camp.mediaUrl) + '" controls muted></video>';
          } else if (camp.mediaUrl && camp.mediaType !== 'text') {
            mediaHtml = '<img class="nr-detail-preview" src="' + esc(camp.mediaUrl) + '" alt="' + esc(camp.name) + '">';
          }
          document.getElementById('nr-cd-body').innerHTML =
            mediaHtml +
            '<div class="nr-detail-grid">' +
              '<div><small>Sponsor / Brand</small><br><strong>' + esc(camp.advertiser) + '</strong></div>' +
              '<div><small>Launched By</small><br><strong>' + esc(camp.runBy || 'Admin') + '</strong></div>' +
              '<div><small>Started / Created</small><br><strong>' + esc(fmtDate(camp.startAt || camp.createdAt)) + '</strong></div>' +
              '<div><small>End Schedule</small><br><strong>' + (camp.endAt ? esc(fmtDate(camp.endAt)) : 'Continuous') + '</strong></div>' +
              '<div><small>Impressions &amp; Reach</small><br><strong>' + imps + ' Imps (~' + reach + ' Reach)</strong></div>' +
              '<div><small>Clicks &amp; CTR</small><br><strong>' + clicks + ' Clicks (' + ctr + '%)</strong></div>' +
              '<div><small>Format &amp; Size</small><br><strong>' + esc(camp.bannerSize) + ' · ' + esc(camp.mediaType) + '</strong></div>' +
              '<div><small>Active Duration</small><br><strong>' + daysRunning + ' day(s)</strong></div>' +
            '</div>' +
            '<div><small>Placements:</small> <strong>' + esc(targetsText) + '</strong></div>' +
            '<div><small>Headline:</small> <strong>' + esc(camp.title) + '</strong>' + (camp.text ? '<br><small>' + esc(camp.text) + '</small>' : '') + '</div>' +
            '<div><small>Destination:</small> <a href="' + esc(RiseSafeUrl(camp.href)) + '" target="_blank" rel="noopener">' + esc(camp.href) + '</a></div>';
          dModal.hidden = false;
          var closeBtn = document.getElementById('nr-cd-close');
          var hideFn = function () { dModal.hidden = true; };
          closeBtn.onclick = hideFn;
          dModal.onclick = function (ev) { if (ev.target === dModal) hideFn(); };
        }));
      });

      campBox.querySelectorAll('[data-edit-camp]').forEach(function (b) {
        b.addEventListener('click', guarded(function () {
          var id = b.getAttribute('data-edit-camp');
          var camp = (nr.load().adCampaigns || []).find(function (x) { return x.id === id; });
          if (!camp) return;
          var editIdEl = document.getElementById('nr-ac-edit-id');
          if (editIdEl) editIdEl.value = camp.id;
          document.getElementById('nr-ac-name').value = camp.name || '';
          document.getElementById('nr-ac-advertiser').value = camp.advertiser || '';
          document.getElementById('nr-ac-size').value = camp.bannerSize || '1280x120';
          document.getElementById('nr-ac-media-type').value = camp.mediaType || 'image';
          document.getElementById('nr-ac-media-url').value = camp.mediaUrl || '';
          document.getElementById('nr-ac-title').value = camp.title || '';
          document.getElementById('nr-ac-text').value = camp.text || '';
          document.getElementById('nr-ac-cta').value = camp.cta || '';
          document.getElementById('nr-ac-href').value = camp.href || '';
          document.getElementById('nr-ac-start').value = dhakaInputValue(camp.startAt);
          document.getElementById('nr-ac-end').value = dhakaInputValue(camp.endAt);
          var tgs = camp.targets || [];
          document.querySelectorAll('input[name="nr-ac-target"]').forEach(function (cb) {
            cb.checked = tgs.indexOf(cb.value) !== -1;
          });
          var subBtn = document.getElementById('nr-ac-submit-btn');
          var canBtn = document.getElementById('nr-ac-cancel-edit');
          if (subBtn) afterCommit(function () { subBtn.textContent = 'Save Ad Campaign Changes →'; });
          if (canBtn) canBtn.hidden = false;
          var form = document.getElementById('nr-ad-campaign-form');
          if (form) form.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }));
      });

      campBox.querySelectorAll('[data-toggle-camp]').forEach(function (b) {
        b.addEventListener('click', guarded(function () {
          var id = b.getAttribute('data-toggle-camp');
          nr.toggleAdCampaign(id);
          var updated = (nr.load().adCampaigns || []).find(function (x) { return x.id === id; });
          if (updated) sbRest('ad_campaigns?id=eq.' + encodeURIComponent(id), { method: 'PATCH', body: { status: updated.status } });
          renderAll();
        }));
      });
      campBox.querySelectorAll('[data-del-camp]').forEach(function (b) {
        b.addEventListener('click', guarded(function () {
          var id = b.getAttribute('data-del-camp');
          var camp = (nr.load().adCampaigns || []).find(function (x) { return x.id === id; });
          confirmDelete(camp ? camp.name : 'this ad campaign', function () {
            if (camp) moveToRecycleBin('adCampaign', camp.name, camp.advertiser || '', Object.assign({}, camp));
            nr.deleteAdCampaign(id);
            sbRest('ad_campaigns?id=eq.' + encodeURIComponent(id), { method: 'DELETE' });
            renderAll();
          });
        }));
      });
    }

    var box = document.getElementById('nr-ads-list');
    if (!box) return;
    var adInquiriesOnly = (state.adsQueue || []).filter(function (x) {
      var sl = String(x.slot || '');
      return sl.indexOf('CAREER:') !== 0 && sl.indexOf('AMBASSADOR:') !== 0 && sl !== 'General Contact Message';
    });
    box.innerHTML = adInquiriesOnly.length ? adInquiriesOnly.map(function (item) {
      return '<div class="nr-q-card" style="flex-wrap:wrap;align-items:flex-start"><div style="flex:1;min-width:260px"><strong>' + esc(item.name) + '</strong>' +
        (item.company ? ' <span class="nr-pill-soft">' + esc(item.company) + '</span>' : '') +
        ' <span class="nr-pill-soft">' + esc(item.slot) + '</span>' +
        (item.submittedAt ? '<p class="nr-sub-caption" style="margin:4px 0"><strong>Sent:</strong> ' + esc(fmtDate(item.submittedAt)) + '</p>' : '') +
        '<p class="nr-sub-caption" style="white-space:pre-wrap">' + esc(item.message) + '</p></div>' +
        '<select data-ad-status="' + esc(item.id) + '">' +
        ['new', 'contacted', 'active'].map(function (st) { return '<option value="' + st + '"' + (item.status === st ? ' selected' : '') + '>' + st.toUpperCase() + '</option>'; }).join('') +
        '</select></div>';
    }).join('') : '<p class="nr-empty">No advertiser enquiries yet.</p>';
    box.querySelectorAll('[data-ad-status]').forEach(function (s) {
      s.addEventListener('change', guarded(function () {
        var id = s.getAttribute('data-ad-status');
        nr.updateAdStatus(id, s.value);
        sbRest('ad_inquiries?id=eq.' + encodeURIComponent(id), { method: 'PATCH', body: { status: s.value } });
        renderPills(nr.load());
      }));
    });
  }

  function renderNewsletterTab(state) {
    var subBox = document.getElementById('nr-subs-list');
    if (subBox) {
      subBox.innerHTML = state.subscribers.length ? state.subscribers.map(function (s) {
        var topicsTxt = Array.isArray(s.topics) && s.topics.length ? s.topics.join(', ') : 'Latest Stories';
        return '<div class="nr-clean-row"><div><strong>' + esc(s.email) + '</strong><br><small>Topics: <strong>' + esc(topicsTxt) + '</strong> · via ' + esc(friendlyPageName(s.source)) + ' · ' + esc(fmtDate(s.subscribedAt)) + '</small></div>' +
          '<button type="button" class="nr-btn nr-btn-danger nr-sm" data-del-sub="' + esc(s.id) + '">Remove</button></div>';
      }).join('') : '<p class="nr-empty">No subscribers yet.</p>';
      subBox.querySelectorAll('[data-del-sub]').forEach(function (b) {
        b.addEventListener('click', guarded(function () {
          var id = b.getAttribute('data-del-sub');
          var sub = (nr.load().subscribers || []).find(function (x) { return x.id === id; });
          confirmDelete(sub ? sub.email : 'this subscriber', function () {
            requireNotModerator('remove subscribers');
            if (sub) moveToRecycleBin('subscriber', sub.email, 'Source: ' + (sub.source || 'index.html'), Object.assign({}, sub));
            nr.deleteSubscriber(id);
            sbRest('newsletter_subscribers?id=eq.' + encodeURIComponent(id), { method: 'DELETE' });
            renderAll();
          });
        }));
      });
    }
    var histBox = document.getElementById('nr-campaigns-history');
    if (histBox) {
      histBox.innerHTML = (state.campaigns || []).slice(0, 5).map(function (c) {
        var statusTxt = c.status && c.status !== 'sent' ? ' · ' + esc(String(c.status).toUpperCase()) : '';
        return '<div class="nr-clean-row"><div><strong>' + esc(c.subject) + '</strong><br><small>Sent to ' + c.recipientCount + ' subscribers · ' + esc(fmtDate(c.sentAt)) + statusTxt + '</small></div></div>';
      }).join('');
    }
  }

  function renderSectionsTab(state) {
    var box = document.getElementById('nr-sections-list');
    if (!box) return;
    box.innerHTML = state.customSections.length ? state.customSections.map(function (sec) {
      return '<div class="nr-clean-row"><div><strong>' + esc(sec.title) + '</strong><br><small>' + esc(sec.eyebrow) + ' · Theme: ' + esc(sec.theme) + '</small></div>' +
        '<button type="button" class="nr-btn nr-btn-danger nr-sm" data-del-sec="' + esc(sec.id) + '">Delete</button></div>';
    }).join('') : '<p class="nr-empty">No custom homepage sections added yet.</p>';
    box.querySelectorAll('[data-del-sec]').forEach(function (b) {
      b.addEventListener('click', guarded(function () {
        var id = b.getAttribute('data-del-sec');
        var sec = (nr.load().customSections || []).find(function (x) { return x.id === id; });
        confirmDelete(sec ? sec.title : 'this section', function () {
          if (sec) moveToRecycleBin('customSection', sec.title, sec.eyebrow || '', Object.assign({}, sec));
          nr.deleteCustomSection(id);
          sbSaveSetting('customSections', nr.load().customSections || []);
          renderAll();
        });
      }));
    });
  }

  function renderTeamTab(state) {
    var box = document.getElementById('nr-team-list');
    if (!box) return;
    box.innerHTML = state.team.map(function (t) {
      return '<div class="nr-clean-row"><div><strong>' + esc(t.name) + '</strong> <span class="nr-pill-soft">' + esc(t.role) + '</span><br><small>' + esc(t.email) + '</small></div>' +
        '<div class="nr-row-actions">' +
        '<button type="button" class="nr-btn nr-btn-ghost nr-sm" data-edit-tm="' + esc(t.id) + '">Edit</button>' +
        '<button type="button" class="nr-btn nr-btn-danger nr-sm" data-del-tm="' + esc(t.id) + '">Remove</button>' +
        '</div></div>';
    }).join('');
    box.querySelectorAll('[data-edit-tm]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-edit-tm');
        var tm = (nr.load().team || []).find(function (x) { return String(x.id) === String(id); });
        if (!tm) return;
        var editIdEl = document.getElementById('nr-tm-edit-id');
        var prevEmailEl = document.getElementById('nr-tm-prev-email');
        if (editIdEl) editIdEl.value = tm.id;
        if (prevEmailEl) prevEmailEl.value = tm.email || '';
        document.getElementById('nr-tm-name').value = tm.name || '';
        document.getElementById('nr-tm-email').value = tm.email || '';
        document.getElementById('nr-tm-role').value = tm.role || 'Editor';
        var passEl = document.getElementById('nr-tm-password');
        if (passEl) passEl.value = '';
        var titleEl = document.getElementById('nr-tm-form-title');
        if (titleEl) titleEl.textContent = 'Edit Team Member';
        var subBtn = document.getElementById('nr-tm-submit-btn');
        if (subBtn) subBtn.textContent = 'Update Team Member →';
        var cancelBtn = document.getElementById('nr-tm-cancel-edit');
        if (cancelBtn) cancelBtn.hidden = false;
        document.getElementById('nr-tm-name').focus();
      });
    });
    box.querySelectorAll('[data-del-tm]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-del-tm');
        var tm = (nr.load().team || []).find(function (x) { return String(x.id) === String(id); });
        confirmDelete(tm ? tm.name : 'this team member', async function () {
          var tok = window.RiseSupabase && window.RiseSupabase.getAccessToken ? await window.RiseSupabase.getAccessToken() : '';
          if (!tok) { var noTok = new Error('Please sign in again.'); noTok.status = 401; throw noTok; }
          if (tm) {
            var binState = nr.load();
            if (!Array.isArray(binState.recycleBin)) binState.recycleBin = [];
            binState.recycleBin.unshift({
              id: 'bin-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
              kind: 'teamMember', label: tm.name, sub: (tm.role || '') + ' · ' + (tm.email || ''),
              item: Object.assign({}, tm), deletedAt: new Date().toISOString(),
              deletedBy: currentUser ? currentUser.name : 'Admin'
            });
            nr.save(binState);
            await sbReady().restFetch('rpc/newsroom_apply_changes', {
              method: 'POST', token: tok,
              body: { operations: [{ table: 'newsroom_settings', method: 'POST', conflict: 'key', data: { key: 'recycleBin', value: binState.recycleBin, updated_at: new Date().toISOString() } }] }
            });
            if (typeof sbReady().contentVersion === 'function') {
              syncRevision = await sbReady().contentVersion().catch(function () { return syncRevision; });
            }
          }
          var resp = await fetch('/api/team-member', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok },
            body: JSON.stringify({ id: id })
          });
          var result = await resp.json().catch(function () { return {}; });
          if (!resp.ok || !result.ok) {
            var delErr = new Error(result.error || 'Could not remove team member.');
            delErr.status = resp.status;
            throw delErr;
          }
          nr.deleteTeamMember(id);
          if (window.RiseAdminLog && tm) {
            window.RiseAdminLog.logAction('Removed team member: ' + tm.name +
              (tm.role ? ' (' + tm.role + ')' : ''), 'team', id, tm.name,
              { email: tm.email || '', role: tm.role || '' });
          }
          renderAll();
        });
      });
    });
  }

  function renderRiseSelectTab(state) {
    var activeBox = document.getElementById('nr-riseselect-active');
    var pickerBox = document.getElementById('nr-riseselect-picker');
    var clearBtn = document.getElementById('nr-rs-clear');
    var msgEl = document.getElementById('nr-rs-msg');
    if (!activeBox || !pickerBox) return;
    var selList = (state.riseSelectIds || []).filter(function (sel) {
      if (!sel || !sel.id) return false;
      if (sel.type === 'article' && typeof newsArticles !== 'undefined') return newsArticles.some(function (x) { return x.id === sel.id; });
      if (sel.type === 'story' && typeof stories !== 'undefined') return stories.some(function (x) { return x.id === sel.id; });
      return false;
    });

    if (clearBtn) {
      clearBtn.disabled = selList.length === 0;
      clearBtn.onclick = guarded(function () {
        if (typeof nr.clearRiseSelect === 'function') nr.clearRiseSelect();
        sbSaveSetting('riseSelectIds', []);
        afterCommit(function () { if (msgEl) msgEl.textContent = 'Cleared The Rise Select on Homepage.'; });
        renderAll();
      });
    }

    activeBox.innerHTML = selList.length ? selList.map(function (sel, i) {
      var title = sel.id;
      if (sel.type === 'article' && typeof newsArticles !== 'undefined') {
        var a = newsArticles.find(function (x) { return x.id === sel.id; });
        if (a) title = a.headline;
      } else if (sel.type === 'story' && typeof stories !== 'undefined') {
        var s = stories.find(function (x) { return x.id === sel.id; });
        if (s) title = s.name + ' — ' + s.achievement;
      }
      var upBtn = i > 0 ? '<button type="button" class="nr-btn nr-btn-ghost nr-sm" title="Move up" data-rs-move="-1:' + esc(sel.type) + ':' + esc(sel.id) + '">↑</button>' : '';
      var downBtn = i < selList.length - 1 ? '<button type="button" class="nr-btn nr-btn-ghost nr-sm" title="Move down" data-rs-move="1:' + esc(sel.type) + ':' + esc(sel.id) + '">↓</button>' : '';
      return '<div class="nr-clean-row"><div><span class="nr-pill-soft">0' + (i + 1) + ' · ' + esc(sel.type.toUpperCase()) + '</span> <strong>' + esc(title) + '</strong></div>' +
        '<div class="nr-row-actions">' + upBtn + downBtn +
        '<button type="button" class="nr-btn nr-btn-danger nr-sm" data-rs-toggle="' + esc(sel.type) + ':' + esc(sel.id) + '">Remove</button></div></div>';
    }).join('') : '<p class="nr-empty">Nothing selected yet. Pick 1–4 spotlights or articles on the right to display in “The Rise Select” on the Homepage.</p>';

    var allItems = [];
    if (typeof newsArticles !== 'undefined') {
      newsArticles.forEach(function (a) { allItems.push({ type: 'article', id: a.id, title: a.headline, sub: 'Article · ' + a.topic }); });
    }
    if (typeof stories !== 'undefined') {
      stories.forEach(function (s) { allItems.push({ type: 'story', id: s.id, title: s.name + ' — ' + s.achievement, sub: 'Spotlight · ' + s.category }); });
    }

    pickerBox.innerHTML = allItems.length ? allItems.map(function (it) {
      var isOn = selList.some(function (x) { return x.type === it.type && x.id === it.id; });
      return '<div class="nr-clean-row"><div><strong>' + esc(it.title) + '</strong><br><small>' + esc(it.sub) + '</small></div>' +
        '<button type="button" class="nr-btn ' + (isOn ? 'nr-btn-primary' : 'nr-btn-ghost') + ' nr-sm" data-rs-toggle="' + esc(it.type) + ':' + esc(it.id) + '">' + (isOn ? '★ Selected' : '+ Select') + '</button></div>';
    }).join('') : '<p class="nr-empty">No published articles or spotlights found yet.</p>';

    [activeBox, pickerBox].forEach(function (container) {
      container.querySelectorAll('[data-rs-toggle]').forEach(function (b) {
        b.addEventListener('click', guarded(function () {
          var parts = b.getAttribute('data-rs-toggle').split(':');
          nr.toggleRiseSelect(parts[0], parts.slice(1).join(':'));
          var nextList = nr.load().riseSelectIds || [];
          sbSaveSetting('riseSelectIds', nextList);
          afterCommit(function () { if (msgEl) msgEl.textContent = 'Synced to Homepage (' + nextList.length + '/4 selected).'; });
          renderAll();
        }));
      });
      container.querySelectorAll('[data-rs-move]').forEach(function (b) {
        b.addEventListener('click', guarded(function () {
          var raw = b.getAttribute('data-rs-move');
          var firstColon = raw.indexOf(':');
          var secondColon = raw.indexOf(':', firstColon + 1);
          var delta = Number(raw.slice(0, firstColon));
          var type = raw.slice(firstColon + 1, secondColon);
          var id = raw.slice(secondColon + 1);
          if (typeof nr.moveRiseSelect === 'function') nr.moveRiseSelect(type, id, delta);
          sbSaveSetting('riseSelectIds', nr.load().riseSelectIds || []);
          afterCommit(function () { if (msgEl) msgEl.textContent = 'Order updated & synced to Homepage.'; });
          renderAll();
        }));
      });
    });
  }

  function renderRecycleBinTab(state) {
    var box = document.getElementById('nr-recycle-list');
    if (!box) return;
    var bin = state.recycleBin || [];
    box.innerHTML = bin.length ? bin.map(function (entry) {
      return '<div class="nr-clean-row"><div><span class="nr-pill-soft">' + esc(String(entry.kind || '').toUpperCase()) + '</span> <strong>' + esc(entry.label) + '</strong>' +
        '<br><small>' + (entry.sub ? esc(entry.sub) + ' · ' : '') + 'Deleted by ' + esc(entry.deletedBy || 'Admin') + ' · ' + esc(fmtDate(entry.deletedAt)) + '</small></div>' +
        '<div class="nr-row-actions">' +
        '<button type="button" class="nr-btn nr-btn-primary nr-sm" data-bin-kind="' + esc(entry.kind || '') + '" data-bin-restore="' + esc(entry.id) + '">↺ Restore</button>' +
        '<button type="button" class="nr-btn nr-btn-danger nr-sm" data-bin-purge="' + esc(entry.id) + '">Delete Forever</button>' +
        '</div></div>';
    }).join('') : '<p class="nr-empty">Recycle Bin is empty. Deleted items will appear here.</p>';

    box.querySelectorAll('[data-bin-restore]').forEach(function (b) {
      b.addEventListener('click', guarded(function () {
        restoreFromRecycleBin(b.getAttribute('data-bin-restore'));
        renderAll();
      }));
    });
    box.querySelectorAll('[data-bin-purge]').forEach(function (b) {
      b.addEventListener('click', guarded(function () {
        var pid = b.getAttribute('data-bin-purge');
        showConfirmModal({
          title: 'Delete Forever?',
          message: 'This will permanently erase the item from your Recycle Bin and cannot be undone.',
          confirmText: 'Delete Forever'
        }, function () {
          var st = nr.load();
          st.recycleBin = (st.recycleBin || []).filter(function (x) { return x.id !== pid; });
          nr.save(st);
          sbSaveSetting('recycleBin', st.recycleBin);
          renderAll();
        });
      }));
    });
  }

  var emptyBinBtn = document.getElementById('nr-empty-bin-btn');
  if (emptyBinBtn) {
    emptyBinBtn.addEventListener('click', guarded(function () {
      var st = nr.load();
      if (!(st.recycleBin || []).length) return;
      showConfirmModal({
        title: 'Empty Recycle Bin?',
        message: 'Permanently delete all ' + st.recycleBin.length + ' items in the Recycle Bin? This cannot be undone.',
        confirmText: 'Empty Bin'
      }, function () {
        st.recycleBin = [];
        nr.save(st);
        sbSaveSetting('recycleBin', []);
        renderAll();
      });
    }));
  }

  function parseApplicantDetails(item) {
    var parsed = {};

  try { parsed = JSON.parse(item.message || '{}'); } catch (e) {}
    if (!parsed || typeof parsed !== 'object') parsed = {};
    return {
      email: parsed['Email Address'] || '',
      whatsapp: parsed['WhatsApp Number'] || '',
      city: parsed['City / Current Location'] || parsed['City / Country'] || parsed['City / District'] || '',
      occupation: parsed['Current Occupation / Status'] || '',
      inst: parsed['University / College / Workplace'] || '',
      department: parsed['Department / Subject'] || '',
      semester: parsed['Current Semester / Year'] || '',
      cgpa: parsed['CGPA'] || '',
      location: parsed['Current Location'] || '',
      experience: parsed['Club / Campus Ambassador Experience'] || parsed['Experience'] || '',
      photo: parsed['Photo'] || '',
      portfolio: parsed['CV / Portfolio Link'] || parsed['Portfolio / CV / LinkedIn'] || parsed['LinkedIn / Facebook Profile'] || '',
      cvFile: parsed['CV / Portfolio File'] || '',
      applyingFor: parsed['Applying For'] || '',
      opening: parsed['Specific Opening'] || '',
      note: parsed['Cover Note / Motivation'] || parsed['Short Pitch'] || parsed['Motivation & Impact Plan'] || item.message || '',
      roleOrTrack: String(item.slot || '').replace(/^(CAREER:|AMBASSADOR:)/, '')
    };
  }

  function openInterviewModal(appItem, info) {
    var modal = document.getElementById('nr-interview-modal');
    if (!modal) return;
    document.getElementById('nr-iv-app-id').value = appItem.id;
    document.getElementById('nr-iv-email').value = info.email || '';
    document.getElementById('nr-iv-name').value = appItem.name || '';
    document.getElementById('nr-iv-role').value = info.roleOrTrack || '';
    afterCommit(function () { document.getElementById('nr-iv-msg').textContent = ''; });
    modal.hidden = false;
  }

  function renderApplicantList(boxId, items, emptyText) {
    var box = document.getElementById(boxId);
    if (!box) return;
    box.innerHTML = items.length ? items.map(function (item) {
      var info = parseApplicantDetails(item);
      var statusLabel = item.status === 'contacted' ? 'INTERVIEW SENT' : (item.status === 'active' ? 'ACCEPTED' : 'NEW');
      var appFields = [
        ['Email', info.email], ['WhatsApp / Phone', info.whatsapp],
        ['City / Current Location', info.city],
        ['Current Occupation / Status', info.occupation],
        ['University / College / Workplace', info.inst],
        ['Department / Subject', info.department],
        ['Semester / Year', info.semester], ['CGPA', info.cgpa],
        ['Experience', info.experience],
        ['CV / Portfolio File', info.cvFile],
        ['Photo', info.photo],
        ['Cover Note / Motivation', info.note],
        ['Applied', item.submittedAt ? fmtDate(item.submittedAt) : '']
      ].filter(function (f) { return f[1] && f[1] !== 'N/A' && f[1] !== '—'; });
      return '<div class="nr-q-card" style="flex-wrap:wrap;align-items:flex-start">' +
        '<div style="flex:1;min-width:260px"><strong>' + esc(item.name) + '</strong> <span class="nr-pill-soft">' + esc(info.roleOrTrack) + '</span> <span class="nr-trend ' + (item.status === 'active' ? 'up' : 'warn') + '">' + esc(statusLabel) + '</span>' +
        appFields.map(function (f) {
          return '<p class="nr-sub-caption" style="margin:4px 0"><strong>' + esc(f[0]) + ':</strong> ' + esc(f[1]) + '</p>';
        }).join('') +
        (info.portfolio && info.portfolio !== 'N/A' ? '<p class="nr-sub-caption"><strong>CV / Portfolio Link:</strong> <a href="' + esc(RiseSafeUrl(info.portfolio)) + '" target="_blank" rel="noopener noreferrer">' + esc(info.portfolio) + ' ↗</a></p>' : '') +
        (item.attachments && item.attachments.length && canManageAmbassadors()
          ? '<p class="nr-sub-caption"><button type="button" class="nr-btn nr-btn-ghost nr-sm" data-job-files="' + esc(item.id) + '">View uploaded photo / CV (' + item.attachments.length + ')</button> <span data-job-file-links="' + esc(item.id) + '"></span></p>'
          : '') +
        '</div>' +
        '<div class="nr-row-actions">' +
        '<button type="button" class="nr-btn nr-btn-primary nr-sm" data-iv-app="' + esc(item.id) + '">📅 Interview &amp; Email</button>' +
        '<select data-app-status="' + esc(item.id) + '">' +
        '<option value="new"' + (item.status === 'new' ? ' selected' : '') + '>NEW</option>' +
        '<option value="contacted"' + (item.status === 'contacted' ? ' selected' : '') + '>INTERVIEW SENT</option>' +
        '<option value="active"' + (item.status === 'active' ? ' selected' : '') + '>ACCEPTED</option>' +
        '</select>' +
        '<button type="button" class="nr-btn nr-btn-danger nr-sm" data-del-app="' + esc(item.id) + '">Delete</button>' +
        '</div></div>';
    }).join('') : '<p class="nr-empty">' + esc(emptyText) + '</p>';

    box.querySelectorAll('[data-iv-app]').forEach(function (b) {
      b.addEventListener('click', guarded(function () {
        var id = b.getAttribute('data-iv-app');
        var item = (nr.load().adsQueue || []).find(function (x) { return x.id === id; });
        if (item) openInterviewModal(item, parseApplicantDetails(item));
      }));
    });
    box.querySelectorAll('[data-job-files]').forEach(function (b) {
      b.addEventListener('click', async function () {
        var id = b.getAttribute('data-job-files');
        var slot = box.querySelector('[data-job-file-links="' + id + '"]');
        b.disabled = true;
        try {
          var tok = await sbReady().getAccessToken();
          var response = await fetch('/api/submission-files', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok },
            body: JSON.stringify({ kind: 'inquiry', id: id })
          });
          var result = await response.json();
          if (!response.ok || !result.ok) throw new Error(result.error || 'Could not load the files.');
          if (slot) {
            slot.replaceChildren();
            (result.files || []).forEach(function (file) {
              if (!/^https:\/\//.test(String(file.url || ''))) return;
              var link = document.createElement('a');
              link.href = file.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
              link.className = 'nr-btn nr-btn-ghost nr-sm';
              link.textContent = (file.purpose === 'cv' ? 'Open CV / Portfolio: ' : 'Open photo: ') + (file.name || 'file');
              slot.append(link);
            });
          }
          b.hidden = true;
        } catch (err) {
          b.disabled = false;
          b.textContent = 'Files could not load — retry';
        }
      });
    });
    box.querySelectorAll('[data-app-status]').forEach(function (s) {
      s.addEventListener('change', guarded(function () {
        var id = s.getAttribute('data-app-status');
        nr.updateAdStatus(id, s.value);
        sbRest('ad_inquiries?id=eq.' + encodeURIComponent(id), { method: 'PATCH', body: { status: s.value } });
        renderAll();
      }));
    });
    box.querySelectorAll('[data-del-app]').forEach(function (b) {
      b.addEventListener('click', guarded(function () {
        var id = b.getAttribute('data-del-app');
        var item = (nr.load().adsQueue || []).find(function (x) { return x.id === id; });
        confirmDelete(item ? item.name : 'this applicant', function () {
          if (item) moveToRecycleBin('applicant', item.name, item.slot || '', Object.assign({}, item));
          var st = nr.load();
          st.adsQueue = (st.adsQueue || []).filter(function (x) { return x.id !== id; });
          nr.save(st);
          sbRest('ad_inquiries?id=eq.' + encodeURIComponent(id), { method: 'DELETE' });
          renderAll();
        });
      }));
    });
  }


  /* ------------------------------------------------------------------ */
  /* Campus Ambassador / Volunteer applications (ambassador2)            */
  /* New applications live in public.ambassador_applications (kind       */
  /* 'ambassador' via /api/submit). Personal data: Admin/Editor only —   */
  /* Moderators get no panel, no fetch and no legacy rows; RLS in        */
  /* migrations/20261216_ambassador_applications.sql is the real gate.   */
  /* Legacy AMBASSADOR: rows in ad_inquiries are shown merged until the  */
  /* migration moves them into the private table. Status flow:          */
  /* new -> shortlisted -> interview -> selected / rejected.             */
  /* ------------------------------------------------------------------ */
  var ambassadorCache = null; /* null = not loaded yet; memory only */
  var ambassadorBusy = false;
  var ambassadorLoadError = '';
  var AMB_STATUSES = [
    ['new', 'NEW'], ['shortlisted', 'SHORTLISTED'], ['interview', 'INTERVIEW'],
    ['rejected', 'REJECTED'], ['selected', 'SELECTED']
  ];
  function canManageAmbassadors() {
    return roleOf() === 'Admin' || roleOf() === 'Editor';
  }
  function clearAmbassadorCache() { ambassadorCache = null; ambassadorLoadError = ''; }
  function ambMsg(text) {
    var el = document.getElementById('nr-amb-applicants-msg');
    if (el) el.textContent = text || '';
  }
  function ambSetupError(err) {
    var m = String((err && err.message) || err || '');
    return (err && err.status === 404) ||
      /ambassador_applications|PGRST205|schema cache|relation .* does not exist|could not find the table/i.test(m);
  }
  function normalizeAmbassadorRow(r) {
    return {
      id: r.id, source: 'new', name: r.name || '', email: r.email || '',
      phone: r.phone || '', city: r.city || '', track: r.track || '',
      occupation: r.occupation || '',
      university: r.university || '', department: r.department || '',
      semester: r.semester || '', cgpa: r.cgpa || '', location: r.location || '',
      experience: r.experience || '', social: r.social_link || '',
      why: r.why_join || '', photoName: r.photo_name || '',
      photoNote: r.photo_note || '', cvLink: r.cv_link || '',
      cvName: r.cv_name || '', cvNote: r.cv_note || '',
      attachments: r.attachments || [],
      status: AMB_STATUSES.some(function (x) { return x[0] === r.status; }) ? r.status : 'new',
      submittedAt: r.submitted_at || ''
    };
  }
  function legacyAmbassadorItems(state) {
    return (state.adsQueue || [])
      .filter(function (x) { return String(x.slot || '').indexOf('AMBASSADOR:') === 0; })
      .map(function (item) {
        var info = parseApplicantDetails(item);
        return {
          id: item.id, source: 'legacy', name: item.name || '',
          email: info.email, phone: info.whatsapp, city: info.city,
          track: info.roleOrTrack, occupation: info.occupation, university: info.inst,
          department: info.department, semester: info.semester,
          cgpa: info.cgpa, location: info.location,
          experience: info.experience, social: info.portfolio,
          why: info.note, photoName: info.photo, photoNote: '',
          cvLink: info.portfolio, cvName: '', cvNote: info.cvFile,
          attachments: [],
          status: item.status === 'active' ? 'selected'
            : item.status === 'contacted' ? 'interview' : 'new',
          submittedAt: item.submittedAt || ''
        };
      });
  }
  async function loadAmbassadorApplications() {
    if (!canManageAmbassadors() || ambassadorBusy) return;
    var sb = sbReady();
    if (!sb || !currentUser) return;
    ambassadorBusy = true;
    try {
      var tok = await sb.getAccessToken();
      if (!tok) throw new Error('Please sign in again to load applications.');
      var rows = await sb.readAll(
        'ambassador_applications?select=*&order=submitted_at.desc,id.asc', tok);
      ambassadorCache = (Array.isArray(rows) ? rows : []).map(normalizeAmbassadorRow);
      ambassadorLoadError = '';
    } catch (err) {
      ambassadorCache = ambassadorCache || [];
      ambassadorLoadError = ambSetupError(err)
        ? 'New ambassador applications are not set up in the database yet. Run migrations/20261216_ambassador_applications.sql manually in Supabase (after a backup), then press Refresh. Older applications below still work, and the public form falls back to Email/WhatsApp until then.'
        : 'Applications could not load: ' + ((err && err.message) || 'unknown error') + ' Press Refresh to try again.';
      if (isAuthError(err)) ambMsg('Your session may have expired. Sign in again, then press Refresh.');
    } finally {
      ambassadorBusy = false;
      renderAmbassadorApplicants(nr.load());
    }
  }
  async function ambassadorAction(method, id, body, successText) {
    if (ambassadorBusy || !canManageAmbassadors()) return;
    var sb = sbReady();
    if (!sb || !currentUser) return;
    ambassadorBusy = true;
    ambMsg('Saving…');
    try {
      var tok = await sb.getAccessToken();
      if (!tok) throw new Error('Please sign in again.');
      var rows = await sb.restFetch('ambassador_applications?id=eq.' + encodeURIComponent(id), {
        method: method, token: tok, body: body === null ? undefined : body,
        headers: { Prefer: 'return=representation' }
      });
      if (!Array.isArray(rows) || rows.length !== 1) {
        throw new Error('Nothing was changed. Your role may not allow this, or the application no longer exists.');
      }
      if (window.RiseAdminLog) {
        var who = (ambassadorCache || []).find(function (x) { return String(x.id) === String(id); });
        window.RiseAdminLog.logAction(
          (method === 'DELETE' ? 'Deleted ambassador application' : 'Updated ambassador application status to ' + (body && body.status || '')) +
            (who && who.name ? ' — ' + who.name : ''),
          'ambassadorApplication', id, who ? who.name : null, {});
      }
      ambassadorBusy = false;
      ambassadorCache = null;
      await loadAmbassadorApplications();
      ambMsg(successText);
    } catch (err) {
      ambMsg('Not saved: ' + ((err && err.message) || 'please try again.'));
      renderAmbassadorApplicants(nr.load());
    } finally { ambassadorBusy = false; }
  }
  function renderAmbassadorApplicants(state) {
    var box = document.getElementById('nr-amb-applicants-list');
    var panel = document.getElementById('nr-amb-applicants-panel');
    if (!box) return;
    if (!canManageAmbassadors()) {
      if (panel) panel.style.display = 'none';
      box.innerHTML = '';
      return;
    }
    if (panel) panel.style.display = '';
    if (ambassadorCache === null && !ambassadorBusy) {
      box.innerHTML = '<p class="nr-empty">Loading applications…</p>';
      loadAmbassadorApplications();
      /* legacy rows still render below on the next pass */
    }
    var items = (ambassadorCache || []).concat(legacyAmbassadorItems(state || nr.load()));
    var note = ambassadorLoadError
      ? '<p class="nr-empty">' + esc(ambassadorLoadError) + '</p>' : '';
    if (!items.length) {
      box.innerHTML = note + '<p class="nr-empty">No ambassador or volunteer applications yet.</p>';
      return;
    }
    box.innerHTML = note + items.map(function (a) {
      var statusLabel = (AMB_STATUSES.find(function (x) { return x[0] === a.status; }) || AMB_STATUSES[0])[1];
      var digits = String(a.phone || '').replace(/[^0-9]/g, '');
      var waHref = digits ? 'https://wa.me/' + digits + '?text=' + encodeURIComponent(
        'Hello ' + (a.name || '') + ', this is The Rise team about your Campus Ambassador / Volunteer application.') : '';
      var fields = [
        ['Email', a.email], ['WhatsApp / Phone', a.phone],
        ['City / District', a.city], ['Current Occupation / Status', a.occupation],
        ['University / College', a.university],
        ['Department / Subject', a.department],
        ['Semester / Year', a.semester], ['CGPA', a.cgpa],
        ['Current Location', a.location],
        ['Club / Ambassador Experience', a.experience],
        ['Why join The Rise', a.why],
        ['CV / Portfolio File', a.cvName ? (a.cvName + (a.cvNote ? ' — ' + a.cvNote : '')) : (a.cvNote || '')],
        ['Photo', a.photoName ? (a.photoName + (a.photoNote ? ' — ' + a.photoNote : '')) : 'N/A'],
        ['Applied', a.submittedAt ? fmtDate(a.submittedAt) : '']
      ].filter(function (f) { return f[1]; });
      return '<div class="nr-q-card" style="flex-wrap:wrap;align-items:flex-start">' +
        '<div style="flex:1;min-width:260px"><strong>' + esc(a.name) + '</strong> ' +
        '<span class="nr-pill-soft">' + esc(a.track || 'Campus Ambassador') + '</span> ' +
        '<span class="nr-trend ' + (a.status === 'selected' ? 'up' : 'warn') + '">' + esc(statusLabel) + '</span>' +
        (a.source === 'legacy' ? ' <span class="nr-pill-soft">OLDER APPLICATION</span>' : '') +
        fields.map(function (f) {
          return '<p class="nr-sub-caption" style="margin:4px 0"><strong>' + esc(f[0]) + ':</strong> ' + esc(f[1]) + '</p>';
        }).join('') +
        (a.social ? '<p class="nr-sub-caption"><strong>Facebook / LinkedIn:</strong> <a href="' + esc(RiseSafeUrl(a.social)) + '" target="_blank" rel="noopener noreferrer">' + esc(a.social) + ' ↗</a></p>' : '') +
        (a.cvLink && a.cvLink !== a.social ? '<p class="nr-sub-caption"><strong>CV / Portfolio Link:</strong> <a href="' + esc(RiseSafeUrl(a.cvLink)) + '" target="_blank" rel="noopener noreferrer">' + esc(a.cvLink) + ' ↗</a></p>' : '') +
        '<div class="nr-row-actions" style="margin-top:8px;flex-wrap:wrap">' +
        (a.email ? '<a class="nr-btn nr-btn-ghost nr-sm" href="mailto:' + esc(a.email) + '?subject=' + encodeURIComponent('The Rise — Campus Ambassador / Volunteer application') + '">✉ Email</a>' : '') +
        (waHref ? '<a class="nr-btn nr-btn-ghost nr-sm" href="' + esc(waHref) + '" target="_blank" rel="noopener noreferrer">WhatsApp</a>' : '') +
        '<button type="button" class="nr-btn nr-btn-primary nr-sm" data-amb-iv="' + esc(a.id) + '" data-amb-source="' + esc(a.source) + '">📅 Interview &amp; Email</button>' +
        (a.attachments && a.attachments.length
          ? '<button type="button" class="nr-btn nr-btn-ghost nr-sm" data-amb-photo="' + esc(a.id) + '">View uploaded photo / CV (' + a.attachments.length + ')</button><span data-amb-photo-links="' + esc(a.id) + '"></span>'
          : '') +
        '</div></div>' +
        '<div class="nr-row-actions">' +
        '<label class="nr-mini-lbl" for="amb-status-' + esc(a.id) + '">Status</label>' +
        '<select id="amb-status-' + esc(a.id) + '" data-amb-app-status="' + esc(a.id) + '" data-amb-source="' + esc(a.source) + '">' +
        AMB_STATUSES.map(function (x) {
          return '<option value="' + x[0] + '"' + (a.status === x[0] ? ' selected' : '') + '>' + x[1] + '</option>';
        }).join('') +
        '</select>' +
        '<button type="button" class="nr-btn nr-btn-danger nr-sm" data-amb-del="' + esc(a.id) + '" data-amb-source="' + esc(a.source) + '">Delete</button>' +
        '</div></div>';
    }).join('');

    box.querySelectorAll('[data-amb-app-status]').forEach(function (sel) {
      sel.addEventListener('change', function () {
        var id = sel.getAttribute('data-amb-app-status');
        var source = sel.getAttribute('data-amb-source');
        if (source === 'legacy') {
          /* Older rows only have new/contacted/active until the migration
             moves them; map honestly and say so. */
          var mapped = sel.value === 'selected' ? 'active'
            : (sel.value === 'interview' || sel.value === 'shortlisted') ? 'contacted' : 'new';
          if (sel.value === 'rejected') {
            ambMsg('Older applications cannot be marked Rejected until the migration runs. Use Delete, or run the migration first.');
            renderAmbassadorApplicants(nr.load());
            return;
          }
          guarded(function () {
            nr.updateAdStatus(id, mapped);
            sbRest('ad_inquiries?id=eq.' + encodeURIComponent(id), { method: 'PATCH', body: { status: mapped } });
            renderAll();
          })();
          return;
        }
        ambassadorAction('PATCH', id, { status: sel.value },
          'Status updated to ' + sel.value.toUpperCase() + '.');
      });
    });
    box.querySelectorAll('[data-amb-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-amb-del');
        var source = b.getAttribute('data-amb-source');
        var a = items.find(function (x) { return String(x.id) === String(id); });
        if (source === 'legacy') {
          guarded(function () {
            var item = (nr.load().adsQueue || []).find(function (x) { return x.id === id; });
            confirmDelete(item ? item.name : 'this applicant', function () {
              if (item) moveToRecycleBin('applicant', item.name, item.slot || '', Object.assign({}, item));
              var st = nr.load();
              st.adsQueue = (st.adsQueue || []).filter(function (x) { return x.id !== id; });
              nr.save(st);
              sbRest('ad_inquiries?id=eq.' + encodeURIComponent(id), { method: 'DELETE' });
              renderAll();
            });
          })();
          return;
        }
        if (!window.confirm('Permanently delete the application from ' + ((a && a.name) || 'this applicant') +
            '?\n\nThis removes their personal details and cannot be undone.')) return;
        ambassadorAction('DELETE', id, null, 'Application deleted.');
      });
    });
    box.querySelectorAll('[data-amb-iv]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-amb-iv');
        var a = items.find(function (x) { return String(x.id) === String(id); });
        if (a) openInterviewModal({ id: a.id, name: a.name },
          { email: a.email, roleOrTrack: a.track || 'Campus Ambassador' });
      });
    });
    box.querySelectorAll('[data-amb-photo]').forEach(function (b) {
      b.addEventListener('click', async function () {
        var id = b.getAttribute('data-amb-photo');
        var slot = box.querySelector('[data-amb-photo-links="' + id + '"]');
        b.disabled = true;
        try {
          var tok = await sbReady().getAccessToken();
          var response = await fetch('/api/submission-files', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok },
            body: JSON.stringify({ kind: 'ambassador', id: id })
          });
          var result = await response.json();
          if (!response.ok || !result.ok) throw new Error(result.error || 'Could not load the photo.');
          if (slot) {
            slot.replaceChildren();
            (result.files || []).forEach(function (file) {
              if (!/^https:\/\//.test(String(file.url || ''))) return;
              var link = document.createElement('a');
              link.href = file.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
              link.className = 'nr-btn nr-btn-ghost nr-sm';
              link.textContent = (file.purpose === 'cv' ? 'Open CV / Portfolio: ' : 'Open photo: ') + (file.name || 'file');
              slot.append(link);
            });
          }
          b.hidden = true;
        } catch (err) {
          ambMsg('Files could not load: ' + ((err && err.message) || 'please try again.'));
          b.disabled = false;
        }
      });
    });
  }
  var ambRefreshBtn = document.getElementById('nr-amb-applicants-refresh');
  if (ambRefreshBtn) ambRefreshBtn.addEventListener('click', function () {
    ambassadorCache = null; ambassadorLoadError = '';
    loadAmbassadorApplications();
  });


  /* Expanded circular fields (job + ambassador/volunteer share one shape;
     stored as JSON in site_settings, old circulars keep working). */
  function circVal(id) { var el = document.getElementById(id); return el ? String(el.value || '').trim() : ''; }
  function circSet(id, v) { var el = document.getElementById(id); if (el) el.value = v == null ? '' : v; }
  function collectCircular(p, existing, editId, kind) {
    var vacancies = parseInt(circVal(p + '-vacancies'), 10);
    var item = Object.assign({}, existing || {}, {
      id: editId || ((kind === 'amb' ? 'amb-' : 'job-') + Date.now()),
      title: circVal(p + '-title'),
      category: circVal(p + '-category') || (kind === 'amb' ? 'Campus Ambassador' : 'Job'),
      department: circVal(p + '-department'),
      location: circVal(p + '-location') || (kind === 'amb' ? 'All Universities' : 'Dhaka / Remote'),
      workMode: circVal(p + '-workmode'),
      type: circVal(p + '-type') || 'Full-Time',
      vacancies: isNaN(vacancies) || vacancies < 1 ? '' : vacancies,
      salary: circVal(p + '-salary'),
      salaryType: circVal(p + '-salarytype'),
      deadline: circVal(p + '-deadline'),
      experience: circVal(p + '-experience'),
      education: circVal(p + '-education'),
      description: circVal(p + '-desc'),
      responsibilities: circVal(p + '-responsibilities'),
      requirements: circVal(p + '-requirements'),
      benefits: circVal(p + '-benefits'),
      applicationProcess: circVal(p + '-process'),
      applyLink: circVal(p + '-applylink'),
      contactEmail: circVal(p + '-contactemail'),
      contactPhone: circVal(p + '-contactphone'),
      status: circVal(p + '-status') || 'Open',
      featured: !!(document.getElementById(p + '-featured') || {}).checked,
      createdAt: (existing && existing.createdAt) || new Date().toISOString()
    });
    if (kind === 'amb') { item.campus = item.location; item.perks = item.benefits.split('\n').map(function (x) { return x.trim(); }).filter(Boolean).join(', '); }
    return item;
  }
  function fillCircular(p, j, kind) {
    circSet(p + '-edit-id', j.id);
    circSet(p + '-title', j.title || '');
    circSet(p + '-category', j.category || (kind === 'amb' ? (/volunteer/i.test(j.title || '') ? 'Volunteer' : 'Campus Ambassador') : 'Job'));
    circSet(p + '-department', j.department || '');
    circSet(p + '-location', j.location || j.campus || '');
    circSet(p + '-workmode', j.workMode || '');
    circSet(p + '-type', j.type || (kind === 'amb' ? 'Volunteer' : 'Full-Time'));
    circSet(p + '-vacancies', j.vacancies || '');
    circSet(p + '-salary', j.salary || j.stipend || '');
    circSet(p + '-salarytype', j.salaryType || '');
    circSet(p + '-deadline', /^(\d{4}-\d{2}-\d{2})/.test(j.deadline || '') ? String(j.deadline).slice(0, 10) : '');
    circSet(p + '-experience', j.experience || '');
    circSet(p + '-education', j.education || '');
    circSet(p + '-desc', j.description || '');
    circSet(p + '-responsibilities', j.responsibilities || '');
    circSet(p + '-requirements', j.requirements || '');
    circSet(p + '-benefits', j.benefits || String(j.perks || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean).join('\n'));
    circSet(p + '-process', j.applicationProcess || '');
    circSet(p + '-applylink', j.applyLink || '');
    circSet(p + '-contactemail', j.contactEmail || '');
    circSet(p + '-contactphone', j.contactPhone || '');
    circSet(p + '-status', j.status || 'Open');
    var feat = document.getElementById(p + '-featured'); if (feat) feat.checked = !!j.featured;
  }
  function circStatusLabel(j) {
    var st = String((j && j.status) || 'Open');
    return st + ((j && j.featured) ? ' · Featured' : '');
  }

  function renderRecruitmentTab(state) {
    var jobsBox = document.getElementById('nr-jobs-list');
    if (jobsBox) {
      var jobs = state.jobCirculars || [];
      jobsBox.innerHTML = jobs.length ? jobs.map(function (j) {
        return '<div class="nr-clean-row"><div><strong>' + esc(j.title) + '</strong> <span class="nr-pill-soft">' + esc(j.type || 'Opening') + '</span><br><small>' + esc(j.location || 'Remote') + (j.vacancies ? ' · Vacancies: ' + esc(j.vacancies) : '') + (j.deadline ? ' · Deadline: ' + esc(j.deadline) : '') + ' · ' + esc(circStatusLabel(j)) + '</small></div>' +
          '<div class="nr-row-actions"><button type="button" class="nr-btn nr-btn-ghost nr-sm" data-edit-job="' + esc(j.id) + '">Edit</button>' +
          '<button type="button" class="nr-btn nr-btn-danger nr-sm" data-del-job="' + esc(j.id) + '">Delete</button></div></div>';
      }).join('') : '<p class="nr-empty">No custom job circulars posted yet.</p>';
      jobsBox.querySelectorAll('[data-edit-job]').forEach(function (b) {
        b.addEventListener('click', guarded(function () {
          var j = (nr.load().jobCirculars || []).find(function (x) { return x.id === b.getAttribute('data-edit-job'); });
          if (!j) return;
          fillCircular('nr-job', j, 'job');
          afterCommit(function () { document.getElementById('nr-job-submit-btn').textContent = 'Save Job Circular →'; });
          document.getElementById('nr-job-cancel-edit').hidden = false;
        }));
      });
      jobsBox.querySelectorAll('[data-del-job]').forEach(function (b) {
        b.addEventListener('click', guarded(function () {
          var id = b.getAttribute('data-del-job');
          var st = nr.load();
          var j = (st.jobCirculars || []).find(function (x) { return x.id === id; });
          confirmDelete(j ? j.title : 'this job circular', function () {
            if (j) moveToRecycleBin('jobCircular', j.title, j.type || '', Object.assign({}, j));
            st = nr.load();
            st.jobCirculars = (st.jobCirculars || []).filter(function (x) { return x.id !== id; });
            nr.save(st);
            sbSaveSetting('jobCirculars', st.jobCirculars);
            renderAll();
          });
        }));
      });
    }

    var ambBox = document.getElementById('nr-amb-circulars-list');
    if (ambBox) {
      var tracks = state.ambassadorCirculars || [];
      ambBox.innerHTML = tracks.length ? tracks.map(function (t) {
        return '<div class="nr-clean-row"><div><strong>' + esc(t.title) + '</strong> <span class="nr-pill-soft">' + esc(t.campus || 'All Campuses') + '</span><br><small>' + esc((t.location || t.campus || '') + (t.deadline ? ' · Deadline: ' + t.deadline : '') + ' · ' + circStatusLabel(t)) + '</small></div>' +
          '<div class="nr-row-actions"><button type="button" class="nr-btn nr-btn-ghost nr-sm" data-edit-amb="' + esc(t.id) + '">Edit</button>' +
          '<button type="button" class="nr-btn nr-btn-danger nr-sm" data-del-amb="' + esc(t.id) + '">Delete</button></div></div>';
      }).join('') : '<p class="nr-empty">No custom ambassador/volunteer calls posted yet.</p>';
      ambBox.querySelectorAll('[data-edit-amb]').forEach(function (b) {
        b.addEventListener('click', guarded(function () {
          var t = (nr.load().ambassadorCirculars || []).find(function (x) { return x.id === b.getAttribute('data-edit-amb'); });
          if (!t) return;
          fillCircular('nr-amb', t, 'amb');
          afterCommit(function () { document.getElementById('nr-amb-submit-btn').textContent = 'Save Track Call →'; });
          document.getElementById('nr-amb-cancel-edit').hidden = false;
        }));
      });
      ambBox.querySelectorAll('[data-del-amb]').forEach(function (b) {
        b.addEventListener('click', guarded(function () {
          var id = b.getAttribute('data-del-amb');
          var st = nr.load();
          var t = (st.ambassadorCirculars || []).find(function (x) { return x.id === id; });
          confirmDelete(t ? t.title : 'this track call', function () {
            if (t) moveToRecycleBin('ambassadorCircular', t.title, t.campus || '', Object.assign({}, t));
            st = nr.load();
            st.ambassadorCirculars = (st.ambassadorCirculars || []).filter(function (x) { return x.id !== id; });
            nr.save(st);
            sbSaveSetting('ambassadorCirculars', st.ambassadorCirculars);
            renderAll();
          });
        }));
      });
    }

    var jobApps = (state.adsQueue || []).filter(function (x) { return String(x.slot || '').indexOf('CAREER:') === 0; });
    renderApplicantList('nr-job-applicants-list', jobApps, 'No job applications yet.');
    renderAmbassadorApplicants(state);
  }

  function renderContactsTab(state) {
    var box = document.getElementById('nr-contact-messages-list');
    if (!box) return;
    var msgs = (state.adsQueue || []).filter(function (x) { return x.slot === 'General Contact Message'; });
    box.innerHTML = msgs.length ? msgs.map(function (m) {
      var email = m.company || '';
      var stLabel = m.status === 'contacted' ? 'REPLIED' : (m.status === 'active' ? 'RESOLVED' : 'NEW');
      return '<div class="nr-q-card" style="flex-wrap:wrap">' +
        '<div style="flex:1;min-width:240px"><strong>' + esc(m.name) + '</strong> <span class="nr-pill-soft">' + esc(email) + '</span> <span class="nr-trend ' + (m.status === 'active' ? 'up' : 'warn') + '">' + esc(stLabel) + '</span>' +
        (m.submittedAt ? '<br><small>' + esc(fmtDate(m.submittedAt)) + '</small>' : '') +
        '<p class="nr-sub-caption" style="margin-top:6px">' + esc(m.message) + '</p></div>' +
        '<div class="nr-row-actions">' +
        (email ? '<a class="nr-btn nr-btn-primary nr-sm" href="mailto:' + encodeURIComponent(email) + '?subject=' + encodeURIComponent('Re: Your message to The Rise BD') + '">✉ Reply</a>' : '') +
        '<select data-ct-status="' + esc(m.id) + '">' +
        '<option value="new"' + (m.status === 'new' ? ' selected' : '') + '>NEW</option>' +
        '<option value="contacted"' + (m.status === 'contacted' ? ' selected' : '') + '>REPLIED</option>' +
        '<option value="active"' + (m.status === 'active' ? ' selected' : '') + '>RESOLVED</option>' +
        '</select>' +
        '<button type="button" class="nr-btn nr-btn-danger nr-sm" data-del-ct="' + esc(m.id) + '">Delete</button>' +
        '</div></div>';
    }).join('') : '<p class="nr-empty">No Contact Us messages yet.</p>';

    box.querySelectorAll('[data-ct-status]').forEach(function (s) {
      s.addEventListener('change', guarded(function () {
        var id = s.getAttribute('data-ct-status');
        nr.updateAdStatus(id, s.value);
        sbRest('ad_inquiries?id=eq.' + encodeURIComponent(id), { method: 'PATCH', body: { status: s.value } });
        renderAll();
      }));
    });
    box.querySelectorAll('[data-del-ct]').forEach(function (b) {
      b.addEventListener('click', guarded(function () {
        var id = b.getAttribute('data-del-ct');
        var item = (nr.load().adsQueue || []).find(function (x) { return x.id === id; });
        confirmDelete(item ? ('message from ' + item.name) : 'this message', function () {
          if (item) moveToRecycleBin('applicant', item.name, 'Contact Message · ' + (item.company || ''), Object.assign({}, item));
          var st = nr.load();
          st.adsQueue = (st.adsQueue || []).filter(function (x) { return x.id !== id; });
          nr.save(st);
          sbRest('ad_inquiries?id=eq.' + encodeURIComponent(id), { method: 'DELETE' });
          renderAll();
        });
      }));
    });
  }

  /* ------------------------------------------------------------------ */
  /* Reader comments moderation                                          */
  /*                                                                     */
  /* Deliberately NOT routed through sbRest()/runAction(): sbRest only   */
  /* queues operations for the newsroom_apply_changes RPC, whose table   */
  /* whitelist does not include article_comments. Instead this uses the  */
  /* same authenticated direct-REST pattern the queues use for reads     */
  /* (sb.readAll / sb.restFetch with the session bearer token); Row      */
  /* Level Security on article_comments is the real gate.                */
  /*                                                                     */
  /* Roles (mirrored in migrations/20261216_article_comments.sql):       */
  /*   Admin / Editor - view, hide/show, edit text, delete               */
  /*   Moderator      - view and hide/show only (like the article queue: */
  /*                    moderators review, they do not edit/delete live  */
  /*                    content)                                         */
  /* ------------------------------------------------------------------ */
  var commentsCache = null;      /* null = not loaded yet */
  var commentsBusy = false;
  var commentsEditingId = null;

  function commentsMsg(text) {
    var el = document.getElementById('nr-comments-msg');
    if (el) el.textContent = text || '';
  }
  function commentsSetupError(err) {
    var m = String((err && err.message) || err || '');
    return (err && err.status === 404) ||
      /article_comments|PGRST205|schema cache|relation .* does not exist|could not find the table/i.test(m);
  }
  function renderComments() {
    var box = document.getElementById('nr-comments-list');
    if (!box) return;
    var pill = document.getElementById('nr-pill-comments');
    if (pill && commentsCache) pill.textContent = String(commentsCache.length);
    if (!commentsCache) { box.innerHTML = '<p class="nr-empty">Loading comments…</p>'; return; }
    var q = ((document.getElementById('nr-comments-search') || {}).value || '').trim().toLowerCase();
    var status = (document.getElementById('nr-comments-status') || {}).value || '';
    var canEdit = roleOf() === 'Admin' || roleOf() === 'Editor';
    var rows = commentsCache.filter(function (c) {
      if (status && c.status !== status) return false;
      if (!q) return true;
      return [c.name, c.email, c.comment, c.target_title, c.target_id, c.target_type]
        .join(' ').toLowerCase().indexOf(q) !== -1;
    });
    if (!rows.length) {
      box.innerHTML = '<p class="nr-empty">' + (commentsCache.length
        ? 'No comments match this search / filter.'
        : 'No reader comments yet.') + '</p>';
      return;
    }
    box.innerHTML = rows.map(function (c) {
      var hidden = c.status === 'hidden';
      var target = (c.target_type === 'spotlight' ? 'Spotlight' : 'Article') +
        (c.target_title ? ': ' + c.target_title : '') + ' (' + (c.target_id || '') + ')';
      var body = commentsEditingId === c.id
        ? '<textarea data-comment-edit-text="' + esc(c.id) + '" rows="4" maxlength="2000" ' +
          'style="width:100%;margin:8px 0;" aria-label="Edit comment text">' + esc(c.comment) + '</textarea>' +
          '<div class="nr-row-actions">' +
          '<button type="button" class="nr-btn nr-btn-primary nr-sm" data-comment-save="' + esc(c.id) + '">Save comment</button>' +
          '<button type="button" class="nr-btn nr-btn-ghost nr-sm" data-comment-cancel="1">Cancel</button></div>'
        : '<p style="margin:8px 0;white-space:pre-wrap;">' + esc(c.comment) + '</p>' +
          '<div class="nr-row-actions">' +
          '<button type="button" class="nr-btn ' + (hidden ? 'nr-btn-primary' : 'nr-btn-ghost') + ' nr-sm" data-comment-toggle="' + esc(c.id) + '">' +
            (hidden ? 'Show on site' : 'Hide from site') + '</button>' +
          (canEdit ? '<button type="button" class="nr-btn nr-btn-ghost nr-sm" data-comment-edit="' + esc(c.id) + '">Edit</button>' : '') +
          (canEdit ? '<button type="button" class="nr-btn nr-btn-danger nr-sm" data-comment-delete="' + esc(c.id) + '">Delete</button>' : '') +
          '</div>';
      return '<div class="nr-clean-row" style="align-items:flex-start;"><div style="flex:1;min-width:240px;">' +
        '<strong>' + esc(c.name) + '</strong> <span class="nr-pill-soft">' + (hidden ? 'HIDDEN' : 'VISIBLE') + '</span><br>' +
        '<small>' + esc(c.email) + ' · ' + esc(fmtDate(c.created_at)) + '<br>' + esc(target) + '</small>' +
        body + '</div></div>';
    }).join('');
    box.querySelectorAll('[data-comment-toggle]').forEach(function (b) {
      b.addEventListener('click', function () {
        var c = commentsCache.find(function (x) { return x.id === b.getAttribute('data-comment-toggle'); });
        if (c) commentAction('PATCH', c.id, { status: c.status === 'hidden' ? 'visible' : 'hidden' },
          c.status === 'hidden' ? 'Comment is now visible on the site.' : 'Comment hidden from the site.');
      });
    });
    box.querySelectorAll('[data-comment-edit]').forEach(function (b) {
      b.addEventListener('click', function () { commentsEditingId = b.getAttribute('data-comment-edit'); renderComments(); });
    });
    box.querySelectorAll('[data-comment-cancel]').forEach(function (b) {
      b.addEventListener('click', function () { commentsEditingId = null; renderComments(); });
    });
    box.querySelectorAll('[data-comment-save]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-comment-save');
        var ta = box.querySelector('[data-comment-edit-text="' + id + '"]');
        var text = ta ? ta.value.trim() : '';
        if (text.length < 2 || text.length > 2000) { commentsMsg('Comment must be between 2 and 2000 characters. Nothing was saved.'); return; }
        commentAction('PATCH', id, { comment: text }, 'Comment updated.');
      });
    });
    box.querySelectorAll('[data-comment-delete]').forEach(function (b) {
      b.addEventListener('click', function () {
        var c = commentsCache.find(function (x) { return x.id === b.getAttribute('data-comment-delete'); });
        if (!c) return;
        /* Permanent delete (no Recycle Bin for comments), so say so plainly
           instead of reusing confirmDelete()'s "Move to Recycle Bin?" text. */
        if (!window.confirm('Permanently delete this comment by ' + (c.name || 'a reader') + '?\n\n"' +
            String(c.comment || '').slice(0, 200) + '"\n\nThis cannot be undone. Use Hide instead if you may want it back.')) return;
        commentAction('DELETE', c.id, null, 'Comment permanently deleted.');
      });
    });
  }

  async function loadComments() {
    var box = document.getElementById('nr-comments-list');
    if (!box || commentsBusy) return;
    var sb = sbReady();
    if (!sb || !currentUser) return;
    commentsBusy = true;
    if (!commentsCache) renderComments();
    try {
      var tok = await sb.getAccessToken();
      if (!tok) throw new Error('Please sign in again to load comments.');
      var rows = await sb.readAll(
        'article_comments?select=id,target_type,target_id,target_title,name,email,comment,status,created_at,updated_at&order=created_at.desc,id.asc', tok);
      commentsCache = Array.isArray(rows) ? rows : [];
      commentsMsg('');
      renderComments();
    } catch (err) {
      /* Graceful setup state: the rest of the dashboard keeps working. */
      commentsCache = commentsCache || [];
      box.innerHTML = '<p class="nr-empty">' + (commentsSetupError(err)
        ? 'Comments are not set up in the database yet. Run migrations/20261216_article_comments.sql manually in Supabase (after a backup), then press Refresh here. The rest of the dashboard is unaffected.'
        : 'Comments could not load: ' + esc((err && err.message) || 'unknown error') + ' Press Refresh to try again.') + '</p>';
      if (isAuthError(err)) commentsMsg('Your session may have expired. Sign in again, then press Refresh.');
    } finally { commentsBusy = false; }
  }

  async function commentAction(method, id, body, successText) {
    if (commentsBusy) return;
    var sb = sbReady();
    if (!sb || !currentUser) return;
    commentsBusy = true;
    commentsMsg('Saving…');
    try {
      var tok = await sb.getAccessToken();
      if (!tok) throw new Error('Please sign in again.');
      /* return=representation so a Row-Level-Security block (0 rows) is
         reported honestly instead of looking like a successful save. */
      var rows = await sb.restFetch('article_comments?id=eq.' + encodeURIComponent(id), {
        method: method, token: tok, body: body === null ? undefined : body,
        headers: { Prefer: 'return=representation' }
      });
      if (!Array.isArray(rows) || rows.length !== 1) {
        throw new Error('Nothing was changed. Your role may not allow this, or the comment no longer exists.');
      }
      commentsEditingId = null;
      if (window.RiseAdminLog) {
        var moderated = (commentsCache || []).find(function (x) { return String(x.id) === String(id); });
        var verb = method === 'DELETE' ? 'Deleted comment'
          : (body && body.status === 'hidden') ? 'Hid comment'
          : (body && body.status === 'visible') ? 'Showed comment'
          : 'Edited comment';
        window.RiseAdminLog.logAction(
          verb + (moderated && moderated.name ? ' by ' + moderated.name : '') +
            (moderated && moderated.target_title ? ' on: ' + moderated.target_title : ''),
          'comment', id, moderated ? moderated.target_title : null,
          { commenter: moderated ? moderated.name : '', target_type: moderated ? moderated.target_type : '' });
      }
      if (typeof sb.announceContentChange === 'function') sb.announceContentChange();
      commentsBusy = false;
      await loadComments();
      commentsMsg(successText);
    } catch (err) {
      commentsMsg('Not saved: ' + ((err && err.message) || 'please try again.'));
      if (isAuthError(err)) commentsMsg('Not saved: your session has expired. Please sign in again.');
    } finally { commentsBusy = false; }
  }

  ['nr-comments-search', 'nr-comments-status'].forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.addEventListener('input', renderComments);
    if (el) el.addEventListener('change', renderComments);
  });
  var commentsRefreshBtn = document.getElementById('nr-comments-refresh');
  if (commentsRefreshBtn) commentsRefreshBtn.addEventListener('click', loadComments);


  function renderAll() {
    if (transaction) { transaction.needsRender = true; return; }
    var state = nr.load();
    renderPills(state);
    renderInsights(state);
    renderRiseSelectTab(state);
    renderArticlesTab(state);
    renderEditorialTab(state);
    renderSpotlightsTab(state);
    renderAuthorsTab();
    renderAdsTab(state);
    renderNewsletterTab(state);
    renderSectionsTab(state);
    renderTeamTab(state);
    renderRecruitmentTab(state);
    renderContactsTab(state);
    if (typeof syncMaintenanceForm === 'function') syncMaintenanceForm();
    if (typeof renderCategoriesManager === 'function') renderCategoriesManager();
    if (typeof renderLeadershipVisibility === 'function') renderLeadershipVisibility();
    if (typeof renderHideAdsControl === 'function') renderHideAdsControl();
    if (typeof syncSocialInputs === 'function') syncSocialInputs();
    if (typeof renderSystemHealth === 'function') renderSystemHealth();
    if (typeof syncPopupForm === 'function') syncPopupForm(false);
    if (currentUser && currentUser.role === 'Moderator') document.querySelectorAll('[data-accept-art],[data-accept-nom],[data-sel-art],[data-sel-story],[data-del-art-q],[data-del-nom-q],[data-del-sub],[data-edit-cat],[data-del-cat],[data-feature-story],[data-del-app],[data-del-ct],[data-reject-published]').forEach(function (button) { button.hidden = true; button.disabled = true; });
    refreshPhotoCardAutofill();
    renderRecycleBinTab(state);
    applyRoleGating();
  }

  /* Form Handlers */
  async function uploadFileToMedia(file, onUrl, statusEl) {
    if (!file) return;
    if (statusEl) afterCommit(function () { statusEl.textContent = 'Uploading image…'; });
    try {
      var url = await sbReady().uploadMedia(file);
      if (!url) throw new Error('Image upload failed.');
      onUrl(url);
      if (statusEl) afterCommit(function () { statusEl.textContent = 'Image uploaded.'; });
    } catch (err) { if (statusEl) afterCommit(function () { statusEl.textContent = err.message; }); else showActionError(err); }
  }

  /* Alternating Text + Optional Image Section Builder (standard editorial font) */
  var blocksBox = document.getElementById('nr-art-blocks');
  var addBlockBtn = document.getElementById('nr-add-art-block');
  var rteToolbar = document.getElementById('nr-rte-toolbar');
  var activeBlockEditor = null;
  var savedRteRange = null;

  function captureRteSelection(ed) {
    var sel = window.getSelection && window.getSelection();
    if (!sel || !sel.rangeCount) return;
    var range = sel.getRangeAt(0);
    if (ed && ed.contains(range.commonAncestorContainer)) {
      savedRteRange = range.cloneRange();
    }
  }

  document.addEventListener('selectionchange', function () {
    if (!blocksBox) return;
    var sel = window.getSelection && window.getSelection();
    if (!sel || !sel.rangeCount) return;
    var range = sel.getRangeAt(0);
    var eds = blocksBox.querySelectorAll('.nr-rte-editor');
    for (var i = 0; i < eds.length; i++) {
      if (eds[i].contains(range.commonAncestorContainer)) {
        activeBlockEditor = eds[i];
        savedRteRange = range.cloneRange();
        if (typeof syncRteToolbar === 'function') syncRteToolbar();
        break;
      }
    }
  });

  function applyRteCommand(cmd, value) {
    var ed = activeBlockEditor || (blocksBox && blocksBox.querySelector('.nr-rte-editor'));
    if (!ed) return;
    var sel = window.getSelection && window.getSelection();
    var hasLiveInEd = Boolean(sel && sel.rangeCount && ed.contains(sel.getRangeAt(0).commonAncestorContainer));
    if (!hasLiveInEd) {
      ed.focus();
      if (savedRteRange && ed.contains(savedRteRange.commonAncestorContainer)) {
        sel.removeAllRanges();
        sel.addRange(savedRteRange);
      }
    }
    var ok = false;
    try { document.execCommand('styleWithCSS', false, true); } catch (_) {}
    try {
      ok = document.execCommand(cmd, false, value === undefined ? null : value);
    } catch (_) {}
    if (!ok && cmd === 'formatBlock' && value && !String(value).startsWith('<')) {
      try { document.execCommand(cmd, false, '<' + value + '>'); } catch (_) {}
    }
    ed.focus();
    captureRteSelection(ed);
    if (typeof syncRteToolbar === 'function') syncRteToolbar();
  }

  function rteSelectionNode() {
    var sel = window.getSelection && window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    var range = sel.getRangeAt(0);
    var ed = activeBlockEditor;
    if (!ed || !ed.contains(range.commonAncestorContainer)) return null;
    return { sel: sel, range: range, ed: ed };
  }
  function rteBlockAncestor(node, ed) {
    var el = node && node.nodeType === 1 ? node : (node && node.parentElement);
    while (el && el !== ed && !/^(P|H1|H2|H3|H4|BLOCKQUOTE|LI|DIV)$/.test(el.tagName)) el = el.parentElement;
    return el && el !== ed ? el : null;
  }
  function rteComputedAt(node) {
    var el = node && node.nodeType === 1 ? node : (node && node.parentElement);
    if (!el || !window.getComputedStyle) return null;
    var cs = window.getComputedStyle(el);
    return { size: Math.round(parseFloat(cs.fontSize) || 0), family: cs.fontFamily || '', color: cs.color || '', align: cs.textAlign || '' };
  }
  function rgbToHex(rgb) {
    var m = String(rgb || '').match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (!m) return /^#[0-9a-f]{6}$/i.test(String(rgb)) ? String(rgb) : '';
    return '#' + [m[1], m[2], m[3]].map(function (n) { return ('0' + Number(n).toString(16)).slice(-2); }).join('');
  }
  function syncRteToolbar() {
    if (!rteToolbar) return;
    var ctx = rteSelectionNode();
    var status = document.getElementById('nr-rte-status');
    if (!ctx) { if (status) status.textContent = 'Click in the article to format'; return; }
    ['bold','italic','underline','strikeThrough','insertUnorderedList','insertOrderedList','justifyLeft','justifyCenter','justifyRight','justifyFull'].forEach(function (cmd) {
      var btn = rteToolbar.querySelector('[data-rte-cmd="' + cmd + '"]');
      if (!btn) return;
      var on = false;
      try { on = document.queryCommandState(cmd); } catch (_) {}
      btn.classList.toggle('is-active', Boolean(on));
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    var block = rteBlockAncestor(ctx.range.startContainer, ctx.ed);
    var blockSel = document.getElementById('nr-rte-block');
    var styleName = 'Normal';
    if (block) {
      var tag = block.tagName === 'LI' ? 'P' : block.tagName;
      if (blockSel && ['P','H1','H2','H3','BLOCKQUOTE'].indexOf(tag) !== -1) blockSel.value = tag;
      styleName = { P: 'Normal', H1: 'Heading 1', H2: 'Heading 2', H3: 'Heading 3', H4: 'Heading 4', BLOCKQUOTE: 'Quote', LI: 'List item', DIV: 'Normal' }[block.tagName] || 'Normal';
    }
    var a = rteComputedAt(ctx.range.startContainer);
    var b = rteComputedAt(ctx.range.endContainer);
    var mixed = Boolean(a && b && !ctx.range.collapsed && (a.size !== b.size || a.family !== b.family || a.color !== b.color));
    var sizeSel = document.getElementById('nr-rte-size');
    var sizeCustom = document.getElementById('nr-rte-size-custom');
    if (a && a.size) {
      if (sizeSel) sizeSel.value = mixed ? '' : (Array.from(sizeSel.options).some(function (o) { return o.value === String(a.size); }) ? String(a.size) : '');
      if (sizeCustom && document.activeElement !== sizeCustom) sizeCustom.value = mixed ? '' : a.size;
    }
    var fontSel = document.getElementById('nr-rte-font');
    var familyName = a ? a.family.split(',')[0].replace(/["']/g, '').trim() : '';
    if (fontSel && familyName) {
      var match = Array.from(fontSel.options).find(function (o) { return o.value && o.value.toLowerCase().indexOf(familyName.toLowerCase()) !== -1; });
      fontSel.value = mixed ? '' : (match ? match.value : '');
    }
    var colorIn = document.getElementById('nr-rte-color');
    var hex = a ? rgbToHex(a.color) : '';
    if (colorIn && hex) { colorIn.value = hex; colorIn.parentElement.style.setProperty('--nr-rte-swatch', hex); }
    if (status) {
      status.textContent = styleName + ' · ' + (familyName || 'Default font') + ' · ' +
        (mixed ? 'Mixed sizes' : ((a && a.size) ? a.size + 'px' : '—')) +
        (a && a.align ? ' · Align ' + a.align : '') +
        (ctx.range.collapsed ? ' · Cursor' : ' · Selected');
    }
  }
  function applyRteInlineStyle(prop, value) {
    var ctx = rteSelectionNode();
    var ed = activeBlockEditor || (blocksBox && blocksBox.querySelector('.nr-rte-editor'));
    if (!ed) return;
    if (!ctx) {
      ed.focus();
      var sel0 = window.getSelection();
      if (savedRteRange && ed.contains(savedRteRange.commonAncestorContainer)) { sel0.removeAllRanges(); sel0.addRange(savedRteRange); }
      ctx = rteSelectionNode();
      if (!ctx) return;
    }
    var range = ctx.range;
    var span = document.createElement('span');
    span.style[prop] = value;
    if (range.collapsed) {
      span.textContent = '\u200b';
      range.insertNode(span);
      var r = document.createRange(); r.setStart(span.firstChild, 1); r.collapse(true);
      ctx.sel.removeAllRanges(); ctx.sel.addRange(r);
    } else {
      try { range.surroundContents(span); }
      catch (_) { span.appendChild(range.extractContents()); range.insertNode(span); }
      var r2 = document.createRange(); r2.selectNodeContents(span);
      ctx.sel.removeAllRanges(); ctx.sel.addRange(r2);
    }
    ed.focus(); captureRteSelection(ed); syncRteToolbar();
  }

  function createArticleBlockEl(idx, initial) {
    var data = initial || {};
    var wrap = document.createElement('div');
    wrap.className = 'nr-art-block';
    wrap.innerHTML =
      '<div class="nr-art-block-head"><span>Section ' + (idx + 1) + '</span>' +
      (idx > 0 ? '<button type="button" class="nr-btn nr-btn-danger nr-sm nr-remove-block">Remove</button>' : '') +
      '</div>' +
      '<div class="nr-rte-editor" contenteditable="true" data-placeholder="Write paragraphs for this section..."></div>' +
      '<div class="nr-upload-row">' +
        '<input type="text" class="nr-block-img-url" placeholder="Optional photo after this section (URL or upload →)" value="' + esc(data.imageUrl || '') + '">' +
        '<label class="nr-upload-btn">📷 Photo<input type="file" class="nr-block-img-file" accept="image/*" hidden></label>' +
      '</div>' +
      '<input type="text" class="nr-block-img-cap" placeholder="Optional photo caption" value="' + esc(data.caption || '') + '"' + (data.imageUrl ? '' : ' hidden') + '>' +
      '<img class="nr-art-block-preview" alt="Section preview"' + (data.imageUrl ? ' src="' + esc(data.imageUrl) + '"' : ' hidden') + '>';

    var ed = wrap.querySelector('.nr-rte-editor');
    if (data.html) ed.innerHTML = data.html;
    ed.addEventListener('focus', function () { activeBlockEditor = ed; });
    ['keyup', 'mouseup', 'touchend', 'input', 'blur'].forEach(function (evtName) {
      ed.addEventListener(evtName, function () {
        activeBlockEditor = ed;
        captureRteSelection(ed);
      });
    });

    var urlIn = wrap.querySelector('.nr-block-img-url');
    var fileIn = wrap.querySelector('.nr-block-img-file');
    var capIn = wrap.querySelector('.nr-block-img-cap');
    var prevImg = wrap.querySelector('.nr-art-block-preview');

    function syncPreview(val) {
      var clean = String(val || '').trim();
      if (clean) {
        prevImg.src = clean;
        prevImg.hidden = false;
        capIn.hidden = false;
      } else {
        prevImg.removeAttribute('src');
        prevImg.hidden = true;
        capIn.hidden = true;
      }
    }
    urlIn.addEventListener('input', function () { syncPreview(urlIn.value); });
    fileIn.addEventListener('change', guarded(function () {
      var f = fileIn.files && fileIn.files[0];
      if (!f) return;
      return uploadFileToMedia(f, function (url) {
        urlIn.value = url;
        syncPreview(url);
      }, document.getElementById('nr-art-pub-msg'));
    }));

    var remBtn = wrap.querySelector('.nr-remove-block');
    if (remBtn) {
      remBtn.addEventListener('click', guarded(function () {
        wrap.remove();
        renumberArticleBlocks();
      }));
    }
    return wrap;
  }

  function renumberArticleBlocks() {
    if (!blocksBox) return;
    blocksBox.querySelectorAll('.nr-art-block').forEach(function (blk, i) {
      var sp = blk.querySelector('.nr-art-block-head span');
      if (sp) afterCommit(function () { sp.textContent = 'Section ' + (i + 1); });
    });
  }

  function initDefaultArticleBlocks() {
    if (!blocksBox) return;
    blocksBox.innerHTML = '';
    blocksBox.appendChild(createArticleBlockEl(0, {}));
    blocksBox.appendChild(createArticleBlockEl(1, {}));
    activeBlockEditor = blocksBox.querySelector('.nr-rte-editor');
  }

  function setArticleBlocksFromBody(bodyArr) {
    if (!blocksBox) return;
    var combined = (bodyArr || []).map(function (p) {
      var t = String(p || '').trim();
      return /^<[a-z]/i.test(t) ? t : '<p>' + esc(t) + '</p>';
    }).join('');
    var tmp = document.createElement('div');
    tmp.innerHTML = combined;
    var sections = [];
    var curHtml = '';
    Array.from(tmp.childNodes).forEach(function (node) {
      if (node.nodeType === 1 && node.tagName === 'FIGURE' && node.querySelector('img')) {
        var img = node.querySelector('img');
        var cap = node.querySelector('figcaption');
        sections.push({
          html: curHtml,
          imageUrl: img.getAttribute('src') || '',
          caption: cap ? cap.textContent : ''
        });
        curHtml = '';
      } else {
        curHtml += node.outerHTML || esc(node.textContent || '');
      }
    });
    if (curHtml.trim() || !sections.length) {
      sections.push({ html: curHtml, imageUrl: '', caption: '' });
    }
    blocksBox.innerHTML = '';
    sections.forEach(function (sec, i) {
      blocksBox.appendChild(createArticleBlockEl(i, sec));
    });
    activeBlockEditor = blocksBox.querySelector('.nr-rte-editor');
  }

  function collectArticleBlocksContent() {
    if (!blocksBox) return { bodyHtml: '', bodyText: '' };
    var htmlParts = [];
    var textParts = [];
    blocksBox.querySelectorAll('.nr-art-block').forEach(function (blk) {
      var ed = blk.querySelector('.nr-rte-editor');
      var urlIn = blk.querySelector('.nr-block-img-url');
      var capIn = blk.querySelector('.nr-block-img-cap');
      var h = ed ? ed.innerHTML.trim() : '';
      var t = ed ? (ed.innerText || '').trim() : '';
      var imgUrl = urlIn ? urlIn.value.trim() : '';
      var cap = capIn ? capIn.value.trim() : '';
      if (t) {
        htmlParts.push(h);
        textParts.push(t);
      }
      if (imgUrl) {
        htmlParts.push('<figure class="story-inline-figure"><img src="' + esc(imgUrl) + '" alt="' + esc(cap || 'Article photo') + '" loading="lazy">' + (cap ? '<figcaption>' + esc(cap) + '</figcaption>' : '') + '</figure>');
      }
    });
    return { bodyHtml: htmlParts.join('\n'), bodyText: textParts.join('\n\n') };
  }

  if (blocksBox) initDefaultArticleBlocks();
  if (addBlockBtn) {
    addBlockBtn.addEventListener('click', guarded(function () {
      var count = blocksBox.querySelectorAll('.nr-art-block').length;
      var el = createArticleBlockEl(count, {});
      blocksBox.appendChild(el);
      var ed = el.querySelector('.nr-rte-editor');
      if (ed) { activeBlockEditor = ed; ed.focus(); }
    }));
  }

  if (rteToolbar) {
    rteToolbar.querySelectorAll('[data-rte-cmd]').forEach(function (btn) {
      btn.addEventListener('mousedown', function (e) { e.preventDefault(); });
      btn.addEventListener('click', function () {
        applyRteCommand(btn.getAttribute('data-rte-cmd'), null);
      });
    });
    function rteCaptureOnFocus(el) {
      if (!el) return;
      el.addEventListener('mousedown', function () {
        var ed = activeBlockEditor || (blocksBox && blocksBox.querySelector('.nr-rte-editor'));
        if (ed) captureRteSelection(ed);
      });
    }
    var sizeSel = document.getElementById('nr-rte-size');
    rteCaptureOnFocus(sizeSel);
    if (sizeSel) sizeSel.addEventListener('change', function () {
      if (sizeSel.value) applyRteInlineStyle('fontSize', sizeSel.value + 'px');
    });
    var sizeCustom = document.getElementById('nr-rte-size-custom');
    rteCaptureOnFocus(sizeCustom);
    if (sizeCustom) sizeCustom.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      var n = Math.max(8, Math.min(96, parseInt(sizeCustom.value, 10) || 0));
      if (n) applyRteInlineStyle('fontSize', n + 'px');
    });
    var fontSel = document.getElementById('nr-rte-font');
    rteCaptureOnFocus(fontSel);
    if (fontSel) fontSel.addEventListener('change', function () {
      if (fontSel.value) applyRteCommand('fontName', fontSel.value);
    });
    var blockSel = document.getElementById('nr-rte-block');
    rteCaptureOnFocus(blockSel);
    if (blockSel) blockSel.addEventListener('change', function () {
      applyRteCommand('formatBlock', blockSel.value);
    });
    var colorIn = document.getElementById('nr-rte-color');
    rteCaptureOnFocus(colorIn);
    if (colorIn) colorIn.addEventListener('input', function () {
      colorIn.parentElement.style.setProperty('--nr-rte-swatch', colorIn.value);
      applyRteCommand('foreColor', colorIn.value);
    });
    var hlIn = document.getElementById('nr-rte-highlight');
    rteCaptureOnFocus(hlIn);
    if (hlIn) hlIn.addEventListener('input', function () {
      hlIn.parentElement.style.setProperty('--nr-rte-swatch', hlIn.value);
      if (!document.execCommand || !applyRteCommand('hiliteColor', hlIn.value)) applyRteCommand('backColor', hlIn.value);
    });
    var linkBtn = document.getElementById('nr-rte-link-btn');
    if (linkBtn) {
      linkBtn.addEventListener('mousedown', function (e) {
        e.preventDefault();
        var ed = activeBlockEditor || (blocksBox && blocksBox.querySelector('.nr-rte-editor'));
        if (ed) captureRteSelection(ed);
      });
      linkBtn.addEventListener('click', function () {
        var url = prompt('Enter link URL (https://...)');
        if (url && /^https?:\/\//i.test(url.trim())) applyRteCommand('createLink', url.trim());
      });
    }
    var imgBtn = document.getElementById('nr-rte-image-btn');
    var imgFile = document.getElementById('nr-rte-image-file');
    if (imgBtn && imgFile) {
      imgBtn.addEventListener('mousedown', function (e) {
        e.preventDefault();
        var ed = activeBlockEditor || (blocksBox && blocksBox.querySelector('.nr-rte-editor'));
        if (ed) captureRteSelection(ed);
      });
      imgBtn.addEventListener('click', function () { imgFile.click(); });
      imgFile.addEventListener('change', guarded(function () {
        var f = imgFile.files && imgFile.files[0];
        imgFile.value = '';
        if (!f) return;
        return uploadFileToMedia(f, function (url) {
          applyRteCommand('insertImage', url);
        }, document.getElementById('nr-art-pub-msg'));
      }));
    }
    if (blocksBox) blocksBox.addEventListener('keydown', function (e) {
      if (!(e.ctrlKey || e.metaKey)) return;
      var k = String(e.key || '').toLowerCase();
      var map = { b: 'bold', i: 'italic', u: 'underline', z: e.shiftKey ? 'redo' : 'undo', y: 'redo' };
      if (k === 'k') {
        e.preventDefault();
        var url = prompt('Enter link URL (https://...)');
        if (url && /^https?:\/\//i.test(url.trim())) applyRteCommand('createLink', url.trim());
      } else if (map[k]) {
        e.preventDefault();
        applyRteCommand(map[k], null);
      }
    });
    syncRteToolbar();
    /* Keep the toolbar pinned while any part of the editor is on screen,
       even after its natural sticky range inside the wrap ends. */
    var rteWrap = rteToolbar.parentElement;
    function pinRteToolbar() {
      if (!rteWrap) return;
      var wrapRect = rteWrap.getBoundingClientRect();
      var shouldPin = wrapRect.top < 8 && wrapRect.bottom > 60;
      if (shouldPin) {
        rteToolbar.style.left = wrapRect.left + 'px';
        rteToolbar.style.width = wrapRect.width + 'px';
        if (!rteToolbar.classList.contains('is-fixed')) {
          rteWrap.style.paddingTop = rteToolbar.offsetHeight + 'px';
          rteToolbar.classList.add('is-fixed');
        }
      } else if (rteToolbar.classList.contains('is-fixed')) {
        rteToolbar.classList.remove('is-fixed');
        rteToolbar.style.left = '';
        rteToolbar.style.width = '';
        rteWrap.style.paddingTop = '';
      }
    }
    window.addEventListener('scroll', pinRteToolbar, { passive: true });
    window.addEventListener('resize', pinRteToolbar);
    pinRteToolbar();
  }

  var artCoverInput = document.getElementById('nr-art-image-file');
  if (artCoverInput) {
    artCoverInput.addEventListener('change', guarded(function () {
      var f = artCoverInput.files && artCoverInput.files[0];
      if (!f) return;
      return uploadFileToMedia(f, function (url) {
        document.getElementById('nr-art-image').value = url;
      }, document.getElementById('nr-art-pub-msg'));
    }));
  }

  var spotPhotoInput = document.getElementById('nr-spot-image-file');
  if (spotPhotoInput) {
    spotPhotoInput.addEventListener('change', guarded(function () {
      var f = spotPhotoInput.files && spotPhotoInput.files[0];
      if (!f) return;
      return uploadFileToMedia(f, function (url) {
        document.getElementById('nr-spot-image').value = url;
      }, document.getElementById('nr-spot-pub-msg'));
    }));
  }

  var spotCutoutInput = document.getElementById('nr-spot-cutout-file');
  if (spotCutoutInput) {
    spotCutoutInput.addEventListener('change', guarded(function () {
      var f = spotCutoutInput.files && spotCutoutInput.files[0];
      if (!f) return;
      return uploadFileToMedia(f, function (url) {
        var el = document.getElementById('nr-spot-cutout');
        if (el) el.value = url;
      }, document.getElementById('nr-spot-pub-msg'));
    }));
  }

  var spotGalleryInput = document.getElementById('nr-spot-gallery-file');
  if (spotGalleryInput) {
    spotGalleryInput.addEventListener('change', guarded(function () {
      var f = spotGalleryInput.files && spotGalleryInput.files[0];
      if (!f) return;
      return uploadFileToMedia(f, function (url) {
        var el = document.getElementById('nr-spot-gallery');
        if (!el) return;
        var prev = el.value.trim();
        el.value = prev ? (prev + '\n' + url) : url;
      }, document.getElementById('nr-spot-pub-msg'));
    }));
  }

  var dirArtForm = document.getElementById('nr-direct-article-form');
  var cancelEditBtn = document.getElementById('nr-art-cancel-edit');
  function resetArticleFormMode() {
    if (transaction) { transaction.effects.push(resetArticleFormMode); return; }
    var editIdEl = document.getElementById('nr-art-edit-id');
    if (editIdEl) editIdEl.value = '';
    initDefaultArticleBlocks();
    var subBtn = document.getElementById('nr-art-submit-btn');
    if (subBtn) afterCommit(function () { subBtn.textContent = 'Publish Article Now →'; });
    if (cancelEditBtn) cancelEditBtn.hidden = true;
    if (dirArtForm) afterCommit(function () { dirArtForm.reset(); });
  }
  if (cancelEditBtn) cancelEditBtn.addEventListener('click', resetArticleFormMode);

  if (dirArtForm) {
    dirArtForm.addEventListener('submit', guarded(function (e) {
      e.preventDefault();
      var editIdEl = document.getElementById('nr-art-edit-id');
      var editId = editIdEl ? editIdEl.value.trim() : '';
      var collected = collectArticleBlocksContent();
      var bodyHtml = collected.bodyHtml;
      var bodyText = collected.bodyText;
      if (!bodyText && !/<img/i.test(bodyHtml)) {
        afterCommit(function () { document.getElementById('nr-art-pub-msg').textContent = 'Please write your article content first.'; });
        return;
      }
      var authorId = document.getElementById('nr-art-author-select').value;
      var customAuthor = ((document.getElementById('nr-art-author-custom') || {}).value || '').trim();
      var authorObj = (typeof newsAuthors !== 'undefined' && authorId) ? newsAuthors[authorId] : null;
      var existingArt = (editId && typeof newsArticles !== 'undefined') ? newsArticles.find(function (x) { return x.id === editId; }) : null;
      var dateInput = document.getElementById('nr-art-date');
      var payload = {
        headline: document.getElementById('nr-art-headline').value.trim(),
        dek: document.getElementById('nr-art-dek').value.trim(),
        topic: document.getElementById('nr-art-topic').value,
        /* Guest byline wins and clears the author link; a blank date on
           edit keeps the existing date (never writes empty). */
        authorId: customAuthor ? '' : authorId,
        author: customAuthor || (authorObj ? authorObj.name : ((existingArt && existingArt.author) || 'The Rise Editorial Desk')),
        affiliation: (!customAuthor && authorObj) ? authorObj.institution : ((existingArt && existingArt.affiliation) || 'Dhaka, Bangladesh'),
        date: (dateInput && dateInput.value.trim()) || (existingArt && existingArt.date) || '',
        readTime: ((document.getElementById('nr-art-readtime') || {}).value || '').trim(),
        image: document.getElementById('nr-art-image').value.trim(),
        imageCaption: ((document.getElementById('nr-art-caption') || {}).value || '').trim(),
        bodyHtml: bodyHtml,
        bodyText: bodyText,
        sources: parseSourcesText((document.getElementById('nr-art-sources') || {}).value)
      };
      var art;
      if (editId && typeof nr.updatePublishedArticle === 'function') {
        art = nr.updatePublishedArticle(editId, payload);
        if (typeof newsArticles !== 'undefined') {
          var idx = newsArticles.findIndex(function (x) { return x.id === editId; });
          if (idx !== -1) newsArticles[idx] = art;
        }
        afterCommit(function () { document.getElementById('nr-art-pub-msg').textContent = 'Article updated live!'; });
      } else {
        art = nr.publishArticleDirect(payload);
        if (typeof newsArticles !== 'undefined') newsArticles.unshift(art);
        afterCommit(function () { document.getElementById('nr-art-pub-msg').textContent = 'Published live to articles.html & homepage!'; });
      }
      sbUpsertArticle(art);
      afterCommit(function () { resetArticleFormMode(); });
      renderAll();
    }));
  }

  var edCoverInput = document.getElementById('nr-ed-image-file');
  if (edCoverInput) {
    edCoverInput.addEventListener('change', guarded(function () {
      var f = edCoverInput.files && edCoverInput.files[0];
      if (!f) return;
      return uploadFileToMedia(f, function (url) {
        document.getElementById('nr-ed-image').value = url;
      }, document.getElementById('nr-ed-pub-msg'));
    }));
  }

  var dirEdForm = document.getElementById('nr-editorial-form');
  var cancelEdEditBtn = document.getElementById('nr-ed-cancel-edit');
  function resetEditorialFormMode() {
    if (transaction) { transaction.effects.push(resetEditorialFormMode); return; }
    var editIdEl = document.getElementById('nr-ed-edit-id');
    if (editIdEl) editIdEl.value = '';
    var subBtn = document.getElementById('nr-ed-submit-btn');
    if (subBtn) afterCommit(function () { subBtn.textContent = 'Publish Editorial Now →'; });
    if (cancelEdEditBtn) cancelEdEditBtn.hidden = true;
    var edBodyEl = document.getElementById('nr-ed-body');
    if (edBodyEl) afterCommit(function () { edBodyEl.innerHTML = ''; });
    if (dirEdForm) afterCommit(function () { dirEdForm.reset(); });
  }
  if (cancelEdEditBtn) cancelEdEditBtn.addEventListener('click', resetEditorialFormMode);

  if (dirEdForm) {
    dirEdForm.addEventListener('submit', guarded(function (e) {
      e.preventDefault();
      var editIdEl = document.getElementById('nr-ed-edit-id');
      var editId = editIdEl ? editIdEl.value.trim() : '';
      var edBodyEl = document.getElementById('nr-ed-body');
      /* Rich bodyHtml is preserved end-to-end (contenteditable editor). */
      var bodyHtml = edBodyEl ? edBodyEl.innerHTML.trim() : '';
      var bodyText = edBodyEl ? (edBodyEl.textContent || '').trim() : '';
      if (!bodyText) {
        afterCommit(function () { document.getElementById('nr-ed-pub-msg').textContent = 'Please write the editorial content first.'; });
        return;
      }
      var authorId = (document.getElementById('nr-ed-author-select') || {}).value || '';
      var customAuthor = (document.getElementById('nr-ed-author-custom') || {}).value.trim();
      var authorObj = (typeof newsAuthors !== 'undefined' && authorId) ? newsAuthors[authorId] : null;
      var existingEd = (editId && typeof newsArticles !== 'undefined') ? newsArticles.find(function (x) { return x.id === editId; }) : null;
      var resolvedAuthor = customAuthor || (authorObj ? authorObj.name : 'The Rise Editorial Desk');
      var dateInput = document.getElementById('nr-ed-date');
      var rtInput = document.getElementById('nr-ed-readtime');
      var payload = {
        headline: document.getElementById('nr-ed-headline').value.trim(),
        dek: document.getElementById('nr-ed-dek').value.trim(),
        topic: document.getElementById('nr-ed-topic').value || 'Analysis & Insights',
        badgeClass: 'editorial',
        authorId: customAuthor ? '' : authorId,
        author: resolvedAuthor,
        affiliation: (!customAuthor && authorObj) ? authorObj.institution : 'Opinion & Analysis · The Rise BD',
        date: (dateInput && dateInput.value.trim()) || (existingEd && existingEd.date) || '',
        readTime: rtInput ? rtInput.value.trim() : '',
        image: document.getElementById('nr-ed-image').value.trim(),
        imageCaption: ((document.getElementById('nr-ed-caption') || {}).value || '').trim(),
        bodyHtml: bodyHtml,
        bodyText: bodyText,
        sources: parseSourcesText((document.getElementById('nr-ed-sources') || {}).value)
      };
      var art;
      if (editId && typeof nr.updatePublishedArticle === 'function') {
        art = nr.updatePublishedArticle(editId, payload);
        if (typeof newsArticles !== 'undefined') {
          var idx = newsArticles.findIndex(function (x) { return x.id === editId; });
          if (idx !== -1) newsArticles[idx] = art;
        }
        afterCommit(function () { document.getElementById('nr-ed-pub-msg').textContent = 'Editorial updated live!'; });
      } else {
        art = nr.publishArticleDirect(payload);
        if (typeof newsArticles !== 'undefined') newsArticles.unshift(art);
        afterCommit(function () { document.getElementById('nr-ed-pub-msg').textContent = 'Published live to Homepage Editorial!'; });
      }
      sbUpsertArticle(art);
      afterCommit(function () { resetEditorialFormMode(); });
      renderAll();
    }));
  }

  var dirSpotForm = document.getElementById('nr-direct-spotlight-form');
  function resetSpotlightFormMode() {
    if (dirSpotForm) dirSpotForm.reset();
    document.getElementById('nr-spot-edit-id').value = '';
    document.getElementById('nr-spot-form-title').textContent = 'Create & Highlight Spotlight';
    document.getElementById('nr-spot-submit-btn').textContent = 'Publish Spotlight →';
    document.getElementById('nr-spot-cancel-edit').hidden = true;
  }
  var spotCancelBtn = document.getElementById('nr-spot-cancel-edit');
  if (spotCancelBtn) spotCancelBtn.addEventListener('click', resetSpotlightFormMode);
  if (dirSpotForm) {
    dirSpotForm.addEventListener('submit', guarded(function (e) {
      e.preventDefault();
      var editId = document.getElementById('nr-spot-edit-id').value.trim();
      var isFeatured = document.getElementById('nr-spot-featured').checked;
      var cutoutEl = document.getElementById('nr-spot-cutout');
      var colorEl = document.getElementById('nr-spot-color');
      var galleryEl = document.getElementById('nr-spot-gallery');
      var galleryList = galleryEl
        ? galleryEl.value.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean)
        : [];
      var existingStory = editId ? ((nr.load().publishedStories || []).find(function (x) { return x.id === editId; }) ||
        (typeof stories !== 'undefined' ? stories.find(function (x) { return x.id === editId; }) : null)) : null;
      var spotName = document.getElementById('nr-spot-name').value.trim();
      var spotAchievement = document.getElementById('nr-spot-achievement').value.trim();
      var summaryInput = ((document.getElementById('nr-spot-summary') || {}).value || '').trim();
      /* Summary refresh on rename: an untouched auto summary that still
         mentions the old name/achievement is regenerated. */
      if (existingStory && summaryInput && summaryInput === String(existingStory.summary || '').trim() &&
          (spotName !== existingStory.name || spotAchievement !== existingStory.achievement) &&
          ((existingStory.name && summaryInput.indexOf(existingStory.name) !== -1) ||
           (existingStory.achievement && summaryInput.indexOf(existingStory.achievement) !== -1))) {
        summaryInput = spotAchievement;
      }
      var story = nr.publishSpotlightDirect({
        id: editId || undefined,
        existingSnapshot: existingStory || undefined,
        cats: ((document.getElementById('nr-spot-cats') || {}).value || '').trim(),
        headline: ((document.getElementById('nr-spot-headline') || {}).value || '').trim(),
        summary: summaryInput,
        monogram: ((document.getElementById('nr-spot-monogram') || {}).value || '').trim(),
        featuredDate: ((document.getElementById('nr-spot-featured-date') || {}).value || '').trim(),
        name: spotName,
        category: document.getElementById('nr-spot-category').value,
        location: document.getElementById('nr-spot-location').value.trim(),
        achievement: spotAchievement,
        color: colorEl ? colorEl.value : '#FF4D1A',
        cutoutImage: cutoutEl ? cutoutEl.value.trim() : '',
        image: document.getElementById('nr-spot-image').value.trim(),
        galleryImages: galleryList,
        bodyText: document.getElementById('nr-spot-body').value.trim(),
        setFeatured: isFeatured
      });
      sbUpsertSpotlight(story, isFeatured);
      if (typeof stories !== 'undefined') {
        var existingIdx = stories.findIndex(function (s) { return s.id === story.id; });
        if (existingIdx >= 0) stories[existingIdx] = story;
        else stories.unshift(story);
      }
      afterCommit(function () { document.getElementById('nr-spot-pub-msg').textContent = editId ? 'Spotlight updated live!' : 'Spotlight published!'; });
      afterCommit(resetSpotlightFormMode);
      renderAll();
    }));
  }

  var authForm = document.getElementById('nr-author-form');
  var authCancelBtn = document.getElementById('nr-auth-cancel-edit');
  function resetAuthFormMode() {
    var editIdEl = document.getElementById('nr-auth-edit-id');
    if (editIdEl) editIdEl.value = '';
    var titleEl = document.getElementById('nr-auth-form-title');
    if (titleEl) titleEl.textContent = 'Create Author Profile';
    var subBtn = document.getElementById('nr-auth-submit-btn');
    if (subBtn) subBtn.textContent = 'Save Author Profile →';
    if (authCancelBtn) authCancelBtn.hidden = true;
    if (authForm) authForm.reset();
  }
  if (authCancelBtn) authCancelBtn.addEventListener('click', resetAuthFormMode);
  if (authForm) {
    authForm.addEventListener('submit', guarded(function (e) {
      e.preventDefault();
      var editIdEl = document.getElementById('nr-auth-edit-id');
      var editId = editIdEl ? editIdEl.value.trim() : '';
      var histEl = document.getElementById('nr-auth-history');
      var historyLines = histEl && histEl.value.trim()
        ? histEl.value.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean)
        : (editId && typeof newsAuthors !== 'undefined' && newsAuthors[editId] && Array.isArray(newsAuthors[editId].history) ? newsAuthors[editId].history : []);
      var webVal = document.getElementById('nr-auth-web').value.trim();
      var existingLinks = (editId && typeof newsAuthors !== 'undefined' && newsAuthors[editId] && Array.isArray(newsAuthors[editId].links)) ? newsAuthors[editId].links : [];
      var links = webVal ? [{ label: 'Profile / Website', url: webVal }].concat(existingLinks.filter(function (l) { return l.url !== webVal; })) : existingLinks;
      var authorName = document.getElementById('nr-auth-name').value.trim();
      if (!editId && typeof newsAuthors !== 'undefined') {
        var slugGuess = authorName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
        if (slugGuess && newsAuthors[slugGuess]) throw new Error('An author profile already exists for "' + newsAuthors[slugGuess].name + '" (' + slugGuess + '). Edit that profile instead of creating a duplicate.');
      }
      var au = nr.saveCustomAuthor({
        tagline: (editId && typeof newsAuthors !== 'undefined' && newsAuthors[editId]) ? (newsAuthors[editId].tagline || '') : '',
        id: editId || undefined,
        name: document.getElementById('nr-auth-name').value.trim(),
        role: document.getElementById('nr-auth-role').value.trim(),
        institution: document.getElementById('nr-auth-inst').value.trim(),
        email: document.getElementById('nr-auth-email').value.trim(),
        photo: document.getElementById('nr-auth-photo').value.trim(),
        website: webVal,
        links: links,
        history: historyLines,
        bio: document.getElementById('nr-auth-bio').value.trim()
      });
      sbRest('authors?on_conflict=id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates' },
        body: {
          id: au.id, name: au.name, role: au.role, institution: au.institution || '',
          photo_url: au.photo || '', bio: au.bio || '', email: au.email || '',
          history: au.history || [], links: au.links || []
        }
      });
      if (typeof newsAuthors !== 'undefined') newsAuthors[au.id] = au;
      if (editId) {
        /* Author rename propagates to article bylines. */
        var stA = nr.load();
        var linkedArts = (stA.publishedArticles || []).filter(function (a) { return a.authorId === au.id && a.author !== au.name; });
        if (linkedArts.length > 45) throw new Error('This author has too many articles to update bylines in one save (50-change limit). Nothing was saved.');
        linkedArts.forEach(function (a) {
          a.author = au.name;
          if (isUuid(a.id)) sbRest('news_articles?id=eq.' + encodeURIComponent(a.id), { method: 'PATCH', body: { author: au.name } });
        });
        nr.save(stA);
        if (typeof newsArticles !== 'undefined') newsArticles.forEach(function (a) { if (a.authorId === au.id) a.author = au.name; });
      }
      afterCommit(function () { document.getElementById('nr-auth-msg').textContent = editId ? 'Author profile updated!' : 'Author profile created!'; });
      afterCommit(resetAuthFormMode);
      renderAll();
    }));
  }

  var adCampForm = document.getElementById('nr-ad-campaign-form');
  var adCampCancelBtn = document.getElementById('nr-ac-cancel-edit');
  function resetAdCampFormMode() {
    if (transaction) { transaction.effects.push(resetAdCampFormMode); return; }
    var editIdEl = document.getElementById('nr-ac-edit-id');
    if (editIdEl) editIdEl.value = '';
    var subBtn = document.getElementById('nr-ac-submit-btn');
    if (subBtn) afterCommit(function () { subBtn.textContent = 'Launch Ad Campaign →'; });
    if (adCampCancelBtn) adCampCancelBtn.hidden = true;
    if (adCampForm) afterCommit(function () { adCampForm.reset(); });
  }
  if (adCampCancelBtn) adCampCancelBtn.addEventListener('click', resetAdCampFormMode);

  if (adCampForm) {
    adCampForm.addEventListener('submit', guarded(function (e) {
      e.preventDefault();
      var editIdEl = document.getElementById('nr-ac-edit-id');
      var editId = editIdEl ? editIdEl.value.trim() : '';
      var targets = [];
      adCampForm.querySelectorAll('input[name="nr-ac-target"]:checked').forEach(function (cb) { targets.push(cb.value); });
      var fileInput = document.getElementById('nr-ac-file');
      var file = fileInput && fileInput.files && fileInput.files[0];

      function launch(mediaUrl) {
        var campPayload = {
          name: document.getElementById('nr-ac-name').value.trim(),
          advertiser: document.getElementById('nr-ac-advertiser').value.trim(),
          runBy: currentUser ? currentUser.name : 'Newsroom Admin',
          bannerSize: document.getElementById('nr-ac-size').value,
          mediaType: document.getElementById('nr-ac-media-type').value,
          mediaUrl: mediaUrl || document.getElementById('nr-ac-media-url').value.trim(),
          title: document.getElementById('nr-ac-title').value.trim(),
          text: document.getElementById('nr-ac-text').value.trim(),
          cta: document.getElementById('nr-ac-cta').value.trim(),
          href: document.getElementById('nr-ac-href').value.trim(),
          targets: targets,
          startAt: dhakaInputToIso(document.getElementById('nr-ac-start').value || ''),
          endAt: dhakaInputToIso(document.getElementById('nr-ac-end').value || '')
        };
        var sbBody = {
          name: campPayload.name, advertiser: campPayload.advertiser, run_by: campPayload.runBy,
          targets: campPayload.targets, banner_size: campPayload.bannerSize, media_type: campPayload.mediaType,
          media_url: campPayload.mediaUrl, title: campPayload.title, description: campPayload.text,
          cta: campPayload.cta, href: campPayload.href,
          start_at: campPayload.startAt || null,
          end_at: campPayload.endAt || null
        };
        if (editId && typeof nr.updateAdCampaign === 'function') {
          nr.updateAdCampaign(editId, campPayload);
          sbRest('ad_campaigns?id=eq.' + encodeURIComponent(editId), { method: 'PATCH', body: sbBody });
          afterCommit(function () { document.getElementById('nr-ac-msg').textContent = 'Ad campaign updated!'; });
        } else {
          var created = nr.createAdCampaign(campPayload);
          sbRest('ad_campaigns', { method: 'POST', body: Object.assign({ id: created.id, status: 'active' }, sbBody) });
          afterCommit(function () { document.getElementById('nr-ac-msg').textContent = 'Ad campaign launched! Live on selected placements.'; });
        }
        afterCommit(function () { resetAdCampFormMode(); });
        renderAll();
      }

      if (file) return sbReady().uploadMedia(file).then(launch);
      launch(document.getElementById('nr-ac-media-url').value.trim());
    }));
  }

  var tickerForm = document.getElementById('nr-ticker-form');
  if (tickerForm) {
    tickerForm.addEventListener('submit', guarded(function (e) {
      e.preventDefault();
      var lines = document.getElementById('nr-ticker-input').value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
      nr.saveTickerItems(lines);
      sbSaveSetting('tickerItems', lines);
      afterCommit(function () { document.getElementById('nr-ticker-msg').textContent = 'Homepage ticker bar updated!'; });
    }));
  }

  /* Partnerships Page Editor */
  var partnerStatsForm = document.getElementById('nr-partner-stats-form');
  if (partnerStatsForm) {
    var curP = (nr.load().partnershipConfig || {});
    if (Array.isArray(curP.stats)) {
      curP.stats.forEach(function (st, idx) {
        var vEl = document.getElementById('nr-ps-v' + (idx + 1));
        var lEl = document.getElementById('nr-ps-l' + (idx + 1));
        if (vEl && st.val) vEl.value = st.val;
        if (lEl && st.lbl) lEl.value = st.lbl;
      });
    }
    if (curP.subtitle && document.getElementById('nr-ps-title')) {
      document.getElementById('nr-ps-title').value = curP.subtitle;
    }
    partnerStatsForm.addEventListener('submit', guarded(function (e) {
      e.preventDefault();
      var stats = [1, 2, 3, 4].map(function (n) {
        return {
          val: document.getElementById('nr-ps-v' + n).value.trim(),
          lbl: document.getElementById('nr-ps-l' + n).value.trim()
        };
      }).filter(function (x) { return x.val; });
      nr.savePartnershipConfig({
        subtitle: document.getElementById('nr-ps-title').value.trim(),
        stats: stats
      });
      sbSaveSetting('partnershipConfig', nr.load().partnershipConfig);
      afterCommit(function () { document.getElementById('nr-ps-msg').textContent = 'Partnership stats updated on advertise.html!'; });
    }));
  }

  function renderCollabsList() {
    var box = document.getElementById('nr-collabs-list');
    if (!box) return;
    var list = (nr.load().partnershipConfig || {}).collabs || [];
    box.innerHTML = list.map(function (c, i) {
      return '<div class="nr-clean-row"><div><strong>' + esc(c.tab || c.title) + '</strong> · <small>' + esc(c.tag) + '</small></div>' +
        '<button type="button" class="nr-btn nr-btn-danger nr-sm" data-del-col="' + i + '">Delete</button></div>';
    }).join('');
    box.querySelectorAll('[data-del-col]').forEach(function (b) {
      b.addEventListener('click', guarded(function () {
        var idx = Number(b.getAttribute('data-del-col'));
        var cfg = nr.load().partnershipConfig || {};
        var arr = Array.isArray(cfg.collabs) ? cfg.collabs : [];
        var removed = arr[idx];
        confirmDelete(removed ? (removed.tab || removed.title) : 'this collaboration slide', function () {
          if (removed) moveToRecycleBin('collab', removed.tab || removed.title, removed.tag || '', Object.assign({}, removed));
          arr.splice(idx, 1);
          nr.savePartnershipConfig({ collabs: arr });
          sbSaveSetting('partnershipConfig', nr.load().partnershipConfig);
          renderCollabsList();
          renderAll();
        });
      }));
    });
  }
  renderCollabsList();

  var collabForm = document.getElementById('nr-collab-form');
  if (collabForm) {
    collabForm.addEventListener('submit', guarded(function (e) {
      e.preventDefault();
      var cfg = nr.load().partnershipConfig || {};
      var arr = Array.isArray(cfg.collabs) ? cfg.collabs.slice() : [];
      var splitM = function (raw, defL) {
        var parts = String(raw || '').trim().split(/\s+/);
        return { m: parts[0] || '—', l: parts.slice(1).join(' ') || defL };
      };
      var m1 = splitM(document.getElementById('nr-col-m1').value, 'REACH');
      var m2 = splitM(document.getElementById('nr-col-m2').value, 'IMPRESSIONS');
      var m3 = splitM(document.getElementById('nr-col-m3').value, 'PLACEMENTS');
      arr.unshift({
        tab: document.getElementById('nr-col-tab').value.trim(),
        tag: document.getElementById('nr-col-tag').value.trim(),
        kicker: document.getElementById('nr-col-tag').value.trim(),
        banner: document.getElementById('nr-col-banner').value.trim(),
        sub: 'Multi-platform editorial & brand campaign on The Rise.',
        title: document.getElementById('nr-col-title').value.trim(),
        desc: document.getElementById('nr-col-desc').value.trim(),
        m1: m1.m, l1: m1.l, m2: m2.m, l2: m2.l, m3: m3.m, l3: m3.l
      });
      nr.savePartnershipConfig({ collabs: arr });
      sbSaveSetting('partnershipConfig', nr.load().partnershipConfig);
      afterCommit(function () { document.getElementById('nr-col-msg').textContent = 'Collaboration slide added to advertise.html!'; });
      afterCommit(function () { collabForm.reset(); });
      renderCollabsList();
    }));
  }

  var popForm = document.getElementById('nr-popup-form');
  var popupDirty = false;
  if (popForm) popForm.addEventListener('input', function () { popupDirty = true; });
  /* Hydrate the popup form from the current saved popup so saving is
     never a blind overwrite. Unsaved typing is not clobbered. */
  function syncPopupForm(force) {
    if (!popForm) return;
    if (popupDirty && !force) return;
    var pop = nr.load().popup;
    var set = function (id, v) { var el = document.getElementById(id); if (el) el.value = v || ''; };
    var dateVal = function (v) {
      if (!v) return '';
      return /Z$|[+-]\d{2}:?\d{2}$/.test(String(v)) ? dhakaInputValue(v) : String(v).slice(0, 16);
    };
    if (pop && typeof pop === 'object') {
      set('nr-pop-title', pop.title);
      set('nr-pop-msg', pop.message);
      set('nr-pop-img', pop.imageUrl);
      set('nr-pop-cta', pop.ctaText);
      set('nr-pop-href', pop.ctaHref);
      set('nr-pop-start', dateVal(pop.startAt));
      set('nr-pop-end', dateVal(pop.endAt));
      var act = document.getElementById('nr-pop-active');
      if (act) act.checked = pop.active !== false;
    } else {
      ['nr-pop-title', 'nr-pop-msg', 'nr-pop-img', 'nr-pop-cta', 'nr-pop-href', 'nr-pop-start', 'nr-pop-end']
        .forEach(function (id) { set(id, ''); });
      var act2 = document.getElementById('nr-pop-active');
      if (act2) act2.checked = true;
    }
    popupDirty = false;
  }
  if (popForm) {
    popForm.addEventListener('submit', guarded(function (e) {
      e.preventDefault();
      nr.savePopup({
        title: document.getElementById('nr-pop-title').value.trim(),
        message: document.getElementById('nr-pop-msg').value.trim(),
        imageUrl: document.getElementById('nr-pop-img').value.trim(),
        ctaText: document.getElementById('nr-pop-cta').value.trim(),
        ctaHref: document.getElementById('nr-pop-href').value.trim(),
        startAt: document.getElementById('nr-pop-start').value || '',
        endAt: document.getElementById('nr-pop-end').value || '',
        active: document.getElementById('nr-pop-active').checked
      });
      sbSaveSetting('popup', nr.load().popup);
      afterCommit(function () { popupDirty = false; document.getElementById('nr-pop-status').textContent = 'Popup scheduled & active on public pages!'; });
    }));
  }
  var popClearBtn = document.getElementById('nr-pop-clear-btn');
  if (popClearBtn) {
    popClearBtn.addEventListener('click', guarded(function () {
      nr.clearPopup();
      sbSaveSetting('popup', null);
      afterCommit(function () {
        popupDirty = false;
        if (popForm) popForm.reset();
        document.getElementById('nr-pop-status').textContent = 'Popup disabled.';
      });
    }));
  }

  var campForm = document.getElementById('nr-campaign-form');
  var campaignAttempt = null;
  function updateCampaignStatus(id, status, recipientCount) {
    var apply = function () {
      return runAction(function () {
        var st = nr.load();
        var camp = (st.campaigns || []).find(function (c) { return c.id === id; });
        if (!camp) return;
        camp.status = status;
        if (recipientCount != null) camp.recipientCount = recipientCount;
        if (status === 'sent') camp.sentAt = new Date().toISOString();
        nr.save(st);
        sbSaveSetting('campaigns', st.campaigns);
        renderAll();
      });
    };
    if (transaction) { setTimeout(apply, 1500); return; }
    apply();
  }
  if (campForm) {
    campForm.addEventListener('submit', guarded(function (e) {
      e.preventDefault();
      requireNotModerator('send newsletter campaigns');
      var state = nr.load();
      var topicFilter = document.getElementById('nr-camp-topic') ? document.getElementById('nr-camp-topic').value : 'ALL';
      var subject = document.getElementById('nr-camp-subject').value.trim();
      var headline = document.getElementById('nr-camp-headline').value.trim();
      var body = document.getElementById('nr-camp-body').value.trim();
      var targets = state.subscribers.filter(function (sub) {
        if (topicFilter === 'ALL') return true;
        if (!Array.isArray(sub.topics) || !sub.topics.length) return topicFilter === 'Latest Stories' || topicFilter === 'All Topics';
        return sub.topics.indexOf(topicFilter) !== -1 || sub.topics.indexOf('All Topics') !== -1;
      });
      var msgEl = document.getElementById('nr-camp-msg');
      var emails = targets.map(function (sub) { return sub.email; });
      var campaignFingerprint = JSON.stringify([emails, subject, headline, body]);
      if (!campaignAttempt || campaignAttempt.fingerprint !== campaignFingerprint) campaignAttempt = { fingerprint: campaignFingerprint, id: crypto.randomUUID() };
      if (!emails.length) {
        if (msgEl) afterCommit(function () { msgEl.textContent = 'No matching subscribers; no email sent.'; });
        renderAll();
        return;
      }
      var attemptId = campaignAttempt.id;
      /* 1) Commit the campaign record (status queued) in this transaction.
         2) Only after that commit succeeds does the email actually send —
            a failed save can no longer send mail. */
      nr.saveCampaign({
        id: attemptId, subject: '[' + topicFilter + '] ' + subject, headline: headline,
        body: body, topic: topicFilter, status: 'queued', recipientCount: emails.length
      });
      sbSaveSetting('campaigns', nr.load().campaigns);
      if (msgEl) afterCommit(function () { msgEl.textContent = 'Campaign saved. Sending to ' + emails.length + ' subscriber(s) via Resend…'; });
      afterCommit(function () {
        (sbReady() && typeof sbReady().getAccessToken === 'function' ? sbReady().getAccessToken() : Promise.resolve(null)).then(function (tok) {
          return fetch('/api/send-email', {
            method: 'POST',
            headers: Object.assign({ 'Content-Type': 'application/json' }, tok ? { 'Authorization': 'Bearer ' + tok } : {}),
            body: JSON.stringify({
              action: 'broadcast', requestId: attemptId,
              recipients: emails, subject: subject, headline: headline, body: body
            })
          }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); });
        }).then(function (res) {
          if (res.ok && res.data && res.data.ok) {
            campaignAttempt = null;
            if (msgEl) msgEl.textContent = 'Sent to ' + res.data.sent + ' subscriber(s) via Resend!';
            campForm.reset();
            updateCampaignStatus(attemptId, 'sent', res.data.sent);
          } else {
            var errMsg = (res.data && res.data.error) || 'Resend API unavailable';
            if (msgEl) msgEl.textContent = 'Campaign saved but delivery incomplete: ' + errMsg + ' Your message is still here; retry to resend.';
            updateCampaignStatus(attemptId, 'failed', null);
          }
        }).catch(function () {
          if (msgEl) msgEl.textContent = 'Campaign saved but delivery could not be confirmed. Your message is still here; retry when the service is available.';
          updateCampaignStatus(attemptId, 'failed', null);
        });
      });
      renderAll();
    }));
  }

  var secForm = document.getElementById('nr-section-form');
  if (secForm) {
    secForm.addEventListener('submit', guarded(function (e) {
      e.preventDefault();
      nr.addCustomSection({
        eyebrow: document.getElementById('nr-sec-eyebrow').value.trim(),
        title: document.getElementById('nr-sec-title').value.trim(),
        body: document.getElementById('nr-sec-body').value.trim(),
        ctaText: document.getElementById('nr-sec-cta').value.trim(),
        ctaHref: document.getElementById('nr-sec-href').value.trim(),
        theme: document.getElementById('nr-sec-theme').value
      });
      sbSaveSetting('customSections', nr.load().customSections || []);
      afterCommit(function () { document.getElementById('nr-sec-msg').textContent = 'Section added to homepage!'; });
      afterCommit(function () { secForm.reset(); });
      renderAll();
    }));
  }

  var teamForm = document.getElementById('nr-team-form');
  var teamCancelBtn = document.getElementById('nr-tm-cancel-edit');
  function resetTeamFormMode() {
    var editIdEl = document.getElementById('nr-tm-edit-id');
    var prevEmailEl = document.getElementById('nr-tm-prev-email');
    if (editIdEl) editIdEl.value = '';
    if (prevEmailEl) prevEmailEl.value = '';
    var titleEl = document.getElementById('nr-tm-form-title');
    if (titleEl) titleEl.textContent = 'Add Admin, Editor, or Moderator';
    var subBtn = document.getElementById('nr-tm-submit-btn');
    if (subBtn) subBtn.textContent = 'Save Team Member & Create Login →';
    if (teamCancelBtn) teamCancelBtn.hidden = true;
    if (teamForm) teamForm.reset();
  }
  if (teamCancelBtn) teamCancelBtn.addEventListener('click', resetTeamFormMode);
  if (teamForm) {
    teamForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      var msgEl = document.getElementById('nr-tm-msg');
      if (currentUser && !firstSyncDone) {
        if (msgEl) msgEl.textContent = 'Newsroom data has not finished syncing yet. Wait for sync to succeed before editing.';
        return;
      }
      var btnEl = document.getElementById('nr-tm-submit-btn');
      var editIdEl = document.getElementById('nr-tm-edit-id');
      var prevEmailEl = document.getElementById('nr-tm-prev-email');
      var editId = editIdEl ? editIdEl.value.trim() : '';
      var prevEmail = prevEmailEl ? prevEmailEl.value.trim().toLowerCase() : '';
      var nameVal = document.getElementById('nr-tm-name').value.trim();
      var emailVal = document.getElementById('nr-tm-email').value.trim().toLowerCase();
      var roleVal = document.getElementById('nr-tm-role').value;
      var passEl = document.getElementById('nr-tm-password');
      var passVal = passEl ? passEl.value.trim() : '';
      if (btnEl) btnEl.disabled = true;
      if (msgEl) msgEl.textContent = editId ? 'Updating team member & notifying official email…' : 'Creating login account & notifying official email…';
      try {
        var tok = window.RiseSupabase && window.RiseSupabase.getAccessToken ? await window.RiseSupabase.getAccessToken() : '';
        var resp = await fetch('/api/team-member', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok },
          body: JSON.stringify({ id: editId || undefined, previousEmail: prevEmail || undefined, name: nameVal, email: emailVal, role: roleVal, password: passVal })
        });
        var result = await resp.json().catch(function () { return {}; });
        if (!resp.ok || !result.ok) { var saveErr = new Error(result.error || 'Could not save team member.'); saveErr.status = resp.status; throw saveErr; }
        var savedMember = result.member || { id: editId || undefined, name: nameVal, email: emailVal, role: roleVal };
        if (editId) {
          var st = nr.load();
          st.team = (st.team || []).map(function (t) { return String(t.id) === String(editId) ? Object.assign({}, t, savedMember) : t; });
          nr.save(st);
        } else {
          nr.saveTeamMember(savedMember);
        }
        var alertTxt = result.alertSent ? ' Security alert emailed to hello@therisebd.com.' : '';
        var statusNote = editId
          ? 'Team member updated!' + alertTxt
          : result.authStatus === 'created'
            ? 'Team member saved & login account created!' + alertTxt
            : result.authStatus === 'invited'
              ? 'Team member saved & login invite sent to ' + emailVal + '!' + alertTxt
              : 'Team member saved & synced!' + alertTxt;
        if (msgEl) msgEl.textContent = statusNote;
        if (window.RiseAdminLog) {
          window.RiseAdminLog.logAction(
            (editId ? 'Updated team member: ' : 'Added team member: ') + nameVal + ' (' + roleVal + ')',
            'team', savedMember.id || editId || null, nameVal,
            { email: emailVal, role: roleVal });
        }
        resetTeamFormMode();
        renderAll();
      } catch (err) {
        if (msgEl) msgEl.textContent = err && err.message ? err.message : 'Failed to save team member.';
        if (isAuthError(err)) {
          lock();
          if (lockError) lockError.textContent = 'Your session has expired. Please sign in again to continue editing.';
        }
      } finally {
        if (btnEl) btnEl.disabled = false;
      }
    });
  }

  var exportBtn = document.getElementById('nr-export-subs');
  if (exportBtn) {
    exportBtn.addEventListener('click', guarded(function () {
      requireNotModerator('export subscriber data');
      var subs = nr.load().subscribers;
      var csvCell = function (v) {
        var t = String(v == null ? '' : v);
        if (/^[=+\-@]/.test(t)) t = "'" + t; /* spreadsheet formula guard */
        return '"' + t.replace(/"/g, '""') + '"';
      };
      var csv = 'Email,Topics,Source,SubscribedAt\n' + subs.map(function (sub) {
        return [sub.email, (Array.isArray(sub.topics) ? sub.topics.join('; ') : ''), sub.source, sub.subscribedAt].map(csvCell).join(',');
      }).join('\n');
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      a.download = 'therisebd-subscribers.csv';
      a.click();
      if (window.RiseAdminLog) {
        window.RiseAdminLog.logAction('Exported subscriber list (' + subs.length + ' subscribers)',
          'subscriber', null, null, { count: subs.length });
      }
    }));
  }

  var socialForm = document.getElementById('nr-social-form');
  function syncSocialInputs() {
    var curLinks = nr.load().socialLinks || {};
    ['facebook', 'linkedin', 'instagram', 'youtube', 'x'].forEach(function (p) {
      var el = document.getElementById('nr-soc-' + p);
      if (el) el.value = curLinks[p] || '';
    });
  }
  function saveCurrentSocialLinks(customMsg) {
    var socPayload = {
      facebook: (document.getElementById('nr-soc-facebook') || {}).value ? document.getElementById('nr-soc-facebook').value.trim() : '',
      linkedin: (document.getElementById('nr-soc-linkedin') || {}).value ? document.getElementById('nr-soc-linkedin').value.trim() : '',
      instagram: (document.getElementById('nr-soc-instagram') || {}).value ? document.getElementById('nr-soc-instagram').value.trim() : '',
      youtube: (document.getElementById('nr-soc-youtube') || {}).value ? document.getElementById('nr-soc-youtube').value.trim() : '',
      x: (document.getElementById('nr-soc-x') || {}).value ? document.getElementById('nr-soc-x').value.trim() : ''
    };
    nr.saveSocialLinks(socPayload);
    sbSaveSetting('socialLinks', socPayload);
    afterCommit(function () {
      var msg = document.getElementById('nr-soc-msg');
      if (msg) msg.textContent = customMsg || 'Social links synced! Only saved links will appear in the website footer.';
    });
  }
  if (socialForm) {
    syncSocialInputs();
    socialForm.querySelectorAll('[data-clear-soc]').forEach(function (btn) {
      btn.addEventListener('click', guarded(function () {
        var plat = btn.getAttribute('data-clear-soc');
        var inp = document.getElementById('nr-soc-' + plat);
        if (inp) inp.value = '';
        saveCurrentSocialLinks(plat.toUpperCase() + ' removed and hidden from website footer!');
      }));
    });
    socialForm.addEventListener('submit', guarded(function (e) {
      e.preventDefault();
      saveCurrentSocialLinks();
    }));
  }

  function renderSystemHealth() {
    var box = document.getElementById('nr-system-health');
    if (!box) return;
    var st = nr.load();
    var artCount = typeof newsArticles !== 'undefined' ? newsArticles.length : (st.publishedArticles || []).length;
    var spotCount = typeof stories !== 'undefined' ? stories.length : (st.publishedStories || []).length;
    var teamCount = (st.team || []).length;
    var subCount = (st.subscribers || []).length;
    box.innerHTML =
      '<div class="nr-clean-row"><span><strong>Published Content</strong></span><strong>' + artCount + ' Articles · ' + spotCount + ' Spotlights</strong></div>' +
      '<div class="nr-clean-row"><span><strong>Team &amp; Subscribers</strong></span><strong>' + teamCount + ' Members · ' + subCount + ' Subscribers</strong></div>' +
      '<div class="nr-clean-row"><span><strong>Security Alerts Email</strong></span><strong>hello@therisebd.com</strong></div>' +
      '<div class="nr-clean-row"><span><strong>AI Collage Studio</strong></span><strong id="nr-health-ai-status">Checking…</strong></div>';
    if (location.protocol !== 'file:' && window.RiseSupabase && window.RiseSupabase.getAccessToken) {
      window.RiseSupabase.getAccessToken().then(function (tok) {
        if (!tok) return;
        return fetch('/api/collage-image', { headers: { Authorization: 'Bearer ' + tok } }).then(function (r) { return r.json(); });
      }).then(function (d) {
        var el = document.getElementById('nr-health-ai-status');
        if (el) el.textContent = d && d.configured ? 'Connected (Gemini API)' : 'Add GEMINI_API_KEY in Vercel';
      }).catch(function () {
        var el = document.getElementById('nr-health-ai-status');
        if (el) el.textContent = 'Hosted API only';
      });
    }
  }
  renderSystemHealth();

  var exportBackupBtn = document.getElementById('nr-export-backup-btn');
  if (exportBackupBtn) {
    exportBackupBtn.addEventListener('click', function () {
      var snapshot = { exportedAt: new Date().toISOString(), site: 'therisebd.com', state: nr.load() };
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' }));
      a.download = 'therisebd-backup-' + new Date().toISOString().slice(0, 10) + '.json';
      a.click();
      var m = document.getElementById('nr-settings-util-msg');
      if (m) m.textContent = 'Full Newsroom backup downloaded!';
      if (window.RiseAdminLog) {
        window.RiseAdminLog.logAction('Downloaded full Newsroom backup', 'backup', null, null, {});
      }
    });
  }

  var forceSyncBtn = document.getElementById('nr-force-sync-btn');
  async function forceSyncNow() {
    var m = document.getElementById('nr-settings-util-msg');
    if (transaction || syncInProgress) {
      if (m) m.textContent = transaction ? 'Wait for the current save to finish before syncing.' : 'Sync already in progress…';
      return false;
    }
    if (m) m.textContent = 'Syncing fresh data from Supabase…';
    if (forceSyncBtn) forceSyncBtn.disabled = true;
    if (workspace) workspace.inert = true;
    var synced = false;
    try {
      synced = await syncAdminFromSupabase();
    } finally {
      if (workspace) workspace.inert = false;
      updateForceSyncState();
    }
    if (!synced) {
      if (m) m.textContent = 'Sync failed. Editing stays blocked until a sync succeeds — check the error above and try again.';
      return false;
    }
    syncSocialInputs();
    renderSystemHealth();
    renderLeadershipVisibility();
    renderHideAdsControl();
    renderCategoriesManager();
    syncMaintenanceForm();
    if (typeof syncPopupForm === 'function') syncPopupForm(true);
    if (m) m.textContent = 'Cloud data synced successfully!';
    if (window.RiseAdminLog) {
      window.RiseAdminLog.logAction('Force Sync (reloaded fresh data from database)', 'sync', null, null, {});
    }
    return true;
  }
  if (forceSyncBtn) {
    forceSyncBtn.addEventListener('click', async function () {
      /* Race guard: never sync over a save in flight or unsaved edits
         without asking first. */
      if (transaction || syncInProgress) { updateForceSyncState(); return; }
      if (isDashboardDirty() &&
          !window.confirm('You have unsaved edits on this screen. Force Sync will reload fresh data and discard them. Continue?')) {
        return;
      }
      dashboardDirty = false;
      await forceSyncNow();
    });
    updateForceSyncState();
  }

  function maintenanceDhakaToday() {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    } catch (_) {
      return new Date().toISOString().slice(0, 10);
    }
  }
  function syncMaintenanceForm() {
    var st = nr.load();
    var fallback = st.partnershipConfig && st.partnershipConfig.maintenanceMode;
    var m = Object.assign({ enabled: false, launchDate: '', headline: '', message: '' }, fallback || {}, st.maintenanceMode || {});
    var enEl = document.getElementById('nr-maint-enabled');
    var dtEl = document.getElementById('nr-maint-date');
    var hdEl = document.getElementById('nr-maint-headline');
    var msEl = document.getElementById('nr-maint-message');
    var pill = document.getElementById('nr-maint-status-pill');
    if (enEl) enEl.checked = Boolean(m.enabled);
    if (dtEl) dtEl.value = m.launchDate || '';
    if (hdEl) hdEl.value = m.headline || '';
    if (msEl) msEl.value = m.message || '';
    if (pill) {
      var datePassed = Boolean(m.enabled && m.launchDate && m.launchDate < maintenanceDhakaToday());
      pill.textContent = datePassed
        ? 'OFF (Date Passed — Site Live)'
        : (m.enabled ? 'ON (Under Construction)' : 'OFF (Site Live)');
      pill.style.background = m.enabled && !datePassed ? '#FFE7DC' : '';
      pill.style.color = m.enabled && !datePassed ? '#C92905' : '';
    }
  }
  syncMaintenanceForm();

  function saveMaintenancePayload() {
    var payload = {
      enabled: Boolean((document.getElementById('nr-maint-enabled') || {}).checked),
      launchDate: ((document.getElementById('nr-maint-date') || {}).value || '').trim(),
      headline: ((document.getElementById('nr-maint-headline') || {}).value || '').trim(),
      message: ((document.getElementById('nr-maint-message') || {}).value || '').trim()
    };
    var cur = nr.load();
    cur.maintenanceMode = payload;
    cur.partnershipConfig = Object.assign({}, cur.partnershipConfig || {}, {
      maintenanceMode: payload
    });
    nr.save(cur);
    sbSaveSetting('maintenanceMode', payload);
    // partnershipConfig is already readable by public visitors. Saving the
    // same payload there makes maintenance mode work even before the
    // dedicated maintenanceMode key is added to the public-read RLS policy.
    sbSaveSetting('partnershipConfig', cur.partnershipConfig);
    syncMaintenanceForm();
    afterCommit(function () {
      var msg = document.getElementById('nr-maint-msg');
      if (msg) {
        if (!currentUser) {
          msg.textContent = 'Saved locally only — sign in with your Newsroom Supabase account to apply on therisebd.com.';
        } else if (payload.enabled && payload.launchDate && payload.launchDate < maintenanceDhakaToday()) {
          msg.textContent = 'That date has already passed in Asia/Dhaka, so the website stays live. Choose a future date to turn maintenance on.';
        } else {
          msg.textContent = payload.enabled
            ? 'Under Construction mode is now ON for live visitors!'
            : 'Under Construction mode turned OFF — website is live for everyone.';
        }
      }
    });
  }
  var maintForm = document.getElementById('nr-maintenance-form');
  if (maintForm) {
    maintForm.addEventListener('submit', guarded(function (e) {
      e.preventDefault();
      saveMaintenancePayload();
    }));
  }
  var maintToggleEl = document.getElementById('nr-maint-enabled');
  if (maintToggleEl) {
    maintToggleEl.addEventListener('change', guarded(function () {
      saveMaintenancePayload();
    }));
  }

  function renderLeadershipVisibility() {
    var listBox = document.getElementById('nr-leadership-visibility-list');
    var secBtn = document.getElementById('nr-toggle-leadership-section');
    var msgEl = document.getElementById('nr-leadership-vis-msg');
    if (!listBox) return;
    var st = nr.load();
    var cfg = Object.assign({ hideSection: false, hiddenIds: [] }, st.aboutLeadershipConfig || {});
    if (!Array.isArray(cfg.hiddenIds)) cfg.hiddenIds = [];
    if (secBtn) {
      secBtn.textContent = cfg.hideSection ? 'Unhide Entire Section' : 'Hide Entire Section';
      secBtn.classList.toggle('nr-btn-primary', cfg.hideSection);
      secBtn.classList.toggle('nr-btn-ghost', !cfg.hideSection);
    }
    var members = [
      { id: 'akif', name: 'Mohammed Ahanaf Akif Rahman', role: 'Research & Editorial Lead' },
      { id: 'nasir', name: 'Nasir Uddin', role: 'Content Executive' }
    ];
    listBox.innerHTML = members.map(function (m) {
      var isHidden = cfg.hideSection || cfg.hiddenIds.indexOf(m.id) !== -1;
      return '<div class="nr-clean-row"><div><strong>' + esc(m.name) + '</strong> <span class="nr-pill-soft">' + (isHidden ? 'HIDDEN' : 'VISIBLE') + '</span><br><small>' + esc(m.role) + '</small></div>' +
        '<button type="button" class="nr-btn ' + (isHidden ? 'nr-btn-primary' : 'nr-btn-ghost') + ' nr-sm" data-toggle-leader="' + esc(m.id) + '">' + (isHidden ? 'Unhide' : 'Hide') + '</button></div>';
    }).join('');
    listBox.querySelectorAll('[data-toggle-leader]').forEach(function (b) {
      b.addEventListener('click', guarded(function () {
        var id = b.getAttribute('data-toggle-leader');
        var cur = nr.load();
        var next = Object.assign({ hideSection: false, hiddenIds: [] }, cur.aboutLeadershipConfig || {});
        if (!Array.isArray(next.hiddenIds)) next.hiddenIds = [];
        if (next.hideSection) {
          next.hideSection = false;
          next.hiddenIds = members.map(function (m) { return m.id; }).filter(function (x) { return x !== id; });
        } else if (next.hiddenIds.indexOf(id) !== -1) {
          next.hiddenIds = next.hiddenIds.filter(function (x) { return x !== id; });
        } else {
          next.hiddenIds.push(id);
        }
        cur.aboutLeadershipConfig = next;
        nr.save(cur);
        sbSaveSetting('aboutLeadershipConfig', next);
        renderLeadershipVisibility();
        afterCommit(function () { if (msgEl) msgEl.textContent = 'About page Leadership visibility updated live!'; });
      }));
    });
  }
  var toggleLeadSecBtn = document.getElementById('nr-toggle-leadership-section');
  if (toggleLeadSecBtn) {
    toggleLeadSecBtn.addEventListener('click', guarded(function () {
      var cur = nr.load();
      var next = Object.assign({ hideSection: false, hiddenIds: [] }, cur.aboutLeadershipConfig || {});
      next.hideSection = !next.hideSection;
      cur.aboutLeadershipConfig = next;
      nr.save(cur);
      sbSaveSetting('aboutLeadershipConfig', next);
      renderLeadershipVisibility();
      afterCommit(function () {
        var msgEl = document.getElementById('nr-leadership-vis-msg');
        if (msgEl) msgEl.textContent = next.hideSection ? 'Leadership & Editorial section hidden on about.html (article bylines unaffected).' : 'Leadership & Editorial section is now visible on about.html.';
      });
    }));
  }
  renderLeadershipVisibility();

  function renderHideAdsControl() {
    var st = nr.load();
    var hidden = !!(st.hideAdPlacements || (st.partnershipConfig && st.partnershipConfig.hideAdPlacements));
    var btn = document.getElementById('nr-hide-ads-btn');
    var chk = document.getElementById('nr-hide-ads-toggle');
    var pill = document.getElementById('nr-hide-ads-status');
    if (chk) chk.checked = hidden;
    if (pill) pill.textContent = hidden ? 'Hidden Across Site' : 'Visible on Website';
    if (btn) {
      btn.textContent = hidden ? 'Show All Ad Placements' : 'Hide All Ad Placements';
      btn.classList.toggle('nr-btn-ghost', hidden);
      btn.classList.toggle('nr-btn-primary', !hidden);
    }
  }
  function setHideAdsState(nextHidden) {
    var cur = nr.load();
    cur.hideAdPlacements = !!nextHidden;
    cur.partnershipConfig = Object.assign({}, cur.partnershipConfig || {}, {
      hideAdPlacements: cur.hideAdPlacements
    });
    nr.save(cur);
    sbSaveSetting('hideAdPlacements', cur.hideAdPlacements);
    // partnershipConfig is already readable by public visitors. Saving the
    // same flag there makes hide/unhide work even before the dedicated
    // hideAdPlacements key is added to the public-read RLS policy.
    sbSaveSetting('partnershipConfig', cur.partnershipConfig);
    renderHideAdsControl();
    afterCommit(function () {
      var msgEl = document.getElementById('nr-hide-ads-msg');
      if (msgEl) {
        if (!currentUser) {
          msgEl.textContent = 'Saved locally only — sign in with your Newsroom Supabase account to apply on therisebd.com.';
        } else {
          msgEl.textContent = cur.hideAdPlacements
            ? 'All ad placement boxes are now hidden across the website.'
            : 'All ad placement boxes are now visible again.';
        }
      }
    });
  }
  var hideAdsBtn = document.getElementById('nr-hide-ads-btn');
  if (hideAdsBtn) {
    hideAdsBtn.addEventListener('click', guarded(function () {
      var st = nr.load();
      setHideAdsState(!(st.hideAdPlacements || (st.partnershipConfig && st.partnershipConfig.hideAdPlacements)));
    }));
  }
  var hideAdsChk = document.getElementById('nr-hide-ads-toggle');
  if (hideAdsChk) {
    hideAdsChk.addEventListener('change', guarded(function () {
      setHideAdsState(!!hideAdsChk.checked);
    }));
  }
  renderHideAdsControl();

  /* Category rename/delete propagation: articles, spotlights (category +
     cats), both submission queues and subscriber topics all move together.
     Delete sends orphans to "Uncategorized". Returns affected-row count;
     throws before mutating if it cannot fit one atomic save. */
  function propagateCategory(oldName, newName) {
    var st = nr.load();
    var arts = (st.publishedArticles || []).filter(function (a) { return a.topic === oldName; });
    var spots = (st.publishedStories || []).filter(function (x) {
      return x.category === oldName || (x.cats && String(x.cats).indexOf(oldName) !== -1);
    });
    var artQ = (st.articlesQueue || []).filter(function (x) { return x.topic === oldName; });
    var nomQ = (st.nominationsQueue || []).filter(function (x) { return x.category === oldName; });
    var subs = (st.subscribers || []).filter(function (x) {
      return Array.isArray(x.topics) && x.topics.indexOf(oldName) !== -1;
    });
    var opCount = arts.concat(spots, artQ, nomQ, subs).filter(function (x) { return isUuid(x.id); }).length;
    if (opCount + 1 > 50) {
      throw new Error('This category is used by too many items to update atomically in one save (50-change limit). Nothing was changed.');
    }
    arts.forEach(function (a) {
      a.topic = newName;
      if (isUuid(a.id)) sbRest('news_articles?id=eq.' + encodeURIComponent(a.id), { method: 'PATCH', body: { topic: newName } });
    });
    var catsRe = new RegExp('(^|[\\s,|])' + oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=$|[\\s,|])', 'g');
    var replaceCats = function (cats) { return String(cats).replace(catsRe, '$1' + newName); };
    spots.forEach(function (x) {
      if (x.category === oldName) x.category = newName;
      if (x.cats && String(x.cats).indexOf(oldName) !== -1) x.cats = replaceCats(x.cats);
      if (isUuid(x.id)) sbRest('spotlights?id=eq.' + encodeURIComponent(x.id), { method: 'PATCH', body: { category: x.category, cats: x.cats || x.category } });
    });
    artQ.forEach(function (x) {
      x.topic = newName;
      if (isUuid(x.id)) sbRest('article_submissions?id=eq.' + encodeURIComponent(x.id), { method: 'PATCH', body: { topic: newName } });
    });
    nomQ.forEach(function (x) {
      x.category = newName;
      if (isUuid(x.id)) sbRest('nomination_submissions?id=eq.' + encodeURIComponent(x.id), { method: 'PATCH', body: { category: newName } });
    });
    subs.forEach(function (x) {
      var seen = {};
      x.topics = x.topics.map(function (t) { return t === oldName ? newName : t; })
        .filter(function (t) { if (seen[t]) return false; seen[t] = true; return true; });
      if (isUuid(x.id)) sbRest('newsletter_subscribers?id=eq.' + encodeURIComponent(x.id), { method: 'PATCH', body: { topics: x.topics } });
    });
    nr.save(st);
    if (typeof newsArticles !== 'undefined') newsArticles.forEach(function (a) { if (a.topic === oldName) a.topic = newName; });
    if (typeof stories !== 'undefined') stories.forEach(function (x) {
      if (x.category === oldName) x.category = newName;
      if (x.cats && String(x.cats).indexOf(oldName) !== -1) x.cats = replaceCats(x.cats);
    });
    return arts.length + spots.length + artQ.length + nomQ.length + subs.length;
  }

  function renderCategoriesManager() {
    var cats = nr.getCategories ? nr.getCategories() : [];
    var artTopicSel = document.getElementById('nr-art-topic');
    if (artTopicSel && cats.length) {
      var prevArt = artTopicSel.value;
      artTopicSel.innerHTML = cats.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + '</option>'; }).join('');
      if (prevArt && cats.indexOf(prevArt) !== -1) artTopicSel.value = prevArt;
    }
    var campTopicSel = document.getElementById('nr-camp-topic');
    if (campTopicSel && cats.length) {
      var prevCamp = campTopicSel.value;
      campTopicSel.innerHTML =
        '<option value="ALL">Send to: All Subscribers</option>' +
        '<option value="All Topics">Send to: All Topics subscribers</option>' +
        cats.map(function (c) { return '<option value="' + esc(c) + '">Send to: ' + esc(c) + ' subscribers</option>'; }).join('');
      if (prevCamp && Array.from(campTopicSel.options).some(function (o) { return o.value === prevCamp; })) campTopicSel.value = prevCamp;
    }
    var listBox = document.getElementById('nr-categories-manage-list');
    if (!listBox) return;
    listBox.innerHTML = cats.map(function (c) {
      return '<div class="nr-clean-row"><div><strong>' + esc(c) + '</strong></div>' +
        '<div class="nr-row-actions">' +
        '<button type="button" class="nr-btn nr-btn-ghost nr-sm" data-edit-cat="' + esc(c) + '">Edit</button>' +
        '<button type="button" class="nr-btn nr-btn-danger nr-sm" data-del-cat="' + esc(c) + '">Delete</button>' +
        '</div></div>';
    }).join('');
    listBox.querySelectorAll('[data-edit-cat]').forEach(function (b) {
      b.addEventListener('click', function () {
        var oldName = b.getAttribute('data-edit-cat');
        var oldEl = document.getElementById('nr-cat-edit-old');
        var nameEl = document.getElementById('nr-cat-name');
        var subBtn = document.getElementById('nr-cat-submit-btn');
        var cancelBtn = document.getElementById('nr-cat-cancel-edit');
        if (oldEl) oldEl.value = oldName;
        if (nameEl) { nameEl.value = oldName; nameEl.focus(); }
        if (subBtn) subBtn.textContent = 'Rename Category';
        if (cancelBtn) cancelBtn.hidden = false;
      });
    });
    listBox.querySelectorAll('[data-del-cat]').forEach(function (b) {
      b.addEventListener('click', guarded(function () {
        var targetName = b.getAttribute('data-del-cat');
        var cur = nr.getCategories();
        if (cur.length <= 1) throw new Error('At least one category must remain.');
        confirmDelete('category "' + targetName + '"', function () {
          requireNotModerator('delete categories');
          var affected = propagateCategory(targetName, 'Uncategorized');
          var list = cur.filter(function (x) { return x !== targetName; });
          if (affected && list.indexOf('Uncategorized') === -1) list.push('Uncategorized');
          var next = nr.saveCategories(list);
          sbSaveSetting('articleCategories', next);
          renderCategoriesManager();
          afterCommit(function () {
            var m = document.getElementById('nr-cat-msg');
            if (m) m.textContent = 'Category "' + targetName + '" deleted' +
              (affected ? '; ' + affected + ' item(s) moved to Uncategorized.' : ' and synced site-wide!');
          });
        });
      }));
    });
  }
  var catForm = document.getElementById('nr-category-form');
  var catCancelBtn = document.getElementById('nr-cat-cancel-edit');
  function resetCatForm() {
    var oldEl = document.getElementById('nr-cat-edit-old');
    if (oldEl) oldEl.value = '';
    var subBtn = document.getElementById('nr-cat-submit-btn');
    if (subBtn) subBtn.textContent = 'Add Category';
    if (catCancelBtn) catCancelBtn.hidden = true;
    if (catForm) catForm.reset();
  }
  if (catCancelBtn) catCancelBtn.addEventListener('click', resetCatForm);
  if (catForm) {
    catForm.addEventListener('submit', guarded(function (e) {
      e.preventDefault();
      var oldName = (document.getElementById('nr-cat-edit-old') || {}).value || '';
      var newName = (document.getElementById('nr-cat-name') || {}).value.trim();
      if (!newName) return;
      var cur = nr.getCategories();
      var nextList;
      if (oldName) {
        nextList = cur.map(function (x) { return x === oldName ? newName : x; });
      } else {
        if (cur.indexOf(newName) === -1) cur.push(newName);
        nextList = cur;
      }
      requireNotModerator('change categories');
      if (oldName && oldName !== newName) propagateCategory(oldName, newName);
      var saved = nr.saveCategories(nextList);
      sbSaveSetting('articleCategories', saved);
      afterCommit(function () { resetCatForm(); });
      renderCategoriesManager();
      afterCommit(function () {
        var m = document.getElementById('nr-cat-msg');
        if (m) m.textContent = oldName ? 'Category renamed to "' + newName + '" site-wide!' : 'Category "' + newName + '" added to articles & newsletter!';
      });
    }));
  }
  renderCategoriesManager();

  var resetBtn = document.getElementById('nr-reset-data-btn');
  if (resetBtn) {
    resetBtn.addEventListener('click', guarded(function () {
      if (confirm('Reset all local Newsroom data?')) {
        afterCommit(function () { sessionStorage.removeItem('rise_newsroom_admin_v2'); localStorage.removeItem('rise_newsroom_v1'); location.reload(); });
      }
    }));
  }

  /* Recruitment: Job Circulars, Ambassador/Volunteer Calls & Interview Email Modal */
  var jobForm = document.getElementById('nr-job-form');
  var jobCancelBtn = document.getElementById('nr-job-cancel-edit');
  function resetJobFormMode() {
    if (transaction) { transaction.effects.push(resetJobFormMode); return; }
    document.getElementById('nr-job-edit-id').value = '';
    afterCommit(function () { document.getElementById('nr-job-submit-btn').textContent = 'Publish Job Circular →'; });
    if (jobCancelBtn) jobCancelBtn.hidden = true;
    if (jobForm) afterCommit(function () { jobForm.reset(); });
  }
  if (jobCancelBtn) jobCancelBtn.addEventListener('click', resetJobFormMode);
  if (jobForm) {
    jobForm.addEventListener('submit', guarded(function (e) {
      e.preventDefault();
      var st = nr.load();
      if (!Array.isArray(st.jobCirculars)) st.jobCirculars = [];
      var editId = document.getElementById('nr-job-edit-id').value.trim();
      var existingJob = editId ? (st.jobCirculars || []).find(function (x) { return x.id === editId; }) : null;
      var item = collectCircular('nr-job', existingJob, editId, 'job');
      if (editId) {
        var idx = st.jobCirculars.findIndex(function (x) { return x.id === editId; });
        if (idx !== -1) st.jobCirculars[idx] = item; else st.jobCirculars.unshift(item);
      } else {
        st.jobCirculars.unshift(item);
      }
      nr.save(st);
      sbSaveSetting('jobCirculars', st.jobCirculars);
      afterCommit(function () { document.getElementById('nr-job-msg').textContent = editId ? 'Job circular updated!' : 'Job circular published to careers.html!'; });
      afterCommit(function () { resetJobFormMode(); });
      renderAll();
    }));
  }

  var ambForm = document.getElementById('nr-amb-form');
  var ambCancelBtn = document.getElementById('nr-amb-cancel-edit');
  function resetAmbFormMode() {
    if (transaction) { transaction.effects.push(resetAmbFormMode); return; }
    document.getElementById('nr-amb-edit-id').value = '';
    afterCommit(function () { document.getElementById('nr-amb-submit-btn').textContent = 'Publish Track Call →'; });
    if (ambCancelBtn) ambCancelBtn.hidden = true;
    if (ambForm) afterCommit(function () { ambForm.reset(); });
  }
  if (ambCancelBtn) ambCancelBtn.addEventListener('click', resetAmbFormMode);
  if (ambForm) {
    ambForm.addEventListener('submit', guarded(function (e) {
      e.preventDefault();
      var st = nr.load();
      if (!Array.isArray(st.ambassadorCirculars)) st.ambassadorCirculars = [];
      var editId = document.getElementById('nr-amb-edit-id').value.trim();
      var existingAmb = editId ? (st.ambassadorCirculars || []).find(function (x) { return x.id === editId; }) : null;
      var item = collectCircular('nr-amb', existingAmb, editId, 'amb');
      if (editId) {
        var idx = st.ambassadorCirculars.findIndex(function (x) { return x.id === editId; });
        if (idx !== -1) st.ambassadorCirculars[idx] = item; else st.ambassadorCirculars.unshift(item);
      } else {
        st.ambassadorCirculars.unshift(item);
      }
      nr.save(st);
      sbSaveSetting('ambassadorCirculars', st.ambassadorCirculars);
      afterCommit(function () { document.getElementById('nr-amb-msg').textContent = editId ? 'Track call updated!' : 'Track call published to ambassador.html!'; });
      afterCommit(function () { resetAmbFormMode(); });
      renderAll();
    }));
  }

  var ivModal = document.getElementById('nr-interview-modal');
  var ivForm = document.getElementById('nr-iv-form');
  var ivCancel = document.getElementById('nr-iv-cancel');
  if (ivCancel && ivModal) ivCancel.addEventListener('click', guarded(function () { ivModal.hidden = true; }));
  if (ivModal) ivModal.addEventListener('click', guarded(function (ev) { if (ev.target === ivModal) ivModal.hidden = true; }));
  if (ivForm) {
    ivForm.addEventListener('submit', guarded(function (e) {
      e.preventDefault();
      var appId = document.getElementById('nr-iv-app-id').value;
      var to = document.getElementById('nr-iv-email').value.trim();
      var name = document.getElementById('nr-iv-name').value.trim();
      var role = document.getElementById('nr-iv-role').value.trim();
      var date = document.getElementById('nr-iv-date').value;
      var time = document.getElementById('nr-iv-time').value;
      var location = document.getElementById('nr-iv-location').value.trim();
      var note = document.getElementById('nr-iv-note').value.trim();
      var msgEl = document.getElementById('nr-iv-msg');
      afterCommit(function () { msgEl.textContent = 'Sending interview email via Resend…'; });

      return (sbReady() && typeof sbReady().getAccessToken === 'function' ? sbReady().getAccessToken() : Promise.resolve(null)).then(function (tok) {
        return fetch('/api/send-email', {
          method: 'POST',
          headers: Object.assign({ 'Content-Type': 'application/json' }, tok ? { 'Authorization': 'Bearer ' + tok } : {}),
          body: JSON.stringify({ action: 'interview_invite', to: to, name: name, role: role, date: date, time: time, location: location, note: note })
        }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); });
      }).then(function (res) {
        if (res.ok && res.data && res.data.ok) {
          var isAmbassadorRow = (ambassadorCache || []).some(function (x) { return String(x.id) === String(appId); });
          if (isAmbassadorRow) {
            /* Direct REST after the email succeeded; status -> interview. */
            ambassadorAction('PATCH', appId, { status: 'interview' }, 'Interview invitation sent; status set to INTERVIEW.');
          } else {
            nr.updateAdStatus(appId, 'contacted');
            sbRest('ad_inquiries?id=eq.' + encodeURIComponent(appId), { method: 'PATCH', body: { status: 'contacted' } });
          }
          afterCommit(function () { msgEl.textContent = 'Interview invitation sent to ' + to + '!'; });
          renderAll();
          afterCommit(function () { setTimeout(function () { if (ivModal) ivModal.hidden = true; }, 1200); });
        } else {
          afterCommit(function () { msgEl.textContent = (res.data && res.data.error) || 'Could not send via Resend yet (check RESEND_API_KEY in Vercel).'; });
        }
      }).catch(function () {
        afterCommit(function () { msgEl.textContent = 'Email API unavailable locally; deploy on Vercel with RESEND_API_KEY.'; });
      });
    }));
  }

  /* Photo Card Studio (Native 157+ Editorial, Fashion & News Templates + Brand & Resize) */
  var PC_MODES = [
    { id: 'fashion_cover', cat: 'Fashion & Vogue', name: 'Vogue Cover', frame: 'thin_gold' },
    { id: 'fashion_frame', cat: 'Fashion & Vogue', name: 'Lookbook Mat', frame: 'bold_black' },
    { id: 'news', cat: 'Editorial News', name: 'Editorial Noir', frame: 'none' },
    { id: 'center_badge', cat: 'Spotlights', name: 'Center Spotlight', frame: 'double_white' },
    { id: 'breaking', cat: 'Breaking', name: 'Breaking Flash', frame: 'none' },
    { id: 'quote', cat: 'Quotes', name: 'Quote Voice', frame: 'corner_brackets' },
    { id: 'split_bottom', cat: 'Business & Tech', name: 'Briefing Split', frame: 'none' },
    { id: 'minimal_light', cat: 'Special', name: 'Clean Paper', frame: 'bold_black' }
  ];
  var PC_PALETTES = [
    { label: 'Obsidian Gold', bg: '#0B1120', fg: '#FFFFFF', accent: '#F59E0B', bar: '#111827' },
    { label: 'Noir Crimson', bg: '#111827', fg: '#FFFFFF', accent: '#DC2626', bar: '#7F1D1D' },
    { label: 'Emerald Luxe', bg: '#064E3B', fg: '#FFFFFF', accent: '#34D399', bar: '#022C22' },
    { label: 'Midnight Cyan', bg: '#1E1B4B', fg: '#FFFFFF', accent: '#38BDF8', bar: '#0F172A' },
    { label: 'Ivory Classic', bg: '#FAF7F2', fg: '#111827', accent: '#B45309', bar: '#111827' },
    { label: 'Slate Amber', bg: '#1E293B', fg: '#FFFFFF', accent: '#FBBF24', bar: '#0F172A' },
    { label: 'Forest Lime', bg: '#14532D', fg: '#FFFFFF', accent: '#A3E635', bar: '#052E16' },
    { label: 'Studio White', bg: '#FFFFFF', fg: '#111827', accent: '#111827', bar: '#F3F4F6' },
    { label: 'Burgundy Silk', bg: '#4C0519', fg: '#FFFFFF', accent: '#FDA4AF', bar: '#27030D' },
    { label: 'Royal Navy', bg: '#0F172A', fg: '#FFFFFF', accent: '#60A5FA', bar: '#020617' },
    { label: 'Charcoal Rose', bg: '#18181B', fg: '#FFFFFF', accent: '#FB7185', bar: '#09090B' },
    { label: 'Sand & Ink', bg: '#F5F0E6', fg: '#1C1917', accent: '#9A3412', bar: '#1C1917' },
    { label: 'Teal Horizon', bg: '#134E4A', fg: '#FFFFFF', accent: '#2DD4BF', bar: '#042F2E' },
    { label: 'Plum Couture', bg: '#3B0764', fg: '#FFFFFF', accent: '#E879F9', bar: '#1E0338' },
    { label: 'Bronze Dusk', bg: '#27272A', fg: '#FFFFFF', accent: '#D97706', bar: '#18181B' },
    { label: 'Deep Ocean', bg: '#0C4A6E', fg: '#FFFFFF', accent: '#7DD3FC', bar: '#082F49' },
    { label: 'Espresso Cream', bg: '#292524', fg: '#FAF5F0', accent: '#F59E0B', bar: '#1C1917' },
    { label: 'Pearl Minimal', bg: '#F8FAFC', fg: '#0F172A', accent: '#0F172A', bar: '#E2E8F0' },
    { label: 'Cobalt Press', bg: '#172554', fg: '#FFFFFF', accent: '#FACC15', bar: '#0F172A' },
    { label: 'Olive Editorial', bg: '#1A2E05', fg: '#FFFFFF', accent: '#BEF264', bar: '#0F1A03' }
  ];
  var PC_TEMPLATES = [];
  (function build157Templates() {
    var idx = 1;
    for (var p = 0; p < PC_PALETTES.length; p++) {
      for (var m = 0; m < PC_MODES.length; m++) {
        if (PC_TEMPLATES.length >= 157) break;
        var pal = PC_PALETTES[p];
        var mod = PC_MODES[m];
        PC_TEMPLATES.push({
          id: 'tpl-' + idx,
          num: idx,
          cat: mod.cat,
          label: mod.name + ' #' + idx,
          bg: pal.bg,
          fg: pal.fg,
          accent: pal.accent,
          bar: pal.bar,
          mode: mod.id,
          frame: mod.frame
        });
        idx++;
      }
    }
  })();
  var activePcCat = 'All';
  var activePcTpl = PC_TEMPLATES[0];
  var pcLoadedImg = null;
  var pcLogoImg = null;

  function refreshPhotoCardAutofill() {
    var sel = document.getElementById('nr-pc-autofill');
    if (!sel) return;
    var cur = sel.value;
    var opts = '<option value="">— Write custom card or pick an article/spotlight —</option>';
    if (typeof newsArticles !== 'undefined') {
      newsArticles.forEach(function (a) {
        opts += '<option value="art:' + esc(a.id) + '">Article: ' + esc(a.headline) + '</option>';
      });
    }
    if (typeof stories !== 'undefined') {
      stories.forEach(function (s) {
        opts += '<option value="story:' + esc(s.id) + '">Spotlight: ' + esc(s.name + ' — ' + s.achievement) + '</option>';
      });
    }
    sel.innerHTML = opts;
    if (cur) sel.value = cur;
  }

  function wrapCanvasLines(ctx, text, maxW) {
    var words = String(text || '').split(/\s+/);
    var lines = [];
    var line = '';
    words.forEach(function (w) {
      var test = line ? line + ' ' + w : w;
      if (ctx.measureText(test).width > maxW && line) {
        lines.push(line);
        line = w;
      } else {
        line = test;
      }
    });
    if (line) lines.push(line);
    return lines;
  }

  function drawPhotoCard() {
    var canvas = document.getElementById('nr-pc-canvas');
    if (!canvas) return;
    var sizeStr = (document.getElementById('nr-pc-size') || {}).value || '1080x1080';
    var W = 1080, H = 1080;
    if (sizeStr === 'custom') {
      W = Math.max(400, Math.min(2400, Number((document.getElementById('nr-pc-cw') || {}).value) || 1080));
      H = Math.max(400, Math.min(2400, Number((document.getElementById('nr-pc-ch') || {}).value) || 1080));
    } else {
      var parts = sizeStr.split('x');
      W = Number(parts[0]) || 1080;
      H = Number(parts[1]) || 1080;
    }
    canvas.width = W;
    canvas.height = H;
    var dimLbl = document.getElementById('nr-pc-dim-label');
    if (dimLbl) afterCommit(function () { dimLbl.textContent = W + ' × ' + H; });

    var ctx = canvas.getContext('2d');
    var tpl = activePcTpl;
    var c1 = (document.getElementById('nr-pc-c1') || {}).value || tpl.bg;
    var c2 = (document.getElementById('nr-pc-c2') || {}).value || tpl.accent;
    var useCustomColors = (document.getElementById('nr-pc-c1') || {}).dataset && document.getElementById('nr-pc-c1').dataset.touched === '1';
    var bgCol = useCustomColors ? c1 : tpl.bg;
    var accCol = useCustomColors ? c2 : tpl.accent;
    var fontFam = (document.getElementById('nr-pc-font') || {}).value || 'Georgia, serif';
    var frameStyle = (document.getElementById('nr-pc-frame') || {}).value || 'auto';
    if (frameStyle === 'auto') frameStyle = tpl.frame || 'none';
    var zoomPct = (Number((document.getElementById('nr-pc-zoom') || {}).value) || 100) / 100;
    var posXPct = (Number((document.getElementById('nr-pc-posx') || {}).value) || 50) / 100;
    var posPct = (Number((document.getElementById('nr-pc-pos') || {}).value) || 50) / 100;
    var brandTxt = (document.getElementById('nr-pc-brand') || {}).value || 'The Rise.';

    ctx.fillStyle = bgCol;
    ctx.fillRect(0, 0, W, H);

    var tag = ((document.getElementById('nr-pc-tag') || {}).value || 'THE RISE BD').toUpperCase();
    var headline = (document.getElementById('nr-pc-headline') || {}).value || '';
    var sub = (document.getElementById('nr-pc-sub') || {}).value || '';
    var isLight = tpl.bg === '#FAF7F2' || tpl.bg === '#FFFFFF' || tpl.bg === '#F5F0E6' || tpl.bg === '#F8FAFC';

    function drawScaledBg(bx, by, bw, bh) {
      if (!pcLoadedImg || !pcLoadedImg.complete || !pcLoadedImg.naturalWidth) return;
      var iw = pcLoadedImg.naturalWidth, ih = pcLoadedImg.naturalHeight;
      var sc = Math.max(bw / iw, bh / ih) * zoomPct;
      var dw = iw * sc, dh = ih * sc;
      var dx = bx + (bw - dw) * posXPct;
      var dy = by + (bh - dh) * posPct;
      ctx.save();
      ctx.beginPath();
      ctx.rect(bx, by, bw, bh);
      ctx.clip();
      ctx.drawImage(pcLoadedImg, dx, dy, dw, dh);
      ctx.restore();
    }

    function drawFrameOverlay() {
      if (frameStyle === 'thin_gold') {
        ctx.strokeStyle = accCol;
        ctx.lineWidth = 4;
        ctx.strokeRect(28, 28, W - 56, H - 56);
      } else if (frameStyle === 'double_white') {
        ctx.strokeStyle = isLight ? 'rgba(17,24,39,0.55)' : 'rgba(255,255,255,0.65)';
        ctx.lineWidth = 3;
        ctx.strokeRect(22, 22, W - 44, H - 44);
        ctx.lineWidth = 1.5;
        ctx.strokeRect(34, 34, W - 68, H - 68);
      } else if (frameStyle === 'bold_black') {
        ctx.strokeStyle = isLight ? '#111827' : '#FFFFFF';
        ctx.lineWidth = 14;
        ctx.strokeRect(7, 7, W - 14, H - 14);
      } else if (frameStyle === 'corner_brackets') {
        ctx.strokeStyle = accCol;
        ctx.lineWidth = 5;
        var len = 46, m = 28;
        [[m, m, 1, 1], [W - m, m, -1, 1], [m, H - m, 1, -1], [W - m, H - m, -1, -1]].forEach(function (pt) {
          ctx.beginPath();
          ctx.moveTo(pt[0] + pt[2] * len, pt[1]);
          ctx.lineTo(pt[0], pt[1]);
          ctx.lineTo(pt[0], pt[1] + pt[3] * len);
          ctx.stroke();
        });
      }
    }

    function drawBrandHeader(bx, by) {
      if (pcLogoImg && pcLogoImg.complete && pcLogoImg.naturalWidth > 0) {
        var lh = 46;
        var lw = (pcLogoImg.naturalWidth / pcLogoImg.naturalHeight) * lh;
        ctx.drawImage(pcLogoImg, bx, by, lw, lh);
      } else {
        ctx.fillStyle = accCol;
        ctx.fillRect(bx, by, 10, 42);
        ctx.fillStyle = isLight && !(pcLoadedImg && pcLoadedImg.naturalWidth && tpl.mode !== 'fashion_frame' && tpl.mode !== 'split_bottom') ? tpl.fg : '#FFFFFF';
        ctx.font = 'bold 34px ' + fontFam;
        ctx.fillText(brandTxt, bx + 22, by + 33);
      }
    }

    if (tpl.mode === 'fashion_frame' || tpl.mode === 'minimal_light') {
      var padF = Math.round(W * 0.08);
      var imgH = Math.round(H * 0.56);
      ctx.fillStyle = '#E5E7EB';
      ctx.fillRect(padF, padF, W - padF * 2, imgH);
      drawScaledBg(padF, padF, W - padF * 2, imgH);
      ctx.fillStyle = accCol;
      ctx.font = 'bold 20px Inter, system-ui, sans-serif';
      ctx.fillText(tag, padF, padF + imgH + 54);
      ctx.fillStyle = tpl.fg;
      ctx.font = 'italic bold ' + (W > H ? 36 : 44) + 'px ' + fontFam;
      var fLines = wrapCanvasLines(ctx, headline, W - padF * 2).slice(0, 3);
      var fy = padF + imgH + 104;
      fLines.forEach(function (ln) { ctx.fillText(ln, padF, fy); fy += 52; });
      if (sub) {
        ctx.fillStyle = isLight ? '#4B5563' : 'rgba(255,255,255,0.8)';
        ctx.font = '500 22px Inter, system-ui, sans-serif';
        ctx.fillText(sub + ' · ' + brandTxt, padF, Math.min(fy + 8, H - 36));
      }
      drawFrameOverlay();
      return;
    }

    if (tpl.mode === 'fashion_cover') {
      drawScaledBg(0, 0, W, H);
      var gTop = ctx.createLinearGradient(0, 0, 0, H * 0.35);
      gTop.addColorStop(0, 'rgba(0,0,0,0.68)');
      gTop.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gTop;
      ctx.fillRect(0, 0, W, H * 0.35);
      var gBot = ctx.createLinearGradient(0, H * 0.42, 0, H);
      gBot.addColorStop(0, 'rgba(0,0,0,0)');
      gBot.addColorStop(1, 'rgba(0,0,0,0.9)');
      ctx.fillStyle = gBot;
      ctx.fillRect(0, H * 0.42, W, H * 0.58);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold ' + (W > H ? 70 : 88) + 'px ' + fontFam;
      var mastUp = brandTxt.toUpperCase();
      var mastW = ctx.measureText(mastUp).width;
      ctx.fillText(mastUp, (W - mastW) / 2, 126);

      var padC = Math.round(W * 0.075);
      ctx.fillStyle = accCol;
      ctx.font = 'bold 22px Inter, system-ui, sans-serif';
      ctx.fillText(tag, padC, H - 255);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'italic bold ' + (W > H ? 38 : 48) + 'px ' + fontFam;
      var cLines = wrapCanvasLines(ctx, headline, W - padC * 2).slice(0, 3);
      var cy = H - 200;
      cLines.forEach(function (ln) { ctx.fillText(ln, padC, cy); cy += 56; });
      if (sub) {
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.font = '500 22px Inter, system-ui, sans-serif';
        ctx.fillText(sub + '  ·  therisebd.com', padC, H - 52);
      }
      drawFrameOverlay();
      return;
    }

    /* News, Breaking, Center Spotlight, Quote, Briefing Split */
    var splitH = tpl.mode === 'split_bottom' ? Math.round(H * 0.52) : H;
    drawScaledBg(0, 0, W, splitH);
    if (pcLoadedImg && pcLoadedImg.naturalWidth && tpl.mode !== 'split_bottom') {
      var grad = ctx.createLinearGradient(0, H * 0.12, 0, H);
      grad.addColorStop(0, 'rgba(0,0,0,0.22)');
      grad.addColorStop(0.55, 'rgba(0,0,0,0.74)');
      grad.addColorStop(1, bgCol);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
    }

    var pad = Math.round(W * 0.068);
    drawBrandHeader(pad, pad);

    var tagY = tpl.mode === 'split_bottom' ? Math.round(H * 0.56) : (W > H ? Math.round(H * 0.40) : Math.round(H * 0.53));
    if (tpl.mode === 'quote') tagY = Math.round(H * 0.36);
    ctx.font = 'bold 22px Inter, system-ui, sans-serif';
    var tagW = ctx.measureText(tag).width + 32;
    ctx.fillStyle = accCol;
    ctx.fillRect(pad, tagY, tagW, 40);
    ctx.fillStyle = '#111827';
    if (tpl.mode === 'breaking') ctx.fillStyle = '#FFFFFF';
    ctx.fillText(tag, pad + 16, tagY + 28);

    ctx.fillStyle = tpl.fg;
    var headSize = W > H ? 42 : 52;
    ctx.font = 'bold ' + headSize + 'px ' + fontFam;
    var lines = wrapCanvasLines(ctx, tpl.mode === 'quote' ? ('“' + headline + '”') : headline, W - pad * 2).slice(0, 4);
    var curY = tagY + 94;
    lines.forEach(function (ln) {
      ctx.fillText(ln, pad, curY);
      curY += Math.round(headSize * 1.24);
    });

    if (sub) {
      ctx.fillStyle = isLight ? '#4B5563' : 'rgba(255,255,255,0.84)';
      ctx.font = '500 24px Inter, system-ui, sans-serif';
      ctx.fillText(sub, pad, Math.min(curY + 14, H - 96));
    }

    ctx.fillStyle = tpl.bar;
    ctx.fillRect(0, H - 64, W, 64);
    ctx.fillStyle = (tpl.bar === '#F3F4F6' || tpl.bar === '#E2E8F0') ? '#111827' : '#FFFFFF';
    ctx.font = '600 22px Inter, system-ui, sans-serif';
    ctx.fillText('therisebd.com', pad, H - 24);
    var dateTxt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date());
    var dw2 = ctx.measureText(dateTxt).width;
    ctx.fillText(dateTxt, W - pad - dw2, H - 24);
    drawFrameOverlay();
  }

  (function initPhotoCardStudio() {
    var tplGrid = document.getElementById('nr-pc-templates');
    var catRow = document.getElementById('nr-pc-cats');
    if (!tplGrid) return;

    var cats = ['All', 'Fashion & Vogue', 'Editorial News', 'Breaking', 'Quotes', 'Spotlights', 'Business & Tech', 'Special'];
    function renderTplGallery() {
      var list = activePcCat === 'All' ? PC_TEMPLATES : PC_TEMPLATES.filter(function (t) { return t.cat === activePcCat; });
      var cntEl = document.getElementById('nr-pc-tpl-count');
      if (cntEl) afterCommit(function () { cntEl.textContent = list.length + ' Templates'; });
      tplGrid.innerHTML = list.map(function (t) {
        var isLightT = t.bg === '#FAF7F2' || t.bg === '#FFFFFF' || t.bg === '#F5F0E6' || t.bg === '#F8FAFC';
        var bgGrad = isLightT
          ? 'linear-gradient(180deg, rgba(0,0,0,0.06) 0%, ' + t.bg + ' 58%)'
          : 'linear-gradient(180deg, rgba(15,23,42,0.35) 0%, ' + t.bg + ' 72%)';
        var frameCss = t.frame === 'thin_gold' ? 'border:1.5px solid ' + t.accent + ';'
          : (t.frame === 'bold_black' ? 'border:3px solid ' + t.fg + ';'
          : (t.frame === 'double_white' ? 'box-shadow:inset 0 0 0 2px rgba(255,255,255,.45);' : ''));
        return '<button type="button" class="nr-pc-tpl-btn' + (activePcTpl.id === t.id ? ' active' : '') + '" data-pc-tpl="' + esc(t.id) + '">' +
          '<div class="nr-pc-mini" style="background:' + bgGrad + ';background-color:' + t.bg + ';color:' + t.fg + ';' + frameCss + '">' +
            '<div class="nr-pc-mini-top">THE RISE.</div>' +
            '<div class="nr-pc-mini-mid">' +
              '<span class="nr-pc-mini-badge" style="background:' + t.accent + ';color:' + (t.mode === 'breaking' ? '#fff' : '#111827') + '">' + esc(t.cat) + '</span>' +
              '<div class="nr-pc-mini-head">Headline <span style="color:' + t.accent + '">Story</span> Card</div>' +
            '</div>' +
            '<div class="nr-pc-mini-foot" style="background:' + t.bar + ';color:' + ((t.bar === '#F3F4F6' || t.bar === '#E2E8F0') ? '#111827' : '#fff') + '">therisebd.com</div>' +
          '</div>' +
          '<span>' + esc(t.label) + '</span></button>';
      }).join('');
      tplGrid.querySelectorAll('[data-pc-tpl]').forEach(function (b) {
        b.addEventListener('click', guarded(function () {
          activePcTpl = PC_TEMPLATES.find(function (t) { return t.id === b.getAttribute('data-pc-tpl'); }) || PC_TEMPLATES[0];
          var c1El = document.getElementById('nr-pc-c1');
          var c2El = document.getElementById('nr-pc-c2');
          if (c1El) { c1El.value = activePcTpl.bg; delete c1El.dataset.touched; }
          if (c2El) { c2El.value = activePcTpl.accent; }
          renderTplGallery();
          drawPhotoCard();
        }));
      });
    }

    if (catRow) {
      catRow.innerHTML = cats.map(function (c) {
        return '<button type="button" class="nr-pc-cat-btn' + (c === activePcCat ? ' active' : '') + '" data-pc-cat="' + esc(c) + '">' + esc(c) + '</button>';
      }).join('');
      catRow.querySelectorAll('[data-pc-cat]').forEach(function (b) {
        b.addEventListener('click', guarded(function () {
          activePcCat = b.getAttribute('data-pc-cat');
          catRow.querySelectorAll('.nr-pc-cat-btn').forEach(function (x) { x.classList.remove('active'); });
          b.classList.add('active');
          renderTplGallery();
        }));
      });
    }
    renderTplGallery();

    function loadPcImage(src, isLogo) {
      if (!src) {
        if (isLogo) pcLogoImg = null; else pcLoadedImg = null;
        drawPhotoCard();
        return;
      }
      var img = new Image();
      if (!src.startsWith('data:')) img.crossOrigin = 'anonymous';
      img.onload = function () { if (isLogo) pcLogoImg = img; else pcLoadedImg = img; drawPhotoCard(); };
      img.onerror = function () { if (isLogo) pcLogoImg = null; else pcLoadedImg = null; drawPhotoCard(); };
      img.src = src;
    }

    var sizeSel = document.getElementById('nr-pc-size');
    var customSizeRow = document.getElementById('nr-pc-custom-size-row');
    if (sizeSel) sizeSel.addEventListener('change', guarded(function () {
      if (customSizeRow) customSizeRow.hidden = sizeSel.value !== 'custom';
      drawPhotoCard();
    }));
    ['nr-pc-cw', 'nr-pc-ch', 'nr-pc-font', 'nr-pc-frame', 'nr-pc-tag', 'nr-pc-headline', 'nr-pc-sub', 'nr-pc-brand'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) { el.addEventListener('input', drawPhotoCard); el.addEventListener('change', drawPhotoCard); }
    });
    ['nr-pc-c1', 'nr-pc-c2'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('input', function () {
        document.getElementById('nr-pc-c1').dataset.touched = '1';
        drawPhotoCard();
      });
    });
    var zoomEl = document.getElementById('nr-pc-zoom');
    if (zoomEl) zoomEl.addEventListener('input', function () {
      var zv = document.getElementById('nr-pc-zoom-val');
      if (zv) afterCommit(function () { zv.textContent = zoomEl.value + '%'; });
      drawPhotoCard();
    });
    var posXEl = document.getElementById('nr-pc-posx');
    if (posXEl) posXEl.addEventListener('input', function () {
      var pxv = document.getElementById('nr-pc-posx-val');
      if (pxv) afterCommit(function () { pxv.textContent = posXEl.value + '%'; });
      drawPhotoCard();
    });
    var posEl = document.getElementById('nr-pc-pos');
    if (posEl) posEl.addEventListener('input', function () {
      var pv = document.getElementById('nr-pc-pos-val');
      if (pv) afterCommit(function () { pv.textContent = posEl.value + '%'; });
      drawPhotoCard();
    });

    var pcUrlIn = document.getElementById('nr-pc-img-url');
    if (pcUrlIn) pcUrlIn.addEventListener('input', function () { loadPcImage(pcUrlIn.value.trim(), false); });
    var pcFileIn = document.getElementById('nr-pc-img-file');
    if (pcFileIn) pcFileIn.addEventListener('change', guarded(function () {
      var f = pcFileIn.files && pcFileIn.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () { if (pcUrlIn) pcUrlIn.value = ''; loadPcImage(reader.result, false); };
      reader.readAsDataURL(f);
    }));
    var pcLogoIn = document.getElementById('nr-pc-logo-file');
    var pcLogoClear = document.getElementById('nr-pc-logo-clear');
    if (pcLogoIn) pcLogoIn.addEventListener('change', guarded(function () {
      var f = pcLogoIn.files && pcLogoIn.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () {
        if (pcLogoClear) pcLogoClear.hidden = false;
        loadPcImage(reader.result, true);
      };
      reader.readAsDataURL(f);
    }));
    if (pcLogoClear) pcLogoClear.addEventListener('click', guarded(function () {
      pcLogoImg = null;
      if (pcLogoIn) pcLogoIn.value = '';
      pcLogoClear.hidden = true;
      drawPhotoCard();
    }));
    var autofill = document.getElementById('nr-pc-autofill');
    if (autofill) autofill.addEventListener('change', guarded(function () {
      var val = autofill.value;
      if (!val) return;
      var parts = val.split(':');
      var kind = parts[0];
      var id = parts.slice(1).join(':');
      if (kind === 'art' && typeof newsArticles !== 'undefined') {
        var a = newsArticles.find(function (x) { return x.id === id; });
        if (a) {
          document.getElementById('nr-pc-tag').value = a.topic || 'THE RISE BD';
          document.getElementById('nr-pc-headline').value = a.headline || '';
          document.getElementById('nr-pc-sub').value = 'By ' + (a.author || 'The Rise Editorial');
          if (pcUrlIn) pcUrlIn.value = a.image || '';
          loadPcImage(a.image || '');
        }
      } else if (kind === 'story' && typeof stories !== 'undefined') {
        var s = stories.find(function (x) { return x.id === id; });
        if (s) {
          document.getElementById('nr-pc-tag').value = 'SPOTLIGHT · ' + (s.category || 'ACHIEVER');
          document.getElementById('nr-pc-headline').value = s.name + ': ' + s.achievement;
          document.getElementById('nr-pc-sub').value = s.headline || '';
          if (pcUrlIn) pcUrlIn.value = s.localImage || '';
          loadPcImage(s.localImage || '');
        }
      }
    }));

    var dlBtn = document.getElementById('nr-pc-download');
    if (dlBtn) dlBtn.addEventListener('click', guarded(function () {
      var canvas = document.getElementById('nr-pc-canvas');
      if (!canvas) return;
      try {
        var a = document.createElement('a');
        a.download = 'the-rise-card-' + Date.now() + '.png';
        a.href = canvas.toDataURL('image/png');
        a.click();
      } catch (e) {
        alert('Tip: For external URLs that block canvas export, upload the photo directly from your device.');
      }
    }));

    var toArtBtn = document.getElementById('nr-pc-to-article');
    if (toArtBtn) toArtBtn.addEventListener('click', guarded(function () {
      var canvas = document.getElementById('nr-pc-canvas');
      document.getElementById('nr-art-headline').value = (document.getElementById('nr-pc-headline') || {}).value || '';
      try {
        if (canvas) document.getElementById('nr-art-image').value = canvas.toDataURL('image/png');
      } catch (e) {}
      switchTab('articles');
    }));

    drawPhotoCard();
  })();

  function publishAcceptedArticle(id) {
    var pub = nr.acceptArticle(id);
    if (!pub || !pub.id) throw new Error('This article submission no longer exists. Refresh the queue before publishing.');
    var st = nr.load();
    st.deletedArticleIds = (st.deletedArticleIds || []).filter(function (x) { return x !== pub.id; });
    nr.save(st);
    if (typeof newsArticles !== 'undefined') {
      var aIdx = newsArticles.findIndex(function (x) { return x.id === pub.id; });
      if (aIdx !== -1) newsArticles[aIdx] = pub; else newsArticles.unshift(pub);
    }
    sbSaveSetting('deletedArticleIds', st.deletedArticleIds);
    sbUpsertArticle(pub);
    sbRest('article_submissions?id=eq.' + encodeURIComponent(id), { method: 'PATCH', body: { status: 'published' } });
    return pub;
  }

  function publishAcceptedNomination(id) {
    var pub = nr.acceptNomination(id);
    if (!pub || !pub.id) throw new Error('This nomination no longer exists. Refresh the queue before publishing.');
    var st = nr.load();
    st.deletedStoryIds = (st.deletedStoryIds || []).filter(function (x) { return x !== pub.id; });
    if (st.featuredSpotlightId === pub.id && !pub.isFeatured) st.featuredSpotlightId = '';
    nr.save(st);
    if (typeof stories !== 'undefined') {
      var sIdx = stories.findIndex(function (x) { return x.id === pub.id; });
      if (sIdx !== -1) stories[sIdx] = pub; else stories.unshift(pub);
    }
    sbSaveSetting('deletedStoryIds', st.deletedStoryIds);
    sbUpsertSpotlight(pub, !!pub.isFeatured);
    sbRest('nomination_submissions?id=eq.' + encodeURIComponent(id), { method: 'PATCH', body: { status: 'published' } });
    return pub;
  }

  function openSubmissionReview(kind, id) {
    var st = nr.load();
    var item = kind === 'article'
      ? (st.articlesQueue || []).find(function (x) { return x.id === id; })
      : (st.nominationsQueue || []).find(function (x) { return x.id === id; });
    if (!item) return;
    var modal = document.getElementById('nr-sub-review-modal');
    if (!modal) return;
    document.getElementById('nr-sr-id').value = id;
    document.getElementById('nr-sr-kind').value = kind;
    afterCommit(function () { document.getElementById('nr-sr-badge').textContent = kind === 'article' ? 'ARTICLE SUBMISSION' : 'SPOTLIGHT NOMINATION'; });
    afterCommit(function () { document.getElementById('nr-sr-title').textContent = kind === 'article' ? 'Review & Edit Article' : 'Review & Edit Spotlight'; });
    afterCommit(function () {
      var att = (item.attachments || []).map(function (f) { return (f.purpose || 'photo') + ': ' + (f.name || 'file'); }).join(', ');
      document.getElementById('nr-sr-meta').textContent = kind === 'article'
        ? ['By ' + (item.author || ''), item.affiliation, item.email, item.whatsapp, item.city,
           item.topic, item.submittedAt ? fmtDate(item.submittedAt) : '', att ? 'Files: ' + att : '']
            .filter(Boolean).join(' · ')
        : ['Contact: ' + (item.email || ''), item.whatsapp, item.address, item.category,
           item.headline ? 'Headline: ' + item.headline : '',
           item.submittedAt ? fmtDate(item.submittedAt) : '', att ? 'Files: ' + att : '']
            .filter(Boolean).join(' · ');
    });
    document.getElementById('nr-sr-headline').value = kind === 'article' ? (item.headline || '') : (item.name || '');
    document.getElementById('nr-sr-dek').value = kind === 'article' ? (item.dek || '') : (item.achievement || '');
    document.getElementById('nr-sr-cat').value = kind === 'article' ? (item.topic || '') : (item.category || '');
    document.getElementById('nr-sr-source').value = kind === 'article' ? (item.sources || '') : (item.proofLink || '');
    document.getElementById('nr-sr-image').value = kind === 'article' ? (item.image || '') : (item.localImage || '');
    document.getElementById('nr-sr-body').value = item.bodyText || '';
    afterCommit(function () { document.getElementById('nr-sr-msg').textContent = ''; });
    modal.querySelector('button[type=submit]').hidden = currentUser.role === 'Moderator';
    var rejBtnEl = document.getElementById('nr-sr-reject');
    if (rejBtnEl) {
      var isPublishedItem = item.status === 'published';
      rejBtnEl.hidden = currentUser.role === 'Moderator' && isPublishedItem;
      rejBtnEl.textContent = isPublishedItem ? 'Reject & Unpublish' : 'Reject';
    }
    var oldFiles = modal.querySelector('.nr-submission-files'); if (oldFiles) oldFiles.remove();
    if (item.attachments && item.attachments.length) {
      var box = document.createElement('div'); box.className = 'nr-submission-files';
      var button = document.createElement('button'); button.type = 'button'; button.className = 'nr-btn'; button.textContent = 'View uploaded files (' + item.attachments.length + ')';
      button.onclick = async function () {
        button.disabled = true;
        try { var token = await sbReady().getAccessToken(); var response = await fetch('/api/submission-files', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ kind: kind, id: id }) }); var result = await response.json(); if (!response.ok) throw new Error(result.error); box.replaceChildren(); result.files.forEach(function (file) { var link = document.createElement('a'); link.href = file.url; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = file.purpose + ': ' + file.name; box.append(link); }); }
        catch (err) { button.disabled = false; button.textContent = err.message + ' — retry'; }
      }; box.append(button); modal.querySelector('form').prepend(box);
    }
    modal.hidden = false;
  }

  (function initSubmissionReviewModal() {
    var modal = document.getElementById('nr-sub-review-modal');
    var form = document.getElementById('nr-sr-form');
    if (!modal || !form) return;
    var closeBtn = document.getElementById('nr-sr-cancel');
    if (closeBtn) closeBtn.addEventListener('click', guarded(function () { modal.hidden = true; }));
    modal.addEventListener('click', guarded(function (ev) { if (ev.target === modal) modal.hidden = true; }));

    var imgFile = document.getElementById('nr-sr-img-file');
    if (imgFile) imgFile.addEventListener('change', guarded(function () {
      var f = imgFile.files && imgFile.files[0];
      if (!f) return;
      return uploadFileToMedia(f, function (url) {
        document.getElementById('nr-sr-image').value = url;
      }, document.getElementById('nr-sr-msg'));
    }));

    function saveReviewDraft() {
      var id = document.getElementById('nr-sr-id').value;
      var kind = document.getElementById('nr-sr-kind').value;
      var st = nr.load();
      var item = kind === 'article'
        ? (st.articlesQueue || []).find(function (x) { return x.id === id; })
        : (st.nominationsQueue || []).find(function (x) { return x.id === id; });
      if (!item) return null;
      if (kind === 'article') {
        item.headline = document.getElementById('nr-sr-headline').value.trim();
        item.dek = document.getElementById('nr-sr-dek').value.trim();
        item.topic = document.getElementById('nr-sr-cat').value.trim() || item.topic;
        item.sources = document.getElementById('nr-sr-source').value.trim();
        item.image = document.getElementById('nr-sr-image').value.trim();
        item.bodyText = document.getElementById('nr-sr-body').value.trim();
        sbRest('article_submissions?id=eq.' + encodeURIComponent(id), {
          method: 'PATCH',
          body: { headline: item.headline, dek: item.dek, topic: item.topic, sources: item.sources, image_url: item.image, body_text: item.bodyText }
        });
      } else {
        item.name = document.getElementById('nr-sr-headline').value.trim();
        item.achievement = document.getElementById('nr-sr-dek').value.trim();
        item.category = document.getElementById('nr-sr-cat').value.trim() || item.category;
        item.proofLink = document.getElementById('nr-sr-source').value.trim();
        item.localImage = document.getElementById('nr-sr-image').value.trim();
        item.bodyText = document.getElementById('nr-sr-body').value.trim();
        sbRest('nomination_submissions?id=eq.' + encodeURIComponent(id), {
          method: 'PATCH',
          body: { name: item.name, achievement: item.achievement, category: item.category, proof_link: item.proofLink, image_url: item.localImage, body_text: item.bodyText }
        });
      }
      nr.save(st);
      return { id: id, kind: kind };
    }

    var saveBtn = document.getElementById('nr-sr-save');
    if (saveBtn) saveBtn.addEventListener('click', guarded(function () {
      saveReviewDraft();
      afterCommit(function () { document.getElementById('nr-sr-msg').textContent = 'Draft changes saved!'; });
      renderAll();
    }));

    var rejBtn = document.getElementById('nr-sr-reject');
    if (rejBtn) rejBtn.addEventListener('click', guarded(function () {
      var id = document.getElementById('nr-sr-id').value;
      var kind = document.getElementById('nr-sr-kind').value;
      if (kind === 'article') rejectArticleSubmission(id);
      else rejectNominationSubmission(id);
      modal.hidden = true;
      renderAll();
    }));

    form.addEventListener('submit', guarded(function (e) {
      e.preventDefault();
      requireNotModerator('publish submissions');
      var info = saveReviewDraft();
      if (!info) return;
      if (info.kind === 'article') publishAcceptedArticle(info.id);
      else publishAcceptedNomination(info.id);
      afterCommit(function () { document.getElementById('nr-sr-msg').textContent = 'Published live to therisebd.com!'; });
      renderAll();
      afterCommit(function () { setTimeout(function () { modal.hidden = true; }, 800); });
    }));
  })();

  // Each editor tab owns its working cache; public pages refresh only after a confirmed commit.
})();
