'use strict';
const { request, body, member, failure, httpError } = require('../lib/server');
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ ok: false });
  try {
    const user = await member(req), input = body(req);
    const table = { article: 'article_submissions', nomination: 'nomination_submissions', ambassador: 'ambassador_applications', inquiry: 'ad_inquiries' }[input.kind];
    if (!table || typeof input.id !== 'string') throw httpError(400, 'Invalid submission.');
    /* Ambassador photos are personal data: Admin/Editor only (RLS on
       ambassador_applications enforces the same rule for the row read). */
    if (['ambassador', 'inquiry'].includes(input.kind) && !['Admin', 'Editor'].includes(user.role)) throw httpError(403, 'Only Admins and Editors can view application photos and CV files.');
    const rows = await request('/rest/v1/' + table + '?select=attachments&id=eq.' + encodeURIComponent(input.id), { token: user.token });
    if (!rows?.[0]) throw httpError(404, 'Submission not found.');
    const files = await Promise.all((rows[0].attachments || []).map(async f => {
      if (typeof f.path !== 'string' || !/^[0-9a-f-]{36}\/[0-9a-f]{64}$/i.test(f.path) || !f.path.startsWith(input.id + '/')) throw httpError(400, 'Invalid attachment path.');
      const signed = await request('/storage/v1/object/sign/submission-files/' + f.path, { service: true, method: 'POST', body: JSON.stringify({ expiresIn: 300 }) });
      const base = process.env.SUPABASE_URL || 'https://ptomtfvwhhocaxgpvesg.supabase.co';
      return { name: f.name, purpose: f.purpose, url: base + '/storage/v1' + signed.signedURL };
    }));
    return res.json({ ok: true, files });
  } catch (err) { return failure(res, err); }
};
