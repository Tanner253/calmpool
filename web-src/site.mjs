// page settings that depend on how the coin launches. One place, read by every page.
/* global __CALM_DEPLOYMENT__ */
const DEP = typeof __CALM_DEPLOYMENT__ === 'undefined' ? {} : __CALM_DEPLOYMENT__;
export const SITE = {
  // the mission's holder-rewards sentence is true only if the coin launches with pump.fun's holder
  // rewards turned on: the record says so (tools/calm-record.mjs --holder-rewards on), off otherwise
  holderRewards: DEP.holderRewards === true,
  // mainnet adds open only once the team's seed is recorded (calm-record --lp, RUNBOOK step 8's gate, which
  // also wants withdraw checked on the mainnet build first). withdraw is never closed
  addOpen: DEP.cluster !== 'mainnet' || Boolean(DEP.launch?.lp),
};
// the lp text may carry {pct}: the part of the pool nobody can ever withdraw, live from the API
// (lp.permanentSharePct). whole as "100%", else one decimal floored so it never overstates; with no
// reading the "{pct} of the pool · " part is left out rather than show a stale number
let lpPct = null;
const withPct = (txt) => {
  if (!txt || !txt.includes('{pct}')) return txt;
  if (!Number.isFinite(lpPct)) return txt.replace(/\{pct\}[^·]*·\s*/, '').replace('{pct}', '').trim();
  const v = Math.floor(lpPct * 10) / 10;
  const s = Number.isInteger(lpPct) || lpPct >= 100 ? `${Math.min(100, Math.round(lpPct))}%` : lpPct > 0 && v < 0.1 ? 'under 0.1%' : `${v.toFixed(1)}%`;
  return txt.replace('{pct}', s);
};
// the owner's launch facts (tools/calm-record.mjs --upgrade/--lp and their tx links) fill every
// "posted at launch" slot for the upgrade policy and the team's pool share, the same words in each
function launchFacts(root) {
  const L = DEP.cluster === 'mainnet' ? DEP.launch : null;
  if (!L) return;
  for (const e of root.querySelectorAll('[data-fact="upgrade"], [data-fact="lp"]')) {
    const k = e.dataset.fact, href = L.links?.[k];
    let txt = k === 'lp' ? withPct(L.lp) : L[k];
    // the page's sentence brings its own full stop: "…withdrawn." then "." would print twice
    // and a fact list's items carry no stops at all
    if (txt && txt.endsWith('.') && (e.nextSibling?.textContent?.startsWith('.') || (e.parentElement?.tagName === 'LI' && !e.nextSibling?.textContent?.trim()))) txt = txt.slice(0, -1);
    if (!txt) continue;
    if (href) { const a = document.createElement('a'); a.href = href; a.target = '_blank'; a.rel = 'noopener'; a.textContent = txt; e.replaceChildren(a); } else e.textContent = txt;
  }
}
export function setLpPct(pct, root = document) {
  const v = Number(pct);
  if (pct == null || !Number.isFinite(v) || v === lpPct) return;
  lpPct = v;
  launchFacts(root);
}
export function applySite(root = document) {
  if (!SITE.holderRewards) for (const e of root.querySelectorAll('[data-holder-rewards]')) e.remove();
  // with holder rewards off the creator fees go to the team, which adds them to the pool: that line shows instead
  else for (const e of root.querySelectorAll('[data-no-holder-rewards]')) e.remove();
  // copy that names a cluster: only the build's own shows, and labels take its name
  const net = typeof __CALM_DEPLOYMENT__ === 'undefined' ? 'devnet' : __CALM_DEPLOYMENT__.cluster;
  for (const e of root.querySelectorAll('[data-net]')) e.hidden = e.dataset.net !== net;
  for (const e of root.querySelectorAll('[data-net-name]')) e.textContent = net;
  launchFacts(root);
}
