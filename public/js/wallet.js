// Fill inputs from wallets. Buttons: data-connect="eth|sol" data-target="inputId"
document.querySelectorAll('[data-connect]').forEach(b => b.addEventListener('click', async () => {
  const target = document.getElementById(b.dataset.target);
  try {
    if (b.dataset.connect === 'eth') {
      if (!window.ethereum) return alert('MetaMask was not found in this browser.');
      target.value = (await window.ethereum.request({ method: 'eth_requestAccounts' }))[0];
    } else {
      if (!window.solana || !window.solana.isPhantom) return alert('Phantom was not found in this browser.');
      target.value = (await window.solana.connect()).publicKey.toString();
    }
  } catch (e) { alert(e.message); }
}));

// Send USDT (ERC-20 transfer) to escrow with MetaMask and fill in the tx hash.
const sendBtn = document.getElementById('sendEth');
if (sendBtn) sendBtn.addEventListener('click', async () => {
  try {
    if (!window.ethereum) return alert('MetaMask was not found in this browser.');
    const [from] = await window.ethereum.request({ method: 'eth_requestAccounts' });
    const pad = (h) => h.replace(/^0x/, '').toLowerCase().padStart(64, '0');
    const units = BigInt(Math.round(Number(sendBtn.dataset.amount) * 1e6)).toString(16);
    const data = '0xa9059cbb' + pad(sendBtn.dataset.to) + pad('0x' + units);
    const hash = await window.ethereum.request({ method: 'eth_sendTransaction', params: [{ from, to: sendBtn.dataset.token, data }] });
    document.getElementById(sendBtn.dataset.target).value = hash;
  } catch (e) { alert(e.message); }
});
