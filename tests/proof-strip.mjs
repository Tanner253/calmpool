// The home page's proof strip: its sentence from the board, the 48-hour cut, where the build puts it,
// and the page-side hide that keeps its room.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { proofLine, proofHtml, withProof, hideIfStale, STALE_S } from '../site-src/proof-strip.mjs';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };

const NOW = 1_797_700_000, b = { at: NOW - 3600, total: 20, bredWins: 18, wins: 3, rows: [] };
ok(proofLine(b) === 'A rule bred for each pool beat its own fee on 18 of 20 busy Solana pools, on held-out trades', 'the sentence, from bredWins and total');
ok(proofLine({ total: 20 }) === null && proofLine({ total: 3, bredWins: 4 }) === null && proofLine(null) === null, 'no sentence without sound counts');
const h = proofHtml(b, NOW);
ok(h.startsWith('<!--PROOF-->') && h.endsWith('<!--/PROOF-->') && h.includes('href="/lab/board"') && h.includes('18 of 20 busy Solana pools') && h.includes('Fee Lab board&nbsp;&rarr;'), 'the block: the line, linked to the board');
ok(h.includes(`data-at="${b.at}"`) && h.includes('aria-label="Fee Lab result"') && h.includes('<span class="ps-sep" aria-hidden="true">&middot;</span>&nbsp;<span class="ps-go">') && h.includes('src="/assets/proof-strip.js"'), 'the block carries its time, a label and its script; the separator is not read out');
ok(proofHtml({ ...b, at: NOW - STALE_S - 1 }, NOW) === '<!--PROOF--><!--/PROOF-->' && proofHtml(null, NOW) === '<!--PROOF--><!--/PROOF-->', 'a board over 48 hours old, or none: left out');
const page = '<main>\n  <section class="hero"></section>\n\n  <section class="news" id="news" hidden></section>\n</main>';
const once = withProof(page, h), twice = withProof(once, proofHtml({ ...b, bredWins: 17 }, NOW));
ok(once.indexOf('proof-strip') < once.indexOf('class="news"') && once.indexOf('proof-strip') > once.indexOf('class="hero"'), 'the build puts it under the hero, before "What\'s new"');
ok((twice.match(/<!--PROOF-->/g) || []).length === 1 && twice.includes('17 of 20') && !twice.includes('18 of 20'), 'a rebuild replaces it, never adds a second');
const idx = readFileSync(join(ROOT, 'site', 'index.html'), 'utf8');
ok((idx.match(/<!--PROOF-->/g) || []).length === 1, 'the home page holds one strip block');
// the page side: a stand-in element
const el = (at) => { const links = [{ attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } }]; return { dataset: { at: String(at) }, style: {}, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, querySelectorAll: () => links, links }; };
const fresh = el(NOW - 3600), old = el(NOW - STALE_S - 60);
ok(hideIfStale(fresh, NOW * 1000) === false && fresh.style.visibility === undefined, 'a current line stays');
ok(hideIfStale(old, NOW * 1000) === true && old.style.visibility === 'hidden' && old.attrs['aria-hidden'] === 'true' && old.links[0].attrs.tabindex === '-1', 'past 48 hours: hidden from sight, readers and the tab order, its room kept (visibility, not display)');
ok(hideIfStale(null) === false, 'no strip: nothing to do');

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
