const db = require('./db');
const mail = require('./mailer');

const link = (id) => `${process.env.APP_URL || 'http://localhost:3000'}/orders/${id}`;
const tpl = (title, body, id) => `<div style="font-family:sans-serif;max-width:520px"><h2>${title}</h2><p>${body}</p><p><a href="${link(id)}">Open order #${id}</a></p></div>`;

function addEvent(orderId, msg) { db.prepare('INSERT INTO events(order_id,message) VALUES(?,?)').run(orderId, msg); }

function setStatus(io, orderId, status, msg, extra = {}) {
  const keys = Object.keys(extra);
  db.prepare('UPDATE orders SET status=?' + keys.map(k => `,${k}=?`).join('') + ' WHERE id=?')
    .run(status, ...keys.map(k => extra[k]), orderId);
  addEvent(orderId, msg);
  io.to('order:' + orderId).emit('order:update', { id: orderId, status });
}

const inMinutes = (m) => new Date(Date.now() + Number(m) * 60000).toISOString();
const emailUser = (id, subject, body, orderId) => {
  const u = db.prepare('SELECT email FROM users WHERE id=?').get(id);
  if (u) mail.send(u.email, subject, tpl(subject, body, orderId));
};

// Email every active trader who has notifications on (not awaited by callers).
async function notifyNewOrder(o) {
  const traders = db.prepare("SELECT email FROM users WHERE role='trader' AND status='active' AND notify=1").all();
  const subject = `New order #${o.id}: ${o.amount} ${o.token} ${o.from_chain} → ${o.to_chain}`;
  const html = tpl('New order to bid on', `${o.amount} ${o.token} from ${o.from_chain} to ${o.to_chain}. Minimum the user accepts: ${o.min_receive}. Open until ${new Date(o.expires_at).toUTCString()}.`, o.id);
  for (const t of traders) await mail.send(t.email, subject, html);
}

// Timeouts: OPEN->EXPIRED, ACCEPTED (user never locked)->CANCELLED, LOCKED (trader never delivered)->DISPUTED
function tick(io) {
  const now = new Date().toISOString();
  const rows = db.prepare("SELECT * FROM orders WHERE status IN ('OPEN','ACCEPTED','LOCKED') AND expires_at < ?").all(now);
  for (const o of rows) {
    if (o.status === 'OPEN') setStatus(io, o.id, 'EXPIRED', 'Order expired with no accepted bid.');
    else if (o.status === 'ACCEPTED') {
      setStatus(io, o.id, 'CANCELLED', 'User did not lock funds in time. Order cancelled.');
      db.prepare("UPDATE bids SET status='REJECTED' WHERE order_id=?").run(o.id);
    } else {
      setStatus(io, o.id, 'DISPUTED', 'Trader did not deliver in time. Escalated to admin.', { dispute_reason: 'Delivery timeout' });
      emailUser(o.user_id, `Order #${o.id} escalated to admin`, 'The trader missed the delivery deadline. An admin will review and refund you if needed.', o.id);
    }
  }
}
module.exports = { addEvent, setStatus, inMinutes, emailUser, notifyNewOrder, tick };
