// The "mainnet · before launch" strip, against mocked relay answers: not deployed, deployed (matching,
// differing, final), and a relay that fails. A failure must never read as "not deployed" or as a tick.
import { createHash } from 'node:crypto';
import { base58 as bs58 } from '../client/state.mjs';
import { relay, readMainnet, stripModel, launchRule } from '../web-src/mainnet-strip.mjs';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };

const PROGRAM = 'CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw';
const PD = new Uint8Array(32).fill(7), KEY = new Uint8Array(32).fill(9);
const ELF = Uint8Array.from({ length: 300 }, (_, i) => (i * 31 + 5) & 0xff || 1);
const HASH = createHash('sha256').update(ELF).digest('hex');
// the shape web/data/launch-rule.json has
const RULE = launchRule({ cluster: 'mainnet', programId: PROGRAM, programData: bs58(PD), rule: { hex: '45' }, certificate: { path: '/source/lean/Certs/Mainnet/Gen0000.lean', sha256: '7f63ea2b51ef5b7e818555d8d5bfa447f3ee95f8356a8884ac71165011f9a980' }, program: { executableHash: HASH } });
const sha256 = async (b) => createHash('sha256').update(b).digest();
const b64 = (u) => Buffer.from(u).toString('base64');
const programAcct = () => { const d = new Uint8Array(36); d[0] = 2; d.set(PD, 4); return d; };
const dataAcct = (slot, key, elf = ELF) => {
  const d = new Uint8Array(45 + elf.length + 64);
  d[0] = 3; new DataView(d.buffer).setBigUint64(4, BigInt(slot), true);
  if (key) { d[12] = 1; d.set(key, 13); }
  d.set(elf, 45);
  return d;
};
// a fetch that answers like the relay's GET queries: ?q=program | programdata | samples
const NOW = 1_798_000_000_000, TIP = 412_400_000;
const mockFetch = (accounts, { status = 200, error = null, samples = true } = {}) => async (url) => {
  const q = new URL(url, 'https://x').searchParams.get('q');
  const res = (result) => ({ ok: status === 200, status, json: async () => (error ? { jsonrpc: '2.0', id: 1, error: { message: error } } : { jsonrpc: '2.0', id: 1, result }) });
  const acct = (a) => { const d = accounts[a]; return res({ context: { slot: TIP }, value: d ? { data: [b64(d), 'base64'], owner: 'BPFLoaderUpgradeab1e11111111111111111111111', executable: d[0] === 2 } : null }); };
  if (q === 'program') return acct(PROGRAM);
  if (q === 'programdata') return acct(bs58(PD));
  if (q === 'samples') return samples ? res([{ slot: TIP, numSlots: 150, samplePeriodSecs: 60 }, { slot: TIP - 150, numSlots: 150, samplePeriodSecs: 60 }]) : { ok: false, status: 502, json: async () => ({}) };
  return { ok: false, status: 400, json: async () => ({ error: { message: 'bad q' } }) };
};
const run = async (f) => { try { return await readMainnet(relay(f, '/api/rpc-mainnet', RULE), { program: PROGRAM, executableHash: RULE.executableHash, sha256, now: () => NOW }); } catch { return { state: 'error' }; } };

// 1. not deployed: the relay answered and the account is empty
const none = await run(mockFetch({}));
ok(none.state === 'none', 'an empty account reads as not deployed');
const mNone = stripModel(none, RULE, PROGRAM);
ok(mNone[0].pro === `the mainnet program goes live before the coin, at CaLMqgZ…gMfw. this line turns green when it does.` && mNone[0].cls === 'off', 'not deployed: the promised sentence, not green');
ok(mNone.some((l) => l.cls === 'rule' && l.copy === RULE.sha256 && l.href === '/source/lean/Certs/Mainnet/Gen0000.lean' && l.pro.startsWith('launch rule, version 1: certificate sha256 7f63ea2b…a980 · the pool opens on exactly this rule. once it opens, compare this with the hash the pool stores.')), 'the launch rule line: hash, full copy, certificate link');

// 2. deployed, matching, with an upgrade key
const accts = { [PROGRAM]: programAcct(), [bs58(PD)]: dataAcct(412_345_678, KEY) };
const live = await run(mockFetch(accts));
ok(live.state === 'live' && live.hashOk && live.slot === 412_345_678 && live.key === bs58(KEY) && live.time === Math.round(1_798_000_000 - (TIP - 412_345_678) * 0.4), 'deployed: slot, hash and key from the program data, dated by the slot rate');
const mLive = stripModel(live, RULE, PROGRAM);
ok(mLive[0].cls === 'ok' && /^✓ program on mainnet · deployed \d+ [a-z]+ \d{4} · byte for byte the published build$/.test(mLive[0].pro), 'deployed and matching: a green line with the deploy date');
ok(mLive[1].cls === 'warn' && mLive[1].pro === `! upgrade key: ${bs58(KEY)} · the team's launch wallet until the policy is posted`, 'the upgrade key: amber, named in full');
ok(mLive.every((l) => l.simple && l.simple.length < 70), 'simple mode: one short line per item');
// no block time: the slot stands in for the date
const noTime = await run(mockFetch(accts, { samples: false }));
ok(stripModel(noTime, RULE, PROGRAM)[0].pro.includes('deployed at slot 412,345,678'), 'no block time: the slot stands in');

// 3. deployed, but the bytes differ, and the program is final
const other = await run(mockFetch({ [PROGRAM]: programAcct(), [bs58(PD)]: dataAcct(5, null, ELF.map((x) => x ^ 1)) }));
const mOther = stripModel(other, RULE, PROGRAM);
ok(other.state === 'live' && !other.hashOk && mOther[0].cls === 'bad' && mOther[0].pro.includes('differ from the published build'), 'different bytes: a red line, never a tick');
ok(mOther[1].cls === 'ok' && mOther[1].pro.includes('final'), 'no upgrade key: final');

// 4. the relay fails: retry, claim nothing
for (const [f, why] of [[mockFetch(accts, { status: 502 }), 'a 502'], [mockFetch(accts, { error: 'method not allowed' }), 'an rpc error'], [async () => { throw new Error('offline'); }, 'no network']]) {
  const r = await run(f);
  const m = stripModel(r, RULE, PROGRAM);
  ok(r.state === 'error' && m[0].pro === "can't read mainnet right now · retrying" && !m.some((l) => l.cls === 'ok' || l.cls === 'bad' || /not deployed|goes live/.test(l.pro)), `${why}: "can't read" only, no tick and no "not deployed"`);
}
// deployed but no published hash to compare with: can't claim either way
let threw = false;
try { await readMainnet(relay(mockFetch(accts), '/api/rpc-mainnet', RULE), { program: PROGRAM, executableHash: undefined, sha256 }); } catch { threw = true; }
ok(threw, 'no published build hash: an error, not a verdict');
// a program whose ProgramData isn't the published one: the relay won't serve it, so no verdict
const stray = await run(mockFetch({ [PROGRAM]: (() => { const d = programAcct(); d.set(KEY, 4); return d; })() }));
ok(stray.state === 'error', 'an unexpected ProgramData address: an error, not a verdict');
ok(launchRule({}) === null && launchRule({ certificate: {} }) === null, 'no published facts: no rule line');
// before the first read: waiting, and the rule line still shows
ok(stripModel(null, RULE, PROGRAM)[0].cls === 'wait', 'before the first answer: reading');

// copy rules the site's tests hold every page to: lowercase, and "lean" only as "lean 4"
const all = [mNone, mLive, mOther, stripModel({ state: 'error' }, RULE, PROGRAM)].flat().flatMap((l) => [l.pro, l.simple]);
const words = (t) => t.replace(/[1-9A-HJ-NP-Za-km-z]{4,}…[1-9A-HJ-NP-Za-km-z]{4,}|[1-9A-HJ-NP-Za-km-z]{32,44}/g, '');
ok(all.every((t) => words(t) === words(t).toLowerCase()), 'all copy lowercase (addresses keep their case)');
ok(all.every((t) => !/\blean\b(?! 4)/.test(t)), 'no bare "lean"');

console.log(`calm mainnet strip: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
