'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { escapeAttr, resolveOrigin, getQueryId, getQuerySlug, slugify, fetchRecord, fetchRecordBySlug } = require('./og-data');
const { buildNewsArticleJsonLd } = require('./news-data');

const templateCache = {};
function loadTemplate(kind) {
  const filename = kind === 'story' ? 'story.html' : 'article.html';
  if (!templateCache[filename]) {
    templateCache[filename] = fs.readFileSync(path.join(process.cwd(), filename), 'utf8');
  }
  return templateCache[filename];
}

function buildMetaBlock({ pageTitle, ogTitle, description, url, imageUrl, ogType, robots }) {
  const safePageTitle = escapeAttr(pageTitle);
  const safeOgTitle = escapeAttr(ogTitle || pageTitle);
  const safeDesc = escapeAttr(description);
  const safeUrl = escapeAttr(url);
  const safeImg = escapeAttr(imageUrl);
  return [
    `<title>${safePageTitle}</title>`,
    `<meta name="description" content="${safeDesc}">`,
    `<link rel="canonical" href="${safeUrl}">`,
    `<meta property="og:site_name" content="The Rise.">`,
    `<meta property="og:type" content="${ogType}">`,
    `<meta property="og:title" content="${safeOgTitle}">`,
    `<meta property="og:description" content="${safeDesc}">`,
    `<meta property="og:url" content="${safeUrl}">`,
    `<meta property="og:image" content="${safeImg}">`,
    `<meta property="og:image:secure_url" content="${safeImg}">`,
    `<meta property="og:image:type" content="image/jpeg">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta property="og:image:alt" content="${safeOgTitle}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${safeOgTitle}">`,
    `<meta name="twitter:description" content="${safeDesc}">`,
    `<meta name="twitter:image" content="${safeImg}">`,
    `<meta name="robots" content="${escapeAttr(robots || 'index, follow, max-image-preview:large, max-snippet:-1')}">`
  ].join('\n  ');
}

function injectMetaIntoHtml(html, meta, jsonLd) {
  const metaBlock = buildMetaBlock(meta) + (jsonLd
    ? '\n  <script type="application/ld+json">' + JSON.stringify(jsonLd).replace(/</g, '\\u003c') + '</script>'
    : '');
  let out = html
    .replace(/<title>[\s\S]*?<\/title>\s*/i, '')
    .replace(/<meta\s+name="description"[^>]*>\s*/i, '')
    .replace(/<link\s+rel="canonical"[^>]*>\s*/gi, '')
    .replace(/<meta\s+property="og:[^"]+"[^>]*>\s*/gi, '')
    .replace(/<meta\s+name="twitter:[^"]+"[^>]*>\s*/gi, '')
    .replace(/<meta\s+name="robots"[^>]*>\s*/gi, '')
    .replace(/<script\s+type="application\/ld\+json"[^>]*>[\s\S]*?<\/script>\s*/gi, '');
  if (/\/(article|story)\//.test(meta.url || '') && !/<base\s/i.test(out)) {
    out = out.replace(/<head([^>]*)>/i, '<head$1>\n  <base href="/">');
  }
  if (/<\/head>/i.test(out)) {
    out = out.replace(/<\/head>/i, `  ${metaBlock}\n</head>`);
  } else {
    out = metaBlock + '\n' + out;
  }
  return out;
}

async function serveOgHtml(req, res, kind, deps = {}) {
  const cleanKind = kind === 'story' ? 'story' : 'article';
  const id = getQueryId(req);
  const slug = getQuerySlug(req);
  const origin = resolveOrigin(req);
  const record = slug && !id
    ? await fetchRecordBySlug(cleanKind, slug, deps)
    : await fetchRecord(cleanKind, id, deps);
  const recordId = record ? record.id : id;
  /* A slug/id was asked for but nothing matched: real 404, not a soft-404
     200 index,follow. Bare /article or /story (no slug/id) stays 200. */
  const notFound = Boolean((slug || id) && !record);
  /* Canonical slug: stored slug first, then the requested slug, then a
     title-derived one (seed records / pre-migration rows). */
  const recordSlug = (record && record.slug) || slug || (record
    ? slugify(cleanKind === 'story' ? (record.author || record.title) : record.title)
    : '');

  const pageFile = cleanKind === 'story' ? 'story.html' : 'article.html';
  const shareUrl = recordSlug
    ? `${origin}/${cleanKind}/${recordSlug}`
    : `${origin}/${pageFile}`;

  const pageTitle = record
    ? `${record.title} — The Rise.`
    : (cleanKind === 'story' ? 'Spotlight Story — The Rise.' : 'Article — The Rise Newsroom.');
  const ogTitle = record
    ? record.title
    : (cleanKind === 'story' ? 'Spotlight Story — The Rise.' : 'The Rise Newsroom.');
  const description = record?.description
    || (cleanKind === 'story'
      ? 'Read full achiever stories on The Rise — Bangladesh-first magazine celebrating people who do great work.'
      : 'Read full published articles and contributor dispatches in The Rise Newsroom.');
  const imageUrl = record
    ? `${origin}/api/og-image?kind=${cleanKind}&id=${encodeURIComponent(recordId)}`
    : `${origin}/og-default.jpg`;

  const jsonLd = record ? buildNewsArticleJsonLd(
    { ...record, image: record.image || imageUrl }, shareUrl, origin) : null;
  const html = injectMetaIntoHtml(loadTemplate(cleanKind), {
    pageTitle,
    ogTitle,
    description,
    url: shareUrl,
    imageUrl,
    ogType: record ? 'article' : 'website',
    robots: notFound ? 'noindex, follow' : undefined
  }, jsonLd);

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  /* Short cache on 404 so a just-published slug is not stuck behind it. */
  res.setHeader('Cache-Control', notFound
    ? 'public, s-maxage=60, stale-while-revalidate=300'
    : 'public, s-maxage=300, stale-while-revalidate=3600');
  return res.status(notFound ? 404 : 200).send(html);
}

module.exports = { serveOgHtml, injectMetaIntoHtml, buildMetaBlock };
