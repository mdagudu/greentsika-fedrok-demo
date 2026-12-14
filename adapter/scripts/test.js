// End-to-end check of both adapters against a throwaway local EVM (ganache),
// which stands in for a Besu node: same JSON-RPC, same contract.
//   npm test
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert');
const ganache = require('ganache');
const { ethers } = require('ethers');
const core = require('../../src/core.js');
const { createAdapter } = require('../adapter');
const sample = f => path.join(__dirname, '..', '..', 'sample-data', f);
const load = async f => { const { headers, rows } = core.parseCSV(fs.readFileSync(sample(f), 'utf8')); const v = core.validate(rows, core.autoMap(headers)); return { ...v, ...(await core.hashDataset(v.accepted)) }; };

(async () => {
  const nov = await load('greentsika_collectes_2026-11.csv');
  const bad = await load('greentsika_collectes_2026-11_MODIFIE.csv');
  assert.equal(nov.rejected.length, 2, 'two bad rows flagged');
  assert.notEqual(nov.root, bad.root, 'tampered file has a different root');
  assert.deepEqual(core.diffLeaves(nov.leaves, bad.leaves).changed, ['GTS-202611-0026']);
  console.log('core: validation, hashing and tamper diff ok');

  // mock
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fdk-'));
  const mock = createAdapter({ mode: 'mock', ledgerFile: path.join(tmp, 'l.json') });
  const ref = core.makeRef('2026-11', (await mock.count('2026-11')) + 1);
  await mock.anchor({ ref, root: nov.root, rowCount: nov.accepted.length, period: '2026-11' });
  assert.equal((await mock.get(ref)).root, nov.root);
  await assert.rejects(mock.anchor({ ref, root: nov.root, rowCount: 1, period: '2026-11' }), /AlreadyAnchored/);
  assert.equal(await mock.count('2026-11'), 1);
  console.log('mock adapter ok:', ref);

  // besu (ganache standing in)
  const key = '0x' + '11'.repeat(32);
  const server = ganache.server({ logging: { quiet: true }, chain: { chainId: 1337 }, wallet: { accounts: [{ secretKey: key, balance: '0x' + (10n ** 21n).toString(16) }] } });
  await server.listen(8599);
  const provider = new ethers.JsonRpcProvider('http://127.0.0.1:8599', 1337, { staticNetwork: true });
  const art = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'build', 'FedrokAnchor.json'), 'utf8'));
  const c = await new ethers.ContractFactory(art.abi, art.bytecode, new ethers.Wallet(key, provider)).deploy();
  await c.waitForDeployment();
  const besu = createAdapter({ mode: 'besu', rpcUrl: 'http://127.0.0.1:8599', chainId: 1337, contract: await c.getAddress(), privateKey: key, networkName: 'test' });
  const r = await besu.anchor({ ref, root: nov.root, rowCount: nov.accepted.length, period: '2026-11' });
  const g = await besu.get(ref);
  assert.equal(g.root, nov.root); assert.equal(g.rowCount, 208); assert.equal(g.txHash, r.txHash);
  assert.equal(await c.verify(ref, nov.root), true);
  assert.equal(await c.verify(ref, bad.root), false);
  await assert.rejects(besu.anchor({ ref, root: bad.root, rowCount: 208, period: '2026-11' }), /AlreadyAnchored/);
  assert.equal(await besu.count('2026-11'), 1);
  assert.equal(await besu.get('FDK-GTS-2026-11-999'), null);
  console.log('besu adapter ok: tx', r.txHash, 'block', r.blockNumber);
  await server.close();
  console.log('all tests passed');
})().catch(e => { console.error(e); process.exit(1); });
