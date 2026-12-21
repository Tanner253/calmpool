// The exact init_pool for another coin's Eidos pool (tools/pool-open.mjs prints it; the owner signs it).
// Curated pools: init_pool needs the program's upgrade authority, so only the owner opens one. The new
// pool starts where the $EIDOS pool is now: its live genome and that genome's certificate, the same
// timelock, the coin paired with SOL, and the loop's key as the genome authority.
import { readFileSync, existsSync } from 'node:fs';
import { relative } from 'node:path';
import { PublicKey } from '@solana/web3.js';
import { readPool } from './chain.mjs';
import { certPath, certName, sha256 } from './cert.mjs';
import { ROOT } from './paths.mjs';
import { initPoolIx, poolAddress, vaultAddress, lpAddress, programDataAddress, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '../../client/eidos.mjs';

const T22_NAMES = { 1: 'transfer fee', 3: 'close authority', 4: 'confidential transfers', 6: 'default frozen accounts', 9: 'non-transferable', 10: 'interest-bearing', 12: 'permanent delegate', 14: 'transfer hook', 16: 'confidential transfer fee', 24: 'confidential mint and burn', 25: 'scaled amounts', 26: 'pausable' };
/** The program's mint rule (mint_allowed): null when allowed, else the first refused Token-2022 feature. */
function t22Refused(d) {
  if (d.length === 82) return null;
  if (d.length < 166 || d[165] !== 1) return 'not a mint';
  for (let o = 166; o + 4 <= d.length;) {
    const t = d.readUInt16LE(o), l = d.readUInt16LE(o + 2);
    if (t === 0) break;
    if (t < 18 || t > 23 || o + 4 + l > d.length) return T22_NAMES[t] || `extension ${t}`;
    o += 4 + l;
  }
  return null;
}

export async function readMint(conn, key) {
  const a = await conn.getAccountInfo(key, 'confirmed');
  if (!a) throw new Error(`no account at ${key.toBase58()}`);
  if (a.owner.equals(TOKEN_2022_PROGRAM_ID)) {
    const bad = t22Refused(a.data);
    if (bad) throw new Error(`this Token-2022 coin has a feature the Eidos pool refuses (${bad})`);
    return { prog: TOKEN_2022_PROGRAM_ID, decimals: a.data[44] };
  }
  if (!a.owner.equals(TOKEN_PROGRAM_ID) || a.data.length !== 82) throw new Error('that address is not a token mint');
  return { prog: TOKEN_PROGRAM_ID, decimals: a.data[44] };
}

/** The program's upgrade authority (who must sign init_pool), from its programdata account. */
export async function upgradeAuthority(conn, programId) {
  const a = await conn.getAccountInfo(programDataAddress(programId), 'confirmed');
  if (!a || a.data[12] !== 1) throw new Error('the program has no upgrade authority: no new pools can be opened');
  return new PublicKey(a.data.subarray(13, 45));
}

/** Everything about the pool for `mint`, and the init_pool instruction. `dep`: the $EIDOS deployment. */
export async function plan(conn, dep, mint) {
  const mintA = new PublicKey(mint);
  const mintB = new PublicKey(dep.mintB);
  const programId = new PublicKey(dep.programId);
  if (mintA.equals(mintB)) throw new Error('that is the quote token itself');
  const A = await readMint(conn, mintA);
  const B = await readMint(conn, mintB);
  const pool = poolAddress(mintA, mintB, programId);
  const exists = Boolean(await conn.getAccountInfo(pool, 'confirmed'));
  const eidos = await readPool(conn, new PublicKey(dep.pool));
  if (!eidos) throw new Error('the $EIDOS pool is not on this network');
  if (eidos.pending) throw new Error('the $EIDOS pool has a proposal in its timelock: run this again once it is decided, so the new pool starts from the live genome');
  const file = certPath(eidos.generation);
  if (!existsSync(file) || sha256(readFileSync(file)) !== eidos.cert) throw new Error(`the certificate of the $EIDOS pool's generation ${eidos.generation} is not on this machine (${relative(ROOT, file)})`);
  const creator = await upgradeAuthority(conn, programId);
  const authority = new PublicKey(dep.authority);
  const timelock = BigInt(dep.timelockSlots);
  const ix = initPoolIx({ creator, authority, mintA, mintB, timelock, genome: eidos.genome, cert: Buffer.from(eidos.cert, 'hex'), programId, progA: A.prog, progB: B.prog });
  return {
    exists, ix, creator, authority,
    entry: {
      pool: pool.toBase58(), mint: mintA.toBase58(), mintB: mintB.toBase58(), symbolB: dep.symbolB || 'SOL',
      decimalsA: A.decimals, decimalsB: B.decimals, tokenProgramA: A.prog.toBase58(), tokenProgramB: B.prog.toBase58(),
      vaultA: vaultAddress(pool, mintA, programId).toBase58(), vaultB: vaultAddress(pool, mintB, programId).toBase58(), lpMint: lpAddress(pool, programId).toBase58(),
      timelockSlots: Number(timelock),
      seed: { gen: eidos.generation, genome: eidos.genomeHex, cert: eidos.cert, certName: certName(eidos.generation), certPath: relative(ROOT, file).replace(/\\/g, '/') },
    },
  };
}
