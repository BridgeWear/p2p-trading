const requireAuth = (req, res, next) => req.user ? next() : (req.flash('error', 'Please sign in first.'), res.redirect('/login'));
const requireRole = (...roles) => (req, res, next) =>
  req.user && roles.includes(req.user.role) ? next() : res.status(403).render('error', { msg: 'You do not have access to this page.' });
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
module.exports = { requireAuth, requireRole, wrap };
