'use strict';
const { fetchContent, buildNewsSitemap, sendXml, sendUnavailableIfTotalFailure, DEGRADED_CACHE } = require('../lib/news-data');
module.exports = async (req, res) => {
  const c = await fetchContent();
  if (sendUnavailableIfTotalFailure(res, c)) return;
  return sendXml(res, buildNewsSitemap([...c.articles, ...c.stories]), undefined,
    c.degraded ? { cacheControl: DEGRADED_CACHE } : undefined);
};
