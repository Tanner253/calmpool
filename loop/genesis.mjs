// Rebuild generation 0's record for the network the loop runs on, when the one in site/data is not
// this pool's (for instance one left from devnet). The old record and its certificate copy are kept
// in data/archive. Reads the chain only; sends nothing. Safe while the loop runs: the loop reads
// Gen0000.json and never rewrites it once it exists.
//
//   node loop/genesis.mjs            check, and rebuild if the record is not this pool's
//   node loop/genesis.mjs --check    check only (exit 1 when it needs a rebuild)
import { existsSync, mkdirSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { connection, cluster, deployment, readPool } from './lib/chain.mjs';
import { readGeneration, writeGeneration, rebuildLineage } from './lib/publish.mjs';
import { certName } from './lib/cert.mjs';
import { genesisRecord } from './lib/genesis.mjs';
import { DATA, siteData } from './lib/paths.mjs';

const C = cluster();
const dep = deployment();
if (!dep) throw new Error(`no deployment record for ${C}`);
const st = await readPool(connection(), dep.poolKey);
if (!st) throw new Error(`pool ${dep.pool} not found on ${C}`);
const first = st.history.find((h) => h.generation === 0);
const want = first ? (typeof first.cert === 'string' ? first.cert : Buffer.from(first.cert).toString('hex')) : dep.gen0Cert;
const have = readGeneration(0);
const right = have && have.cert?.onChain === want && have.cert?.hash === want && have.chain?.pool === dep.pool && have.chain?.cluster === C;
console.log(`${C} pool ${dep.pool}: generation 0 certificate on chain ${want.slice(0, 8)}…; record ${have ? `${have.chain?.cluster} pool ${have.chain?.pool?.slice(0, 8)}…, cert ${have.cert?.hash?.slice(0, 8)}…` : 'missing'}: ${right ? 'right' : 'needs a rebuild'}`);
if (right) process.exit(0);
if (process.argv.includes('--check')) process.exit(1);

if (have) {
  const name = certName(0), tag = `${have.chain?.cluster || 'unknown'}-${(have.chain?.pool || 'pool').slice(0, 8)}`;
  const arch = join(DATA, 'archive', 'gens');
  mkdirSync(arch, { recursive: true });
  copyFileSync(join(siteData(), 'gens', `${name}.json`), join(arch, `${name}.${tag}.json`));
  const certCopy = join(siteData(), 'certs', `${name}.lean`);
  if (existsSync(certCopy)) copyFileSync(certCopy, join(arch, `${name}.${tag}.lean`));
  console.log(`kept the old record in data/archive/gens/${name}.${tag}.json`);
}
const rec0 = genesisRecord({ cluster: C, dep, st, market: join(DATA, 'cache', 'market.txt') });
writeGeneration(rec0);
rebuildLineage();
console.log(`wrote generation 0: rule ${rec0.genome.slice(0, 16)}…, cert ${rec0.cert.hash.slice(0, 8)}… (checked in ${rec0.cert.seconds}s), opened slot ${rec0.chain.activeSlot}`);
