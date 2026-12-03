const router = require('express').Router();
const bcrypt = require('bcryptjs');
const db = require('../db');
const { requireAuth } = require('../middleware');

router.get('/', (req, res) => req.user ? res.redirect('/dashboard') : res.render('index'));

router.get('/register', (req, res) => res.render('auth/register'));
router.post('/register', (req, res) => {
  const { name, email, password, role } = req.body;
  const r = role === 'trader' ? 'trader' : 'user';
  if (!name || !/^\S+@\S+\.\S+$/.test(email || '')) { req.flash('error', 'Enter your name and a valid email.'); return res.redirect('/register'); }
  if ((password || '').length < 8) { req.flash('error', 'Password must be at least 8 characters.'); return res.redirect('/register'); }
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email.toLowerCase())) { req.flash('error', 'That email is already registered.'); return res.redirect('/register'); }
  db.prepare('INSERT INTO users(email,name,password,role,status) VALUES(?,?,?,?,?)')
    .run(email.toLowerCase(), name.trim(), bcrypt.hashSync(password, 10), r, r === 'trader' ? 'pending' : 'active');
  req.flash('success', r === 'trader' ? 'Trader account created. An admin must approve it before you can sign in.' : 'Account created. Sign in to continue.');
  res.redirect('/login');
});

router.get('/login', (req, res) => res.render('auth/login'));
router.post('/login', (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE email=?').get((req.body.email || '').toLowerCase());
  if (!u || !bcrypt.compareSync(req.body.password || '', u.password)) { req.flash('error', 'Wrong email or password.'); return res.redirect('/login'); }
  if (u.status === 'banned') { req.flash('error', 'This account is suspended.'); return res.redirect('/login'); }
  if (u.status === 'pending') { req.flash('error', 'Your trader account is waiting for admin approval.'); return res.redirect('/login'); }
  req.session.regenerate(() => { req.session.uid = u.id; res.redirect('/dashboard'); });
});
router.post('/logout', (req, res) => req.session.destroy(() => res.redirect('/')));

router.get('/profile', requireAuth, (req, res) => res.render('profile'));
router.post('/profile', requireAuth, (req, res) => {
  const { name, eth_address, sol_address, password } = req.body;
  db.prepare('UPDATE users SET name=?, eth_address=?, sol_address=?, notify=? WHERE id=?')
    .run((name || req.user.name).trim(), (eth_address || '').trim(), (sol_address || '').trim(), req.body.notify ? 1 : 0, req.user.id);
  if (password) {
    if (password.length < 8) { req.flash('error', 'New password must be at least 8 characters.'); return res.redirect('/profile'); }
    db.prepare('UPDATE users SET password=? WHERE id=?').run(bcrypt.hashSync(password, 10), req.user.id);
  }
  req.flash('success', 'Profile saved.');
  res.redirect('/profile');
});
module.exports = router;
