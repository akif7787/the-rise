const { rateLimit, httpError } = require('../lib/server');
const { createHash } = require('node:crypto');
const SUPABASE_URL = 'https://ptomtfvwhhocaxgpvesg.supabase.co';
const SUPABASE_KEY = 'sb_publishable_9kIM2Vb-1qj9fHWytOj-ag_xc5hcQG0';

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function formatFromAddress(rawFrom, defaultDisplayName) {
  const raw = String(rawFrom || '').trim();
  if (!raw) return `${defaultDisplayName || 'The Rise BD'} <onboarding@resend.dev>`;
  const match = raw.match(/^(.*?)<([^>]+)>$/);
  const addr = (match ? match[2] : raw).trim();
  const existingName = match ? match[1].trim() : '';
  const displayName = existingName || defaultDisplayName || 'The Rise BD';
  return `${displayName} <${addr}>`;
}

async function verifyNewsroomAuth(authHeader) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}` }
  });
  if (!userRes.ok) return null;
  const user = await userRes.json();
  if (!user || !user.email) return null;

  const roleRes = await fetch(
    `${SUPABASE_URL}/rest/v1/team_roles?select=role&email=eq.${encodeURIComponent(user.email)}`,
    { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}` } }
  );
  if (!roleRes.ok) return null;
  const rows = await roleRes.json();
  if (!Array.isArray(rows) || !rows[0]) return null;
  const role = rows[0].role;
  if (role !== 'Admin' && role !== 'Moderator') return null;
  return { email: user.email, role };
}

async function sendResendEmail(apiKey, payload, idempotencyKey) {
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {})
    },
    body: JSON.stringify(payload)
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    throw new Error(data.message || `Resend error ${r.status}`);
  }
  return data;
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    return res.status(503).json({
      ok: false,
      error: 'RESEND_API_KEY is not configured in Vercel Environment Variables.'
    });
  }

  const rawFrom = process.env.RESEND_FROM_EMAIL;
  const newsletterFrom = formatFromAddress(rawFrom, 'The Rise BD Newsletter');
  const fromEmail = formatFromAddress(rawFrom, 'The Rise BD');
  try {
    let body;
    try { body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; } catch (_) { throw httpError(400, 'Invalid JSON request.'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError(400, 'Invalid request.');
    const action = body.action;
    if (action === 'subscribe_welcome') {
      return res.status(403).json({ ok: false, error: 'Welcome messages are sent only after a confirmed subscription.' });
    }
    if (action === 'broadcast') {
      const member = await verifyNewsroomAuth(req.headers.authorization || '');
      if (!member) {
        return res.status(401).json({ ok: false, error: 'Unauthorized: valid Newsroom Admin/Moderator session required.' });
      }

      await rateLimit(req, 'broadcast', 20);
      const recipients = Array.isArray(body.recipients)
        ? body.recipients.map((e) => String(e || '').trim()).filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))
        : [];
      const subject = String(body.subject || '').trim();
      const headline = String(body.headline || '').trim();
      const message = String(body.body || '').trim();

      if (!recipients.length || !subject || !message) {
        return res.status(400).json({ ok: false, error: 'Recipients, subject, and body are required.' });
      }

      const html = `
        <div style="font-family:Georgia,serif;max-width:600px;margin:0 auto;padding:24px;color:#111827;">
          <p style="font-size:12px;letter-spacing:0.12em;text-transform:uppercase;color:#6b7280;margin:0 0 8px;">THE RISE BD · DISPATCH</p>
          ${headline ? `<h1 style="font-size:26px;line-height:1.25;margin:0 0 16px;">${escapeHtml(headline)}</h1>` : ''}
          <div style="font-size:16px;line-height:1.7;color:#1f2937;white-space:pre-line;">${escapeHtml(message)}</div>
          <hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0;">
          <p style="font-size:12px;color:#6b7280;">Sent from The Rise BD Newsroom · <a href="https://therisebd.com" style="color:#111827;">therisebd.com</a></p>
        </div>`;

      const uniqueRecipients = [...new Set(recipients)];
      if (uniqueRecipients.length > 5000) throw httpError(400, "Send at most 5,000 recipients per campaign.");
      let sent = 0;
      for (let offset = 0; offset < uniqueRecipients.length; offset += 100) {
      const batchPayload = uniqueRecipients.slice(offset, offset + 100).map((to) => ({
        from: newsletterFrom,
        to: [to],
        subject,
        html
      }));

      const batchRes = await fetch('https://api.resend.com/emails/batch', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': createHash('sha256').update(JSON.stringify({ requestId: body.requestId, member: member.email, subject, message, batchPayload })).digest('hex')
        },
        body: JSON.stringify(batchPayload)
      });
      const batchData = await batchRes.json().catch(() => ({}));
      if (!batchRes.ok) {
        return res.status(502).json({ ok: false, sent, error: 'Delivery stopped after ' + sent + ' recipients. Retry the same campaign to resume safely.' });
      }
      sent += batchPayload.length;
      }
      return res.status(200).json({ ok: true, sent });
    }

    if (action === 'interview_invite') {
      const member = await verifyNewsroomAuth(req.headers.authorization || '');
      if (!member) {
        return res.status(401).json({ ok: false, error: 'Unauthorized: valid Newsroom session required.' });
      }
      await rateLimit(req, 'interview', 30);
      const to = String(body.to || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
        return res.status(400).json({ ok: false, error: 'Valid applicant email is required.' });
      }
      const name = String(body.name || 'Applicant').trim();
      const role = String(body.role || 'Open Role').trim();
      const dateStr = String(body.date || '').trim();
      const timeStr = String(body.time || '').trim();
      const modeLink = String(body.location || '').trim();
      const note = String(body.note || '').trim();
      const subject = `Interview Invitation: ${role} — The Rise BD`;
      const html = `
        <div style="font-family:Georgia,serif;max-width:580px;margin:0 auto;padding:24px;color:#111827;">
          <p style="font-size:12px;letter-spacing:0.12em;text-transform:uppercase;color:#6b7280;margin:0 0 8px;">THE RISE BD · RECRUITMENT</p>
          <h1 style="font-size:24px;margin:0 0 12px;">Interview Invitation</h1>
          <p style="font-size:15px;line-height:1.6;color:#374151;">Dear <strong>${escapeHtml(name)}</strong>,</p>
          <p style="font-size:15px;line-height:1.6;color:#374151;">Thank you for applying for <strong>${escapeHtml(role)}</strong> at The Rise BD. We would like to invite you for an interview.</p>
          <div style="background:#F9FAFB;border:1px solid #E5E7EB;border-radius:10px;padding:16px;margin:16px 0;font-family:sans-serif;font-size:14px;">
            ${dateStr ? `<p style="margin:4px 0;"><strong>Date:</strong> ${escapeHtml(dateStr)}</p>` : ''}
            ${timeStr ? `<p style="margin:4px 0;"><strong>Time:</strong> ${escapeHtml(timeStr)}</p>` : ''}
            ${modeLink ? `<p style="margin:4px 0;"><strong>Meeting Link / Location:</strong> ${escapeHtml(modeLink)}</p>` : ''}
          </div>
          ${note ? `<p style="font-size:14px;line-height:1.6;color:#374151;white-space:pre-line;">${escapeHtml(note)}</p>` : ''}
          <p style="font-size:13px;color:#6b7280;margin-top:20px;">Best regards,<br>The Rise BD Editorial &amp; Recruitment Desk</p>
        </div>`;

      const result = await sendResendEmail(apiKey, {
        from: fromEmail,
        to: [to],
        subject,
        html
      }, createHash('sha256').update(JSON.stringify({ to, subject, html })).digest('hex'));
      return res.status(200).json({ ok: true, id: result.id });
    }

    if (action === 'contact_message') {
      await rateLimit(req, 'contact', 10);
      const name = String(body.name || 'Visitor').trim();
      const visitorEmail = String(body.email || '').trim().toLowerCase();
      const msg = String(body.message || '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(visitorEmail) || !msg) {
        return res.status(400).json({ ok: false, error: 'Valid email and message are required.' });
      }
      const inbox = process.env.CONTACT_INBOX_EMAIL || 'hello@therisebd.com';
      const html = `
        <div style="font-family:Georgia,serif;max-width:580px;margin:0 auto;padding:24px;color:#111827;">
          <p style="font-size:12px;letter-spacing:0.12em;text-transform:uppercase;color:#6b7280;margin:0 0 8px;">THE RISE BD · CONTACT FORM</p>
          <h1 style="font-size:22px;margin:0 0 12px;">New Contact Message</h1>
          <p style="font-size:14px;color:#374151;"><strong>From:</strong> ${escapeHtml(name)} (${escapeHtml(visitorEmail)})</p>
          <div style="background:#F9FAFB;border:1px solid #E5E7EB;border-radius:10px;padding:16px;margin:14px 0;font-size:15px;line-height:1.65;white-space:pre-line;">${escapeHtml(msg)}</div>
        </div>`;

      const result = await sendResendEmail(apiKey, {
        from: fromEmail,
        to: [inbox],
        reply_to: visitorEmail,
        subject: `Contact Message from ${name} — The Rise BD`,
        html
      });
      return res.status(200).json({ ok: true, id: result.id });
    }

    return res.status(400).json({ ok: false, error: 'Unsupported action' });
  } catch (err) {
    return res.status(err.status || 503).json({ ok: false, error: err && err.message ? err.message : 'Email send failed' });
  }
};

// Called only by the server after the database has confirmed the public form.
module.exports.notifySubmission = async function (kind, data) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return false;
  const rawFrom = process.env.RESEND_FROM_EMAIL;
  if (!rawFrom) return false;
  if (kind === 'newsletter') {
    const from = formatFromAddress(rawFrom, 'The Rise BD Newsletter');
    await sendResendEmail(key, { from, to: [data.email], subject: 'Welcome to The Rise BD Newsletter', html: '<h1>Welcome to The Rise BD</h1><p>Your subscription has been saved.</p><p>Topics: ' + escapeHtml(data.topics.join(', ')) + '</p>' });
  } else if (kind === 'inquiry' && data.slot === 'General Contact Message') {
    const from = formatFromAddress(rawFrom, 'The Rise BD');
    await sendResendEmail(key, { from, to: [process.env.CONTACT_INBOX_EMAIL || 'hello@therisebd.com'], subject: 'New contact message — The Rise BD', html: '<p>From: ' + escapeHtml(data.name) + ' (' + escapeHtml(data.company) + ')</p><p>' + escapeHtml(data.message) + '</p>' });
  }
  return true;
};
