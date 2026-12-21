// launch/commitment.json: the launch facts frozen before mainnet (the rule, its certificate's sha256, the
// program build). The site build and the launch console check the repo against it and refuse a mismatch.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const COMMITMENT = join(ROOT, 'launch', 'commitment.json');
export const readCommitment = (file = COMMITMENT) => JSON.parse(readFileSync(file, 'utf8'));

/** What differs from the commitment, as sentences; empty when everything matches.
 *  ruleHex: mainnet's version 1 (client/v1.mjs); certBytes: the certificate file's bytes;
 *  executableHash: the build the site publishes (web/data/program.json). */
export function commitmentProblems(c, { ruleHex, certBytes, executableHash }) {
  const out = [];
  if (ruleHex !== undefined && ruleHex !== c.rule.hex) out.push(`mainnet's version 1 rule is not the committed rule ${c.rule.hex.slice(0, 16)}…`);
  if (certBytes !== undefined) {
    const sha = createHash('sha256').update(certBytes).digest('hex');
    if (sha !== c.certificate.sha256) out.push(`${c.certificate.path} hashes to ${sha.slice(0, 12)}…, not the committed ${c.certificate.sha256.slice(0, 12)}…`);
  }
  if (executableHash !== undefined && executableHash !== c.program.executableHash) out.push(`the published build ${String(executableHash).slice(0, 12)}… is not the committed ${c.program.executableHash.slice(0, 12)}…`);
  return out;
}

/** The repo's current launch facts, read the same way the build and the console read them. */
export async function repoFacts() {
  const { SEEDS } = await import('../client/v1.mjs');
  return {
    ruleHex: SEEDS.mainnet.hex,
    certBytes: readFileSync(join(ROOT, 'proofs', ...SEEDS.mainnet.cert.split('/'))),
    executableHash: JSON.parse(readFileSync(join(ROOT, 'web', 'data', 'program.json'), 'utf8')).executableHash,
  };
}
