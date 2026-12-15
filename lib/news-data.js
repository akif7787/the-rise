'use strict';
/* Google News readiness: dynamic sitemaps + RSS from Supabase public data.
   No design impact. Dates always ISO-8601 with timezone. */
const { request } = require('./server');
const { slugify, stripHtml } = require('./og-data');

const ORIGIN = 'https://www.therisebd.com';
const PUBLICATION = 'The Rise';
const LANGUAGE = 'en';

function xmlEscape(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
function parseDate(v) {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}
/* ISO with +06:00 (Asia/Dhaka) offset, e.g. 2026-12-16T03:53:00+06:00 */
function isoDhaka(date) {
  const d = parseDate(date);
  if (!d) return '';
  const shifted = new Date(d.getTime() + 6 * 3600 * 1000);
  return shifted.toISOString().replace(/\.\d{3}Z$/, '+06:00');
}
function absImage(image, origin) {
  const img = String(image || '').trim();
  if (!img) return (origin || ORIGIN) + '/og-default.jpg';
  if (/^https?:\/\//i.test(img)) return img;
  return (origin || ORIGIN) + '/' + img.replace(/^\//, '');
}
/* Same unique-slug rule as client/og-data so URLs match everywhere. */
function uniqueSlugs(rows, titleOf) {
  const seen = {};
  return rows.map((row) => {
    const stored = row.slug ? slugify(row.slug) : '';
    const base = stored || slugify(titleOf(row));
    let slug = base;
    if (seen[base] && seen[base] !== row.id) {
      slug = base + '-' + String(row.id).replace(/[^a-z0-9]/gi, '').slice(0, 6).toLowerCase();
    }
    seen[base] = row.id;
    return slug;
  });
}
function normalizeArticles(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const slugs = uniqueSlugs(list, (r) => r.headline);
  return list.map((r, i) => ({
    kind: 'article', id: r.id, slug: slugs[i],
    url: ORIGIN + '/article/' + slugs[i],
    title: String(r.headline || 'Untitled').trim(),
    description: stripHtml(r.dek || (Array.isArray(r.body) ? r.body[0] : '') || '', 300),
    author: String(r.author || 'The Rise Editorial').trim(),
    authorId: r.author_id || '',
    category: String(r.topic || '').trim(),
    image: absImage(r.image_url),
    publishedAt: parseDate(r.created_at) || parseDate(r.date_label),
    modifiedAt: parseDate(r.updated_at) || parseDate(r.created_at) || parseDate(r.date_label)
  })).filter((x) => x.title && x.slug);
}
function normalizeStories(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const slugs = uniqueSlugs(list, (r) => r.name || r.headline);
  return list.map((r, i) => ({
    kind: 'story', id: r.id, slug: slugs[i],
    url: ORIGIN + '/story/' + slugs[i],
    title: String(r.headline || [r.name, r.achievement].filter(Boolean).join(': ') || r.name || 'Spotlight').trim(),
    description: stripHtml(r.summary || r.achievement || (Array.isArray(r.body) ? r.body[0] : '') || '', 300),
    author: 'The Rise Editorial Desk',
    authorId: '',
    category: String(r.category || '').trim(),
    image: absImage(r.local_image || r.image_url),
    publishedAt: parseDate(r.created_at) || parseDate(r.featured_date),
    modifiedAt: parseDate(r.updated_at) || parseDate(r.created_at) || parseDate(r.featured_date)
  })).filter((x) => x.title && x.slug);
}
async function fetchContent(deps = {}) {
  const requestFn = deps.requestFn || request;
  const [articles, stories, authors] = await Promise.allSettled([
    requestFn('/rest/v1/news_articles?select=*&order=created_at.desc,id.asc&limit=1000'),
    requestFn('/rest/v1/spotlights?select=*&order=created_at.desc,id.asc&limit=1000'),
    requestFn('/rest/v1/authors?select=id,name&order=id.asc&limit=200')
  ]);
  return {
    articles: normalizeArticles(articles.status === 'fulfilled' ? articles.value : []),
    stories: normalizeStories(stories.status === 'fulfilled' ? stories.value : []),
    authors: authors.status === 'fulfilled' && Array.isArray(authors.value) ? authors.value : []
  };
}
function buildNewsSitemap(items, now = new Date()) {
  const cutoff = now.getTime() - 48 * 3600 * 1000;
  const fresh = items
    .filter((x) => x.publishedAt && x.publishedAt.getTime() >= cutoff && x.publishedAt.getTime() <= now.getTime() + 3600 * 1000)
    .sort((a, b) => b.publishedAt - a.publishedAt)
    .slice(0, 1000);
  const urls = fresh.map((x) => [
    '  <url>',
    '    <loc>' + xmlEscape(x.url) + '</loc>',
    '    <news:news>',
    '      <news:publication>',
    '        <news:name>' + xmlEscape(PUBLICATION) + '</news:name>',
    '        <news:language>' + LANGUAGE + '</news:language>',
    '      </news:publication>',
    '      <news:publication_date>' + isoDhaka(x.publishedAt) + '</news:publication_date>',
    '      <news:title>' + xmlEscape(x.title) + '</news:title>',
    '    </news:news>',
    '  </url>'
  ].join('\n')).join('\n');
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"\n' +
    '        xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">\n' +
    (urls ? urls + '\n' : '') + '</urlset>\n';
}
const STATIC_PAGES = [
  ['/', 'daily', '1.0'], ['/articles.html', 'daily', '0.9'], ['/spotlights.html', 'daily', '0.9'],
  ['/categories.html', 'weekly', '0.8'], ['/epaper.html', 'weekly', '0.8'],
  ['/about.html', 'monthly', '0.8'], ['/contact.html', 'monthly', '0.7'],
  ['/advertise.html', 'monthly', '0.7'], ['/nominate.html', 'monthly', '0.7'],
  ['/submit-article.html', 'monthly', '0.7'], ['/careers.html', 'monthly', '0.6'],
  ['/ambassador.html', 'monthly', '0.6'], ['/standards.html', 'monthly', '0.7'],
  ['/privacy.html', 'monthly', '0.6'], ['/terms.html', 'monthly', '0.6']
];
function buildSitemap(content, now = new Date()) {
  const today = isoDhaka(now).slice(0, 10);
  const entries = [];
  for (const [path, freq, prio] of STATIC_PAGES) {
    entries.push({ loc: ORIGIN + path, lastmod: today, freq, prio });
  }
  const categories = new Set();
  for (const x of [...content.articles, ...content.stories]) {
    entries.push({
      loc: x.url,
      lastmod: x.modifiedAt ? isoDhaka(x.modifiedAt).slice(0, 10) : today,
      freq: 'monthly', prio: '0.8'
    });
    if (x.category) categories.add(x.category);
  }
  const authorIds = new Set(['akif', 'nasir']);
  for (const a of content.authors || []) if (a && a.id) authorIds.add(String(a.id));
  for (const a of content.articles) if (a.authorId) authorIds.add(String(a.authorId));
  for (const id of authorIds) {
    entries.push({ loc: ORIGIN + '/author/' + encodeURIComponent(id), lastmod: today, freq: 'monthly', prio: '0.6' });
  }
  for (const cat of categories) {
    entries.push({
      loc: ORIGIN + '/articles.html?category=' + encodeURIComponent(cat),
      lastmod: today, freq: 'weekly', prio: '0.7'
    });
  }
  const seen = new Set();
  const urls = entries.filter((e) => !seen.has(e.loc) && seen.add(e.loc)).map((e) => [
    '  <url>',
    '    <loc>' + xmlEscape(e.loc) + '</loc>',
    '    <lastmod>' + e.lastmod + '</lastmod>',
    '    <changefreq>' + e.freq + '</changefreq>',
    '    <priority>' + e.prio + '</priority>',
    '  </url>'
  ].join('\n')).join('\n');
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls + '\n</urlset>\n';
}
function buildRss(items, now = new Date()) {
  const latest = [...items]
    .filter((x) => x.publishedAt)
    .sort((a, b) => b.publishedAt - a.publishedAt)
    .slice(0, 50);
  const entries = latest.map((x) => [
    '    <item>',
    '      <title>' + xmlEscape(x.title) + '</title>',
    '      <link>' + xmlEscape(x.url) + '</link>',
    '      <guid isPermaLink="true">' + xmlEscape(x.url) + '</guid>',
    '      <description>' + xmlEscape(x.description) + '</description>',
    x.category ? '      <category>' + xmlEscape(x.category) + '</category>' : '',
    '      <dc:creator>' + xmlEscape(x.author) + '</dc:creator>',
    '      <pubDate>' + x.publishedAt.toUTCString() + '</pubDate>',
    '      <media:content url="' + xmlEscape(x.image) + '" medium="image"/>',
    '    </item>'
  ].filter(Boolean).join('\n')).join('\n');
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/" xmlns:atom="http://www.w3.org/2005/Atom">\n' +
    '  <channel>\n' +
    '    <title>The Rise</title>\n' +
    '    <link>' + ORIGIN + '/</link>\n' +
    '    <description>Daily news updates and inspiring stories of people doing great work — Bangladesh-first digital magazine.</description>\n' +
    '    <language>en</language>\n' +
    '    <lastBuildDate>' + now.toUTCString() + '</lastBuildDate>\n' +
    '    <atom:link href="' + ORIGIN + '/feed.xml" rel="self" type="application/rss+xml"/>\n' +
    (entries ? entries + '\n' : '') +
    '  </channel>\n</rss>\n';
}
function buildNewsArticleJsonLd(record, url, origin) {
  const o = origin || ORIGIN;
  const author = { '@type': 'Person', name: record.author || 'The Rise Editorial' };
  if (record.authorId) author.url = o + '/author/' + encodeURIComponent(record.authorId);
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: record.title,
    description: record.description || '',
    image: [absImage(record.image, o)],
    author,
    publisher: {
      '@type': 'Organization',
      name: PUBLICATION,
      url: o + '/',
      logo: { '@type': 'ImageObject', url: o + '/logo-mark.png' }
    },
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    url
  };
  if (record.publishedAt) ld.datePublished = isoDhaka(record.publishedAt);
  if (record.modifiedAt || record.publishedAt) ld.dateModified = isoDhaka(record.modifiedAt || record.publishedAt);
  if (record.topic || record.category) ld.articleSection = record.topic || record.category;
  return ld;
}
function sendXml(res, body, contentType) {
  res.setHeader('Content-Type', contentType || 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
  return res.status(200).send(body);
}
module.exports = {
  ORIGIN, xmlEscape, parseDate, isoDhaka, absImage,
  normalizeArticles, normalizeStories, fetchContent,
  buildNewsSitemap, buildSitemap, buildRss, buildNewsArticleJsonLd, sendXml
};
