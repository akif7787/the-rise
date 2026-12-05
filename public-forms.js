"use strict";
(function () {
  var pending = new Set(), retryIds = new Map();
  async function submit(kind, payload) {
    if (pending.has(kind)) throw new Error('Your submission is still being saved.');
    pending.add(kind);
    try {
      var fileInputs = payload.files || [], total = fileInputs.reduce(function (n, f) { return n + f.file.size; }, 0);
      if (fileInputs.length > 4 || total > 2 * 1024 * 1024) throw new Error('Choose up to four images, at most 2 MB combined.');
      var files = await Promise.all(fileInputs.map(function (entry) {
        return new Promise(function (resolve, reject) {
          var reader = new FileReader(); reader.onerror = function () { reject(new Error('Could not read this image.')); };
          reader.onload = function () { resolve({ name: entry.file.name, purpose: entry.purpose, data: reader.result.split(',')[1] }); };
          reader.readAsDataURL(entry.file);
        });
      }));
      var clean = Object.assign({}, payload); delete clean.files;
      var fingerprint = JSON.stringify({ kind: kind, payload: clean, files: files });
      var id = retryIds.get(fingerprint) || crypto.randomUUID(); retryIds.set(fingerprint, id);
      var response = await fetch('/api/submit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: id, kind: kind, payload: clean, files: files }) });
      var result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || 'Your submission was not saved. Please try again.');
      return result;
    } catch (err) { throw new Error(err.message === 'Failed to fetch' ? 'Could not reach the server. Your form is still here; please try again.' : err.message); }
    finally { pending.delete(kind); }
  }
  RiseNewsroom.submitArticle = function (p) { return submit('article', p); };
  RiseNewsroom.submitNomination = function (p) { return submit('nomination', p); };
  RiseNewsroom.submitAd = function (p) { return submit('inquiry', p); };
  RiseNewsroom.addSubscriber = function (email, source, topics) { return submit('newsletter', { email: email, source: source, topics: topics }); };
})();
