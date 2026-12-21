// Extract the Lean theorems (statements and doc comments) and their axiom reports for the website.
//   node loop/theorems.mjs   → site/data/theorems.json
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, siteData } from './lib/paths.mjs';

const PROOFS = join(ROOT, 'proofs');
const LAKE = process.platform === 'win32' ? join(process.env.USERPROFILE, '.elan', 'bin', 'lake.exe') : 'lake';
const FILES = ['Basic', 'Fee', 'Pool', 'Gov', 'Cert', 'FeeU64'];
// files whose helper lemmas aren't listed: only these theorems from them
const ONLY = { FeeU64: ['feeOfU64_eq', 'acceptU64_eq'] };
const HEADLINE = {
  swap_safe: 'Swaps',
  add_safe: 'Deposits',
  remove_safe: 'Withdrawals',
  fee_bounds: 'Fee bounds',
  fee_mono_vol: 'Monotone in volatility',
  with_move_pays_more: 'Direction',
  genome_change_authorized: 'Upgrades',
  propose_eta: 'Timelock',
  authority_timelock_fixed: 'Fixed governance',
  reachable_inv: 'Every reachable state',
  genomeSafe_of_decode: 'Per-genome certificate',
  volMonotone_of_check: 'Per-genome monotonicity',
  feeOfU64_eq: 'The fee rule in UInt64',
};

const theorems = [];
for (const f of FILES) {
  const text = readFileSync(join(PROOFS, 'Calm', `${f}.lean`), 'utf8');
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^theorem\s+(\S+)/);
    if (!m || (ONLY[f] && !ONLY[f].includes(m[1]))) continue;
    let stmt = [];
    for (let j = i; j < lines.length; j++) {
      const l = lines[j];
      const k = l.indexOf(':=');
      stmt.push(k >= 0 ? l.slice(0, k) : l);
      if (k >= 0) break;
    }
    let doc = '';
    let j = i - 1;
    if (j >= 0 && /-\/\s*$/.test(lines[j])) {
      const buf = [];
      while (j >= 0) {
        buf.unshift(lines[j]);
        if (lines[j].includes('/--')) break;
        j--;
      }
      doc = buf.join(' ').replace('/--', '').replace('-/', '').replace(/\s+/g, ' ').trim();
    }
    theorems.push({
      name: m[1], file: `proofs/Calm/${f}.lean`, line: i + 1, doc,
      statement: stmt.join('\n').replace(/\s+$/, ''), headline: HEADLINE[m[1]] || null,
    });
  }
}

const r = spawnSync(LAKE, ['env', 'lean', 'Eidos/Axioms.lean'], { cwd: PROOFS, encoding: 'utf8', maxBuffer: 16 << 20 });
const axioms = `${r.stdout || ''}${r.stderr || ''}`.trim();
const ver = spawnSync(LAKE, ['env', 'lean', '--version'], { cwd: PROOFS, encoding: 'utf8' }).stdout.trim();
const sorry = FILES.some((f) => /\bsorry\b/.test(readFileSync(join(PROOFS, 'Calm', `${f}.lean`), 'utf8')));

mkdirSync(siteData(), { recursive: true });
writeFileSync(join(siteData(), 'theorems.json'), JSON.stringify({ lean: ver, sorry, axioms, theorems }, null, 1));
console.log(`${theorems.length} theorems, ${theorems.filter((t) => t.headline).length} headline; sorry: ${sorry}; ${ver}`);
console.log(axioms);
