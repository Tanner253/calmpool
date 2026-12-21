// pump.fun's fee tiers for calm's "here vs pump" comparison, read from mainnet (read only: two
// account reads, nothing signed or sent) and written to web-src/pump-fees.json with the date read.
// The page's comparison uses the same tier rule as client/pumpmath.mjs curveFeeBps (the bonding
// curve) and client/pumpswapmath.mjs ammFeeBps (PumpSwap, a canonical SOL pool).
//   node tools/calm-pump-fees.mjs
import { writeFileSync } from 'node:fs';
import { connection } from '../loop/lib/chain.mjs';
import { PDA } from '../client/pumpcurve.mjs';
import { AMM_PDA } from '../client/pumpswap.mjs';
import { decodeFeeConfig, decodeGlobal } from '../client/pumpmath.mjs';
import { decodeAmmGlobal } from '../client/pumpswapmath.mjs';

const conn = connection('mainnet');
const [cf, cg, af, ag] = await conn.getMultipleAccountsInfo([PDA.feeConfig(), PDA.global(), AMM_PDA.feeConfig(), AMM_PDA.global()], 'confirmed');
const curveFc = decodeFeeConfig(cf.data), curveG = decodeGlobal(cg.data);
const ammFc = decodeFeeConfig(af.data), ammG = decodeAmmGlobal(ag.data);
const tiers = (fc, withLp) => fc.tiers.map((t) => ({ mcapLamports: String(t.threshold), bps: Number((withLp ? t.fees.lp : 0n) + t.fees.protocol + t.fees.creator), lp: Number(withLp ? t.fees.lp : 0n), protocol: Number(t.fees.protocol), creator: Number(t.fees.creator) }));
const out = {
  asOf: new Date().toISOString().slice(0, 10),
  source: 'pump.fun fee config accounts on mainnet (pump-fees program), read by tools/calm-pump-fees.mjs; tier rule as in client/pumpmath.mjs and client/pumpswapmath.mjs',
  curve: { tiers: tiers(curveFc, false), fallbackBps: Number(curveG.feeBasisPoints + curveG.creatorFeeBasisPoints) },
  pumpswap: { tiers: tiers(ammFc, true), fallbackBps: Number(ammG.lpFeeBps + ammG.protocolFeeBps + ammG.coinCreatorFeeBps) },
};
writeFileSync(new URL('../web-src/pump-fees.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log(`curve tiers ${out.curve.tiers.length} (first ${out.curve.tiers[0]?.bps} bps), pumpswap tiers ${out.pumpswap.tiers.length} (first ${out.pumpswap.tiers[0]?.bps} bps), as of ${out.asOf}`);
