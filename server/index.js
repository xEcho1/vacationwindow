import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { cfg } from './config.js';
import { get, db } from './db.js';
import { routes, Fail, issueInvite, repairColors } from './api.js';
import { currentUser, cleanup } from './auth.js';
import { syncAll, refreshSchool } from './sync.js';

const PUB = path.resolve(import.meta.dirname, '../public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const files = new Map();
(function load(dir) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) load(p);
    else {
      const body = fs.readFileSync(p), ext = path.extname(p);
      files.set('/' + path.relative(PUB, p).split(path.sep).join('/'), { body, gz: ['.woff2', '.png'].includes(ext) ? null : zlib.gzipSync(body), type: TYPES[ext] || 'application/octet-stream', etag: `"${zlib.crc32(body).toString(36)}-${body.length}"` });
    }
  }
})(PUB);

const compiled = Object.entries(routes).map(([k, r]) => {
  const [method, p] = k.split(' ');
  return { method, re: new RegExp('^' + p.replace(':id', '(?<id>[^/]+)') + '$'), ...r };
});
const HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
  ...(cfg.secure ? { 'strict-transport-security': 'max-age=31536000' } : {}),
};
const gzipOk = (req) => /\bgzip\b/.test(req.headers['accept-encoding'] || '');

async function readBody(req, max) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > max) throw new Fail(413, 'too_big'); chunks.push(c); }
  if (!n) return {};
  try { const b = JSON.parse(Buffer.concat(chunks).toString('utf8')); if (b && typeof b === 'object') return b; } catch { /* handled below */ }
  throw new Fail(400, 'bad_input');
}

async function api(req, res, url) {
  const r = compiled.find((x) => x.method === req.method && x.re.test(url.pathname));
  if (!r) throw new Fail(404, 'not_found');
  if (req.method !== 'GET') {
    if (req.headers.origin && req.headers.origin !== cfg.origin) {
      console.warn(`Rejected a request from ${req.headers.origin}. BASE_URL is set to ${cfg.baseUrl}.`);
      throw new Fail(403, 'wrong_origin');
    }
    if (!/^application\/json/.test(req.headers['content-type'] || '')) throw new Fail(415, 'bad_input');
  }
  const me = r.open ? null : currentUser(req, res);
  if (!r.open && !me) throw new Fail(401, 'signed_out');
  if (r.admin && me.role !== 'admin') throw new Fail(403, 'not_allowed');
  const body = req.method === 'GET' ? {} : await readBody(req, url.pathname === '/api/calendars' ? 16e6 : 65536);
  const fwd = cfg.trustProxy && req.headers['x-forwarded-for'];
  const ip = (fwd ? fwd.split(',').at(-1).trim() : req.socket.remoteAddress) || '';
  const id = url.pathname.match(r.re).groups?.id;
  return (await r.fn({ req, res, me, body, ip, query: url.searchParams, id: id && decodeURIComponent(id) })) ?? {};
}

const server = http.createServer(async (req, res) => {
  for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
  let url;
  try { url = new URL(req.url, 'http://x'); } catch { res.writeHead(400).end(); return; }
  if (url.pathname === '/healthz') { try { get('SELECT 1'); res.end('ok'); } catch { res.writeHead(500).end(); } return; }
  if (url.pathname.startsWith('/api/')) {
    let status = 200, out;
    try { out = await api(req, res, url); } catch (e) {
      if (!(e instanceof Fail)) console.error(req.method, url.pathname, e);
      status = e instanceof Fail ? e.status : 500; out = { error: e instanceof Fail ? e.code : 'server_error' };
    }
    let buf = Buffer.from(JSON.stringify(out));
    res.setHeader('content-type', 'application/json; charset=utf-8'); res.setHeader('cache-control', 'no-store');
    if (buf.length > 2000 && gzipOk(req)) { buf = zlib.gzipSync(buf); res.setHeader('content-encoding', 'gzip'); }
    res.writeHead(status).end(buf);
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
  const f = files.get(['/', '/start'].includes(url.pathname) ? '/index.html' : url.pathname);
  if (!f) { res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found'); return; }
  res.setHeader('content-type', f.type); res.setHeader('etag', f.etag); res.setHeader('vary', 'accept-encoding');
  res.setHeader('cache-control', f.type === 'font/woff2' ? 'public, max-age=31536000' : 'no-cache');
  if (req.headers['if-none-match'] === f.etag) { res.writeHead(304).end(); return; }
  if (f.gz && gzipOk(req)) { res.setHeader('content-encoding', 'gzip'); res.end(req.method === 'HEAD' ? undefined : f.gz); } else res.end(req.method === 'HEAD' ? undefined : f.body);
});
server.requestTimeout = 60000;
repairColors();

server.listen(cfg.port, async () => {
  console.log(`Vacationwindow listens on port ${cfg.port}, public address ${cfg.baseUrl}`);
  if (!cfg.smtp) console.log('SMTP is not set up. Invitation links are shown to the admin instead of being emailed.');
  if (!get('SELECT 1 FROM users')) {
    if (!cfg.adminEmail) { console.error('Set ADMIN_EMAIL and restart to create the first account.'); return; }
    const r = await issueInvite({ email: cfg.adminEmail, name: cfg.adminEmail.split('@')[0], household: '', role: 'admin', lang: 'de' });
    console.log(`\nFirst start: open this link to create the admin account${r.sent ? ` (also sent to ${cfg.adminEmail})` : ''}:\n${r.link}\n`);
  }
  cleanup(); refreshSchool(); syncAll();
});
setInterval(syncAll, cfg.syncMinutes * 6e4);
setInterval(() => { cleanup(); refreshSchool(); }, 864e5);
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { server.close(); server.closeAllConnections(); db.close(); process.exit(0); });
