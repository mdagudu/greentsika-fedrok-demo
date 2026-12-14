// Fedrok anchoring service: serves the demo page and a small JSON API.
//   node server.js            (reads settings from the environment or a .env file)
// The browser never holds a private key: it hashes the dataset locally, sends
// only the Merkle root, leaf hashes and public totals, and this service anchors.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
loadDotEnv(path.join(__dirname, '.env'));
const { createAdapter, loadConfig } = require('./adapter');
const core = require('../src/core.js');

const PORT = Number(process.env.PORT || 8080);
const API_TOKEN = process.env.API_TOKEN || '';         // required to anchor when set
const PUBLIC_URL = (process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const RECORDS = process.env.RECORDS_DIR || path.join(__dirname, 'data', 'records');
const PAGE = path.join(__dirname, '..', 'web', 'index.html');

const cfg = loadConfig();
const adapter = createAdapter(cfg);

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] == null) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const send = (res, code, body, type = 'application/json') => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
};
const readBody = req => new Promise((ok, bad) => {
  let n = 0; const chunks = [];
  req.on('data', c => { n += c.length; if (n > 5e6) { bad(new Error('body too large')); req.destroy(); } else chunks.push(c); });
  req.on('end', () => { try { ok(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { bad(e); } });
});
const safeRef = r => /^FDK-[A-Z0-9]{2,8}-\d{4}-\d{2}-\d{3}$/.test(r || '');
const recPath = ref => path.join(RECORDS, ref + '.json');
const h = s => crypto.createHash('sha256').update(String(s)).digest();
const authorised = req => !API_TOKEN || crypto.timingSafeEqual(h(req.headers.authorization || ''), h('Bearer ' + API_TOKEN));

async function route(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;

  if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
    const conf = { adapter: 'http', apiBase: '/api', publicBase: PUBLIC_URL + '/', needsToken: !!API_TOKEN };
    const html = fs.readFileSync(PAGE, 'utf8').replace('<!--FEDROK_CONFIG-->', `<script>window.FEDROK_CONFIG=${JSON.stringify(conf).replace(/</g, '\\u003c')}</script>`);
    return send(res, 200, html, 'text/html; charset=utf-8');
  }
  if (req.method === 'GET' && p === '/api/info') return send(res, 200, adapter.info());

  if (req.method === 'GET' && p === '/api/next-ref') {
    const period = url.searchParams.get('period') || '', org = (url.searchParams.get('org') || 'GTS').toUpperCase();
    if (!/^\d{4}-\d{2}$/.test(period) || !/^[A-Z0-9]{2,8}$/.test(org)) return send(res, 400, { error: 'period=YYYY-MM, org=letters' });
    return send(res, 200, { ref: core.makeRef(period, (await adapter.count(period, org)) + 1, org) });
  }

  if (req.method === 'POST' && p === '/api/anchors') {
    if (!authorised(req)) return send(res, 401, { error: 'missing or wrong API token' });
    const b = await readBody(req);
    const org = String(b.org || 'GTS').toUpperCase();
    const ref = b.ref || core.makeRef(b.period, (await adapter.count(b.period, org)) + 1, org);
    if (!safeRef(ref)) return send(res, 400, { error: 'bad ref' });
    if (!Array.isArray(b.leaves) || b.leaves.length !== b.rowCount) return send(res, 400, { error: 'leaves must list one hash per row' });
    // The service re-derives the root from the leaf hashes, so a wrong root is never anchored.
    if (await core.merkleRoot(b.leaves.map(l => l.h)) !== b.root) return send(res, 400, { error: 'root does not match leaves' });
    const onchain = await adapter.anchor({ ref, root: b.root, rowCount: b.rowCount, period: b.period });
    const off = { ref, org, leaves: b.leaves, summary: b.summary || null, issuer: b.issuer || '', sample: !!b.sample, anchoredAt: onchain.timestamp };
    fs.mkdirSync(RECORDS, { recursive: true }); fs.writeFileSync(recPath(ref), JSON.stringify(off));
    return send(res, 201, { ...onchain, verifyUrl: `${PUBLIC_URL}/#verify-${ref.toLowerCase()}` });
  }

  if (req.method === 'GET' && p === '/api/anchors') {
    // Off-chain index of anchored datasets (newest first), for the ledger view.
    let list = [];
    try { list = fs.readdirSync(RECORDS).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(path.join(RECORDS, f), 'utf8'))); } catch { /* none yet */ }
    const out = [];
    for (const o of list) { const a = await adapter.get(o.ref); if (a) out.push({ ...a, summary: o.summary, issuer: o.issuer, sample: o.sample }); }
    return send(res, 200, out.sort((a, b) => b.timestamp - a.timestamp));
  }

  const m = p.match(/^\/api\/anchors\/([A-Za-z0-9-]+)$/);
  if (req.method === 'GET' && m) {
    const ref = m[1].toUpperCase();
    if (!safeRef(ref)) return send(res, 400, { error: 'bad ref' });
    const onchain = await adapter.get(ref);
    if (!onchain) return send(res, 404, { error: 'not anchored', ref });
    let off = null; try { off = JSON.parse(fs.readFileSync(recPath(ref), 'utf8')); } catch { /* off-chain copy missing */ }
    const leavesMatch = off ? (await core.merkleRoot(off.leaves.map(l => l.h))) === onchain.root : null;
    return send(res, 200, { ...onchain, leaves: off && off.leaves, summary: off && off.summary, issuer: off && off.issuer, sample: off && off.sample, leavesMatch });
  }
  send(res, 404, { error: 'not found' });
}

http.createServer((req, res) => route(req, res).catch(e => send(res, e.status || 500, { error: e.shortMessage || e.message })))
  .listen(PORT, () => console.log(`Fedrok anchoring service (${cfg.mode}) on ${PUBLIC_URL}`));
