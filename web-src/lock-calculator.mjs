import { $, el } from './ui.mjs';
import { LOCK_TIERS, previewLocks } from './lock-preview.mjs';

const fields = ['amount', 'others', 'funding'];
const field = (key) => $('lc-' + key);
let selected = 1;
const options = LOCK_TIERS.map(({ days, multiplier }, i) => {
  const button = el('button', 'lc-option');
  button.type = 'button';
  const share = el('span'), reward = el('b');
  button.append(el('strong', '', days + ' days'), el('span', 'lc-multiple', multiplier), share, reward);
  button.addEventListener('click', () => { selected = i; render(); });
  field('options').append(button);
  return { button, share, reward };
});
const presets = field('presets').querySelectorAll('button');

function render() {
  const input = Object.fromEntries(fields.map((k) => [k, field(k).value]));
  const result = previewLocks(input);
  for (const k of fields) {
    const error = result.errors?.[k];
    field(k).setAttribute('aria-invalid', String(!!error));
    field(k + '-error').textContent = error || '';
  }
  for (const b of presets) b.setAttribute('aria-pressed', String(Number(input.funding) === Number(b.dataset.sol) && !result.errors?.funding));
  options.forEach(({ button, share, reward }, i) => {
    const row = result.rows?.[i];
    button.setAttribute('aria-pressed', String(i === selected));
    share.textContent = row?.share || '—';
    reward.textContent = row ? row.reward + ' sol' : '—';
  });
  const row = result.rows?.[selected];
  const portion = row ? Number(row.weightedUnits) / Number(row.totalWeightedUnits) : 0;
  field('arc').style.strokeDashoffset = String((1 - portion) * 100);
  field('level').style.transform = 'translateY(' + (216 - portion * 192) + 'px)';
  field('share').textContent = row?.share || '—';
  field('reward').textContent = row?.reward || '—';
  field('reward').classList.toggle('lc-long', (row?.reward.length || 0) > 6);
  field('term').textContent = row ? row.days + ' days · ' + row.multiplier + ' weight' : 'check your example';
  field('description').textContent = !row ? 'fix the highlighted amounts to compare locks.'
    : !result.fundingLamports ? 'no deposit means no rewards, whatever the lock period.'
    : !row.rewardLamports ? 'this example rounds down to zero lamports.'
    : 'from one deposit, with ' + row.weighted + ' weighted $calm.';
}
for (const k of fields) field(k).addEventListener('input', render);
for (const b of presets) b.addEventListener('click', () => { field('funding').value = b.dataset.sol; render(); });
field('reset').addEventListener('click', () => {
  for (const k of fields) field(k).value = field(k).defaultValue;
  selected = 1;
  render();
});
render();
