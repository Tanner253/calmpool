// The loop's own signing key (the pool's "genome authority"): made on this machine the first time it
// is needed, kept in keys/, never printed. Only its public address leaves this module.
//   mainnet: keys/authority.mainnet.json     devnet and local: keys/authority.json
import { Keypair } from '@solana/web3.js';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { KEYS } from './paths.mjs';

export const loopKeyPath = (cluster) => join(KEYS, cluster === 'mainnet' ? 'authority.mainnet.json' : 'authority.json');

/** The loop key's public address for `cluster`, creating the key if there is none yet. */
export function ensureLoopKey(cluster) {
  const p = loopKeyPath(cluster);
  if (!existsSync(p)) {
    mkdirSync(KEYS, { recursive: true });
    writeFileSync(p, JSON.stringify(Array.from(Keypair.generate().secretKey)), { flag: 'wx', mode: 0o600 });
  }
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, 'utf8')))).publicKey.toBase58();
}
