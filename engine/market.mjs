// The simulator's input from observed pool data: no I/O here, so the loop (engine/fetch.mjs), the
// Fee Lab's page and its tests all build the same market text from the same code.

/** Fill gaps and convert to the simulator's input: per-minute OHLC in quote per base, and volume as a
 * fraction of pool depth. GeckoTerminal reports candle volume in the quote token when asked for
 * currency=token (checked: CLAUDIA/SOL candle volume x SOL price matches its 24h USD volume). */
export function toSimInput(sets) {
  return sets.map((s) => {
    const byT = new Map(s.candles.map((c) => [c[0], c]));
    const t0 = s.candles[0][0], t1 = s.candles.at(-1)[0];
    const minutes = [];
    let last = s.candles[0][4];
    for (let t = t0; t <= t1; t += 60) {
      const c = byT.get(t);
      if (c) { minutes.push([c[1], c[2], c[3], c[4], c[5]]); last = c[4]; }
      else minutes.push([last, last, last, last, 0]);
    }
    const tvlQuote = s.tvlUsd / s.quoteUsd;
    const sizes = s.trades.map((x) => x.usd / s.tvlUsd).filter((f) => f > 0 && Number.isFinite(f)).sort((a, b) => a - b);
    return {
      id: s.id, name: s.name, dex: s.dex, address: s.address, base: s.base, quote: s.quote,
      feeRef: s.feeRef, start: t0, minutes, tvlQuote, tvlUsd: s.tvlUsd, sizeFracs: sizes.length ? sizes : [0.0005],
    };
  });
}

/** The simulator's text input (see engine/sim/src/lib.rs). */
export function marketText(inputs) {
  const lines = [];
  for (const d of inputs) {
    lines.push(`pool ${d.id} ${d.feeRef}`);
    lines.push('sizes ' + d.sizeFracs.map((f) => f.toPrecision(5)).join(' '));
    for (const [o, h, l, c, v] of d.minutes) lines.push(`m ${o} ${h} ${l} ${c} ${(v / d.tvlQuote).toPrecision(5)}`);
  }
  return lines.join('\n') + '\n';
}
