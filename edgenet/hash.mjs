// The on-chain executable of the Edgenet program against launch/commitment.json (Edgenet test cluster, not mainnet).
// Same rule as tools/program-hash.mjs and the console: sha256 of the ProgramData image with trailing zeros cut.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { getProgramDerivedAddress, getAddressEncoder, address } from '@solana/kit';
import { rpc, ROOT, RESULTS, LABEL, state, saveState } from './lib.mjs';

const s = state();
const program = address(process.argv[2] || s.programId);
const [pd] = await getProgramDerivedAddress({ programAddress: address('BPFLoaderUpgradeab1e11111111111111111111111'), seeds: [getAddressEncoder().encode(program)] });
const acc = (await rpc.getAccountInfo(pd, { encoding: 'base64', commitment: 'confirmed' }).send()).value;
const d = Buffer.from(acc.data[0], 'base64');
const auth = d[12] === 1 ? (await import('@solana/kit')).getAddressDecoder().decode(d.subarray(13, 45)) : null;
let img = d.subarray(45), end = img.length;
while (end > 0 && img[end - 1] === 0) end--;
const hash = createHash('sha256').update(img.subarray(0, end)).digest('hex');
const want = JSON.parse(readFileSync(join(ROOT, 'launch', 'commitment.json'), 'utf8')).program.executableHash;
const line = `${LABEL}: program ${program} executable sha256 ${hash} ${hash === want ? '==' : '!='} mainnet commitment ${want}; upgrade authority ${auth ?? 'none'}`;
console.log(line);
writeFileSync(join(RESULTS, 'program-hash.txt'), line + '\n');
s.programId = program; s.programData = pd; s.hashOk = hash === want; s.upgradeAuthority = auth; saveState(s);
