// Deploy FedrokAnchor to the network in .env (BESU_RPC_URL, BESU_CHAIN_ID, ANCHOR_PRIVATE_KEY).
// Prints the contract address to put in ANCHOR_CONTRACT.
'use strict';
const fs = require('fs'), path = require('path');
require('./env');
const { ethers } = require('ethers');
(async () => {
  const art = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'build', 'FedrokAnchor.json'), 'utf8'));
  const chainId = process.env.BESU_CHAIN_ID ? Number(process.env.BESU_CHAIN_ID) : undefined;
  const provider = new ethers.JsonRpcProvider(process.env.BESU_RPC_URL || 'http://127.0.0.1:8545', chainId);
  const wallet = new ethers.Wallet(process.env.ANCHOR_PRIVATE_KEY, provider);
  const ov = process.env.BESU_GAS_PRICE != null ? { gasPrice: BigInt(process.env.BESU_GAS_PRICE), type: 0 } : {};
  const c = await new ethers.ContractFactory(art.abi, art.bytecode, wallet).deploy(ov);
  await c.waitForDeployment();
  console.log('FedrokAnchor deployed at', await c.getAddress(), 'by', wallet.address);
  console.log('Set ANCHOR_CONTRACT=' + await c.getAddress() + ' and ANCHOR_MODE=besu in adapter/.env');
})().catch(e => { console.error(e.shortMessage || e.message); process.exit(1); });
