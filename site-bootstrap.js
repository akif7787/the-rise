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
  try {
    await RiseSupabase.pullPublicContent();
    await loadScript('public-forms.js?v=20261215-live2');
    await loadScript('script.js?v=20261215-live3');
    await loadScript('publication.js?v=20261215-live2');
    if (admin) { await loadScript('newsroom.js?v=20261215-live2'); await loadScript('photo-collage.js?v=20261215-live2'); }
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
            await RiseSupabase.pullPublicContent(); showCloudStatus();
            if (!(window.RiseCloudErrors || []).length) lastVersion = version;
          } while (queued && !document.hidden);
        } finally { refreshing = false; }
      }
      async function checkVersion() {
        if (checking || refreshing || document.hidden) return;
        checking = true;
        try {
          var version = await RiseSupabase.contentVersion();
          if (version !== lastVersion || (window.RiseCloudErrors || []).length) await refresh();
        } catch (_) { await refresh(); } // Also supports deployments awaiting the migration.
        finally { checking = false; }
      }
      // Realtime is primary; this inexpensive version check covers missed events/reconnections.
      setInterval(checkVersion, 5000);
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
    var status = document.createElement('p'); status.className = 'rise-service-status'; status.textContent = 'The page could not finish loading. Please reload to try again.'; document.body.prepend(status);
    console.error(err);
  }
})();
