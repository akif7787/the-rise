'use strict';
const { fetchContent, buildSitemap, sendXml } = require('../lib/news-data');
module.exports = async (req, res) => {
  const c = await fetchContent();
  return sendXml(res, buildSitemap(c));
};
