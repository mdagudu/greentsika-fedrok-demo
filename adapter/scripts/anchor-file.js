// Anchor a CSV from the command line, without the web page:
//   node scripts/anchor-file.js ../sample-data/greentsika_collectes_2026-11.csv
//   node scripts/anchor-file.js <file.csv> GTS --ledger-dir ../docs/ledger   (also publish for the GitHub Pages site)
// Uses the same mapping, validation and hashing as the page, and the adapter in .env.
'use strict';
const fs = require('fs'), path = require('path');
require('./env');
const core = require('../../src/core.js');
const { createAdapter } = require('../adapter');
(async () => {
  const file = process.argv[2];
  if (!file) { console.error('usage: node scripts/anchor-file.js <file.csv> [ORG]'); process.exit(2); }
  const args = process.argv.slice(3), li = args.indexOf('--ledger-dir');
  const ledgerDir = li >= 0 ? args.splice(li, 2)[1] : null;
  const org = (args[0] || 'GTS').toUpperCase();
  const { headers, rows } = core.parseCSV(fs.readFileSync(file, 'utf8'));
  const map = core.autoMap(headers);
  const missing = core.FIELDS.filter(f => f.req && !map[f.key]).map(f => f.key);
  if (missing.length) { console.error('Could not map required fields:', missing.join(', ')); process.exit(1); }
  const { accepted, rejected } = core.validate(rows, map);
  const { root, leaves } = await core.hashDataset(accepted);
  const period = core.periodOf(accepted);
  const a = createAdapter();
  let n = (await a.count(period, org)) + 1;
  if (ledgerDir) while (fs.existsSync(path.join(ledgerDir, core.makeRef(period, n, org) + '.json'))) n++;
  const ref = core.makeRef(period, n, org);
  const r = await a.anchor({ ref, root, rowCount: accepted.length, period });
  const recDir = process.env.RECORDS_DIR || path.join(__dirname, '..', 'data', 'records');
  fs.mkdirSync(recDir, { recursive: true });
  fs.writeFileSync(path.join(recDir, ref + '.json'), JSON.stringify({ ref, org, leaves, summary: core.summarize(accepted), anchoredAt: r.timestamp }));
  if (ledgerDir) {
    // Same record shape the page reads: on-chain fields plus off-chain leaves and public totals.
    const by = k => { const g = {}; for (const x of accepted) (g[x[k]] = g[x[k]] || []).push(x); return Object.fromEntries(Object.entries(g).map(([k2, rs]) => [k2, core.summarize(rs)])); };
    const rec = { ref, org, issuer: process.env.ISSUER || 'Greentsika', root, rowCount: accepted.length, period, leaves,
      summary: { all: core.summarize(accepted), bySite: by('site_ref'), byCat: map.customer_type ? by('customer_type') : {} },
      sample: /sample|exemple|collectes_20/i.test(path.basename(file)), rejectedCount: rejected.length,
      timestamp: r.timestamp * 1000, block: r.blockNumber, txHash: r.txHash, network: r.network, mode: r.mode };
    fs.mkdirSync(ledgerDir, { recursive: true });
    fs.writeFileSync(path.join(ledgerDir, ref + '.json'), JSON.stringify(rec));
    const idxF = path.join(ledgerDir, 'index.json');
    const idx = fs.existsSync(idxF) ? JSON.parse(fs.readFileSync(idxF, 'utf8')) : [];
    idx.push({ ref, period, rowCount: rec.rowCount, timestamp: rec.timestamp, root, sample: rec.sample, network: rec.network, mode: rec.mode });
    fs.writeFileSync(idxF, JSON.stringify(idx, null, 1));
  }
  console.log(JSON.stringify({ ref, root, accepted: accepted.length, rejected, txHash: r.txHash, block: r.blockNumber, mode: r.mode }, null, 2));
})().catch(e => { console.error(e.shortMessage || e.message); process.exit(1); });
