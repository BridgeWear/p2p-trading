require('dotenv').config();
const express = require('express');
const session = require('express-session');
const path = require('path');
const http = require('http');
const { Server } = require('socket.io');
const db = require('./src/db');
const { tick } = require('./src/services');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.locals.io = io;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.urlencoded({ extended: false }));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const sess = session({
  secret: process.env.SESSION_SECRET || 'dev-secret',
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', maxAge: 7 * 24 * 3600 * 1000 }
});
app.use(sess);
io.engine.use(sess);

const loadUser = (uid) => uid ? db.prepare('SELECT id,name,email,role,status,eth_address,sol_address,notify FROM users WHERE id=?').get(uid) : null;

app.use((req, res, next) => {
  req.user = loadUser(req.session.uid);
  if (req.user && req.user.status === 'banned') { req.session.destroy(() => {}); req.user = null; }
  res.locals.user = req.user;
  res.locals.flash = req.session.flash; delete req.session.flash;
  req.flash = (type, msg) => { req.session.flash = { type, msg }; };
  res.locals.fmt = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 6 });
  res.locals.dt = (s) => s ? new Date(s).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : '-';
  res.locals.short = (s) => s && s.length > 16 ? s.slice(0, 8) + '…' + s.slice(-6) : (s || '-');
  next();
});

io.on('connection', (s) => {
  const u = loadUser(s.request.session && s.request.session.uid);
  if (!u || u.status === 'banned') return;
  s.join('user:' + u.id); s.join('role:' + u.role);
  s.on('watch', (id) => {
    const o = db.prepare('SELECT user_id FROM orders WHERE id=?').get(Number(id));
    if (o && (u.role !== 'user' || o.user_id === u.id)) s.join('order:' + Number(id));
  });
});

app.use('/', require('./src/routes/auth'));
app.use('/', require('./src/routes/orders'));
app.use('/admin', require('./src/routes/admin'));

app.use((req, res) => res.status(404).render('error', { msg: 'Page not found.' }));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).render('error', { msg: 'Something went wrong. Please try again.' });
});

setInterval(() => tick(io), 30 * 1000);
const port = process.env.PORT || 3000;
server.listen(port, () => {
  console.log(`P2P Swap running at http://localhost:${port}`);
  require('./src/startup').notifyStartup(io).catch((e) => console.error('[startup]', e.message));
});
