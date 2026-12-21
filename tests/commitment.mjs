// launch/commitment.json: the repo matches it today, and each kind of drift is caught.
import { readCommitment, commitmentProblems, repoFacts } from '../tools/commitment.mjs';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const c = readCommitment();
const facts = await repoFacts();
ok(commitmentProblems(c, facts).length === 0, 'the repo matches the commitment');
ok(c.programId === 'CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw', 'committed program address');
ok(c.certificate.sha256 === '7f63ea2b51ef5b7e818555d8d5bfa447f3ee95f8356a8884ac71165011f9a980', 'committed certificate sha256');
ok(c.program.executableHash === 'eff64d2773c579a4b59d214d3af513c83555ca9da267b079e5efdf279dc8391f', 'committed build');
ok(commitmentProblems(c, { ...facts, ruleHex: facts.ruleHex.replace(/.$/, '1') }).length === 1, 'a changed rule is caught');
ok(commitmentProblems(c, { ...facts, certBytes: Buffer.concat([facts.certBytes, Buffer.from('\n')]) }).length === 1, 'a changed certificate (one byte) is caught');
ok(commitmentProblems(c, { ...facts, executableHash: '00'.repeat(32) }).length === 1, 'another build is caught');
console.log(`commitment: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
