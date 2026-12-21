// Device-local receipts. Only the scorer who got the original token, or a
// wallet that actually signed this entry, may start a history row.
const id = /^[a-f0-9]{16}$/;
const token = /^[a-f0-9]{32}$/;
const key = (r) => r.round + ':' + r.hash;
function valid(r, mock) {
  return r && typeof r.round === 'string' && (mock ? r.round === 'mock' : id.test(r.round))
    && typeof r.hash === 'string' && id.test(r.hash) && typeof r.pass === 'boolean'
    && Number.isSafeInteger(r.version) && Number.isSafeInteger(r.cycle)
    && Array.isArray(r.points) && r.points.length === 4
    && r.points.every((v, i) => Number.isInteger(v) && v >= 100 && v <= 100000 && (!i || v >= r.points[i - 1]))
    && Number.isFinite(r.lead) && Number.isFinite(r.score)
    && typeof r.name === 'string' && r.name.length <= 20
    && (r.wallet ? typeof r.wallet === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(r.wallet)
      && typeof r.eligible === 'boolean' && (!r.eligible || r.pass) && !r.token
      : typeof r.token === 'string' && token.test(r.token) && r.eligible === undefined);
}

export function curveBook(mock = false, storage = () => localStorage) {
  const storeKey = 'calm-arena-curves-v1' + (mock ? '-mock' : '');
  function load() {
    try {
      const data = JSON.parse(storage().getItem(storeKey));
      if (Array.isArray(data)) return data.filter((r) => valid(r, mock)).slice(0, 50);
    } catch {}
    return [];
  }
  let entries = load();
  let temporary = false;
  function save(rows) {
    // Keep recent entries from another tab too. Never let an older unsigned
    // response downgrade a signed receipt.
    const known = new Map();
    for (const r of [...rows, ...load(), ...entries]) {
      const current = known.get(key(r));
      if (!current || (r.wallet && !current.wallet)) known.set(key(r), r);
    }
    entries = [...known.values()].slice(0, 50);
    try { storage().setItem(storeKey, JSON.stringify(entries)); temporary = false; }
    catch { temporary = true; }
  }
  return {
    get temporary() { return temporary; },
    get rows() { return entries.map(({ token, ...r }) => r); },
    claim(round, hash) {
      const match = entries.find((r) => r.round === round && r.hash === hash);
      if (match) return match.token;
      // Keep a score made by the previous release claimable.
      if (!mock) try {
        const legacy = JSON.parse(storage().getItem('calm-arena-claims'))?.[hash];
        if (token.test(legacy)) return legacy;
      } catch {}
    },
    record(j, points, signer) {
      const b = j.bounty;
      const signed = b?.signed === true && signer && b.wallet === signer;
      if (!signed && (j.cached || !token.test(b?.claimToken))) return false;
      const r = {
        round: j.dataset.id, cycle: j.dataset.cycle, hash: j.rule.hash, version: j.champion.version,
        points: points.slice(), name: j.name || '', score: j.score.heldOut, lead: j.margin.lead, pass: j.margin.pass === true,
        ...(signed ? { wallet: signer, eligible: b.eligible === true, reason: b.reason } : { token: b.claimToken }),
      };
      if (!valid(r, mock)) return false;
      save([r]);
      return true;
    },
  };
}

// A public wallet and a matching hash in a *different* round may be the
// same submission tried again. Attribute wins only to the winning round.
export function winnerFor(row, winners) {
  return row.wallet && winners.find((w) => w.round === row.round && w.rule === row.hash && w.wallet === row.wallet);
}
export function recentTest(row, nodes) {
  if (!row.wallet || !row.eligible) return null;
  return nodes.find((n) => n.cycle > row.cycle && n.id === row.hash.slice(0, 12) && n.author === row.wallet);
}
export function formatGap(n) {
  const abs = Math.abs(n);
  return (n < 0 ? '−' : '+') + (abs === 0 ? '0' : abs < 0.0001 ? '<0.0001' : String(Number(abs.toFixed(4))));
}
