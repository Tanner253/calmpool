// One way to write a fee, everywhere a fee or a fee version is shown. Below 1% it keeps three
// significant figures, so the shipped versions stay apart (0.0653%, 0.0904%, 0.12%) where two
// decimals made v4 read 0.07% and v1 and v3 look alike. No DOM: the pages and the tests share it.

/** ppm (1% = 10,000) as a percent. `d`: decimals at 1% and above (default: one, none from 10%). */
export function feePct(ppm, d) {
  const v = ppm / 1e4;
  if (!Number.isFinite(v)) return '·';
  const s = Math.abs(v) < 1 ? v.toPrecision(3) : v.toFixed(d ?? (v >= 10 ? 0 : 1));
  return `${Number(s)}%`;
}
