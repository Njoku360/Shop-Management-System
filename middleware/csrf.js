const crypto = require('crypto');

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

function same(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

module.exports = function csrf(req, res, next) {
  if (!req.session) return next(new Error('CSRF needs sessions'));

  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  }
  res.locals.csrfToken = req.session.csrfToken;

  if (SAFE.has(req.method)) return next();

  const sent = (req.body && req.body._csrf) || req.get('x-csrf-token');
  if (same(sent, req.session.csrfToken)) return next();

  const wantsJson =
    req.xhr || (req.get('accept') || '').includes('application/json') ||
    (req.get('content-type') || '').includes('application/json');

  if (wantsJson) return res.status(403).json({ error: 'Invalid security token. Refresh the page.' });
  return res
    .status(403)
    .send('Security check failed. Go back, refresh the page and try again.');
};