'use strict';
const { createHmac } = require('node:crypto');
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://ptomtfvwhhocaxgpvesg.supabase.co';
const PUBLIC_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_9kIM2Vb-1qj9fHWytOj-ag_xc5hcQG0';
function httpError(status, message) { return Object.assign(new Error(message), { status }); }
function serviceKey() { const key = process.env.SUPABASE_SERVICE_ROLE_KEY; if (!key) throw httpError(503, 'Submission service is not configured yet. Please contact the Newsroom.'); return key; }
async function request(path, { token, service = false, ...options } = {}) {
  const key = service ? serviceKey() : PUBLIC_KEY;
  const headers = { apikey: key, 'Content-Type': 'application/json', ...options.headers };
  if (token) headers.Authorization = 'Bearer ' + token;
  else if (service && !key.startsWith('sb_secret_')) headers.Authorization = 'Bearer ' + key;
  const response = await fetch(SUPABASE_URL + path, { ...options, headers, signal: AbortSignal.timeout(15000) });
  const text = await response.text(); let data; try { data = text ? JSON.parse(text) : null; } catch (_) {}
  if (!response.ok) throw httpError(response.status, data?.message || data?.error || 'Database request failed.');
  return data;
}
function body(req) { try { const value = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(); return value; } catch (_) { throw httpError(400, 'Invalid JSON request.'); } }
function text(value, max = 1000, required = false) { if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw httpError(400, 'A required field is missing or too long.'); return value.trim(); }
function email(value) { const e = text(value, 254, true).toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw httpError(400, 'Enter a valid email address.'); return e; }
async function member(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/, ''); if (!token) throw httpError(401, 'Please sign in.');
  const user = await request('/auth/v1/user', { token });
  const rows = await request('/rest/v1/team_roles?select=role&email=eq.' + encodeURIComponent(user.email), { token });
  if (!rows?.[0]) throw httpError(403, 'Newsroom membership required.');
  return { token, role: rows[0].role, email: user.email };
}
async function rateLimit(req, action, limit = 10, seconds = 3600) {
  const ip = req.headers['x-vercel-forwarded-for'] || req.socket?.remoteAddress || 'unknown';
  const bucket = createHmac('sha256', serviceKey()).update(action + ':' + ip).digest('hex');
  const allowed = await request('/rest/v1/rpc/consume_public_request', { service: true, method: 'POST', body: JSON.stringify({ bucket, max_requests: limit, window_seconds: seconds }) });
  if (allowed !== true) throw httpError(429, 'Too many requests. Please try again later.');
}
function failure(res, err) { return res.status(err.status && err.status < 500 ? err.status : 503).json({ ok: false, error: err.status && err.status < 500 ? err.message : 'The service is temporarily unavailable. Your form has not been confirmed. Please try again.' }); }
module.exports = { request, body, text, email, member, rateLimit, failure, httpError };
