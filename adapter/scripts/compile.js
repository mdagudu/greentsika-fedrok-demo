// Compile contracts/FedrokAnchor.sol to build/FedrokAnchor.json (abi + bytecode).
// evmVersion "london" suits most Besu networks; raise it if your genesis enables later forks.
'use strict';
const fs = require('fs'), path = require('path'), solc = require('solc');
const src = path.join(__dirname, '..', '..', 'contracts', 'FedrokAnchor.sol');
const input = { language: 'Solidity', sources: { 'FedrokAnchor.sol': { content: fs.readFileSync(src, 'utf8') } },
  settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: process.env.EVM_VERSION || 'london', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } };
const out = JSON.parse(solc.compile(JSON.stringify(input)));
const errs = (out.errors || []).filter(e => e.severity === 'error');
if (errs.length) { console.error(errs.map(e => e.formattedMessage).join('\n')); process.exit(1); }
const c = out.contracts['FedrokAnchor.sol'].FedrokAnchor;
const dest = path.join(__dirname, '..', 'build', 'FedrokAnchor.json');
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.writeFileSync(dest, JSON.stringify({ abi: c.abi, bytecode: '0x' + c.evm.bytecode.object }, null, 2));
console.log('Compiled ->', path.relative(process.cwd(), dest));
