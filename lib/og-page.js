'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { escapeAttr, resolveOrigin, getQueryId, fetchRecord } = require('./og-data');

const templateCache = {};
function loadTemplate(kind) {
  const filename = kind === 'story' ? 'story.html' : 'article.html';
  if (!templateCache[filename]) {
    templateCache[filename] = fs.readFileSync(path.join(process.cwd(), filename), 'utf8');
  }
  return templateCache[filename];
}

function buildMetaBlock({ pageTitle, ogTitle, description, url, imageUrl, ogType }) {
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
    `<meta name="twitter:image" content="${safeImg}">`
  ].join('\n  ');
}

function injectMetaIntoHtml(html, meta) {
  const metaBlock = buildMetaBlock(meta);
  let out = html
    .replace(/<title>[\s\S]*?<\/title>\s*/i, '')
    .replace(/<meta\s+name="description"[^>]*>\s*/i, '')
    .replace(/<link\s+rel="canonical"[^>]*>\s*/gi, '')
    .replace(/<meta\s+property="og:[^"]+"[^>]*>\s*/gi, '')
    .replace(/<meta\s+name="twitter:[^"]+"[^>]*>\s*/gi, '');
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
  const origin = resolveOrigin(req);
  const record = await fetchRecord(cleanKind, id, deps);

  const pageFile = cleanKind === 'story' ? 'story.html' : 'article.html';
  const shareUrl = id
    ? `${origin}/${pageFile}?id=${encodeURIComponent(id)}`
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
    ? `${origin}/api/og-image?kind=${cleanKind}&id=${encodeURIComponent(id)}`
    : `${origin}/og-default.jpg`;

  const html = injectMetaIntoHtml(loadTemplate(cleanKind), {
    pageTitle,
    ogTitle,
    description,
    url: shareUrl,
    imageUrl,
    ogType: record ? 'article' : 'website'
  });

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
  return res.status(200).send(html);
}

module.exports = { serveOgHtml, injectMetaIntoHtml, buildMetaBlock };
