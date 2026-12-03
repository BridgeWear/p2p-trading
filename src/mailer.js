const nodemailer = require('nodemailer');

const real = process.env.SMTP_HOST && !process.env.SMTP_HOST.includes('YOUR_');
const transport = real
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587),
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
    })
  : null;

async function send(to, subject, html) {
  try {
    if (!transport) { console.log(`[MAIL not sent - SMTP placeholder] to=${to} | ${subject}`); return; }
    await transport.sendMail({ from: process.env.MAIL_FROM || 'no-reply@localhost', to, subject, html });
  } catch (e) { console.error('Mail error:', e.message); }
}
module.exports = { send };
