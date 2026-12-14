'use strict';
const { request, body, text, email, member, failure, httpError } = require('../lib/server');
const ROLES = ['Admin', 'Editor', 'Moderator'];

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function formatFromAddress(rawFrom) {
  const raw = String(rawFrom || '').trim();
  if (!raw) return 'The Rise BD Security <onboarding@resend.dev>';
  const match = raw.match(/^(.*?)<([^>]+)>$/);
  const addr = (match ? match[2] : raw).trim();
  const displayName = (match && match[1].trim()) || 'The Rise BD Security';
  return `${displayName} <${addr}>`;
}

async function sendSecurityAlert({ action, actorEmail, targetName, targetEmail, targetRole, prevName, prevEmail, prevRole, passwordChanged }) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { sent: false, reason: 'RESEND_API_KEY not configured' };
  const toEmail = (process.env.SECURITY_ALERT_EMAIL || 'hello@therisebd.com').trim();
  const from = formatFromAddress(process.env.RESEND_FROM_EMAIL);
  const when = new Date().toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', dateStyle: 'medium', timeStyle: 'short' }) + ' (Dhaka)';
  const rows = [
    ['Action', action],
    ['Changed By', actorEmail],
    ['Member Name', prevName && prevName !== targetName ? `${prevName} → ${targetName}` : targetName],
    ['Member Email', prevEmail && prevEmail !== targetEmail ? `${prevEmail} → ${targetEmail}` : targetEmail],
    ['Assigned Role', prevRole && prevRole !== targetRole ? `${prevRole} → ${targetRole}` : targetRole],
    ['Password Updated', passwordChanged ? 'Yes' : 'No'],
    ['Time', when]
  ];
  const tableRows = rows.map(([k, v]) => `<tr><td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;font-weight:600;color:#374151;">${escapeHtml(k)}</td><td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;color:#111827;">${escapeHtml(v)}</td></tr>`).join('');
  const html = `<div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px;">
    <p style="font-size:12px;letter-spacing:1.4px;text-transform:uppercase;color:#6335EB;font-weight:700;margin:0 0 8px;">THE RISE NEWSROOM SECURITY ALERT</p>
    <h2 style="margin:0 0 14px;color:#111827;">${escapeHtml(action)}</h2>
    <p style="margin:0 0 16px;color:#4b5563;font-size:14px;">A change was made in <strong>Team &amp; Roles</strong> on therisebd.com:</p>
    <table style="width:100%;border-collapse:collapse;font-size:14px;">${tableRows}</table>
    <p style="margin:18px 0 0;color:#6b7280;font-size:12px;">If you did not authorise this change, sign in to the Newsroom immediately and review Team &amp; Roles.</p>
  </div>`;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [toEmail], subject: `[The Rise Alert] ${action}: ${targetName} (${targetRole})`, html }),
      signal: AbortSignal.timeout(10000)
    });
    return { sent: r.ok, to: toEmail };
  } catch (_) {
    return { sent: false };
  }
}

async function findAuthUserByEmail(addr) {
  const list = await request('/auth/v1/admin/users?page=1&per_page=200', { service: true });
  const users = Array.isArray(list && list.users) ? list.users : [];
  return users.find(u => String(u.email || '').toLowerCase() === String(addr || '').toLowerCase()) || null;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!['POST', 'DELETE'].includes(req.method)) {
    res.setHeader('Allow', 'POST, DELETE');
    return res.status(405).json({ ok: false, error: 'Method not allowed.' });
  }
  try {
    const actor = await member(req);
    if (actor.role !== 'Admin') throw httpError(403, 'Only Admins can manage Newsroom team members.');

    if (req.method === 'DELETE') {
      const data = body(req);
      const id = text(data.id, 120, true);
      const allRows = await request('/rest/v1/team_roles?select=id,name,email,role', { service: true });
      const target = Array.isArray(allRows) ? allRows.find(r => String(r.id) === id) : null;
      if (!target) throw httpError(404, 'Team member not found.');
      if (Array.isArray(allRows) && allRows.length <= 1) throw httpError(400, 'At least one team member must remain.');
      await request('/rest/v1/team_roles?id=eq.' + encodeURIComponent(id), { service: true, method: 'DELETE' });
      const alert = await sendSecurityAlert({
        action: 'Team Member Removed',
        actorEmail: actor.email,
        targetName: target.name,
        targetEmail: target.email,
        targetRole: target.role,
        passwordChanged: false
      });
      return res.status(200).json({ ok: true, removed: target, alertSent: alert.sent });
    }

    const data = body(req);
    const editId = typeof data.id === 'string' ? data.id.trim() : '';
    const prevEmailRaw = typeof data.previousEmail === 'string' ? data.previousEmail.trim().toLowerCase() : '';
    const fullName = text(data.name, 120, true);
    const addr = email(data.email);
    const role = text(data.role, 30, true);
    if (!ROLES.includes(role)) throw httpError(400, 'Choose Admin, Editor, or Moderator.');

    const password = typeof data.password === 'string' ? data.password.trim() : '';
    if (password && (password.length < 8 || password.length > 128)) {
      throw httpError(400, 'Password must be at least 8 characters (or leave blank).');
    }

    let prevRow = null;
    if (editId) {
      const existing = await request('/rest/v1/team_roles?select=id,name,email,role&id=eq.' + encodeURIComponent(editId), { service: true });
      prevRow = Array.isArray(existing) && existing[0] ? existing[0] : null;
    }

    let authStatus = 'existing';
    const lookupEmail = (prevRow && prevRow.email) || prevEmailRaw || addr;

    if (editId) {
      try {
        const found = await findAuthUserByEmail(lookupEmail);
        if (found && found.id) {
          const patch = { email: addr, email_confirm: true, user_metadata: { name: fullName, role } };
          if (password) patch.password = password;
          await request('/auth/v1/admin/users/' + encodeURIComponent(found.id), {
            service: true,
            method: 'PUT',
            body: JSON.stringify(patch)
          });
          authStatus = password ? 'password_updated' : 'updated';
        } else if (password) {
          await request('/auth/v1/admin/users', {
            service: true,
            method: 'POST',
            body: JSON.stringify({ email: addr, password, email_confirm: true, user_metadata: { name: fullName, role } })
          });
          authStatus = 'created';
        }
      } catch (_) {}

      const updated = await request('/rest/v1/team_roles?id=eq.' + encodeURIComponent(editId), {
        service: true,
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ name: fullName, email: addr, role })
      });
      const row = Array.isArray(updated) && updated[0] ? updated[0] : { id: editId, name: fullName, email: addr, role };
      const alert = await sendSecurityAlert({
        action: 'Team Member Updated',
        actorEmail: actor.email,
        targetName: fullName,
        targetEmail: addr,
        targetRole: role,
        prevName: prevRow && prevRow.name,
        prevEmail: prevRow && prevRow.email,
        prevRole: prevRow && prevRow.role,
        passwordChanged: Boolean(password)
      });
      return res.status(200).json({ ok: true, member: row, authStatus, alertSent: alert.sent });
    }

    try {
      if (password) {
        await request('/auth/v1/admin/users', {
          service: true,
          method: 'POST',
          body: JSON.stringify({ email: addr, password, email_confirm: true, user_metadata: { name: fullName, role } })
        });
        authStatus = 'created';
      } else {
        await request('/auth/v1/invite', {
          service: true,
          method: 'POST',
          body: JSON.stringify({ email: addr, data: { name: fullName, role } })
        });
        authStatus = 'invited';
      }
    } catch (authErr) {
      const msg = String(authErr && authErr.message || '');
      const alreadyExists = authErr.status === 422 || /already|exists|registered/i.test(msg);
      if (!alreadyExists) throw authErr;
      authStatus = 'existing';
      if (password) {
        try {
          const found = await findAuthUserByEmail(addr);
          if (found && found.id) {
            await request('/auth/v1/admin/users/' + encodeURIComponent(found.id), {
              service: true,
              method: 'PUT',
              body: JSON.stringify({ password, email_confirm: true, user_metadata: { name: fullName, role } })
            });
            authStatus = 'password_updated';
          }
        } catch (_) {}
      }
    }

    const saved = await request('/rest/v1/team_roles?on_conflict=email', {
      service: true,
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify({ name: fullName, email: addr, role })
    });
    const row = Array.isArray(saved) ? saved[0] : saved;
    const alert = await sendSecurityAlert({
      action: 'Team Member Added',
      actorEmail: actor.email,
      targetName: fullName,
      targetEmail: addr,
      targetRole: role,
      passwordChanged: Boolean(password)
    });
    return res.status(200).json({ ok: true, member: row || { name: fullName, email: addr, role }, authStatus, alertSent: alert.sent });
  } catch (err) {
    return failure(res, err);
  }
};
