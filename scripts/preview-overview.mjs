// npm run build && node scripts/preview-overview.mjs
// Loopback only. Public BTC QUANT snapshot and the read-only STH reference.
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const compiled = await build({ entryPoints: ['frontend-worker/index.ts'], write: false, bundle: true,
  format: 'esm', platform: 'neutral', target: 'es2022' });
const { default: frontend, buildSnapshotFromTerminalPayload } = await import(
  'data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].contents).toString('base64')
);

const port = 4189;
const origin = 'http://127.0.0.1:' + port;
const resource = '/api/v1/public/snapshot';
let cache;
let expires = 0;
let reference;
async function readPublic() {
  if (cache && Date.now() < expires) return cache;
  try {
    const res = await fetch('https://btc.thunderkill016.workers.dev' + resource, {
      redirect: 'error', signal: AbortSignal.timeout(8500),
    });
    if (res.ok) {
      const { spot, valuation, quant, cointime_utxo, etf_flows } = await res.json();
      cache = { spot, valuation, quant, cointime_utxo, etf_flows };
      expires = Date.now() + 60000;
    }
  } catch { /* Keep original timestamps on the last public observation. */ }
  return cache;
}
const types = { js: 'text/javascript', css: 'text/css', woff2: 'font/woff2', svg: 'image/svg+xml', png: 'image/png' };
const pages = new Set(['/', '/market', '/onchain', '/portfolio', '/verify', '/derivatives', '/quant', '/research', '/settings']);
createServer(async (req, res) => {
  if (req.method !== 'GET' || req.headers.host !== '127.0.0.1:' + port) return res.writeHead(403).end();
  const url = new URL(req.url, origin);
  const path = url.pathname;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', "default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; form-action 'none'; frame-ancestors 'none'; base-uri 'none'");
  try {
    if (path === '/api/overview/sth-reference') {
      if (req.headers.referer?.includes('?empty=1')) return res.writeHead(503).end();
      if (!reference || Date.now() >= reference.expires) {
        const reply = await frontend.fetch(new Request(url), {});
        reference = { status: reply.status, body: await reply.text(), expires: Date.now() + (reply.ok ? 600000 : 60000) };
      }
      return res.writeHead(reference.status, { 'Content-Type':'application/json' }).end(reference.body);
    }
    if (path === resource) {
      if (req.headers.referer?.includes('?empty=1')) return res.writeHead(503).end();
      const data = await readPublic();
      return res.writeHead(data ? 200 : 503, { 'Content-Type':'application/json' }).end(JSON.stringify(data ?? {}));
    }
    if (pages.has(path)) {
      const html = await readFile('dist/index.html', 'utf8');
      const data = url.searchParams.has('empty') ? null : await readPublic();
      const etf = data?.etf_flows;
      const snap = data && buildSnapshotFromTerminalPayload({ live: data.spot, quant: data.quant }, null,
        data.cointime_utxo, { ...etf, latestDateIso: etf?.as_of }, 'edge_ssr_api');
      const tag = snap ? '<script type="application/json" id="btc-ssr-snapshot">' +
        JSON.stringify(snap).replaceAll('<', '\\u003c') + '</script>' : '';
      return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html.replace('</head>', () => tag + '</head>'));
    }
    if (path === '/theme-init.js' || /^\/assets\/[\w.-]+\.(js|css|woff2|png|svg)$/.test(path)) {
      const bytes = await readFile('dist' + path);
      return res.writeHead(200, { 'Content-Type': types[path.split('.').pop()] }).end(bytes);
    }
  } catch { /* No filesystem paths in responses. */ }
  res.writeHead(404).end();
}).listen(port, '127.0.0.1', () => console.log('Overview preview', origin));
