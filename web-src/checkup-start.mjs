// what the home page itself carries of "check any coin": it waits for a paste, a chip or the button, and only then
// brings the paste box, the drawings and the one request (checkup.mjs). Opening the page and scrolling it cost nothing.
import { $, pasteFor } from './ui.mjs';

export function checkupStart() {
  const sec = $('check'), form = $('rp-form'), input = $('rp-input'), go = $('rp-go'), msg = $('rp-msg').firstElementChild, off = new AbortController();
  let chip = -1, typed = false, loading = false;
  const on = (t, type, fn) => t.addEventListener(type, fn, { signal: off.signal });
  const was = go.textContent, busy = (on) => { go.textContent = on ? 'reading…' : was; form.classList.toggle('busy', on); };
  /** n: a chip. half: something is being typed and nobody has asked yet, so the script comes quietly. */
  async function begin(n = -1, half = false) {
    if (half && loading) return;
    chip = n; typed = half; // the newest ask counts
    if (!half) busy(true);
    if (loading) return;
    loading = true;
    try {
      const m = await import('./checkup.mjs');
      off.abort(); // the box listens for itself now
      m.begin(chip, typed);
    } catch { loading = false; busy(false); if (typed) return; msg.parentElement.dataset.kind = 'no'; msg.textContent = 'the check did not load. reload the page and try again.'; }
  }
  const pasted = (e) => { const t = e.clipboardData?.getData('text/plain')?.trim(); if (!t) return; e.preventDefault(); input.value = t.slice(0, input.maxLength); begin(); };
  on(form, 'submit', (e) => { e.preventDefault(); begin(); });
  on(input, 'paste', pasted);
  on(document, 'paste', (e) => { if (e.target !== input && pasteFor(e, sec)) pasted(e); });
  on(input, 'input', () => { if (input.value.trim().length > 31) begin(-1, true); }); // typed, dropped, dictated or filled in: long enough to be an address
  $('rp-try').querySelectorAll('button').forEach((b, i) => on(b, 'click', () => begin(i)));
}
