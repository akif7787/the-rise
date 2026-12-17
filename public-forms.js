"use strict";
(function () {
  /* Public form submissions -> POST /api/submit
     Contract (unchanged): { id, kind, payload, files: [{ name, purpose, data }] }
     The server must answer JSON with ok === true; anything else (HTTP
     error, non-JSON body, missing ok, timeout, network failure) is
     reported to the caller as a failure. Success is never assumed. */
  var inFlightByFingerprint = new Map(); // fingerprint -> Promise (identical resubmit shares it)
  var busyKinds = new Map();             // kind -> fingerprint currently saving
  var retryIds = new Map();              // fingerprint -> id reused only after a FAILED attempt

  function newId() {
    if (window.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    return 'rise-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + '-' + Math.random().toString(36).slice(2);
  }

  async function submit(kind, payload) {
    if (!kind || !payload || typeof payload !== 'object') {
      throw new Error('This form could not be sent. Please reload the page and try again.');
    }
    var fileInputs = payload.files || [];
    if (!Array.isArray(fileInputs)) throw new Error('This form could not be sent. Please reload the page and try again.');
    /* Images (photo/proof): 2 MB combined, as before. One CV / Portfolio
       file (purpose 'cv'): up to 5 MB. Anything else is refused here so
       the form can honestly offer Email/WhatsApp instead. */
    var imageTotal = 0, cvCount = 0;
    fileInputs.forEach(function (f) {
      var size = (f && f.file && f.file.size) || 0;
      if (f && f.purpose === 'cv') {
        cvCount += 1;
        if (size > 5 * 1024 * 1024) throw new Error('Your CV / Portfolio file is larger than 5 MB. Please share it by link, or attach it by Email or WhatsApp.');
      } else imageTotal += size;
    });
    if (fileInputs.length > 5 || cvCount > 1 || imageTotal > 2 * 1024 * 1024) {
      throw new Error('Choose up to four images, at most 2 MB combined, plus one CV / Portfolio file up to 5 MB.');
    }
    var files = await Promise.all(fileInputs.map(function (entry) {
      return new Promise(function (resolve, reject) {
        if (!entry || !entry.file) { reject(new Error('Could not read this file.')); return; }
        var reader = new FileReader();
        reader.onerror = function () { reject(new Error('Could not read this file.')); };
        reader.onload = function () {
          var parts = String(reader.result || '').split(',');
          if (parts.length < 2 || !parts[1]) { reject(new Error('Could not read this file.')); return; }
          resolve({ name: entry.file.name, purpose: entry.purpose, data: parts.slice(1).join(',') });
        };
        reader.readAsDataURL(entry.file);
      });
    }));
    var clean = Object.assign({}, payload); delete clean.files;
    var fingerprint = JSON.stringify({ kind: kind, payload: clean, files: files });

    // Double-click / double-tap of the SAME submission: share the one
    // in-flight request instead of sending (or erroring) twice.
    if (inFlightByFingerprint.has(fingerprint)) return inFlightByFingerprint.get(fingerprint);
    // A DIFFERENT submission of the same kind must wait: returning the
    // first request's result for it would be a false success.
    if (busyKinds.has(kind)) throw new Error('Your previous submission is still being saved. Please wait a moment.');

    // Reuse the id only when retrying after a failure, so the server can
    // de-duplicate a retry of a request it may already have saved. The id
    // is dropped after success: sending the same form again later is a
    // new submission and must not be swallowed as a duplicate.
    var id = retryIds.get(fingerprint) || newId();
    retryIds.set(fingerprint, id);

    var promise = (async function () {
      var controller = typeof AbortController === 'function' ? new AbortController() : null;
      var timer = controller ? setTimeout(function () { controller.abort(); }, 30000) : null;
      try {
        var response = await fetch('/api/submit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: id, kind: kind, payload: clean, files: files }),
          signal: controller ? controller.signal : undefined
        });
        var text = await response.text();
        var result = null;
        try { result = text ? JSON.parse(text) : null; } catch (_) { result = null; }
        if (!response.ok) {
          var httpErr = new Error((result && result.error) ||
            ('Your submission was not saved (server returned ' + response.status + '). Please try again.'));
          httpErr.status = response.status;
          throw httpErr;
        }
        if (!result || result.ok !== true) {
          throw new Error((result && result.error) ||
            'Your submission was not confirmed as saved. Please try again.');
        }
        retryIds.delete(fingerprint);
        return result;
      } catch (err) {
        if (err && err.name === 'AbortError') {
          throw new Error('Saving timed out, so we cannot confirm your submission. Your form is still here; please try again.');
        }
        if (err && err.name === 'TypeError') {
          throw new Error('Could not reach the server. Your form is still here; please try again.');
        }
        throw err instanceof Error ? err : new Error('Your submission was not saved. Please try again.');
      } finally {
        if (timer) clearTimeout(timer);
      }
    })();

    inFlightByFingerprint.set(fingerprint, promise);
    busyKinds.set(kind, fingerprint);
    try {
      return await promise;
    } finally {
      inFlightByFingerprint.delete(fingerprint);
      if (busyKinds.get(kind) === fingerprint) busyKinds.delete(kind);
    }
  }

  if (!window.RiseNewsroom) {
    console.error('The Rise: newsroom store unavailable; public forms are disabled on this page.');
    return;
  }
  RiseNewsroom.submitComment = function (p) { return submit('comment', p); };
  RiseNewsroom.submitArticle = function (p) { return submit('article', p); };
  RiseNewsroom.submitNomination = function (p) { return submit('nomination', p); };
  RiseNewsroom.submitAd = function (p) { return submit('inquiry', p); };
  RiseNewsroom.submitAmbassador = function (p) { return submit('ambassador', p); };
  RiseNewsroom.addSubscriber = function (email, source, topics) { return submit('newsletter', { email: email, source: source, topics: topics }); };
})();
