'use strict';
const { request } = require('./server');

const SEEDS = {
  'article:climate-governance-bangladesh-local-capacity': {
    id: 'climate-governance-bangladesh-local-capacity',
    title: 'Why National Climate Policies Struggle at Bangladesh’s Local Level — And What Must Change',
    description: 'A peer-reviewed study co-authored by researchers from seven Bangladeshi universities examines why strong national climate frameworks often stall between central ministries and local government institutions.',
    image: 'https://images.unsplash.com/photo-1547683905-f686c993aae5?auto=format&fit=crop&w=1200&q=80',
    author: 'Mohammed Ahanaf Akif Rahman',
    topic: 'Policy & Society'
  },
  'story:nasir': {
    id: 'nasir',
    title: 'Mohammad Nasir Uddin: first-prize recognition for research',
    description: 'First-prize recognition at the 2nd Annual International OSH Research Conference 2026.',
    image: 'team-nasir.jpg',
    author: 'Mohammad Nasir Uddin',
    topic: 'Research'
  },
  'story:zahid': {
    id: 'zahid',
    title: 'M. Zahid Hasan: a Princeton physicist honoured for quantum discovery',
    description: 'Davisson-Germer Prize in atomic or surface physics for discovering new topological states in quantum materials.',
    image: '',
    author: 'M. Zahid Hasan',
    topic: 'Research'
  }
};

function stripHtml(value, maxLen = 220) {
  const plain = String(value || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain || plain.length <= maxLen) return plain;
  return plain.slice(0, maxLen - 1).trimEnd() + '…';
}

function escapeAttr(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function resolveOrigin(req) {
  const host = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || 'www.therisebd.com').split(',')[0].trim();
  if (!host) return 'https://www.therisebd.com';
  const protoHeader = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const isLocal = /^localhost(?::\d+)?$|^127\.0\.0\.1(?::\d+)?$/i.test(host);
  const proto = isLocal ? (protoHeader || 'http') : 'https';
  return proto + '://' + host;
}

function slugify(value) {
  var slug = String(value || '').toLowerCase().normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '').replace(/['\u2019]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (slug.length > 80) slug = slug.slice(0, 80).replace(/-[^-]*$/, '');
  return slug || 'story';
}
function getQuerySlug(req) {
  if (req?.query?.slug && typeof req.query.slug === 'string') return req.query.slug.trim().toLowerCase().slice(0, 120);
  try {
    var u = new URL(req?.url || '/', 'https://www.therisebd.com');
    var fromQuery = (u.searchParams.get('slug') || '').trim().toLowerCase();
    if (fromQuery) return fromQuery.slice(0, 120);
    var m = u.pathname.match(/\/(?:article|story)\/([a-z0-9-]+)\/?$/i);
    return m ? decodeURIComponent(m[1]).toLowerCase() : '';
  } catch (_) { return ''; }
}
async function fetchRecordBySlug(kind, slug, deps = {}) {
  var cleanKind = kind === 'story' ? 'story' : 'article';
  var cleanSlug = String(slug || '').trim().toLowerCase();
  if (!cleanSlug) return null;
  var requestFn = deps.requestFn || request;
  var table = cleanKind === 'story' ? 'spotlights' : 'news_articles';
  var titleCol = cleanKind === 'story' ? 'name' : 'headline';
  try {
    var rows = await requestFn('/rest/v1/' + table + '?select=id,' + titleCol + '&order=created_at.desc,id.asc&limit=500');
    var list = Array.isArray(rows) ? rows : [];
    var seen = {};
    for (var i = 0; i < list.length; i++) {
      var base = slugify(list[i][titleCol]);
      var candidate = base;
      if (seen[base] && seen[base] !== list[i].id) {
        candidate = base + '-' + String(list[i].id).replace(/[^a-z0-9]/gi, '').slice(0, 6).toLowerCase();
      }
      seen[base] = list[i].id;
      if (candidate === cleanSlug || base === cleanSlug) return fetchRecord(cleanKind, list[i].id, deps);
    }
  } catch (_) {}
  for (var key in SEEDS) {
    if (key.indexOf(cleanKind + ':') === 0 && slugify(SEEDS[key].title) === cleanSlug) return SEEDS[key];
    if (cleanKind === 'story' && key.indexOf('story:') === 0 && slugify(SEEDS[key].author) === cleanSlug) return SEEDS[key];
  }
  return null;
}
function getQueryId(req) {
  if (req?.query?.id && typeof req.query.id === 'string') return req.query.id.trim().slice(0, 200);
  try {
    const u = new URL(req?.url || '/', 'https://www.therisebd.com');
    return (u.searchParams.get('id') || '').trim().slice(0, 200);
  } catch (_) {
    return '';
  }
}

async function fetchRecord(kind, id, { requestFn = request } = {}) {
  const cleanKind = kind === 'story' ? 'story' : 'article';
  const cleanId = String(id || '').trim().slice(0, 200);
  if (!cleanId) return null;

  const table = cleanKind === 'story' ? 'spotlights' : 'news_articles';
  const selectCols = '*';

  try {
    const rows = await requestFn(
      `/rest/v1/${table}?select=${selectCols}&id=eq.${encodeURIComponent(cleanId)}&limit=1`
    );
    const row = Array.isArray(rows) && rows[0] ? rows[0] : null;
    if (row) {
      const bodyArr = Array.isArray(row.body) ? row.body : [];
      if (cleanKind === 'story') {
        const title = String(row.headline || '').trim()
          || [row.name, row.achievement].filter(Boolean).join(': ')
          || 'Spotlight Story — The Rise';
        const description = stripHtml(row.summary || row.achievement || bodyArr[0] || 'Read this Spotlight story on The Rise.');
        return {
          id: cleanId,
          title,
          description,
          image: String(row.local_image || row.image_url || '').trim(),
          author: 'The Rise Editorial Desk',
          authorId: '',
          publishedAt: row.created_at || row.featured_date || '',
          modifiedAt: row.updated_at || row.created_at || row.featured_date || '',
          topic: String(row.category || 'Spotlight').trim()
        };
      }
      const title = String(row.headline || 'The Rise Newsroom').trim();
      const description = stripHtml(row.dek || bodyArr[0] || 'Read the full published article on The Rise.');
      return {
        id: cleanId,
        title,
        description,
        image: String(row.image_url || '').trim(),
        author: String(row.author || 'The Rise Editorial').trim(),
        authorId: row.author_id || '',
        publishedAt: row.created_at || row.date_label || '',
        modifiedAt: row.updated_at || row.created_at || row.date_label || '',
        topic: String(row.topic || 'Newsroom').trim()
      };
    }
  } catch (_) {
    // Fall back to bundled seeds below if Supabase is temporarily unreachable or test mode uses local seeds.
  }

  return SEEDS[`${cleanKind}:${cleanId}`] || null;
}

module.exports = {
  SEEDS,
  stripHtml,
  escapeAttr,
  resolveOrigin,
  getQueryId,
  getQuerySlug,
  slugify,
  fetchRecordBySlug,
  fetchRecord
};
