// $calm's contract address, the one string every page shows and copies. Pinned by tests/calm-web.mjs:
// change it only with the coin itself.
export const CA = '5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump';
export const PUMP_URL = `https://pump.fun/coin/${CA}`;

// the copy buttons beside each shown address: they copy the full address, never the shortened text
export function caCopy() {
  for (const b of document.querySelectorAll('[data-copy-ca]')) {
    if (b.dataset.wired) continue;
    b.dataset.wired = '1';
    b.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(CA); b.textContent = 'copied ✓'; b.classList.add('ok'); } catch { b.textContent = 'select it and copy'; }
      setTimeout(() => { b.textContent = 'copy'; b.classList.remove('ok'); }, 1600);
    });
  }
}
