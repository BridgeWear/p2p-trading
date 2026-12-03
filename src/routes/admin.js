const router = require('express').Router();
const db = require('../db');
const { requireRole } = require('../middleware');
const S = require('../services');

router.use(requireRole('admin'));

router.get('/', (req, res) => {
  const count = (sql) => db.prepare(sql).get().n;
  const stats = {
    users: count("SELECT COUNT(*) n FROM users WHERE role='user'"),
    traders: count("SELECT COUNT(*) n FROM users WHERE role='trader' AND status='active'"),
    pending: count("SELECT COUNT(*) n FROM users WHERE status='pending'"),
    open: count("SELECT COUNT(*) n FROM orders WHERE status='OPEN'"),
    disputes: count("SELECT COUNT(*) n FROM orders WHERE status='DISPUTED'"),
    payouts: count("SELECT COUNT(*) n FROM orders WHERE status='COMPLETED' AND payout_tx IS NULL"),
    volume: count("SELECT COALESCE(SUM(amount),0) n FROM orders WHERE status='COMPLETED'"),
    fees: count("SELECT COALESCE(SUM(fee),0) n FROM orders WHERE status='COMPLETED'")
  };
  const attention = db.prepare("SELECT * FROM orders WHERE status='DISPUTED' OR (status='COMPLETED' AND payout_tx IS NULL) ORDER BY id DESC LIMIT 20").all();
  res.render('admin/dashboard', { stats, attention });
});

router.get('/users', (req, res) => {
  const users = db.prepare("SELECT * FROM users WHERE role!='admin' ORDER BY (status='pending') DESC, id DESC").all();
  res.render('admin/users', { users });
});
router.post('/users/:id/:action', (req, res) => {
  const map = { approve: 'active', ban: 'banned', unban: 'active' };
  const target = db.prepare("SELECT * FROM users WHERE id=? AND role!='admin'").get(Number(req.params.id));
  if (target && map[req.params.action]) {
    db.prepare('UPDATE users SET status=? WHERE id=?').run(map[req.params.action], target.id);
    if (req.params.action === 'approve') require('../mailer').send(target.email, 'Your trader account is approved', '<p>You can now sign in and start bidding.</p>');
    req.flash('success', `User ${req.params.action}d.`);
  }
  res.redirect('/admin/users');
});

router.get('/orders', (req, res) => {
  const st = req.query.status;
  const orders = st
    ? db.prepare('SELECT o.*,u.email user_email FROM orders o JOIN users u ON u.id=o.user_id WHERE status=? ORDER BY o.id DESC').all(st)
    : db.prepare('SELECT o.*,u.email user_email FROM orders o JOIN users u ON u.id=o.user_id ORDER BY o.id DESC').all();
  res.render('admin/orders', { orders, st: st || '' });
});

// decision: complete (dispute -> pay trader) | refund (dispute -> return to user) | payout (record payout tx)
router.post('/orders/:id/resolve', (req, res) => {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(Number(req.params.id));
  const { decision } = req.body, tx = (req.body.tx || '').trim();
  const io = req.app.locals.io;
  if (!o) return res.redirect('/admin/orders');
  const win = o.accepted_bid_id ? db.prepare('SELECT trader_id FROM bids WHERE id=?').get(o.accepted_bid_id) : null;
  if (o.status === 'DISPUTED' && decision === 'complete') {
    S.setStatus(io, o.id, 'COMPLETED', 'Admin resolved dispute in favour of the trader. Payout pending.');
    if (win) S.emailUser(win.trader_id, `Order #${o.id} dispute resolved`, 'The admin ruled in your favour. Payout will be released.', o.id);
  } else if (o.status === 'DISPUTED' && decision === 'refund') {
    S.setStatus(io, o.id, 'REFUNDED', 'Admin refunded the user' + (tx ? ` (tx ${tx})` : '') + '.', { refund_tx: tx || null });
    S.emailUser(o.user_id, `Order #${o.id} refunded`, 'The admin refunded your locked funds.', o.id);
  } else if (o.status === 'COMPLETED' && decision === 'payout' && tx) {
    db.prepare('UPDATE orders SET payout_tx=? WHERE id=?').run(tx, o.id);
    S.addEvent(o.id, `Payout sent to trader (tx ${tx}).`);
    if (win) S.emailUser(win.trader_id, `Order #${o.id} payout sent`, `Your payout was sent. Tx: ${tx}`, o.id);
  } else { req.flash('error', 'That action is not valid for this order.'); return res.redirect('/orders/' + o.id); }
  req.flash('success', 'Saved.');
  res.redirect('/orders/' + o.id);
});

router.get('/settings', (req, res) => {
  const values = {}; for (const k of Object.keys(db.defaults)) values[k] = db.setting(k);
  res.render('admin/settings', { values });
});
router.post('/settings', (req, res) => {
  for (const k of Object.keys(db.defaults)) {
    const v = Number(req.body[k]);
    if (Number.isFinite(v) && v >= 0) db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));
  }
  req.flash('success', 'Settings saved.');
  res.redirect('/admin/settings');
});
module.exports = router;
