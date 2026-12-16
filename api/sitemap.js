'use strict';
const { fetchContent, buildSitemap, sendXml, DEGRADED_CACHE } = require('../lib/news-data');
module.exports = async (req, res) => {
  const c = await fetchContent();
  /* Sitemap stays 200 with the static pages plus whatever content loaded,
     even on partial/total DB failure (failures are logged in fetchContent);
     a short cache while degraded lets missing URLs return quickly. */
  if (c.degraded) console.error('[the-rise] sitemap degraded:', c.errors);
  return sendXml(res, buildSitemap(c), undefined,
    c.degraded ? { cacheControl: DEGRADED_CACHE } : undefined);
};
