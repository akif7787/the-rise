"use strict";

/* ============================================================================
   The Rise — Admin Activity Log (dashboard only, Admin-only viewing)
   ----------------------------------------------------------------------------
   Loaded by site-bootstrap.js on the newsroom page BEFORE newsroom.js.
   newsroom.js calls the small hooks exposed on window.RiseAdminLog:
     onUnlock(user) / onLock() / endSession(reason)
     logOperations(operations, beforeState)  after a successful dashboard save
     logAction(summary, targetType, targetId, targetTitle, details)
     loadLog()                               when the Log tab opens
     applyLogTabVisibility(role)             Admin sees the tab, others don't

   Who/when/how-long: log_session_start() on entering the dashboard (once
   per browser tab session, sessionStorage guard), heartbeat every 60s and
   on visibility return, log_session_end() on logout and best-effort on
   tab close (fetch keepalive). If the tab is closed and the end call does
   not land, duration = last heartbeat - start and is shown as approximate.

   Everything done: summaries are derived from the exact operations payload
   sent to newsroom_apply_changes_v2, so new dashboard saves are covered
   automatically. Explicit events (force sync, comment moderation, team
   add/remove, exports) are logged from their own code paths in newsroom.js.

   Identity is never trusted from the client: the RPCs derive name/email/
   role server-side from auth.uid()/JWT email + team_roles. Reading the log
   is Admin-only in the UI *and* in database RLS
   (migrations/20261216_admin_activity_log.sql).

   Graceful before the migration runs: every log RPC failure is silent
   (console only) and the Log tab shows a "setup pending" note instead of
   breaking the dashboard. No secrets/passwords are ever logged: summaries
   carry titles/names and small safe details only.
   ========================================================================== */
(function () {
  var SESSION_KEY = 'rise_adminlog_session';
  var HEARTBEAT_MS = 60000;
  var PAGE_SIZE = 200;
  var SESSION_PAGE = 50;

  var currentUser = null;
  var sessionId = null;
  var heartbeatTimer = null;
  var startInFlight = null;
  var cachedToken = null;
  var setupWarned = false;

  var logOffset = 0;
  var logRows = [];
  var logBusy = false;
  var logHasMore = false;

  /* ------------------------------------------------------------------ */
  /* Pure helpers (also unit-tested in Node)                             */
  /* ------------------------------------------------------------------ */
  function esc(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function canSeeLog(role) { return role === 'Admin'; }

  function fmtDhaka(iso) {
    if (!iso) return '';
    try {
      return new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit', hour12: true
      }).format(new Date(iso)) + ' (Dhaka)';
    } catch (e) { return String(iso); }
  }
  function dhakaDateKey(iso) {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit'
      }).format(new Date(iso));
    } catch (e) { return String(iso || '').slice(0, 10); }
  }
  function formatDuration(ms) {
    if (!isFinite(ms) || ms < 0) ms = 0;
    var s = Math.round(ms / 1000);
    if (s < 60) return s + 's';
    var m = Math.floor(s / 60); s = s % 60;
    if (m < 60) return m + 'm' + (s ? ' ' + s + 's' : '');
    var h = Math.floor(m / 60); m = m % 60;
    if (h < 24) return h + 'h' + (m ? ' ' + m + 'm' : '');
    var d = Math.floor(h / 24); h = h % 24;
    return d + 'd' + (h ? ' ' + h + 'h' : '');
  }
  /* Duration of one session row. ended_at = clean logout/tab-close;
     otherwise last_seen_at (heartbeat) is the best end we have, so the
     duration is approximate — unless the heartbeat is fresh, in which
     case the person is probably still in the dashboard. */
  function sessionDuration(row, nowMs) {
    var start = Date.parse(row && row.created_at || '');
    var ended = row && row.ended_at ? Date.parse(row.ended_at) : NaN;
    var seen = row && row.last_seen_at ? Date.parse(row.last_seen_at) : NaN;
    if (!isFinite(start)) return { ms: 0, approx: true, active: false, label: '—' };
    if (isFinite(ended)) {
      return { ms: Math.max(0, ended - start), approx: false, active: false, label: formatDuration(ended - start) };
    }
    var end = isFinite(seen) ? seen : start;
    var now = typeof nowMs === 'number' ? nowMs : Date.now();
    var active = isFinite(seen) && (now - seen) < 150000;
    var ms = Math.max(0, (active ? now : end) - start);
    return {
      ms: ms, approx: true, active: active,
      label: active ? ('Active now · ' + formatDuration(ms) + ' so far')
        : ('≈ ' + formatDuration(ms) + ' (approx.)')
    };
  }

  function titleOf(item, fields) {
    if (!item) return '';
    for (var i = 0; i < fields.length; i++) {
      if (item[fields[i]]) return String(item[fields[i]]);
    }
    return '';
  }
  function findById(list, id) {
    if (!Array.isArray(list) || id == null) return null;
    for (var i = 0; i < list.length; i++) {
      if (list[i] && String(list[i].id) === String(id)) return list[i];
    }
    return null;
  }

  var KIND_LABELS = {
    article: 'article', story: 'spotlight', author: 'author', adCampaign: 'ad campaign',
    subscriber: 'subscriber', customSection: 'homepage section', teamMember: 'team member',
    collab: 'collaboration', jobCircular: 'job circular', ambassadorCircular: 'ambassador circular',
    applicant: 'contact message', submission: 'article submission',
    articleSubmission: 'article submission', nominationSubmission: 'nomination',
    nomination: 'nomination'
  };
  var SETTING_LABELS = {
    hideAdPlacements: 'hideAdPlacements (ads hidden/shown)',
    maintenanceMode: 'maintenanceMode',
    popup: 'popup',
    articleCategories: 'articleCategories',
    tickerItems: 'tickerItems',
    socialLinks: 'socialLinks',
    customSections: 'customSections (homepage sections)',
    jobCirculars: 'jobCirculars (careers)',
    ambassadorCirculars: 'ambassadorCirculars',
    campaigns: 'campaigns (newsletter campaigns)',
    riseSelectIds: 'riseSelectIds (The Rise Select)',
    partnershipConfig: 'partnershipConfig',
    aboutLeadershipConfig: 'aboutLeadershipConfig (About page leadership)'
  };
  /* Tombstone/mirror settings that only ever ride along with a real action;
     logging them separately would double-count one click. */
  var AUX_SETTINGS = { deletedArticleIds: 1, deletedStoryIds: 1, deletedAuthorIds: 1 };

  function settingSummary(key, value, before) {
    var label = SETTING_LABELS[key] || key;
    var extra = '';
    var details = { setting_key: key };
    if (key === 'hideAdPlacements') {
      extra = value ? ' = true — ad placements hidden' : ' = false — ad placements shown';
      details.value = !!value;
    } else if (key === 'maintenanceMode') {
      var on = !!(value && value.enabled);
      extra = on ? ' = ON' + (value.launchDate ? ' (launch ' + value.launchDate + ')' : '') : ' = OFF';
      details.value = { enabled: on, launchDate: (value && value.launchDate) || '' };
    } else if (key === 'popup') {
      var has = !!(value && typeof value === 'object');
      extra = has ? ' set' + (value.title ? ': ' + value.title : '') : ' cleared';
      details.value = has ? { title: value.title || '' } : null;
    } else if (key === 'articleCategories' && Array.isArray(value)) {
      var prevCats = before && Array.isArray(before.articleCategories) ? before.articleCategories : [];
      var added = value.filter(function (c) { return prevCats.indexOf(c) === -1; });
      var removed = prevCats.filter(function (c) { return value.indexOf(c) === -1; });
      var parts = [];
      if (added.length) parts.push('added: ' + added.join(', '));
      if (removed.length) parts.push('removed: ' + removed.join(', '));
      extra = parts.length ? ' (' + parts.join('; ') + ')' : '';
      details.value = { added: added, removed: removed, total: value.length };
    } else if (key === 'campaigns' && Array.isArray(value)) {
      var prevCamps = before && Array.isArray(before.campaigns) ? before.campaigns : [];
      var newest = value.find(function (c) {
        return c && !prevCamps.some(function (p) { return p && String(p.id) === String(c.id); });
      }) || value[0];
      extra = newest ? ': ' + (newest.subject || newest.headline || 'campaign') +
        (newest.status ? ' (' + newest.status + ')' : '') : '';
      details.value = { count: value.length, subject: newest ? (newest.subject || '') : '',
        status: newest ? (newest.status || '') : '' };
    } else if (Array.isArray(value)) {
      extra = ' (' + value.length + ' item' + (value.length === 1 ? '' : 's') + ')';
      details.value = { count: value.length };
    } else if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
      extra = ' = ' + String(value).slice(0, 80);
      details.value = value;
    }
    return { action: 'Changed setting: ' + label + extra, details: details };
  }

  /* Derive human-readable log entries from one dashboard save.
     operations: [{table, method, id, conflict, data}] exactly as sent to
     newsroom_apply_changes_v2. before: dashboard state before the action
     (used to name deleted/edited items whose payload has no title).
     One UI click often sends several operations (delete = recycle-bin
     setting + tombstone + DELETE row); those are coalesced into the one
     meaningful entry so the log reads like what the person did. */
  function summarizeOperations(operations, before) {
    var ops = Array.isArray(operations) ? operations.filter(Boolean) : [];
    before = before && typeof before === 'object' ? before : {};
    var out = [];
    function push(action, targetType, targetId, targetTitle, details) {
      out.push({
        action: String(action || '').slice(0, 500),
        target_type: targetType || 'dashboard',
        target_id: targetId == null ? null : String(targetId).slice(0, 200),
        target_title: targetTitle ? String(targetTitle).slice(0, 500) : null,
        details: details || {}
      });
    }
    function settingOp(key) {
      return ops.find(function (op) {
        return (op.table === 'site_settings' || op.table === 'newsroom_settings') &&
          op.data && op.data.key === key;
      }) || null;
    }
    function opTitle(op, list, fields) {
      var fromData = titleOf(op.data, fields);
      if (fromData) return fromData;
      var id = op.id || (op.data && op.data.id);
      return titleOf(findById(list, id), fields);
    }

    /* --- Recycle Bin moves: added = deleted-to-bin, removed = restore/purge */
    var binOp = settingOp('recycleBin');
    var binBefore = Array.isArray(before.recycleBin) ? before.recycleBin : [];
    var binAfter = binOp && Array.isArray(binOp.data.value) ? binOp.data.value : null;
    var binAdded = [], binRemoved = [];
    if (binAfter) {
      var beforeIds = {}, afterIds = {};
      binBefore.forEach(function (e) { if (e && e.id) beforeIds[e.id] = e; });
      binAfter.forEach(function (e) { if (e && e.id) afterIds[e.id] = e; });
      binAdded = binAfter.filter(function (e) { return e && e.id && !beforeIds[e.id]; });
      binRemoved = binBefore.filter(function (e) { return e && e.id && !afterIds[e.id]; });
    }
    var nonSettingOps = ops.filter(function (op) {
      return op.table !== 'site_settings' && op.table !== 'newsroom_settings';
    });
    var otherSettingKeys = ops.filter(function (op) {
      return (op.table === 'site_settings' || op.table === 'newsroom_settings') &&
        op.data && op.data.key !== 'recycleBin' && !AUX_SETTINGS[op.data.key];
    }).map(function (op) { return op.data.key; });

    if (binRemoved.length && !binAdded.length) {
      var isRestore = nonSettingOps.length > 0 || otherSettingKeys.length > 0;
      if (isRestore) {
        binRemoved.forEach(function (e) {
          push('Restored from Recycle Bin: ' + (e.label || 'item') +
            ' (' + (KIND_LABELS[e.kind] || e.kind || 'item') + ')',
            'recycle_bin', e.item && e.item.id, e.label, { kind: e.kind || '' });
        });
        return out; /* the accompanying upsert/settings are the restore itself */
      }
      if (binAfter && binAfter.length === 0 && binRemoved.length > 1) {
        push('Emptied Recycle Bin (' + binRemoved.length + ' items permanently deleted)',
          'recycle_bin', null, null, { count: binRemoved.length });
      } else {
        binRemoved.forEach(function (e) {
          push('Permanently deleted from Recycle Bin: ' + (e.label || 'item') +
            ' (' + (KIND_LABELS[e.kind] || e.kind || 'item') + ')',
            'recycle_bin', e.item && e.item.id, e.label, { kind: e.kind || '' });
        });
      }
      return out;
    }

    /* Submission accept/reject coalescing (status PATCH + publish/delete). */
    var consumed = {};
    function consumeWhere(fn) {
      ops.forEach(function (op, i) { if (fn(op)) consumed[i] = true; });
    }
    ops.forEach(function (op, i) {
      var isArtSub = op.table === 'article_submissions';
      var isNomSub = op.table === 'nomination_submissions';
      if (!isArtSub && !isNomSub) return;
      var status = op.data && op.data.status;
      if (op.method !== 'PATCH' || (status !== 'published' && status !== 'rejected')) return;
      var list = isArtSub ? before.articlesQueue : before.nominationsQueue;
      var title = opTitle(op, list, isArtSub ? ['headline'] : ['name', 'headline']);
      var noun = isArtSub ? 'article submission' : 'nomination';
      if (status === 'published') {
        push('Accepted & published ' + noun + ': ' + (title || op.id || ''),
          isArtSub ? 'article_submission' : 'nomination', op.id, title,
          { table: op.table, method: op.method, status: status });
        /* The published row upsert is part of accepting, not a separate post. */
        consumeWhere(function (o) {
          return (o.table === 'news_articles' || o.table === 'spotlights') &&
            o.method === 'POST' && o.data && String(o.data.id) === String(op.id);
        });
      } else {
        var alsoDeleted = ops.some(function (o) {
          return (o.table === 'news_articles' || o.table === 'spotlights') &&
            o.method === 'DELETE' && String(o.id) === String(op.id);
        });
        push('Rejected ' + noun + ': ' + (title || op.id || '') +
          (alsoDeleted ? ' (also unpublished the live item)' : ''),
          isArtSub ? 'article_submission' : 'nomination', op.id, title,
          { table: op.table, method: op.method, status: status, unpublished: alsoDeleted });
        consumeWhere(function (o) {
          return (o.table === 'news_articles' || o.table === 'spotlights') &&
            o.method === 'DELETE' && String(o.id) === String(op.id);
        });
      }
      consumed[i] = true;
    });

    /* Category rename/add/delete touches many rows; one entry covers it. */
    var catOp = settingOp('articleCategories');
    if (catOp) {
      consumeWhere(function (op) {
        if (op.method !== 'PATCH' || !op.data) return false;
        var keys = Object.keys(op.data);
        return keys.length > 0 && keys.every(function (k) {
          return ['topic', 'category', 'cats', 'topics'].indexOf(k) !== -1;
        });
      });
    }
    /* Author rename propagates the byline to articles; one entry covers it. */
    if (ops.some(function (op) { return op.table === 'authors' && op.method === 'POST'; })) {
      consumeWhere(function (op) {
        if (op.table !== 'news_articles' || op.method !== 'PATCH' || !op.data) return false;
        var keys = Object.keys(op.data);
        return keys.length > 0 && keys.every(function (k) { return k === 'author' || k === 'author_id'; });
      });
    }
    /* partnershipConfig mirrors hideAdPlacements/maintenanceMode as a
       fallback; when the real setting is in the same save, skip the mirror. */
    var mirrorSuppress = !!(settingOp('hideAdPlacements') || settingOp('maintenanceMode'));

    var binAddedIds = {};
    binAdded.forEach(function (e) { if (e.item && e.item.id) binAddedIds[String(e.item.id)] = e; });
    var coveredBinIds = {};

    ops.forEach(function (op, i) {
      if (consumed[i]) return;
      var table = op.table || '';
      var method = op.method || 'POST';
      var data = op.data && typeof op.data === 'object' ? op.data : {};
      var id = op.id || data.id || null;
      var inBin = id != null && !!binAddedIds[String(id)];
      if (inBin) coveredBinIds[String(id)] = true;
      var binNote = inBin ? ' (moved to Recycle Bin)' : '';
      var fields = Object.keys(data).filter(function (k) { return k !== 'value'; });
      var base = { table: table, method: method, fields: fields.slice(0, 20) };

      if (table === 'site_settings' || table === 'newsroom_settings') {
        var key = data.key || '';
        if (key === 'recycleBin' || AUX_SETTINGS[key]) return;
        if (key === 'partnershipConfig' && mirrorSuppress) return;
        /* A settings list shrinking because an item went to the bin is
           covered by the bin entry below, not a separate settings change. */
        if (binAdded.length && ['customSections', 'jobCirculars', 'ambassadorCirculars', 'partnershipConfig'].indexOf(key) !== -1) return;
        if (key === 'riseSelectIds' && nonSettingOps.length) return;
        var s = settingSummary(key, data.value, before);
        push(s.action, 'setting', key, key, Object.assign(base, s.details));
        return;
      }
      if (table === 'news_articles') {
        var artTitle = opTitle(op, before.publishedArticles, ['headline']);
        var wasEditorial = data.badge_class === 'editorial' ||
          (findById(before.publishedArticles, id) || {}).badgeClass === 'editorial';
        var nounA = wasEditorial ? 'editorial' : 'article';
        if (method === 'DELETE') push('Deleted ' + nounA + ': ' + (artTitle || id) + binNote, nounA, id, artTitle, base);
        else if (method === 'PATCH') push('Edited ' + nounA + ': ' + (artTitle || id), nounA, id, artTitle, base);
        else {
          var existedA = !!findById(before.publishedArticles, id);
          push((existedA ? 'Edited ' : 'Published ') + nounA + ': ' + (artTitle || id), nounA, id, artTitle, base);
        }
        return;
      }
      if (table === 'spotlights') {
        var spotTitle = opTitle(op, before.publishedStories, ['name', 'headline']);
        if (method === 'DELETE') push('Deleted spotlight: ' + (spotTitle || id) + binNote, 'spotlight', id, spotTitle, base);
        else if (method === 'PATCH' && Object.keys(data).length === 1 && 'is_featured' in data) {
          push((data.is_featured ? 'Featured spotlight: ' : 'Unfeatured spotlight: ') + (spotTitle || id),
            'spotlight', id, spotTitle, base);
        } else if (method === 'PATCH') push('Edited spotlight: ' + (spotTitle || id), 'spotlight', id, spotTitle, base);
        else {
          var existedS = !!findById(before.publishedStories, id);
          push((existedS ? 'Edited spotlight: ' : 'Published spotlight: ') + (spotTitle || id),
            'spotlight', id, spotTitle, base);
        }
        return;
      }
      if (table === 'authors') {
        var authList = before.customAuthors && typeof before.customAuthors === 'object'
          ? Object.keys(before.customAuthors).map(function (k) { return before.customAuthors[k]; }) : [];
        var authTitle = opTitle(op, authList, ['name']);
        if (method === 'DELETE') push('Deleted author: ' + (authTitle || id) + binNote, 'author', id, authTitle, base);
        else push((findById(authList, id) ? 'Edited author: ' : 'Added author: ') + (authTitle || id),
          'author', id, authTitle, base);
        return;
      }
      if (table === 'ad_campaigns') {
        var campTitle = opTitle(op, before.adCampaigns, ['name', 'title']);
        if (method === 'DELETE') push('Deleted ad campaign: ' + (campTitle || id) + binNote, 'ad_campaign', id, campTitle, base);
        else if (method === 'PATCH' && data.status) push('Changed ad campaign status to ' + data.status + ': ' + (campTitle || id), 'ad_campaign', id, campTitle, base);
        else push((findById(before.adCampaigns, id) ? 'Edited ad campaign: ' : 'Created ad campaign: ') + (campTitle || id), 'ad_campaign', id, campTitle, base);
        return;
      }
      if (table === 'team_roles') {
        var tmTitle = data.name || opTitle(op, before.team, ['name']);
        var tmDetails = Object.assign(base, { email: data.email || '', role: data.role || '' });
        if (method === 'DELETE') push('Removed team member: ' + (tmTitle || id) + binNote, 'team', id, tmTitle, tmDetails);
        else push((findById(before.team, id) ? 'Updated team member: ' : 'Added team member: ') +
          (tmTitle || id) + (data.role ? ' (' + data.role + ')' : ''), 'team', id, tmTitle, tmDetails);
        return;
      }
      if (table === 'article_submissions' || table === 'nomination_submissions') {
        var isArt = table === 'article_submissions';
        var subTitle = opTitle(op, isArt ? before.articlesQueue : before.nominationsQueue,
          isArt ? ['headline'] : ['name', 'headline']);
        var subNoun = isArt ? 'article submission' : 'nomination';
        if (method === 'DELETE') push('Deleted ' + subNoun + ': ' + (subTitle || id) + binNote,
          isArt ? 'article_submission' : 'nomination', id, subTitle, base);
        else if (method === 'PATCH') push('Edited ' + subNoun + ' draft: ' + (subTitle || id),
          isArt ? 'article_submission' : 'nomination', id, subTitle, base);
        else push('Saved ' + subNoun + ': ' + (subTitle || id),
          isArt ? 'article_submission' : 'nomination', id, subTitle, base);
        return;
      }
      if (table === 'newsletter_subscribers') {
        var subEmail = data.email || opTitle(op, before.subscribers, ['email']);
        if (method === 'DELETE') push('Deleted subscriber: ' + (subEmail || id) + binNote, 'subscriber', id, subEmail, base);
        else push('Saved subscriber: ' + (subEmail || id), 'subscriber', id, subEmail, base);
        return;
      }
      if (table === 'ad_inquiries') {
        var inqTitle = opTitle(op, before.adsQueue, ['company', 'name']);
        if (method === 'DELETE') push('Deleted contact/ad enquiry: ' + (inqTitle || id) + binNote, 'contact', id, inqTitle, base);
        else if (method === 'PATCH' && data.status) push('Changed contact/ad enquiry status to ' + data.status + ': ' + (inqTitle || id), 'contact', id, inqTitle, base);
        else push('Saved contact/ad enquiry: ' + (inqTitle || id), 'contact', id, inqTitle, base);
        return;
      }
      push('Dashboard change: ' + method + ' ' + table + (id ? ' (' + id + ')' : ''),
        table || 'dashboard', id, null, base);
    });

    /* Bin entries not covered by a DELETE row op (sections, circulars,
       collabs…) still get their own clear entry. */
    binAdded.forEach(function (e) {
      var itemId = e.item && e.item.id;
      if (itemId != null && coveredBinIds[String(itemId)]) return;
      push('Deleted ' + (KIND_LABELS[e.kind] || e.kind || 'item') + ': ' + (e.label || 'item') +
        ' (moved to Recycle Bin)', 'recycle_bin', itemId, e.label, { kind: e.kind || '' });
    });
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* RPC plumbing — every failure is silent (setup may be pending)       */
  /* ------------------------------------------------------------------ */
  function sb() { return (typeof window !== 'undefined' && window.RiseSupabase) || null; }
  function warnOnce(err) {
    if (setupWarned) return;
    setupWarned = true;
    if (typeof console !== 'undefined' && console.warn) {
      console.warn('Admin Activity Log unavailable (migration pending?):',
        (err && err.message) || err);
    }
  }
  function rpc(name, body) {
    var bridge = sb();
    if (!bridge || typeof bridge.restFetch !== 'function' ||
        typeof bridge.getAccessToken !== 'function') {
      return Promise.reject(new Error('Supabase bridge unavailable'));
    }
    return bridge.getAccessToken().then(function (tok) {
      if (!tok) throw new Error('No session token');
      cachedToken = tok;
      return bridge.restFetch('rpc/' + name, { method: 'POST', token: tok, body: body || {} });
    });
  }
  function storedSession() {
    try {
      var raw = sessionStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function storeSession(id, email) {
    try {
      if (id) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ id: id, email: email || '' }));
      else sessionStorage.removeItem(SESSION_KEY);
    } catch (e) {}
  }

  function startSession() {
    if (!currentUser) return Promise.resolve(null);
    if (sessionId) return Promise.resolve(sessionId);
    var stored = storedSession();
    if (stored && stored.id && stored.email === (currentUser.email || '')) {
      sessionId = stored.id;
      return heartbeat().then(function () { return sessionId; });
    }
    if (startInFlight) return startInFlight;
    startInFlight = rpc('log_session_start', {}).then(function (res) {
      var id = typeof res === 'string' ? res
        : (res && (res.session_id || res.id)) ||
          (Array.isArray(res) && res[0] && (res[0].session_id || res[0] || res[0].id));
      if (id && typeof id === 'object') id = id.session_id || id.id;
      sessionId = id ? String(id) : null;
      if (sessionId) storeSession(sessionId, currentUser && currentUser.email);
      startInFlight = null;
      return sessionId;
    }).catch(function (err) {
      startInFlight = null;
      warnOnce(err);
      return null;
    });
    return startInFlight;
  }
  function heartbeat() {
    if (!currentUser) return Promise.resolve(false);
    if (!sessionId) return startSession().then(function (id) { return !!id; });
    return rpc('log_heartbeat', { p_session_id: sessionId }).then(function () {
      return true;
    }).catch(function (err) { warnOnce(err); return false; });
  }
  function endSession(reason) {
    var id = sessionId;
    stopHeartbeat();
    sessionId = null;
    storeSession(null);
    if (!id) return Promise.resolve(false);
    var call = rpc('log_session_end', {
      p_session_id: id, p_reason: reason || 'logout'
    }).then(function () { return true; }).catch(function (err) { warnOnce(err); return false; });
    /* Logout must never hang on the log. */
    return Promise.race([
      call,
      new Promise(function (resolve) { setTimeout(function () { resolve(false); }, 2500); })
    ]);
  }
  /* Tab close/reload: fetch keepalive can carry the auth header
     (sendBeacon cannot). The sessionStorage guard is deliberately NOT
     cleared here: on reload the same session resumes via heartbeat
     (which clears ended_at server-side); on a real close the ended_at
     stands. If this call does not land, last heartbeat is the end. */
  function endSessionKeepalive() {
    var bridge = sb();
    if (!sessionId || !bridge || !bridge.url || !bridge.key || !cachedToken) return;
    try {
      fetch(bridge.url + '/rest/v1/rpc/log_session_end', {
        method: 'POST', keepalive: true,
        headers: {
          apikey: bridge.key, 'Content-Type': 'application/json',
          Authorization: 'Bearer ' + cachedToken
        },
        body: JSON.stringify({ p_session_id: sessionId, p_reason: 'tab_close_or_reload' })
      }).catch(function () {});
    } catch (e) {}
  }
  function startHeartbeat() {
    stopHeartbeat();
    heartbeatTimer = setInterval(function () { heartbeat(); }, HEARTBEAT_MS);
    if (heartbeatTimer && typeof heartbeatTimer.unref === 'function') heartbeatTimer.unref();
  }
  function stopHeartbeat() {
    if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
  }

  function logAction(action, targetType, targetId, targetTitle, details) {
    if (!currentUser || !action) return Promise.resolve(false);
    var safeDetails = {};
    if (details && typeof details === 'object') {
      Object.keys(details).forEach(function (k) {
        if (/pass|token|secret|key$/i.test(k) && k !== 'setting_key') return;
        safeDetails[k] = details[k];
      });
    }
    if (sessionId) safeDetails.session_id = sessionId;
    return rpc('log_action', {
      p_action: String(action).slice(0, 500),
      p_target_type: targetType || 'dashboard',
      p_target_id: targetId == null ? null : String(targetId).slice(0, 200),
      p_target_title: targetTitle ? String(targetTitle).slice(0, 500) : null,
      p_details: safeDetails
    }).then(function () { return true; })
      .catch(function (err) { warnOnce(err); return false; });
  }
  function logOperations(operations, beforeState) {
    if (!currentUser) return Promise.resolve([]);
    var entries;
    try { entries = summarizeOperations(operations, beforeState); }
    catch (e) { warnOnce(e); return Promise.resolve([]); }
    /* Fire-and-forget after the save already succeeded: logging can
       never break or roll back the dashboard action itself. */
    return Promise.allSettled(entries.slice(0, 50).map(function (e) {
      return logAction(e.action, e.target_type, e.target_id, e.target_title, e.details);
    })).then(function () { return entries; });
  }

  /* ------------------------------------------------------------------ */
  /* Dashboard hooks                                                     */
  /* ------------------------------------------------------------------ */
  function applyLogTabVisibility(role) {
    var show = canSeeLog(role);
    if (typeof document === 'undefined') return show;
    document.querySelectorAll('[data-nr-tab="log"]').forEach(function (btn) {
      btn.style.display = show ? '' : 'none';
    });
    var panel = document.getElementById('nr-tab-log');
    if (panel && !show) panel.hidden = true;
    return show;
  }
  function onUnlock(user) {
    currentUser = user || null;
    applyLogTabVisibility(currentUser && currentUser.role);
    if (!currentUser) return Promise.resolve(null);
    startHeartbeat();
    return startSession();
  }
  function onLock() {
    stopHeartbeat();
    currentUser = null;
    /* sessionId/storage stay: a reload or re-login in this tab resumes
       the same dashboard session; explicit logout clears it. */
  }

  /* ------------------------------------------------------------------ */
  /* Log tab UI (Admin only; RLS is the real gate)                       */
  /* ------------------------------------------------------------------ */
  function el(id) { return typeof document !== 'undefined' ? document.getElementById(id) : null; }
  function isSetupError(err) {
    var m = String((err && err.message) || err || '');
    return (err && err.status === 404) ||
      /admin_activity_log|log_session|log_action|log_heartbeat|PGRST20[25]|schema cache|relation .* does not exist|could not find/i.test(m);
  }
  function filterValues() {
    return {
      person: (el('nr-log-person') || {}).value || '',
      type: (el('nr-log-type') || {}).value || '',
      date: (el('nr-log-date') || {}).value || '',
      search: (((el('nr-log-search') || {}).value) || '').trim().toLowerCase()
    };
  }
  function entriesQuery(offset) {
    var f = filterValues();
    var q = 'admin_activity_log?select=id,actor_email,actor_name,actor_role,session_id,' +
      'event_type,action,target_type,target_id,target_title,details,created_at,last_seen_at,ended_at' +
      '&order=created_at.desc,id.desc&limit=' + PAGE_SIZE + '&offset=' + offset;
    if (f.person) q += '&actor_email=eq.' + encodeURIComponent(f.person);
    if (f.type === 'session') q += '&event_type=in.(session_start,session_end)';
    else if (f.type) q += '&event_type=eq.action&target_type=eq.' + encodeURIComponent(f.type);
    if (f.date) {
      /* Dhaka calendar day -> UTC range (Asia/Dhaka is UTC+6, no DST). */
      var startUtc = new Date(f.date + 'T00:00:00+06:00');
      var endUtc = new Date(startUtc.getTime() + 86400000);
      q += '&created_at=gte.' + encodeURIComponent(startUtc.toISOString()) +
        '&created_at=lt.' + encodeURIComponent(endUtc.toISOString());
    }
    return q;
  }
  function rowMatchesSearch(row, search) {
    if (!search) return true;
    var hay = [row.actor_name, row.actor_email, row.actor_role, row.action,
      row.target_type, row.target_title].join(' ').toLowerCase();
    return hay.indexOf(search) !== -1;
  }
  function roleBadge(role) {
    return '<span class="nr-pill-soft">' + esc(String(role || '').toUpperCase()) + '</span>';
  }
  function whoHtml(row) {
    return '<strong>' + esc(row.actor_name || row.actor_email || 'Unknown') + '</strong> ' +
      roleBadge(row.actor_role) + '<br><small>' + esc(row.actor_email || '') + '</small>';
  }
  function renderSessions(rows) {
    var box = el('nr-log-sessions');
    if (!box) return;
    if (!rows.length) {
      box.innerHTML = '<p class="nr-empty">No dashboard sessions recorded yet. Sessions appear here after team members enter the dashboard (once the migration is run and this build is deployed).</p>';
      return;
    }
    box.innerHTML = rows.map(function (row) {
      var d = sessionDuration(row);
      var endLine = row.ended_at
        ? 'Left: ' + esc(fmtDhaka(row.ended_at))
        : 'Last seen: ' + esc(fmtDhaka(row.last_seen_at || row.created_at)) +
          (d.active ? '' : ' (no clean logout recorded)');
      return '<div class="nr-clean-row" style="align-items:flex-start;"><div style="flex:1;min-width:240px;">' +
        whoHtml(row) + '<br><small>Entered: ' + esc(fmtDhaka(row.created_at)) + '<br>' + endLine +
        '</small></div><div style="text-align:right;"><strong>' + esc(d.label) + '</strong>' +
        '<br><small>time in dashboard</small></div></div>';
    }).join('');
  }
  function renderEntries() {
    var box = el('nr-log-entries');
    if (!box) return;
    var f = filterValues();
    var rows = logRows.filter(function (r) { return rowMatchesSearch(r, f.search); });
    if (!rows.length) {
      box.innerHTML = '<p class="nr-empty">' + (logRows.length
        ? 'No log entries match this search / filter.'
        : 'No activity recorded yet.') + '</p>';
    } else {
      box.innerHTML = rows.map(function (row) {
        return '<div class="nr-clean-row" style="align-items:flex-start;"><div style="flex:1;min-width:240px;">' +
          '<strong>' + esc(row.action || row.event_type || '') + '</strong><br>' +
          '<small>' + esc(row.actor_name || row.actor_email || '') + ' · ' +
          esc(fmtDhaka(row.created_at)) + '</small></div>' +
          '<div style="text-align:right;">' + roleBadge(row.actor_role) +
          '<br><small>' + esc(row.actor_email || '') + '</small></div></div>';
      }).join('');
    }
    var more = el('nr-log-more');
    if (more) more.hidden = !logHasMore;
  }
  function populatePersonFilter(rows) {
    var sel = el('nr-log-person');
    if (!sel || typeof document === 'undefined') return;
    var current = sel.value || '';
    var seen = {};
    var people = [];
    rows.forEach(function (r) {
      if (r.actor_email && !seen[r.actor_email]) {
        seen[r.actor_email] = true;
        people.push({ email: r.actor_email, name: r.actor_name || r.actor_email, role: r.actor_role || '' });
      }
    });
    people.sort(function (a, b) { return a.name.localeCompare(b.name); });
    sel.innerHTML = '<option value="">All people</option>' + people.map(function (p) {
      return '<option value="' + esc(p.email) + '">' + esc(p.name) +
        (p.role ? ' (' + esc(p.role) + ')' : '') + '</option>';
    }).join('');
    sel.value = seen[current] ? current : '';
  }
  function showSetupPending() {
    var msg = 'Setup pending — the activity log table is not in the database yet. ' +
      'Run migrations/20261216_admin_activity_log.sql manually in Supabase (after a backup), ' +
      'then press Refresh here. The rest of the dashboard is unaffected, and logging starts ' +
      'from that moment (there is no past history).';
    var sessions = el('nr-log-sessions');
    var entries = el('nr-log-entries');
    if (sessions) sessions.innerHTML = '<p class="nr-empty">' + esc(msg) + '</p>';
    if (entries) entries.innerHTML = '';
    var more = el('nr-log-more');
    if (more) more.hidden = true;
  }
  function loadLog(reset) {
    if (!currentUser || !canSeeLog(currentUser.role)) return Promise.resolve(false);
    if (logBusy) return Promise.resolve(false);
    var bridge = sb();
    if (!bridge) return Promise.resolve(false);
    logBusy = true;
    if (reset !== false) { logOffset = 0; logRows = []; }
    var msg = el('nr-log-msg');
    if (msg) msg.textContent = 'Loading activity log…';
    return bridge.getAccessToken().then(function (tok) {
      if (!tok) throw new Error('Please sign in again to load the log.');
      cachedToken = tok;
      var sessionsQ = 'admin_activity_log?select=id,actor_email,actor_name,actor_role,session_id,' +
        'event_type,action,created_at,last_seen_at,ended_at&event_type=eq.session_start' +
        '&order=created_at.desc,id.desc&limit=' + SESSION_PAGE;
      return Promise.all([
        bridge.restFetch(sessionsQ, { token: tok }),
        bridge.restFetch(entriesQuery(logOffset), { token: tok })
      ]);
    }).then(function (res) {
      var sessions = Array.isArray(res[0]) ? res[0] : [];
      var entries = Array.isArray(res[1]) ? res[1] : [];
      logRows = logRows.concat(entries);
      logOffset += entries.length;
      logHasMore = entries.length === PAGE_SIZE;
      populatePersonFilter(sessions.concat(logRows));
      renderSessions(sessions);
      renderEntries();
      if (msg) msg.textContent = '';
      logBusy = false;
      return true;
    }).catch(function (err) {
      logBusy = false;
      if (isSetupError(err)) {
        showSetupPending();
        if (msg) msg.textContent = '';
      } else {
        if (msg) msg.textContent = 'Log could not load: ' + ((err && err.message) || 'unknown error') + ' Press Refresh to try again.';
      }
      return false;
    });
  }

  function bindLogUi() {
    if (typeof document === 'undefined') return;
    var refresh = el('nr-log-refresh');
    if (refresh) refresh.addEventListener('click', function () { loadLog(true); });
    var more = el('nr-log-more');
    if (more) more.addEventListener('click', function () { loadLog(false); });
    ['nr-log-person', 'nr-log-type', 'nr-log-date'].forEach(function (id) {
      var input = el(id);
      if (input) input.addEventListener('change', function () { loadLog(true); });
    });
    var search = el('nr-log-search');
    if (search) search.addEventListener('input', renderEntries);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && currentUser) heartbeat();
    });
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('pagehide', endSessionKeepalive);
      window.addEventListener('beforeunload', endSessionKeepalive);
      window.addEventListener('pageshow', function (e) {
        if (e && e.persisted && currentUser) { startHeartbeat(); heartbeat(); }
      });
    }
  }
  bindLogUi();

  var api = {
    onUnlock: onUnlock,
    onLock: onLock,
    endSession: endSession,
    heartbeat: heartbeat,
    logAction: logAction,
    logOperations: logOperations,
    loadLog: loadLog,
    applyLogTabVisibility: applyLogTabVisibility,
    canSeeLog: canSeeLog,
    summarizeOperations: summarizeOperations,
    sessionDuration: sessionDuration,
    formatDuration: formatDuration,
    fmtDhaka: fmtDhaka,
    dhakaDateKey: dhakaDateKey,
    esc: esc,
    _state: function () {
      return { sessionId: sessionId, hasUser: !!currentUser, role: currentUser && currentUser.role };
    }
  };
  if (typeof window !== 'undefined') window.RiseAdminLog = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
