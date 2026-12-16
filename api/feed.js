'use strict';
const { fetchContent, buildRss, sendXml, sendUnavailableIfTotalFailure, DEGRADED_CACHE } = require('../lib/news-data');
module.exports = async (req, res) => {
  const c = await fetchContent();
  if (sendUnavailableIfTotalFailure(res, c)) return;
  return sendXml(res, buildRss([...c.articles, ...c.stories]),
    'application/rss+xml; charset=utf-8',
    c.degraded ? { cacheControl: DEGRADED_CACHE } : undefined);
};
