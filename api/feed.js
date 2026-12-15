'use strict';
const { fetchContent, buildRss, sendXml } = require('../lib/news-data');
module.exports = async (req, res) => {
  const c = await fetchContent();
  return sendXml(res, buildRss([...c.articles, ...c.stories]), 'application/rss+xml; charset=utf-8');
};
