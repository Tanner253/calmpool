// mainnet reads for the demo replay: the RPC address comes from keys/rpc.mainnet.txt and is never printed
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const URL_ = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'keys', 'rpc.mainnet.txt'), 'utf8').trim();
export async function call(method, params, tries = 12) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(URL_, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
      if (r.status === 429 || r.status >= 500) throw new Error(`http ${r.status}`);
      const j = await r.json();
      if (j.error) throw new Error(`${method}: ${j.error.message}`);
      return j.result;
    } catch (e) {
      if (i >= tries) throw new Error(String(e.message).replace(/https?:\/\/\S+/g, '<url>'));
      await new Promise((res) => setTimeout(res, Math.min(30_000, 500 * 2 ** i) * (0.75 + Math.random() / 2)));
    }
  }
}
