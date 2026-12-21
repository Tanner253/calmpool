import { $, el, svgEl, exUrl } from './ui.mjs';
import { formatGap, recentTest, winnerFor } from './arena-records.mjs';

export function miniature(points) {
  const svg = svgEl('svg', { class: 'ah-spark', viewBox: '0 0 104 46', 'aria-hidden': 'true' });
  const dots = points.map((v, i) => [[5, 40, 68, 99][i], 40 - 35 * Math.log10(v / 100) / 3]);
  svg.append(svgEl('path', { d: 'M5 40H99M5 23H99M5 5H99', stroke: 'currentColor', opacity: '.14' }),
    svgEl('polyline', { points: dots.join(' '), fill: 'none', stroke: 'currentColor', 'stroke-width': '2' }));
  for (const [cx, cy] of dots) svg.append(svgEl('circle', { cx, cy, r: 3, fill: 'currentColor' }));
  return svg;
}

function explorer(tx, label) {
  const a = el('a', '', label + ' ↗');
  a.href = exUrl('tx', tx);
  a.target = '_blank';
  a.rel = 'noopener';
  return a;
}

export function winnerList(winners) {
  $('ar-winners').hidden = !winners.length;
  $('aw-list').replaceChildren(...winners.slice().reverse().map((w) => {
    const li = el('li', 'aw-row');
    const author = el('div');
    const address = w.wallet ? w.wallet.slice(0, 4) + '…' + w.wallet.slice(-4) : '';
    author.append(el('strong', '', w.name || 'anon'), el('code', '', address));
    const links = el('div');
    if (w.activateTx) links.append(explorer(w.activateTx, 'activation'));
    if (w.payoutTx) links.append(explorer(w.payoutTx, 'payout'));
    const paid = Number.isFinite(w.payoutSol) ? w.payoutSol + ' sol paid' : 'payout recorded';
    li.append(el('b', '', 'v' + w.version), author, el('span', '', w.payoutTx ? paid : 'no payout recorded yet'), links);
    return li;
  }));
}

function status(row, round, winners, nodes) {
  const box = el('div', 'ah-status');
  const won = winnerFor(row, winners);
  const seen = recentTest(row, nodes);
  const active = row.round === round;
  let label = 'below the bar', note = 'adjust a point and try again';
  if (won) {
    box.classList.add('won');
    label = 'shipped as v' + won.version;
    note = won.payoutTx ? 'payout recorded' : 'no payout recorded yet';
  } else if (seen) {
    label = 'tested by the ai';
    note = 'curve seen in cycle ' + seen.cycle;
  } else if (!round) {
    label = 'saved curve';
    note = 'waiting for the current round';
  } else if (!active) {
    label = 'past round';
    note = 'reuse these points in this round';
  } else if (row.pass) {
    if (!row.wallet) { label = 'ready to sign'; note = 'restore, connect and score again'; }
    else if (row.eligible) { label = 'eligible at scoring'; note = 'selection and balance checks follow'; }
    else if (row.reason === 'hold') { label = 'below holder minimum'; note = 'score again if your balance changes'; }
    else { label = 'balance unconfirmed'; note = 'sign again to retry the check'; }
  }
  box.append(el('strong', '', label), el('small', '', note));
  if (won?.activateTx) box.append(explorer(won.activateTx, 'activation'));
  if (won?.payoutTx) box.append(explorer(won.payoutTx, 'payout'));
  return box;
}

export function historyPanel(book, restore) {
  const panel = $('ar-history'), list = $('ar-saved'), more = $('ar-more');
  let expanded = false;
  more.addEventListener('click', () => {
    expanded = !expanded;
    toggle();
  });
  function toggle() {
    more.hidden = list.children.length <= 3;
    more.textContent = expanded ? 'show fewer' : 'show all ' + list.children.length;
    more.setAttribute('aria-expanded', String(expanded));
    list.classList.toggle('expanded', expanded);
  }
  return (round, winners, nodes) => {
    const rows = book.rows;
    panel.hidden = !rows.length;
    $('ar-temporary').hidden = !book.temporary;
    list.replaceChildren(...rows.map((r) => {
      const li = el('li', 'ah-row' + (r.pass ? ' qualified' : ''));
      const who = el('div', 'ah-who');
      const wallet = r.wallet ? r.wallet.slice(0, 4) + '…' + r.wallet.slice(-4) : 'unsigned';
      who.append(el('strong', '', r.name || 'anon'), el('small', '', wallet + ' · cycle ' + r.cycle));
      const score = el('div', 'ah-score');
      score.append(el('strong', '', formatGap(r.lead) + ' bps'), el('small', '', 'vs. v' + r.version + ' · score ' + r.score));
      const action = el('button', 'chip', !round || r.round === round ? 'restore' : 'reuse points');
      action.type = 'button';
      action.setAttribute('aria-label', action.textContent + ' · ' + (r.name || 'anon') + ' · ' + formatGap(r.lead) + ' bps');
      action.addEventListener('click', () => restore(r));
      li.append(miniature(r.points), who, score, status(r, round, winners, nodes), action);
      return li;
    }));
    toggle();
  };
}
