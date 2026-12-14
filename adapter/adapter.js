// Anchoring adapter: one interface, two back ends.
//   mock  - a local JSON ledger with simulated transaction hashes (no chain needed)
//   besu  - the FedrokAnchor contract on a Hyperledger Besu network over JSON-RPC
// Switch with ANCHOR_MODE=besu once Fedrok's network is live. Nothing else changes.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ABI = [
  'function anchor(string ref, bytes32 root, uint32 rowCount, string period)',
  'function getAnchor(string ref) view returns (bytes32 root, uint64 timestamp, uint32 rowCount, address submitter, string period)',
  'function verify(string ref, bytes32 root) view returns (bool)',
  'function anchorCount() view returns (uint256)',
  'event Anchored(bytes32 indexed refHash, string ref, bytes32 root, uint32 rowCount, string period, address indexed submitter, uint64 timestamp)',
];

function loadConfig(env = process.env) {
  return {
    mode: (env.ANCHOR_MODE || 'mock').toLowerCase(),
    ledgerFile: env.LEDGER_FILE || path.join(__dirname, 'data', 'mock-ledger.json'),
    rpcUrl: env.BESU_RPC_URL || 'http://127.0.0.1:8545',
    chainId: env.BESU_CHAIN_ID ? Number(env.BESU_CHAIN_ID) : undefined,
    contract: env.ANCHOR_CONTRACT || '',
    privateKey: env.ANCHOR_PRIVATE_KEY || '',
    gasPrice: env.BESU_GAS_PRICE, // set "0" on free-gas Besu networks
    explorerTx: env.EXPLORER_TX_URL || '', // e.g. https://explorer.fedrok.example/tx/{tx}
    networkName: env.NETWORK_NAME || 'Fedrok (Hyperledger Besu)',
  };
}

const isRoot = r => /^0x[0-9a-fA-F]{64}$/.test(r);
const checkInput = ({ ref, root, rowCount, period }) => {
  if (!/^[A-Z0-9-]{6,64}$/.test(ref || '')) throw new Error('ref must be like FDK-GTS-2026-11-001');
  if (!isRoot(root)) throw new Error('root must be 0x + 64 hex characters');
  if (!(Number.isInteger(rowCount) && rowCount > 0)) throw new Error('rowCount must be a positive integer');
  if (!/^\d{4}-\d{2}$/.test(period || '')) throw new Error('period must be YYYY-MM');
};

class MockAdapter {
  constructor(cfg) { this.cfg = cfg; this.file = cfg.ledgerFile; }
  read() { try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { return { blocks: 0, anchors: {} }; } }
  write(l) { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(l, null, 2)); }
  info() { return { mode: 'mock', network: 'Fedrok demo ledger (simulated)', chainId: null, contract: null }; }
  async anchor(input) {
    checkInput(input);
    const l = this.read();
    if (l.anchors[input.ref]) throw Object.assign(new Error('AlreadyAnchored'), { status: 409 });
    const timestamp = Math.floor(Date.now() / 1000);
    const txHash = '0x' + crypto.createHash('sha256').update(`${input.ref}|${input.root}|${timestamp}`).digest('hex');
    const rec = { ...input, timestamp, txHash, blockNumber: ++l.blocks, submitter: 'mock' };
    l.anchors[input.ref] = rec; this.write(l);
    return { ...rec, ...this.info() };
  }
  async get(ref) { const a = this.read().anchors[ref]; return a ? { ...a, ...this.info() } : null; }
  async count(period, org = 'GTS') { return Object.keys(this.read().anchors).filter(r => r.startsWith(`FDK-${org}-${period}-`)).length; }
}

class BesuAdapter {
  constructor(cfg) {
    const { ethers } = require('ethers');
    if (!cfg.contract) throw new Error('ANCHOR_CONTRACT is not set (deploy with scripts/deploy.js first)');
    if (!cfg.privateKey) throw new Error('ANCHOR_PRIVATE_KEY is not set');
    this.cfg = cfg; this.ethers = ethers;
    this.provider = new ethers.JsonRpcProvider(cfg.rpcUrl, cfg.chainId, cfg.chainId ? { staticNetwork: true } : undefined);
    this.wallet = new ethers.Wallet(cfg.privateKey, this.provider);
    this.c = new ethers.Contract(cfg.contract, ABI, this.wallet);
  }
  info() { return { mode: 'besu', network: this.cfg.networkName, chainId: this.cfg.chainId || null, contract: this.cfg.contract }; }
  txOverrides() { return this.cfg.gasPrice != null ? { gasPrice: BigInt(this.cfg.gasPrice), type: 0 } : {}; }
  async anchor(input) {
    checkInput(input);
    const existing = await this.get(input.ref);
    if (existing) throw Object.assign(new Error('AlreadyAnchored'), { status: 409 });
    const tx = await this.c.anchor(input.ref, input.root, input.rowCount, input.period, this.txOverrides());
    const rc = await tx.wait();
    const blk = await this.provider.getBlock(rc.blockNumber);
    return { ...input, txHash: rc.hash, blockNumber: rc.blockNumber, timestamp: Number(blk.timestamp), submitter: this.wallet.address, explorer: this.cfg.explorerTx ? this.cfg.explorerTx.replace('{tx}', rc.hash) : undefined, ...this.info() };
  }
  async get(ref) {
    const [root, timestamp, rowCount, submitter, period] = await this.c.getAnchor(ref);
    if (timestamp === 0n) return null;
    // find the transaction from the event log (indexed by keccak256(ref))
    let txHash = null, blockNumber = null;
    try {
      const logs = await this.c.queryFilter(this.c.filters.Anchored(this.ethers.id(ref)), 0, 'latest');
      if (logs[0]) { txHash = logs[0].transactionHash; blockNumber = logs[0].blockNumber; }
    } catch { /* some RPC nodes limit log ranges; the anchor itself is still valid */ }
    return { ref, root, timestamp: Number(timestamp), rowCount: Number(rowCount), submitter, period, txHash, blockNumber, ...this.info() };
  }
  async count(period, org = 'GTS') {
    // References are numbered per company and period; probe upwards until one is free.
    let n = 0; while ((await this.c.getAnchor(`FDK-${org}-${period}-${String(n + 1).padStart(3, '0')}`))[1] !== 0n) n++;
    return n;
  }
}

function createAdapter(cfg = loadConfig()) {
  if (cfg.mode === 'besu') return new BesuAdapter(cfg);
  if (cfg.mode === 'mock') return new MockAdapter(cfg);
  throw new Error(`Unknown ANCHOR_MODE "${cfg.mode}" (use mock or besu)`);
}

module.exports = { createAdapter, loadConfig, ABI, MockAdapter, BesuAdapter };
