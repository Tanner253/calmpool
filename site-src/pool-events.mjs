// The pool's events (swaps, deposits, withdrawals) decoded from one transaction: shared by the page's
// recent-trades list (lab.mjs) and the indexer API (gt.mjs). Each "calm:" log line counts only when
// the calm program itself wrote it (the runtime's invoke stack says so) and only when that
// instruction's pool account is this pool.
/** raw integer amount as a decimal string with `d` decimals, trailing zeros trimmed */
export function dec(raw, d) {
  const neg = raw < 0n, v = neg ? -raw : raw, s = v.toString().padStart(d + 1, '0');
  const out = d ? `${s.slice(0, -d)}.${s.slice(-d)}`.replace(/\.?0+$/, '') : s;
  return (neg ? '-' : '') + out;
}
/** num/den as a plain decimal string (no exponent), up to 30 places */
export function ratio(num, den) {
  const P = 30n, q = (num * 10n ** P) / den;
  return dec(q, Number(P)) || '0';
}
const field = (line, k) => { const m = line.match(new RegExp(`\\b${k}=(\\d+)`)); return m ? BigInt(m[1]) : null; };

/**
 * The pool's events in one finalized transaction (encoding 'json'), in order. `txnIndex` is the
 * transaction's position in its block. Returns [] for a failed transaction, a truncated log, or one
 * this pool takes no part in.
 */
export function eventsFromTx(tx, sig, txnIndex, dep, { shares = false, signal = false, raw = false } = {}) {
  const meta = tx?.meta;
  if (!meta || meta.err) return [];
  const logs = meta.logMessages || [];
  if (logs.some((l) => /^Log truncated/.test(l))) return [];
  const msg = tx.transaction.message;
  const keys = [...msg.accountKeys, ...(meta.loadedAddresses?.writable || []), ...(meta.loadedAddresses?.readonly || [])];
  // this program's instructions in execution order: each outer one, then what it invoked
  const inner = new Map((meta.innerInstructions || []).map((g) => [g.index, g.instructions]));
  const ours = [];
  msg.instructions.forEach((ix, i) => {
    for (const x of [ix, ...(inner.get(i) || [])]) if (keys[x.programIdIndex] === dep.programId) ours.push(x.accounts.map((a) => keys[a]));
  });
  // walk the log: which invocation of this program wrote each eidos line
  const stack = [];
  let n = -1;
  const lines = [];
  for (const l of logs) {
    let m;
    if ((m = l.match(/^Program (\w+) invoke \[\d+\]$/))) { stack.push(m[1]); if (m[1] === dep.programId) n++; }
    else if (/^Program \w+ (success|failed)/.test(l)) stack.pop();
    else if (stack.at(-1) === dep.programId && (m = l.match(/^Program log: (calm:(swap|add|remove) .*)$/))) lines.push({ line: m[1], kind: m[2], inv: n });
  }
  // balances before the transaction, then each event's amounts in turn
  const bal = (list, vault) => { const b = (list || []).find((x) => keys[x.accountIndex] === vault); return b ? BigInt(b.uiTokenAmount.amount) : null; };
  let ra = bal(meta.preTokenBalances, dep.vaultA), rb = bal(meta.preTokenBalances, dep.vaultB);
  if (ra == null) ra = 0n; // the vaults exist from the pool's creation: before it, empty
  if (rb == null) rb = 0n;
  const out = [];
  lines.forEach(({ line, kind, inv }, eventIndex) => {
    const accts = ours[inv];
    if (!accts || accts[1] !== dep.pool) return; // another calm pool, or a log we cannot place
    const base = { txnId: sig, txnIndex, eventIndex, maker: keys[0], pairId: dep.pool };
    const A = (v) => dec(v, dep.decimalsA), B = (v) => dec(v, dep.decimalsB);
    if (kind === 'swap') {
      const a2b = /\bdir=a2b\b/.test(line), amtIn = field(line, 'in'), amtOut = field(line, 'out'), ppm = field(line, 'fee_ppm');
      if (amtIn == null || amtOut == null || ppm == null || amtIn === 0n || amtOut === 0n) return;
      const fee = (amtIn * ppm + 999_999n) / 1_000_000n; // the program's own rounding (up)
      const xBefore = a2b ? ra : rb; // the input side's reserve before this swap
      if (a2b) { ra += amtIn; rb -= amtOut; } else { rb += amtIn; ra -= amtOut; }
      // price of asset0 in asset1, as traded: asset1 moved / asset0 moved, in whole tokens
      const [a0, a1] = a2b ? [amtIn, amtOut] : [amtOut, amtIn];
      out.push({
        ...base, eventType: 'swap',
        ...(a2b ? { asset0In: A(amtIn), asset1Out: B(amtOut) } : { asset1In: B(amtIn), asset0Out: A(amtOut) }),
        priceNative: ratio(a1 * 10n ** BigInt(dep.decimalsA), a0 * 10n ** BigInt(dep.decimalsB)),
        reserves: { asset0: A(ra), asset1: B(rb) },
        metadata: a2b ? { fees0In: A(fee) } : { fees1In: B(fee) },
        // the pool's fee signal after this swap, as the program logged it (for the fee history)
        // the logged numbers as integers, for the realized-fee tracker (loop/lib/realized.mjs)
        ...(raw ? { raw: { dir: a2b ? 'a2b' : 'b2a', amtIn, amtOut, ppm: Number(ppm), xBefore, post: { vol: Number(field(line, 'vol') ?? 0n), drift: Number(line.match(/\bdrift=(-?\d+)/)?.[1] ?? 0) } } } : {}),
        ...(signal ? { signal: { vol: Number(field(line, 'vol') ?? 0n), drift: Number(line.match(/\bdrift=(-?\d+)/)?.[1] ?? 0) } } : {}),
      });
    } else {
      const a = field(line, 'a'), b = field(line, 'b');
      if (a == null || b == null) return;
      if (kind === 'add') { ra += a; rb += b; } else { ra -= a; rb -= b; }
      out.push({ ...base, eventType: kind === 'add' ? 'join' : 'exit', amount0: A(a), amount1: B(b), reserves: { asset0: A(ra), asset1: B(rb) }, ...(shares ? { shares: field(line, 'shares') } : {}) });
    }
  });
  return out;
}

