// an amount as a person types it, in the token's smallest unit. many phone keypads only offer a comma for the
// decimal, so 0,05 is 0.05. a comma that could be either (1,500: one and a half, or fifteen hundred) is never
// guessed at: the box says how to write it. grouped numbers that can only be thousands (1,234,567 or 1,500.5) read as such.
const BAD = 'numbers only, like 0.5';
export function readAmount(text, decimals) {
  let v = String(text ?? '').trim();
  if (!v || v === '.' || v === ',') return { raw: null, why: '' };
  if (/^[1-9]\d{0,2},\d{3}$/.test(v)) {
    const [a, b] = v.split(','), f = b.replace(/0+$/, '');
    return { raw: null, why: `write ${f ? `${a}.${f}` : a} or ${a}${b}` };
  }
  if (/^[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(v)) v = v.replace(/,/g, '');
  else if (/^\d*,\d*$/.test(v)) v = v.replace(',', '.');
  if (!/^\d*\.?\d*$/.test(v)) return { raw: null, why: BAD };
  const [i, f = ''] = v.split('.');
  const raw = BigInt(i || '0') * 10n ** BigInt(decimals) + BigInt((f + '0'.repeat(decimals)).slice(0, decimals) || '0');
  return { raw: raw > 0n ? raw : null, why: '' };
}
