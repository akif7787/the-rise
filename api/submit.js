'use strict';
const { request, body, text, email, rateLimit, failure, httpError } = require('../lib/server');
const { createHash } = require('node:crypto');
/* Bundled seed article/stories may not have a database row yet; comments
   on them are still legitimate. Keys are 'article:<id>' / 'story:<id>'. */
const { SEEDS } = require('../lib/og-data');
/* A comment must attach to a real article/spotlight. Accepts the row id,
   or its stored slug (canonicalised to the id). Throws 404 otherwise;
   database errors propagate (never fail open into an orphan comment). */
async function validateCommentTarget(data) {
  const table = data.target_type === 'spotlight' ? 'spotlights' : 'news_articles';
  const byId = await request('/rest/v1/' + table + '?select=id&id=eq.'
    + encodeURIComponent(data.target_id) + '&limit=1', { service: true });
  if (Array.isArray(byId) && byId.length) return;
  try {
    const bySlug = await request('/rest/v1/' + table + '?select=id&slug=eq.'
      + encodeURIComponent(data.target_id.toLowerCase()) + '&limit=1', { service: true });
    if (Array.isArray(bySlug) && bySlug[0] && bySlug[0].id) {
      data.target_id = String(bySlug[0].id);
      return;
    }
  } catch (_) { /* slug column not migrated yet: id/seed checks still apply */ }
  const seedKind = data.target_type === 'spotlight' ? 'story' : 'article';
  if (SEEDS[seedKind + ':' + data.target_id]) return;
  throw httpError(404, 'That ' + (data.target_type === 'spotlight' ? 'story' : 'article')
    + ' could not be found, so the comment was not posted.');
}
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ ok: false });
  let uploaded = [];
  try {
    const input = body(req), p = input.payload || {}, id = input.id;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id || '')) throw httpError(400, 'Invalid submission ID.');
    if (!['article','nomination','inquiry','newsletter','comment','ambassador'].includes(input.kind)) throw httpError(400, 'Invalid form.');
    /* Honeypot (comments): hidden fields people never fill (the comment
       form's is named "website"). A filled value means a bot; reject
       generically. Absent/empty is the normal human case. Scoped to
       comments so other forms may legitimately gain a website field. */
    for (const field of input.kind === 'comment' ? ['website', 'honeypot', '_gotcha'] : []) {
      if (typeof p[field] === 'string' && p[field].trim()) {
        throw httpError(400, 'Sorry, that submission could not be accepted. Please try again.');
      }
    }
    /* Comments are the most spam-prone public form: tighter bucket. */
    if (input.kind === 'comment') await rateLimit(req, 'comment', 10);
    else await rateLimit(req, 'submission', 20);
    let table, data;
    const optional = (v, max) => text(v || '', max);
    if (input.kind === 'article') {
      table = 'article_submissions'; data = { id, author: text(p.author, 200, true), email: email(p.email), whatsapp: optional(p.whatsapp, 50), affiliation: optional(p.affiliation, 300), topic: text(p.topic, 100, true), city: optional(p.city, 100), headline: text(p.headline, 500, true), dek: optional(p.summary || p.dek, 2000), body_text: text(p.bodyText, 100000, true), sources: optional(p.sources, 5000) };
    } else if (input.kind === 'nomination') {
      table = 'nomination_submissions'; data = { id, name: text(p.name, 200, true), email: email(p.email), whatsapp: optional(p.whatsapp, 50), address: optional(p.address, 1000), category: text(p.category, 100, true), achievement: text(p.achievement, 1000, true), headline: optional(p.headline, 500), body_text: text(p.bodyText, 100000, true), proof_link: optional(p.proofLink, 2000) };
      if (!data.proof_link && !(input.files || []).some(f => f.purpose === 'proof')) throw httpError(400, 'Add a proof image or verification link.');
    } else if (input.kind === 'ambassador') {
      /* Campus Ambassador / Volunteer application -> ambassador_applications
         (migrations/20261216_ambassador_applications.sql). Personal data:
         Admin/Editor read it in the dashboard; Moderator and anon cannot.
         Status starts 'new' and is managed in the dashboard
         (new/shortlisted/interview/rejected/selected). Until the migration
         runs this insert fails honestly and the page offers the prepared
         Email/WhatsApp packet instead — never a fake success. */
      const trackType = ['ambassador','volunteer','both'].includes(p.trackType) ? p.trackType
        : (/both/i.test(p.track || '') ? 'both' : /volunteer/i.test(p.track || '') ? 'volunteer' : 'ambassador');
      table = 'ambassador_applications';
      data = { id, name: text(p.name, 200, true), email: email(p.email),
        phone: text(p.whatsapp || p.phone, 50, true), city: optional(p.city, 100),
        track: text(p.track, 120, true), track_type: trackType,
        occupation: optional(p.occupation, 120),
        /* Non-student volunteers may leave study fields blank -> 'N/A'.
           Campus Ambassador / Both still require them. */
        university: trackType === 'volunteer' ? (optional(p.university || p.institution, 300) || 'N/A') : text(p.university || p.institution, 300, true),
        department: trackType === 'volunteer' ? (optional(p.department, 200) || 'N/A') : text(p.department, 200, true),
        semester: trackType === 'volunteer' ? (optional(p.semester, 100) || 'N/A') : text(p.semester, 100, true),
        cgpa: trackType === 'volunteer' ? (optional(p.cgpa, 50) || 'N/A') : text(p.cgpa, 50, true),
        location: text(p.location, 200, true), experience: text(p.experience, 5000, true),
        social_link: optional(p.social, 500), why_join: text(p.why, 10000, true),
        photo_name: optional(p.photoName, 250), photo_note: optional(p.photoNote, 500),
        cv_link: optional(p.cvLink, 1000), cv_name: optional(p.cvName, 250),
        cv_note: optional(p.cvNote, 500),
        status: 'new' };
    } else if (input.kind === 'inquiry') {
      table = 'ad_inquiries'; data = { id, name: text(p.name, 200, true), company: optional(p.company, 500), slot: optional(p.slot, 200), message: text(p.message, 20000, true) };
    } else if (input.kind === 'comment') {
      /* Reader comment on an article/spotlight. Contract:
         payload = { targetType: 'article'|'spotlight', targetId, targetTitle?,
                     name, email, comment }  (snake_case aliases accepted).
         status is forced to 'visible' server-side — a client-supplied
         status is ignored; moderation happens in the dashboard. Email is
         stored for moderation only and is never exposed publicly
         (see migrations/20261216_article_comments.sql). */
      const targetType = p.targetType || p.target_type;
      if (!['article', 'spotlight'].includes(targetType)) throw httpError(400, 'Invalid comment target.');
      table = 'article_comments';
      data = { id, target_type: targetType, target_id: text(p.targetId || p.target_id, 200, true), target_title: optional(p.targetTitle || p.target_title, 500) || null, name: text(p.name, 80, true), email: email(p.email), comment: text(p.comment, 2000, true), status: 'visible' };
      if (data.name.length < 2) throw httpError(400, 'Please enter your name.');
      if (data.comment.length < 2) throw httpError(400, 'Please write a slightly longer comment.');
    } else {
      table = 'newsletter_subscribers';
      /* Topics are 'All Topics' plus the dashboard category names (they
         change when categories are renamed), so validate shape, not a
         fixed list — the old whitelist rejected every default signup. */
      const rawTopics = Array.isArray(p.topics) && p.topics.length ? p.topics : ['All Topics'];
      const topics = [...new Set(rawTopics.map(t => typeof t === 'string' ? t.trim() : '').filter(Boolean))];
      if (!topics.length || topics.length > 16 || topics.some(t => t.length > 80)) throw httpError(400, 'Invalid newsletter topics.');
      data = { id, email: email(p.email), source: optional(p.source, 200), topics };
    }
    const existing = await request('/rest/v1/' + table + '?select=id&' + (input.kind === 'newsletter' ? 'email=eq.' + encodeURIComponent(data.email) : 'id=eq.' + id), { service: true });
    if (existing.length) return res.status(200).json({ ok: true, id });
    /* Rate limit + length checks above, target must exist: the only
       comment insert path left once anon insert is revoked (syncfix). */
    if (input.kind === 'comment') await validateCommentTarget(data);
    const files = input.files || [];
    /* Files: article/nomination images; ambassador/volunteer photo + CV;
       job applications (inquiry kind, CAREER: slot) photo + CV. A CV file
       (purpose 'cv') may be PDF/Word/image up to 5 MB; images stay 2 MB
       combined. Type is sniffed from magic bytes, never trusted. */
    const isCareer = input.kind === 'inquiry' && /^CAREER:/.test(String(data.slot || ''));
    if (!Array.isArray(files) || files.length > 5 ||
        (!['article','nomination','ambassador'].includes(input.kind) && !isCareer && files.length) ||
        (['ambassador'].includes(input.kind) || isCareer) && files.length > 2 ||
        files.filter(f => f && f.purpose === 'cv').length > 1)
      throw httpError(400, 'Too many files were attached.');
    let imageTotal = 0; const attachments = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (typeof f.data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(f.data)) throw httpError(400, 'Invalid file data.');
      const bytes = Buffer.from(f.data, 'base64');
      if (!bytes.length) throw httpError(400, 'An attached file was empty.');
      const isCv = f.purpose === 'cv';
      if (isCv && bytes.length > 5 * 1024 * 1024) throw httpError(400, 'The CV / Portfolio file must be at most 5 MB. Please share it by link, or attach it by Email or WhatsApp.');
      if (!isCv) { imageTotal += bytes.length; if (imageTotal > 2 * 1024 * 1024) throw httpError(400, 'The combined image size must be at most 2 MB.'); }
      const head = bytes.subarray(0, 8);
      const type = bytes[0] === 0xff && bytes[1] === 0xd8 ? 'image/jpeg'
        : head.equals(Buffer.from([137,80,78,71,13,10,26,10])) ? 'image/png'
        : bytes.subarray(0,6).toString().match(/^GIF8[79]a$/) ? 'image/gif'
        : bytes.subarray(0,4).toString() === 'RIFF' && bytes.subarray(8,12).toString() === 'WEBP' ? 'image/webp'
        : isCv && bytes.subarray(0,5).toString() === '%PDF-' ? 'application/pdf'
        : isCv && head.equals(Buffer.from([0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1])) ? 'application/msword'
        : isCv && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04 ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : '';
      if (!type) throw httpError(400, isCv
        ? 'The CV / Portfolio file must be a PDF, Word document or image. Please share other files by link, Email or WhatsApp.'
        : 'Only JPG, PNG, GIF and WebP images are supported.');
      const objectPath = id + '/' + createHash('sha256').update(bytes).digest('hex');
      await request('/storage/v1/object/submission-files/' + objectPath, { service: true, method: 'POST', headers: { 'Content-Type': type, 'x-upsert': 'true' }, body: bytes });
      uploaded.push(objectPath);
      attachments.push({ path: objectPath, name: text(f.name, 250, true),
        purpose: isCv ? 'cv' : f.purpose === 'proof' ? 'proof' : 'photo', type });
    }
    if (['article','nomination','ambassador'].includes(input.kind) || isCareer) data.attachments = attachments;
    const insertRow = () => request('/rest/v1/' + table + '?on_conflict=' + (input.kind === 'newsletter' ? 'email' : 'id'), { service: true, method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates' }, body: JSON.stringify(data) });
    try { await insertRow(); } catch (err) {
      /* Occupation column: migrations/20261217_ambassador_occupation.sql.
         CV columns: migrations/20261218_application_cv.sql. Until they run,
         keep the application instead of failing: retry without the missing
         columns, with the values noted at the top of experience so the
         dashboard still shows them. (The CV file itself is already in the
         private bucket via attachments, which exists since 20261216.) */
      const msg = String((err && err.message) || '');
      if (input.kind !== 'ambassador' || !/occupation|cv_link|cv_name|cv_note|PGRST204|schema cache/i.test(msg)) throw err;
      const notes = [];
      if (data.occupation !== undefined && /occupation|PGRST204|schema cache/i.test(msg)) {
        if (data.occupation) notes.push('Current occupation / status: ' + data.occupation);
        delete data.occupation;
      }
      if (data.cv_link !== undefined && /cv_link|cv_name|cv_note|PGRST204|schema cache/i.test(msg)) {
        if (data.cv_link) notes.push('CV / Portfolio link: ' + data.cv_link);
        if (data.cv_name) notes.push('CV / Portfolio file: ' + data.cv_name + (data.cv_note ? ' — ' + data.cv_note : ''));
        delete data.cv_link; delete data.cv_name; delete data.cv_note;
      }
      if (!notes.length && data.occupation === undefined && data.cv_link === undefined) throw err;
      if (notes.length) data.experience = (notes.join('\n') + '\n\n' + (data.experience || '')).slice(0, 5000);
      await insertRow();
    }
    let notificationSent = false;
    if (input.kind !== 'comment') { try { notificationSent = await require('./send-email').notifySubmission(input.kind, data); } catch (_) {} }
    return res.status(201).json({ ok: true, id, notificationSent, warning: !notificationSent && (input.kind === 'newsletter' || data.slot === 'General Contact Message') ? 'Saved to the Newsroom. The email notification could not be sent.' : undefined });
  } catch (err) {
    // Uploaded evidence is retained on an ambiguous database timeout so retries cannot erase a committed submission.
    return failure(res, err);
  }
};
