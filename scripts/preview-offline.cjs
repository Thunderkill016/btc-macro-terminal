// Static loopback preview of a local Vite build. No API, WebSocket or proxy.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const root = fs.realpathSync(process.argv[2] || 'dist');
const routes = new Set(['/', '/market', '/onchain', '/portfolio', '/verify', '/derivatives', '/quant', '/research', '/settings']);
const mime = {'.js':'text/javascript', '.css':'text/css', '.html':'text/html; charset=utf-8',
  '.woff2':'font/woff2', '.svg':'image/svg+xml', '.png':'image/png', '.ico':'image/x-icon'};
if (!fs.existsSync(path.join(root,'index.html'))) throw Error('Missing build index');
http.createServer((req,res) => {
  const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
  const name = routes.has(pathname) ? '/index.html' : pathname;
  const file = path.resolve(root, '.' + name);
  const type = mime[path.extname(file)];
  if (req.method !== 'GET' || (name !== '/index.html' && !name.startsWith('/assets/')) ||
      !type || !fs.existsSync(file) || !fs.realpathSync(file).startsWith(root + path.sep) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {
    'Content-Type':type, 'Cache-Control':'no-store',
    'Content-Security-Policy':"default-src 'self'; connect-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
  });
  fs.createReadStream(file).pipe(res);
}).listen(4173,'127.0.0.1');
