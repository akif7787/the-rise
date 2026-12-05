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
window.RiseEscape = function (value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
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
    await loadScript('public-forms.js');
    await loadScript('script.js');
    if (admin) await loadScript('newsroom.js');
    window.__RiseReady = true;
    showCloudStatus();
    if (!admin) {
      var refreshing = false;
      async function refresh() {
        if (refreshing || document.hidden) return;
        refreshing = true;
        try { await RiseSupabase.pullPublicContent(); showCloudStatus(); }
        finally { refreshing = false; }
      }
      setInterval(refresh, 60000);
      document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh(); });
      window.addEventListener('online', refresh);
    }
  } catch (err) {
    var status = document.createElement('p'); status.className = 'rise-service-status'; status.textContent = 'The page could not finish loading. Please reload to try again.'; document.body.prepend(status);
    console.error(err);
  }
})();
