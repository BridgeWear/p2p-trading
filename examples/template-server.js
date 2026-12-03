// Stand-in for your "other server". Run: node examples/template-server.js
// Then set in .env: MAIL_TEMPLATE_URL=http://localhost:4000/startup.ejs
const http = require('http'), fs = require('fs'), path = require('path');
http.createServer((req, res) => {
  if (req.url === '/startup.ejs') { res.setHeader('Content-Type', 'text/plain'); return res.end(fs.readFileSync(path.join(__dirname, 'startup-email.ejs'))); }
  res.statusCode = 404; res.end('not found');
}).listen(4000, () => console.log('Template server on http://localhost:4000'));
