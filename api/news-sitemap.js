'use strict';
const { fetchContent, buildNewsSitemap, sendXml } = require('../lib/news-data');
module.exports = async (req, res) => {
  const c = await fetchContent();
  return sendXml(res, buildNewsSitemap([...c.articles, ...c.stories]));
};
