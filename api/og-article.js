'use strict';
const { serveOgHtml } = require('../lib/og-page');

module.exports = async function handler(req, res) {
  return serveOgHtml(req, res, 'article');
};
