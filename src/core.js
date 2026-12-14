/* Fedrok anchoring core: field mapping, validation, hashing and Merkle root.
 * The same file runs in the browser demo and in the Node anchoring service, so a
 * dataset hashed in either place gives the same root. No dependencies. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FedrokCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Standard fields. "private" fields are hashed (so changing them is detected)
  // but never shown publicly and never written on-chain.
  const FIELDS = [
    { key: 'batch_id', en: 'Batch or record ID', fr: 'ID de collecte', req: true, syn: ['id_collecte', 'batch_id', 'record_id', 'id', 'batch', 'reference', 'ref'] },
    { key: 'collected_at', en: 'Collection date and time', fr: 'Date et heure', req: true, syn: ['date_heure', 'date', 'datetime', 'collected_at', 'date_collecte', 'timestamp'] },
    { key: 'waste_type', en: 'Waste type', fr: 'Type de déchet', req: true, syn: ['type_dechet', 'waste_type', 'type', 'categorie_dechet', 'dechet'] },
    { key: 'weight', en: 'Weight (kg)', fr: 'Poids (kg)', req: true, syn: ['poids_kg', 'poids', 'weight_kg', 'weight', 'kg', 'quantite', 'volume'] },
    { key: 'site_ref', en: 'Customer or site code', fr: 'Code client ou site', req: true, syn: ['code_client', 'site_ref', 'client_code', 'customer_code', 'site', 'code_site'] },
    { key: 'location', en: 'Collection location (district)', fr: 'Lieu de collecte (quartier)', req: true, syn: ['quartier', 'location', 'district', 'zone', 'lieu', 'fokontany'] },
    { key: 'destination', en: 'Destination or disposal site', fr: 'Site de destination', req: true, syn: ['site_destination', 'destination', 'disposal_site', 'site_elimination'] },
    { key: 'evidence', en: 'Disposal evidence', fr: "Preuve d'élimination", req: false, syn: ['preuve_elimination', 'evidence', 'preuve', 'disposal_evidence'] },
    { key: 'gps', en: 'GPS', fr: 'GPS', req: false, syn: ['gps', 'coordonnees', 'latlon', 'coordinates'] },
    { key: 'customer_type', en: 'Customer category', fr: 'Catégorie client', req: false, syn: ['categorie_client', 'customer_type', 'segment', 'categorie'] },
    { key: 'customer_name', en: 'Customer name', fr: 'Nom du client', req: false, priv: true, syn: ['nom_client', 'customer_name', 'client', 'nom', 'customer'] },
    { key: 'collector_id', en: 'Collector ID', fr: 'Collecteur', req: false, priv: true, syn: ['collecteur', 'collector_id', 'collector', 'agent'] },
    { key: 'vehicle_id', en: 'Vehicle or trailer ID', fr: 'Remorque / véhicule', req: false, priv: true, syn: ['remorque', 'vehicle_id', 'vehicule', 'trailer', 'vehicle'] },
  ];
  const KEYS = FIELDS.map(f => f.key);

  const norm = s => String(s == null ? '' : s).trim().toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

  // Guess a column for each field from the file's headers (French or English).
  function autoMap(headers) {
    const map = {}, used = new Set();
    for (const f of FIELDS) {
      for (const s of f.syn) {
        const h = headers.find(h => !used.has(h) && norm(h) === s);
        if (h) { map[f.key] = h; used.add(h); break; }
      }
    }
    return map;
  }

  function wasteType(v) {
    const n = norm(v);
    if (/plast|pet|pehd|bouteille/.test(n)) return 'plastic';
    if (/organ|food|alim|compost|vert|bio/.test(n)) return 'food';
    if (/mix|mixte|menager|general/.test(n)) return 'mixed';
    return n ? 'other' : '';
  }

  function parseDate(v) {
    const s = String(v || '').trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?/);
    if (m) return { y: +m[1], mo: +m[2], d: +m[3], iso: `${m[1]}-${m[2]}-${m[3]}` };
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); // dd/mm/yyyy (French)
    if (m) { const d = m[1].padStart(2, '0'), mo = m[2].padStart(2, '0'); return { y: +m[3], mo: +mo, d: +d, iso: `${m[3]}-${mo}-${d}` }; }
    return null;
  }

  const num = v => { const n = parseFloat(String(v).replace(/\s/g, '').replace(',', '.')); return isFinite(n) ? n : NaN; };

  // Raw rows (objects keyed by file header) -> standard rows, plus rejected rows with reasons.
  function validate(rawRows, map) {
    const accepted = [], rejected = [], seen = new Set();
    rawRows.forEach((raw, i) => {
      const r = {};
      for (const k of KEYS) r[k] = map[k] != null && raw[map[k]] != null ? String(raw[map[k]]).trim() : '';
      if (KEYS.every(k => !r[k])) return; // blank line
      const why = [];
      for (const f of FIELDS) if (f.req && !r[f.key]) why.push('missing:' + f.key);
      if (r.weight && !(num(r.weight) > 0)) why.push('bad:weight');
      if (r.collected_at && !parseDate(r.collected_at)) why.push('bad:collected_at');
      if (r.batch_id && seen.has(r.batch_id)) why.push('duplicate:batch_id');
      if (why.length) rejected.push({ line: i + 2, id: r.batch_id, why });
      else { seen.add(r.batch_id); accepted.push(r); }
    });
    return { accepted, rejected };
  }

  // Canonical form of one row: values in fixed field order. Same bytes in browser and Node.
  // Weights are written as plain numbers so "60.0" in a CSV and 60 in Excel hash the same.
  const canonical = r => JSON.stringify(KEYS.map(k => k === 'weight' && r[k] ? String(num(r[k])) : (r[k] || '')));

  // ---- SHA-256 (WebCrypto when present, small pure-JS fallback otherwise)
  const enc = s => new TextEncoder().encode(s);
  const hex = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  const unhex = h => Uint8Array.from(h.match(/../g).map(x => parseInt(x, 16)));
  const K = new Uint32Array([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
  function sha256js(data) {
    const l = data.length, bl = ((l + 9 + 63) >> 6) << 6, m = new Uint8Array(bl);
    m.set(data); m[l] = 0x80; const dv = new DataView(m.buffer);
    dv.setUint32(bl - 4, (l * 8) >>> 0); dv.setUint32(bl - 8, Math.floor(l / 0x20000000));
    const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const W = new Uint32Array(64), ro = (x, n) => (x >>> n) | (x << (32 - n));
    for (let o = 0; o < bl; o += 64) {
      for (let i = 0; i < 16; i++) W[i] = dv.getUint32(o + i * 4);
      for (let i = 16; i < 64; i++) {
        const s0 = ro(W[i - 15], 7) ^ ro(W[i - 15], 18) ^ (W[i - 15] >>> 3), s1 = ro(W[i - 2], 17) ^ ro(W[i - 2], 19) ^ (W[i - 2] >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (ro(e, 6) ^ ro(e, 11) ^ ro(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
        const t2 = ((ro(a, 2) ^ ro(a, 13) ^ ro(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
    }
    const out = new Uint8Array(32), ov = new DataView(out.buffer);
    H.forEach((v, i) => ov.setUint32(i * 4, v)); return out;
  }
  const subtle = (typeof crypto !== 'undefined' && crypto.subtle) ? crypto.subtle : null;
  async function sha256(bytes) {
    if (subtle) { try { return new Uint8Array(await subtle.digest('SHA-256', bytes)); } catch (e) { /* fall through */ } }
    return sha256js(bytes);
  }
  const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };

  // Leaf = sha256(0x00 || canonical row); node = sha256(0x01 || left || right); an odd node is promoted.
  async function leafHash(r) { return hex(await sha256(cat(new Uint8Array([0]), enc(canonical(r))))); }
  async function merkleRoot(leafHexes) {
    if (!leafHexes.length) return '0x' + '0'.repeat(64);
    let lvl = leafHexes.map(unhex);
    while (lvl.length > 1) {
      const nx = [];
      for (let i = 0; i < lvl.length; i += 2) nx.push(i + 1 < lvl.length ? await sha256(cat(new Uint8Array([1]), lvl[i], lvl[i + 1])) : lvl[i]);
      lvl = nx;
    }
    return '0x' + hex(lvl[0]);
  }

  // Hash a validated dataset: rows sorted by batch ID so file order does not matter.
  async function hashDataset(rows) {
    const sorted = rows.slice().sort((a, b) => a.batch_id < b.batch_id ? -1 : a.batch_id > b.batch_id ? 1 : 0);
    const leaves = [];
    for (const r of sorted) leaves.push({ id: r.batch_id, h: await leafHash(r) });
    return { root: await merkleRoot(leaves.map(l => l.h)), leaves };
  }

  // Compare a re-uploaded dataset with the anchored leaf list.
  function diffLeaves(anchored, now) {
    const a = new Map(anchored.map(l => [l.id, l.h])), b = new Map(now.map(l => [l.id, l.h]));
    const changed = [], missing = [], extra = [];
    for (const [id, h] of a) { if (!b.has(id)) missing.push(id); else if (b.get(id) !== h) changed.push(id); }
    for (const id of b.keys()) if (!a.has(id)) extra.push(id);
    return { changed, missing, extra };
  }

  // Public aggregates (no names, no collector or vehicle IDs).
  function summarize(rows) {
    const s = { kg: { plastic: 0, food: 0, mixed: 0, other: 0 }, events: rows.length, withEvidence: 0, sites: new Set(), districts: new Set(), dests: new Set(), evidence: new Set(), from: null, to: null };
    for (const r of rows) {
      s.kg[wasteType(r.waste_type) || 'other'] += num(r.weight) || 0;
      if (r.evidence) { s.withEvidence++; r.evidence.split(/[+,;/]/).forEach(e => e.trim() && s.evidence.add(e.trim())); }
      s.sites.add(r.site_ref); s.districts.add(r.location); s.dests.add(r.destination);
      const d = parseDate(r.collected_at); if (d) { if (!s.from || d.iso < s.from) s.from = d.iso; if (!s.to || d.iso > s.to) s.to = d.iso; }
    }
    const total = Object.values(s.kg).reduce((a, b) => a + b, 0);
    return {
      kg: Object.fromEntries(Object.entries(s.kg).map(([k, v]) => [k, Math.round(v * 10) / 10])), totalKg: Math.round(total * 10) / 10,
      events: s.events, evidencePct: s.events ? Math.round(100 * s.withEvidence / s.events) : 0,
      sites: s.sites.size, districts: [...s.districts].sort(), destinations: [...s.dests].sort(), evidence: [...s.evidence].sort(), from: s.from, to: s.to,
    };
  }

  const periodOf = rows => { const c = {}; for (const r of rows) { const d = parseDate(r.collected_at); if (d) { const p = d.iso.slice(0, 7); c[p] = (c[p] || 0) + 1; } } return Object.keys(c).sort((a, b) => c[b] - c[a])[0] || ''; };
  const makeRef = (period, n, org = 'GTS') => `FDK-${org}-${period}-${String(n).padStart(3, '0')}`;

  // Minimal RFC 4180 CSV reader (comma or semicolon, quoted fields). Returns objects keyed by header.
  function parseCSV(text) {
    text = String(text).replace(/^\uFEFF/, '');
    const first = text.split(/\r?\n/, 1)[0] || '';
    const sep = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
    const rows = []; let row = [], f = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
      else if (c === '"') q = true;
      else if (c === sep) { row.push(f); f = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
      else f += c;
    }
    if (f || row.length) { row.push(f); rows.push(row); }
    const head = (rows.shift() || []).map(h => h.trim());
    return { headers: head, rows: rows.filter(r => r.some(x => x.trim())).map(r => Object.fromEntries(head.map((h, i) => [h, r[i] == null ? '' : r[i]]))) };
  }

  return { parseCSV, FIELDS, KEYS, autoMap, validate, canonical, wasteType, parseDate, sha256, sha256js, hex, leafHash, merkleRoot, hashDataset, diffLeaves, summarize, periodOf, makeRef };
});
