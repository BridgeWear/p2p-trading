const router = require('express').Router();
const db = require('../db');
const { requireAuth, requireRole, wrap } = require('../middleware');
const { verifyTransfer, addrOk, escrowAddress, isMock } = require('../chain');
const S = require('../services');

const CHAINS = ['ethereum', 'solana'];
const getOrder = (id) => db.prepare('SELECT o.*,u.name user_name,u.email user_email FROM orders o JOIN users u ON u.id=o.user_id WHERE o.id=?').get(Number(id));
const back = (res, id) => res.redirect('/orders/' + id);
const txUsed = (tx, id) => db.prepare('SELECT 1 FROM orders WHERE (lock_tx=? OR deliver_tx=?) AND id!=?').get(tx, tx, id);
const winnerBid = (o) => o.accepted_bid_id ? db.prepare('SELECT b.*,t.name trader_name,t.email trader_email FROM bids b JOIN users t ON t.id=b.trader_id WHERE b.id=?').get(o.accepted_bid_id) : null;

router.get('/dashboard', requireAuth, (req, res) => {
  const u = req.user;
  if (u.role === 'admin') return res.redirect('/admin');
  if (u.role === 'user') {
    const orders = db.prepare('SELECT o.*,(SELECT COUNT(*) FROM bids WHERE order_id=o.id) bid_count,(SELECT MAX(receive_amount) FROM bids WHERE order_id=o.id) best FROM orders o WHERE user_id=? ORDER BY id DESC').all(u.id);
    return res.render('user/dashboard', { orders });
  }
  const open = db.prepare("SELECT o.*,(SELECT MAX(receive_amount) FROM bids WHERE order_id=o.id) best,(SELECT receive_amount FROM bids WHERE order_id=o.id AND trader_id=?) my_bid FROM orders o WHERE status='OPEN' ORDER BY id DESC").all(u.id);
  const mine = db.prepare('SELECT b.*,o.amount,o.status order_status,o.from_chain,o.to_chain FROM bids b JOIN orders o ON o.id=b.order_id WHERE b.trader_id=? ORDER BY b.id DESC').all(u.id);
  const won = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(o.amount),0) vol FROM orders o JOIN bids b ON b.id=o.accepted_bid_id WHERE b.trader_id=? AND o.status='COMPLETED'").get(u.id);
  res.render('trader/dashboard', { open, mine, won });
});

router.get('/orders/new', requireRole('user'), (req, res) =>
  res.render('user/create', { min: db.setting('min_order'), max: db.setting('max_order'), expiry: db.setting('order_expiry_minutes') }));

router.post('/orders', requireRole('user'), (req, res) => {
  const { from_chain, to_chain, dest_address } = req.body;
  const amount = Number(req.body.amount), min_receive = Number(req.body.min_receive);
  const err = (m) => { req.flash('error', m); res.redirect('/orders/new'); };
  if (!CHAINS.includes(from_chain) || !CHAINS.includes(to_chain) || from_chain === to_chain) return err('Choose two different chains.');
  if (!(amount >= Number(db.setting('min_order')) && amount <= Number(db.setting('max_order')))) return err(`Amount must be between ${db.setting('min_order')} and ${db.setting('max_order')} USDT.`);
  if (!(min_receive > 0 && min_receive <= amount)) return err('Minimum receive must be more than 0 and at most the order amount.');
  if (!addrOk[to_chain]((dest_address || '').trim())) return err(`That is not a valid ${to_chain} address.`);
  const minutes = Math.min(Math.max(Number(req.body.expiry) || 60, 5), 1440);
  const id = db.prepare('INSERT INTO orders(user_id,amount,from_chain,to_chain,dest_address,min_receive,expires_at) VALUES(?,?,?,?,?,?,?)')
    .run(req.user.id, amount, from_chain, to_chain, dest_address.trim(), min_receive, S.inMinutes(minutes)).lastInsertRowid;
  S.addEvent(id, 'Order created.');
  const o = getOrder(id);
  S.notifyNewOrder(o);                                   // emails traders in background
  req.app.locals.io.to('role:trader').emit('order:new', { id, amount, from_chain, to_chain });
  req.flash('success', 'Order published. Traders have been notified.');
  back(res, id);
});

router.get('/orders/:id', requireAuth, (req, res) => {
  const o = getOrder(req.params.id);
  const u = req.user;
  if (!o || (u.role === 'user' && o.user_id !== u.id)) return res.status(404).render('error', { msg: 'Order not found.' });
  const win = winnerBid(o);
  let bids = db.prepare('SELECT b.*,t.name trader_name FROM bids b JOIN users t ON t.id=b.trader_id WHERE order_id=? ORDER BY receive_amount DESC, b.id').all(o.id);
  const best = bids.length ? bids[0].receive_amount : null;
  const myBid = u.role === 'trader' ? bids.find(b => b.trader_id === u.id) : null;
  if (u.role === 'trader') bids = bids.filter(b => b.trader_id === u.id);
  const events = db.prepare('SELECT * FROM events WHERE order_id=? ORDER BY id DESC').all(o.id);
  res.render('order', {
    o, bids, best, myBid, win, events, mock: isMock(),
    isOwner: o.user_id === u.id, isWinner: !!win && win.trader_id === u.id,
    escrow: escrowAddress(o.from_chain), tokenContract: process.env.ETH_USDT_CONTRACT,
    payout: o.amount - (o.fee || 0)
  });
});

router.post('/orders/:id/bid', requireRole('trader'), (req, res) => {
  const o = getOrder(req.params.id);
  const amt = Number(req.body.receive_amount);
  if (!o || o.status !== 'OPEN' || new Date(o.expires_at) < new Date()) { req.flash('error', 'This order is no longer open.'); return back(res, req.params.id); }
  if (!(amt >= o.min_receive && amt <= o.amount)) { req.flash('error', `Your bid must be between ${o.min_receive} and ${o.amount} USDT.`); return back(res, o.id); }
  db.prepare(`INSERT INTO bids(order_id,trader_id,receive_amount,note) VALUES(?,?,?,?)
    ON CONFLICT(order_id,trader_id) DO UPDATE SET receive_amount=excluded.receive_amount, note=excluded.note, created_at=CURRENT_TIMESTAMP`)
    .run(o.id, req.user.id, amt, (req.body.note || '').slice(0, 200));
  S.addEvent(o.id, `New bid: ${amt} ${o.token} delivered.`);
  S.emailUser(o.user_id, `New bid on order #${o.id}`, `A trader offers to deliver ${amt} ${o.token} on ${o.to_chain}.`, o.id);
  req.app.locals.io.to('order:' + o.id).emit('order:update', { id: o.id });
  req.flash('success', 'Bid placed. You can improve it any time before the user accepts.');
  back(res, o.id);
});

router.post('/orders/:id/accept/:bidId', requireRole('user'), (req, res) => {
  const o = getOrder(req.params.id);
  const bid = db.prepare('SELECT * FROM bids WHERE id=? AND order_id=?').get(Number(req.params.bidId), Number(req.params.id));
  if (!o || o.user_id !== req.user.id || o.status !== 'OPEN' || !bid) { req.flash('error', 'Cannot accept this bid.'); return back(res, req.params.id); }
  const fee = +(o.amount * Number(db.setting('fee_percent')) / 100).toFixed(6);
  db.prepare("UPDATE bids SET status=CASE WHEN id=? THEN 'ACCEPTED' ELSE 'REJECTED' END WHERE order_id=?").run(bid.id, o.id);
  S.setStatus(req.app.locals.io, o.id, 'ACCEPTED', `Bid of ${bid.receive_amount} accepted. Waiting for the user to lock funds.`,
    { accepted_bid_id: bid.id, fee, expires_at: S.inMinutes(db.setting('lock_minutes')) });
  S.emailUser(bid.trader_id, `Your bid won order #${o.id}`, `The user accepted your bid of ${bid.receive_amount}. Wait for the funds-locked email before sending anything.`, o.id);
  req.flash('success', `Bid accepted. Lock your funds within ${db.setting('lock_minutes')} minutes.`);
  back(res, o.id);
});

router.post('/orders/:id/lock', requireRole('user'), wrap(async (req, res) => {
  const o = getOrder(req.params.id);
  const tx = (req.body.tx || '').trim();
  if (!o || o.user_id !== req.user.id || o.status !== 'ACCEPTED') { req.flash('error', 'Funds cannot be locked for this order now.'); return back(res, req.params.id); }
  if (txUsed(tx, o.id)) { req.flash('error', 'That transaction was already used on another order.'); return back(res, o.id); }
  const v = await verifyTransfer(o.from_chain, tx, escrowAddress(o.from_chain), o.amount);
  if (!v.ok) { req.flash('error', v.error); return back(res, o.id); }
  const win = winnerBid(o);
  S.setStatus(req.app.locals.io, o.id, 'LOCKED', 'Funds locked in escrow. Trader must deliver now.',
    { lock_tx: tx, expires_at: S.inMinutes(db.setting('delivery_minutes')) });
  S.emailUser(win.trader_id, `Order #${o.id}: funds locked, deliver now`, `Send ${win.receive_amount} ${o.token} to ${o.dest_address} on ${o.to_chain} within ${db.setting('delivery_minutes')} minutes, then submit the tx hash.`, o.id);
  req.flash('success', 'Funds locked. The trader has been told to deliver.');
  back(res, o.id);
}));

router.post('/orders/:id/deliver', requireRole('trader'), wrap(async (req, res) => {
  const o = getOrder(req.params.id), win = o && winnerBid(o);
  const tx = (req.body.tx || '').trim();
  if (!o || !win || win.trader_id !== req.user.id || o.status !== 'LOCKED') { req.flash('error', 'You cannot deliver on this order now.'); return back(res, req.params.id); }
  if (txUsed(tx, o.id)) { req.flash('error', 'That transaction was already used on another order.'); return back(res, o.id); }
  const v = await verifyTransfer(o.to_chain, tx, o.dest_address, win.receive_amount);
  if (!v.ok) { req.flash('error', v.error); return back(res, o.id); }
  S.setStatus(req.app.locals.io, o.id, 'DELIVERED', 'Trader delivered. Waiting for user confirmation.', { deliver_tx: tx });
  S.emailUser(o.user_id, `Order #${o.id}: funds delivered`, `The trader sent ${win.receive_amount} ${o.token} to your ${o.to_chain} address. Please confirm receipt.`, o.id);
  req.flash('success', 'Delivery recorded. The user will confirm and the payout will be released.');
  back(res, o.id);
}));

router.post('/orders/:id/confirm', requireRole('user'), (req, res) => {
  const o = getOrder(req.params.id), win = o && winnerBid(o);
  if (!o || o.user_id !== req.user.id || o.status !== 'DELIVERED') { req.flash('error', 'Nothing to confirm.'); return back(res, req.params.id); }
  S.setStatus(req.app.locals.io, o.id, 'COMPLETED', 'User confirmed receipt. Payout pending from escrow.');
  S.emailUser(win.trader_id, `Order #${o.id} completed`, 'The user confirmed receipt. Your payout will be released from escrow.', o.id);
  req.flash('success', 'Trade completed. Thanks!');
  back(res, o.id);
});

router.post('/orders/:id/dispute', requireAuth, (req, res) => {
  const o = getOrder(req.params.id), win = o && winnerBid(o);
  const party = o && (o.user_id === req.user.id || (win && win.trader_id === req.user.id));
  if (!party || !['LOCKED', 'DELIVERED'].includes(o.status) || !(req.body.reason || '').trim()) { req.flash('error', 'Cannot open a dispute (a reason is required).'); return back(res, req.params.id); }
  S.setStatus(req.app.locals.io, o.id, 'DISPUTED', `Dispute opened by ${req.user.role}: ${req.body.reason.slice(0, 300)}`, { dispute_reason: req.body.reason.slice(0, 300) });
  req.flash('success', 'Dispute opened. An admin will review it.');
  back(res, o.id);
});

router.post('/orders/:id/cancel', requireRole('user'), (req, res) => {
  const o = getOrder(req.params.id);
  if (!o || o.user_id !== req.user.id || !['OPEN', 'ACCEPTED'].includes(o.status)) { req.flash('error', 'This order cannot be cancelled.'); return back(res, req.params.id); }
  db.prepare("UPDATE bids SET status='REJECTED' WHERE order_id=?").run(o.id);
  S.setStatus(req.app.locals.io, o.id, 'CANCELLED', 'Order cancelled by user.');
  req.flash('success', 'Order cancelled.');
  back(res, o.id);
});
module.exports = router;
