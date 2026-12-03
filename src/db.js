const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');

const file = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'app.db');
fs.mkdirSync(path.dirname(file), { recursive: true });
const db = new Database(file);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, password TEXT NOT NULL,
  role TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active',
  eth_address TEXT, sol_address TEXT, notify INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS orders(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
  amount REAL NOT NULL, token TEXT NOT NULL DEFAULT 'USDT',
  from_chain TEXT NOT NULL, to_chain TEXT NOT NULL, dest_address TEXT NOT NULL, min_receive REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN', expires_at TEXT NOT NULL,
  accepted_bid_id INTEGER, fee REAL DEFAULT 0,
  lock_tx TEXT, deliver_tx TEXT, payout_tx TEXT, refund_tx TEXT, dispute_reason TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS bids(
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), trader_id INTEGER NOT NULL REFERENCES users(id),
  receive_amount REAL NOT NULL, note TEXT, status TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(order_id, trader_id));
CREATE TABLE IF NOT EXISTS events(
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL, message TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
`);

const defaults = {
  fee_percent: '0.5', min_order: '10', max_order: '100000',
  order_expiry_minutes: '60', lock_minutes: '20', delivery_minutes: '30'
};
for (const [k, v] of Object.entries(defaults)) db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)').run(k, v);
db.setting = (k) => { const r = db.prepare('SELECT value FROM settings WHERE key=?').get(k); return r ? r.value : defaults[k]; };
db.defaults = defaults;

function seed(email, name, pw, role, status = 'active') {
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) return;
  db.prepare('INSERT INTO users(email,name,password,role,status) VALUES(?,?,?,?,?)').run(email, name, bcrypt.hashSync(pw, 10), role, status);
}
seed(process.env.ADMIN_EMAIL || 'admin@example.com', 'Admin', process.env.ADMIN_PASSWORD || 'Admin@12345', 'admin');
if (process.env.SEED_DEMO === 'true') {
  seed('user@example.com', 'Demo User', 'Password123!', 'user');
  seed('trader@example.com', 'Demo Trader', 'Password123!', 'trader');
}
module.exports = db;
