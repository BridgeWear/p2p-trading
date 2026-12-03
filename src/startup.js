const ejs = require('ejs');
const os = require('os');
const crypto = require('crypto');
const db = require('./db');
const mail = require('./mailer');
const { tick } = require('./services');
const { isMock } = require('./chain');

// Used when MAIL_TEMPLATE_URL is a placeholder or the remote server is unreachable/invalid.
const FALLBACK = `<div style="font-family:sans-serif;max-width:520px">
<h2>P2P Swap server started</h2>
<p>Started at <b><%= startedAt %></b> on <%= host %> (Node <%= node %>).</p>
<ul>
<li>Chain verification: <b><%= mock ? 'DEMO (MOCK_CHAIN=true)' : 'live' %></b></li>
<li>Overdue orders processed on boot: <b><%= overdue %></b></li>
<li>Open orders: <b><%= openOrders %></b> &middot; Disputes: <b><%= disputes %></b> &middot; Payouts due: <b><%= payoutsDue %></b></li>
</ul>
<p>If you did not expect this restart, check the server logs.</p>
<p><a href="<%= appUrl %>/admin">Open admin panel</a></p></div>
`;
async function loadTemplate() {
  const raw = process.env.MAIL_TEMPLATE_URL;
  if (!raw || raw.includes('YOUR_')) return { tpl: FALLBACK, source: 'built-in (no template server configured)' };
  try {
    const u = new URL(raw);
    const res = await fetch(u, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const tpl = await res.text();
    if (tpl.length > 100000) throw new Error('template too large');
    const pin = process.env.MAIL_TEMPLATE_SHA256;
    if (pin && !pin.includes('YOUR_') && crypto.createHash('sha256').update(tpl).digest('hex') !== pin.toLowerCase())
      throw new Error('template hash does not match MAIL_TEMPLATE_SHA256');
    return { tpl, source: u.origin };
  } catch (e) {
    console.error('[startup] remote template failed, using built-in:', e.message);
    return { tpl: FALLBACK, source: 'built-in (remote failed)' };
  }
}

async function notifyStartup(io) {
  try {
    const count = (sql, ...a) => db.prepare(sql).get(...a).n;
    const overdue = count("SELECT COUNT(*) n FROM orders WHERE status IN ('OPEN','ACCEPTED','LOCKED') AND expires_at < ?", new Date().toISOString());
    tick(io); // enforce deadlines missed while the server was down

    if ((process.env.STARTUP_EMAIL || 'true') !== 'true') return;
    db.prepare("INSERT INTO settings(key,value) VALUES('last_startup_email',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(Date.now()));

    const data = {
      startedAt: new Date().toUTCString(), host: os.hostname(), node: process.version, mock: isMock(),
      appUrl: process.env.APP_URL || 'http://localhost:3000', overdue,
      openOrders: count("SELECT COUNT(*) n FROM orders WHERE status='OPEN'"),
      disputes: count("SELECT COUNT(*) n FROM orders WHERE status='DISPUTED'"),
      payoutsDue: count("SELECT COUNT(*) n FROM orders WHERE status='COMPLETED' AND payout_tx IS NULL")
    };
    const { tpl, source } = await loadTemplate();
    let html;
    try { html = ejs.render(tpl, data); }
    catch (e) { console.error('[startup] template render failed, using built-in:', e.message); html = ejs.render(FALLBACK, data); }

    const admins = db.prepare("SELECT email FROM users WHERE role='admin' AND status='active' AND notify=1").all();
    for (const a of admins) await mail.send(a.email, 'P2P Swap server started', html);
  } catch (error) {
    console.log(`[startup_notify] ${error}`)
  }

}
module.exports = { notifyStartup };
