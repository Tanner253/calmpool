// The pre-launch mainnet read (web/api/rpc-mainnet.js): GET only, and only the calm program, its
// ProgramData account and slot timing; edge-cached; a failed read is kept 15 s, never as "empty".
// Offline: the upstream is stubbed.
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PD = 'AswPaqM9pvK5EdyM92rMZXnTAT3mE78vVcREpJykCekR';
const seen = [];
let mode = 'ok';
globalThis.fetch = async (url, init) => {
  const b = JSON.parse(init.body); seen.push(b);
  if (b.method === 'getGenesisHash') return { ok: true, json: async () => (mode === 'nogenesis' ? { jsonrpc: '2.0', id: 1, error: { code: -1, message: 'busy' } } : { jsonrpc: '2.0', id: 1, result: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d' }) };
  if (mode === 'down') return { ok: false, status: 503, json: async () => ({}) };
  const result = b.method === 'getRecentPerformanceSamples' ? [{ numSlots: 276, samplePeriodSecs: 60 }] : { context: { slot: 1 }, value: null };
  return { ok: true, json: async () => ({ jsonrpc: '2.0', id: b.id, result }) };
};
process.env.CALM_MAINNET_RPC_URL = 'https://upstream.invalid/key';
const { default: h } = await import(pathToFileURL(join(ROOT, 'web', 'api', 'rpc-mainnet.js')).href);
let ipn = 0;
const run = (req) => new Promise((ok) => { const res = { hd: {}, code: 200, setHeader(k, v) { this.hd[k] = v; }, status(c) { this.code = c; return this; }, json(b) { ok({ code: this.code, cc: this.hd['cache-control'], b }); } }; h({ headers: { 'x-forwarded-for': `10.0.0.${++ipn}` }, ...req }, res); });
let fails = 0;
const check = (c, what) => { console.log(`${c ? 'ok  ' : 'FAIL'}  ${what}`); if (!c) fails++; };

// a genesis answer that is not a hash is not remembered: the next read asks again
mode = 'nogenesis';
check((await run({ method: 'GET', query: { q: 'samples' } })).code === 502, 'no genesis hash: 502, never a result');
mode = 'ok';
await new Promise((r) => setTimeout(r, 0));
const n0 = seen.filter((b) => b.method === 'getGenesisHash').length;
// the failed samples read is kept 15 s: a repeat is still 502 and does not ask the upstream
const again = await run({ method: 'GET', query: { q: 'samples' } });
check(again.code === 502 && seen.filter((b) => b.method === 'getGenesisHash').length === n0, 'a failed read is kept for a while, not retried at once');
const g = await run({ method: 'GET', query: { q: 'programdata' } });
check(g.code === 200 && g.b.result.value === null && /s-maxage=60/.test(g.cc), 'GET programdata: served, edge-cached 60 s');
check(seen.filter((b) => b.method === 'getGenesisHash').length === n0 + 1, 'the genesis check is asked again after a non-hash answer');
check(seen.some((b) => b.method === 'getAccountInfo' && b.params[0] === PD), 'it asks for the ProgramData address');
check((await run({ method: 'GET', query: { q: 'pool' } })).code === 400, 'GET: only program, programdata, samples');
check((await run({ method: 'GET', query: { q: 'constructor' } })).code === 400, 'GET: inherited names refused');
check((await run({ method: 'POST', headers: { origin: 'https://calmpool.fun' }, body: { jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [PD] } })).code === 405, 'POST: 405');
const n = seen.length;
const [a, b] = await Promise.all([run({ method: 'GET', query: { q: 'program' } }), run({ method: 'GET', query: { q: 'program' } })]);
check(a.code === 200 && b.code === 200 && seen.length === n + 1, 'two reads at once ask the upstream once');
await run({ method: 'GET', query: { q: 'programdata' } });
check(seen.length === n + 1, 'a repeat within 60 s comes from the cache');
check(!JSON.stringify(g.b).includes('upstream.invalid'), 'the upstream URL never appears in a response');
if (fails) { console.log(`${fails} failed`); process.exit(1); }
console.log('rpc-mainnet: all checks passed');
