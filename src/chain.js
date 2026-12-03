const { ethers } = require('ethers');
const { Connection } = require('@solana/web3.js');

const isMock = () => (process.env.MOCK_CHAIN || 'true') === 'true';

const addrOk = {
  ethereum: (a) => /^0x[a-fA-F0-9]{40}$/.test(a || ''),
  solana: (a) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a || '')
};
const escrowAddress = (chain) => chain === 'ethereum' ? process.env.ESCROW_ETH_ADDRESS : process.env.ESCROW_SOL_ADDRESS;

async function verifyEth(tx, to, min) {
  const p = new ethers.JsonRpcProvider(process.env.ETH_RPC_URL);
  const r = await p.getTransactionReceipt(tx);
  if (!r) return { ok: false, error: 'Transaction not found or not confirmed yet.' };
  if (r.status !== 1) return { ok: false, error: 'Transaction failed on-chain.' };
  const topic = ethers.id('Transfer(address,address,uint256)');
  const need = ethers.parseUnits(Number(min).toFixed(6), 6);
  for (const l of r.logs) {
    if (l.address.toLowerCase() !== process.env.ETH_USDT_CONTRACT.toLowerCase() || l.topics[0] !== topic) continue;
    const dest = ethers.getAddress('0x' + l.topics[2].slice(26));
    if (dest.toLowerCase() === to.toLowerCase() && BigInt(l.data) >= need) return { ok: true };
  }
  return { ok: false, error: 'No matching USDT transfer to the expected address.' };
}

async function verifySol(tx, to, min) {
  const c = new Connection(process.env.SOL_RPC_URL, 'confirmed');
  const t = await c.getParsedTransaction(tx, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' });
  if (!t) return { ok: false, error: 'Transaction not found or not confirmed yet.' };
  if (t.meta && t.meta.err) return { ok: false, error: 'Transaction failed on-chain.' };
  const sum = (arr) => (arr || []).filter(b => b.owner === to && b.mint === process.env.SOL_USDT_MINT)
    .reduce((s, b) => s + Number(b.uiTokenAmount.uiAmountString || 0), 0);
  const diff = sum(t.meta.postTokenBalances) - sum(t.meta.preTokenBalances);
  return diff >= Number(min) - 0.000001 ? { ok: true } : { ok: false, error: 'No matching USDT transfer to the expected address.' };
}

// Checks that `tx` on `chain` moved >= `min` USDT to `to`.
async function verifyTransfer(chain, tx, to, min) {
  tx = (tx || '').trim();
  if (isMock()) return /^[A-Za-z0-9]{8,100}$/.test(tx) ? { ok: true } : { ok: false, error: 'Invalid transaction hash format.' };
  try { return chain === 'ethereum' ? await verifyEth(tx, to, min) : await verifySol(tx, to, min); }
  catch (e) { return { ok: false, error: 'Verification error: ' + e.message }; }
}
module.exports = { verifyTransfer, addrOk, escrowAddress, isMock };
