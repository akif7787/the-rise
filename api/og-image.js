'use strict';
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const { getQueryId, fetchRecord } = require('../lib/og-data');

const ROOT_DIR = path.resolve(process.cwd());
const LOCAL_ASSET_ALLOWLIST = new Set([
  'akif-profile.jpg',
  'nasir .jpg',
  'team-ahanaf.jpg',
  'team-nasir.jpg',
  'favicon-98x98.png',
  'og-default.jpg'
]);

let brandBarCache = null;
let defaultOgCache = null;

function getBrandBarBuffer() {
  if (!brandBarCache) {
    brandBarCache = fs.readFileSync(path.join(ROOT_DIR, 'lib', 'og-brand-bar.png'));
  }
  return brandBarCache;
}

function getDefaultOgBuffer() {
  if (!defaultOgCache) {
    defaultOgCache = fs.readFileSync(path.join(ROOT_DIR, 'og-default.jpg'));
  }
  return defaultOgCache;
}

function isBlockedHostname(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^(127\.|10\.|192\.168\.|0\.|169\.254\.)/.test(h)) return true;
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  if (h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80')) return true;
  return false;
}

async function loadPhotoBuffer(rawImageUrl, fetchFn = fetch) {
  const raw = String(rawImageUrl || '').trim();
  if (!raw) return null;

  // 1. Safe inline base64 data URI (e.g. uploaded image prior to bucket URL)
  const dataMatch = raw.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (dataMatch) {
    const buf = Buffer.from(dataMatch[2], 'base64');
    return buf.length > 0 && buf.length <= 6 * 1024 * 1024 ? buf : null;
  }

  // 2. Relative static filename shipped in repo root (allowlisted only)
  if (!/^[a-z]+:\/\//i.test(raw) && !raw.startsWith('//')) {
    let decoded = raw.split('?')[0].split('#')[0].replace(/^\/+/, '');
    try { decoded = decodeURIComponent(decoded); } catch (_) {}
    const base = path.basename(decoded);
    if (!LOCAL_ASSET_ALLOWLIST.has(base)) return null;
    const full = path.resolve(ROOT_DIR, base);
    if (!full.startsWith(ROOT_DIR + path.sep)) return null;
    try {
      return fs.readFileSync(full);
    } catch (_) {
      return null;
    }
  }

  // 3. Public HTTPS URL (SSRF-guarded)
  let parsed;
  try {
    parsed = new URL(raw);
  } catch (_) {
    return null;
  }
  if (parsed.protocol !== 'https:' || isBlockedHostname(parsed.hostname)) return null;

  try {
    const resp = await fetchFn(parsed.toString(), {
      headers: { Accept: 'image/*' },
      signal: AbortSignal.timeout(7000)
    });
    if (!resp.ok) return null;
    const ab = await resp.arrayBuffer();
    const buf = Buffer.from(ab);
    return buf.length > 0 && buf.length <= 8 * 1024 * 1024 ? buf : null;
  } catch (_) {
    return null;
  }
}

async function renderBrandedOgJpeg(photoBuffer) {
  const topBuf = await sharp(photoBuffer, { failOn: 'none' })
    .rotate()
    .resize(1200, 526, { fit: 'cover', position: sharp.strategy.attention })
    .toBuffer();

  return sharp({
    create: { width: 1200, height: 630, channels: 3, background: '#0B3B45' }
  })
    .composite([
      { input: topBuf, top: 0, left: 0 },
      { input: getBrandBarBuffer(), top: 526, left: 0 }
    ])
    .jpeg({ quality: 88, progressive: true })
    .toBuffer();
}

module.exports = async function handler(req, res, deps = {}) {
  if (!['GET', 'HEAD'].includes(req.method || 'GET')) {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).end();
  }

  let kind = 'article';
  if (req?.query?.kind === 'story') kind = 'story';
  else {
    try {
      const u = new URL(req?.url || '/', 'https://www.therisebd.com');
      if (u.searchParams.get('kind') === 'story') kind = 'story';
    } catch (_) {}
  }

  const id = getQueryId(req);
  let outputBuffer = null;

  try {
    const record = await fetchRecord(kind, id, deps);
    if (record?.image) {
      const photoBuf = await loadPhotoBuffer(record.image, deps.fetchFn || fetch);
      if (photoBuf) {
        outputBuffer = await renderBrandedOgJpeg(photoBuf);
      }
    }
  } catch (_) {
    outputBuffer = null;
  }

  if (!outputBuffer) {
    outputBuffer = getDefaultOgBuffer();
  }

  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
  if (req.method === 'HEAD') return res.status(200).end();
  return res.status(200).send(outputBuffer);
};

module.exports.renderBrandedOgJpeg = renderBrandedOgJpeg;
module.exports.loadPhotoBuffer = loadPhotoBuffer;
module.exports.isBlockedHostname = isBlockedHostname;
