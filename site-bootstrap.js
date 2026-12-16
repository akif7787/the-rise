"use strict";
/* Fetch public state before page renderers run. Admin mutations use an authenticated transaction. */
window.RiseRenderers = [];
window.RisePagePath = function () {
  var page = location.pathname.split('/').pop() || 'index.html';
  return page.indexOf('.') < 0 ? page + '.html' : page;
};
window.RiseSafeUrl = function (value) {
  try { var url = new URL(value, location.href); return ['https:', 'http:', 'mailto:', 'tel:'].includes(url.protocol) ? url.href : '#'; }
  catch (_) { return '#'; }
};
window.RiseSafeMediaUrl = function (value) {
  var raw = String(value == null ? '' : value).trim();
  if (/^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(raw)) return raw;
  return window.RiseSafeUrl(raw);
};
window.RiseEscape = function (value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
};
// Parse editorial HTML in an inert template; only plain text reaches summaries.
window.RisePlainText = function (value, maxLength) {
  var tpl = document.createElement('template');
  tpl.innerHTML = String(value || '').replace(/<\/(p|div|h[1-6]|li|blockquote)>|<br\s*\/?>/gi, '$& ');
  tpl.content.querySelectorAll('script,style,iframe,object,embed,template').forEach(function (el) { el.remove(); });
  var text = tpl.content.textContent.replace(/\s+/g, ' ').trim();
  return maxLength && text.length > maxLength ? text.slice(0, maxLength).replace(/\s+\S*$/, '') + '…' : text;
};
(async function () {
  var admin = !!document.getElementById('nr-lock-screen');
  function loadScript(src) { return new Promise(function (resolve, reject) { var s = document.createElement('script'); s.src = src; s.onload = resolve; s.onerror = reject; document.head.appendChild(s); }); }
  function showCloudStatus() {
    var old = document.getElementById('rise-cloud-status');
    if (old) old.remove();
    if (window.RiseCloudErrors && window.RiseCloudErrors.length) {
      var el = document.createElement('p'); el.id = 'rise-cloud-status'; el.className = 'rise-service-status'; el.setAttribute('role', 'status');
      el.textContent = 'Live content is temporarily unavailable. Showing the last available content. Please try again shortly.';
      document.body.prepend(el);
    }
  }
  function cachedHideAds() {
    try {
      var flag = localStorage.getItem('rise_hide_ads_v1');
      if (flag === '1') return true;
      if (flag === '0') return false;
      var raw = localStorage.getItem('rise_newsroom_v1');
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      if (typeof parsed.hideAdPlacements === 'boolean') return parsed.hideAdPlacements;
      if (parsed.partnershipConfig && typeof parsed.partnershipConfig.hideAdPlacements === 'boolean') {
        return parsed.partnershipConfig.hideAdPlacements;
      }
      return null;
    } catch (_) { return null; }
  }
  function applyEarlyMaintenanceGate(adsKnown) {
    if (!window.RiseNewsroom) return;
    var st = window.RiseNewsroom.load() || {};
    // Apply the cached hidden-ads state before script.js loads, so a
    // returning visitor does not see ad placements flash and then vanish.
    // First-ever visit (no cache): placeholders stay hidden under
    // rise-ads-pending only until the initial pull settles below --
    // script.js renderers run after that, so no campaign can render or
    // count an impression before the setting is known, and if ads are
    // meant to show the blank lasts only for that first pull.
    var cached = cachedHideAds();
    var hideAds = !admin && !/newsroom-secret/i.test(location.pathname) &&
      Boolean(cached !== null ? cached
        : (st.hideAdPlacements || (st.partnershipConfig && st.partnershipConfig.hideAdPlacements)));
    document.documentElement.classList.toggle('rise-ads-hidden', hideAds);
    document.documentElement.classList.toggle('rise-ads-pending',
      !admin && !adsKnown && cached === null && !hideAds);
    if (adsKnown) {
      try { localStorage.setItem('rise_hide_ads_v1', hideAds ? '1' : '0'); } catch (_) {}
    }
    if (admin || /newsroom-secret/i.test(location.pathname)) return;
    var fallback = st.partnershipConfig && st.partnershipConfig.maintenanceMode;
    var m = Object.assign({ enabled: false, launchDate: '', headline: '', message: '' }, fallback || {}, st.maintenanceMode || {});
    var params = new URLSearchParams(location.search);
    var forcePreview = params.get('maintenance') === '1';
    var isLocal = location.protocol === 'file:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    var dhakaToday = '';
    try {
      dhakaToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    } catch (_) { dhakaToday = new Date().toISOString().slice(0, 10); }
    var dateStillActive = !m.launchDate || m.launchDate >= dhakaToday;
    var hasAdminSession = false;
    try {
      hasAdminSession = Object.keys(localStorage).some(function (key) {
        return /^sb-.*-auth-token$/.test(key) && Boolean(localStorage.getItem(key));
      });
    } catch (_) {}
    var shouldBlock = forcePreview || (Boolean(m.enabled) && dateStillActive && !isLocal && !hasAdminSession);
    var existing = document.getElementById('rise-maintenance-overlay');
    if (!shouldBlock) {
      if (existing && existing.dataset.earlyMaintenance === '1') existing.remove();
      document.documentElement.classList.remove('rise-maint-active');
      return;
    }
    if (!document.getElementById('rise-maintenance-critical')) {
      var critical = document.createElement('style');
      critical.id = 'rise-maintenance-critical';
      critical.textContent =
        'html.rise-maint-active,html.rise-maint-active body{overflow:hidden!important}' +
        'html.rise-maint-active body>*:not(#rise-maintenance-overlay){display:none!important}' +
        '#rise-maintenance-overlay{position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;padding:24px;overflow-y:auto;background:linear-gradient(155deg,#FAF8F5 0%,#FFF2E8 55%,#FFE4D1 100%);font-family:system-ui,sans-serif;text-align:center}';
      document.head.appendChild(critical);
    }
    if (!existing) {
      existing = document.createElement('div');
      existing.id = 'rise-maintenance-overlay';
      existing.className = 'rise-maint-overlay';
      existing.dataset.earlyMaintenance = '1';
      existing.setAttribute('role', 'dialog');
      existing.setAttribute('aria-modal', 'true');
      existing.setAttribute('aria-label', 'Website Under Construction');
      existing.innerHTML = '<div class="rise-maint-card"><span class="rise-maint-pill">UNDER CONSTRUCTION · MAINTENANCE</span><h1>Website is Under Construction.</h1><p class="rise-maint-lead">We are currently upgrading The Rise. Please check back soon.</p></div>';
      document.body.appendChild(existing);
    }
    document.documentElement.classList.add('rise-maint-active');
  }
  var initialVersion = null, initialPullOk = false, initialPullAt = 0;
  try {
    applyEarlyMaintenanceGate();
    // Capture the content revision BEFORE the initial pull. The version
    // poller below can then tell "nothing changed since load" apart from
    // a real change, instead of immediately repeating the full pull.
    if (!admin) { try { initialVersion = await RiseSupabase.contentVersion(); } catch (_) {} }
    await RiseSupabase.pullPublicContent();
    initialPullAt = Date.now();
    initialPullOk = !(window.RiseCloudErrors || []).length;
    applyEarlyMaintenanceGate(true);
    await loadScript('public-forms.js?v=20261216-adminlog1');
    await loadScript('script.js?v=20261216-adminlog1');
    await loadScript('publication.js?v=20261216-adminlog1');
    if (admin) { await loadScript('admin-log.js?v=20261216-adminlog1'); await loadScript('newsroom.js?v=20261216-adminlog1'); await loadScript('photo-collage.js?v=20261216-adminlog1'); }
    window.__RiseReady = true;
    showCloudStatus();
    if (!admin) {
      var refreshing = false, queued = false, lastVersion = null, checking = false;
      async function refresh() {
        queued = true;
        if (refreshing || document.hidden) return;
        refreshing = true;
        try {
          do {
            queued = false;
            // Capture the revision BEFORE reading rows; a concurrent commit is picked up next time.
            var version = null;
            try { version = await RiseSupabase.contentVersion(); } catch (_) {}
            await RiseSupabase.pullPublicContent(); showCloudStatus(); applyEarlyMaintenanceGate(true);
            if (!(window.RiseCloudErrors || []).length) lastVersion = version;
          } while (queued && !document.hidden);
        } finally { refreshing = false; }
      }
      var versionFailures = 0, versionTimer = null, versionPollingStopped = false;
      function scheduleVersionCheck(delay) {
        if (versionPollingStopped) return;
        clearTimeout(versionTimer);
        versionTimer = setTimeout(checkVersion, delay);
      }
      async function checkVersion() {
        if (checking || refreshing || document.hidden) { scheduleVersionCheck(5000); return; }
        checking = true;
        try {
          var version = await RiseSupabase.contentVersion();
          versionFailures = 0;
          if (lastVersion === null && initialPullOk && initialVersion !== null &&
              version === initialVersion && !(window.RiseCloudErrors || []).length) {
            // Same revision the initial pull already loaded: record it
            // instead of repeating the full pull on every page load.
            lastVersion = version;
          } else if (version !== lastVersion || (window.RiseCloudErrors || []).length) {
            await refresh();
          }
          scheduleVersionCheck(5000);
        } catch (_) {
          // Version table missing/unreachable (migration not applied yet):
          // fall back to a full pull, but with exponential backoff, and
          // stop polling after repeated failures instead of pulling every
          // 5 seconds forever. Realtime/focus/visibility/online/storage
          // refreshes below keep working either way.
          versionFailures += 1;
          if ((window.RiseCloudErrors || []).length || Date.now() - initialPullAt > 10000) await refresh();
          if (versionFailures >= 6) {
            versionPollingStopped = true;
            console.warn('The Rise: live content version check unavailable; polling stopped. Content still refreshes on focus/reconnect.');
          } else {
            scheduleVersionCheck(Math.min(5000 * Math.pow(2, versionFailures), 300000));
          }
        } finally { checking = false; }
      }
      // Realtime is primary; this inexpensive version check covers missed events/reconnections.
      document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh(); });
      window.addEventListener('online', refresh);
      window.addEventListener('focus', refresh);
      window.addEventListener('rise:content-committed', refresh);
      window.addEventListener('storage', function (event) { if (event.key === 'rise_content_changed') refresh(); });
      // SDK loading is optional and never blocks the public page.
      var sdk = window.supabase ? Promise.resolve() : loadScript('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2');
      sdk.then(function () { RiseSupabase.subscribeContentChanges(refresh); }).catch(function () {});
      checkVersion();

    }
  } catch (err) {
    document.documentElement.classList.remove('rise-ads-pending');
    var status = document.createElement('p'); status.className = 'rise-service-status'; status.textContent = 'The page could not finish loading. Please reload to try again.'; document.body.prepend(status);
    console.error(err);
  }
})();
