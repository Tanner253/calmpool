// calm's pictures, drawn from code so they stay flat and exact:
//   web/assets/mark.svg           the site's mark (favicon): a cream disc with a dark, low line, as in the header
//   launch/logo-1000.png          1000×1000 coin logo for pump.fun / Proxima / the X avatar: the dark-disc mark
//   launch/logo-cream-1000.png    the same size in the site header's colours (cream disc on the site's dark)
//   launch/logo-panic-1000.png    the dark-disc mark in a panic (jagged red line), for posts
//   launch/banner-1500x500.png    X header: the link card's storm/sunny split, headline in Inter, inside the safe area
// web/assets/og.png (the 1200×630 link card) is not drawn here: the site's storm/sunny card is made apart
// and committed as is, so a rerun leaves it alone. The banner follows that card.
// Text is set in Inter (tools/art-fonts: static Medium and ExtraBold cut from the site's variable Inter,
// SIL Open Font License, tools/art-fonts/OFL.txt), all lowercase.
//   node tools/calm-art.mjs                 (CALM_ART_OUT=<folder> writes there instead, for a trial render)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initWasm, Resvg } from '@resvg/resvg-wasm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.env.CALM_ART_OUT || ROOT; // another folder for a trial render: node_modules still come from the repo
const PAPER = '#F3F0E8', INK = '#171717', DEEP = '#050D14', PANIC = '#E5484D', PANIC_HI = '#FF6F7A', CALM_HI = '#A9CBE6';
const fonts = ['Inter-Medium.ttf', 'Inter-ExtraBold.ttf'].map((f) => readFileSync(join(ROOT, 'tools', 'art-fonts', f)));
await initWasm(readFileSync(join(ROOT, 'node_modules', '@resvg', 'resvg-wasm', 'index_bg.wasm')));
const png = (svg, w) => new Resvg(svg, { fitTo: { mode: 'width', value: w }, font: { fontBuffers: fonts, loadSystemFonts: false, defaultFontFamily: 'Inter' } }).render().asPng();

// the mark on a 100-unit grid: circle r=48, a line at y=62 (below centre, a horizon), 80 wide
const flat = 'M10 62 L90 62';
const jag = 'M10 62 L21 54 L32 70 L43 52 L54 72 L65 50 L76 68 L90 62';
const mark = ({ line = flat, disc, color, stroke }) =>
  `<circle cx="50" cy="50" r="48" fill="${disc}"/><path d="${line}" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`;
const SITE_MARK = { disc: PAPER, color: DEEP, stroke: 6 }; // the header's: web/assets/calm.css .brand circle / .brand path
const COIN_MARK = { disc: INK, color: PAPER, stroke: 2.6 }; // the coin logo and X avatar as made for launch

mkdirSync(join(OUT, 'web', 'assets'), { recursive: true });
writeFileSync(join(OUT, 'web', 'assets', 'mark.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${mark(SITE_MARK)}</svg>\n`);

// coin logo: a square, the mark large in the middle (a circular crop keeps all of it)
const logo = (opts, bg = PAPER) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" width="1000" height="1000">
<rect width="1000" height="1000" fill="${bg}"/>
<g transform="translate(80 80) scale(8.4)">${mark(opts)}</g>
</svg>`;
mkdirSync(join(OUT, 'launch'), { recursive: true });
writeFileSync(join(OUT, 'launch', 'logo-1000.png'), png(logo(COIN_MARK), 1000));
writeFileSync(join(OUT, 'launch', 'logo-panic-1000.png'), png(logo({ ...COIN_MARK, line: jag, color: PANIC }), 1000));
writeFileSync(join(OUT, 'launch', 'logo-1000.svg'), logo(COIN_MARK));
writeFileSync(join(OUT, 'launch', 'logo-cream-1000.png'), png(logo(SITE_MARK, DEEP), 1000));

// X header, 1500×500: the link card's split. Left, a storm at night (rain, a red horizon); right, a clear
// morning (blue sky, the sun low on a white horizon). X lays the avatar over the lower left and phones crop
// the top and bottom, so the headline and chips sit in the middle band, from x 600.
const H = 330; // the horizon
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const rain = Array.from({ length: 70 }, () => {
  const x = rnd() * 760, y = rnd() * (H - 30), l = 18 + rnd() * 26;
  return `<path d="M${x.toFixed(1)} ${y.toFixed(1)} l${(-l * 0.22).toFixed(1)} ${l.toFixed(1)}" stroke="#ffffff" stroke-opacity="${(0.10 + rnd() * 0.16).toFixed(2)}" stroke-width="1.4"/>`;
}).join('');
// everything sits where every X client shows it: the middle band (phones crop the top and bottom) and right of
// the avatar, which covers about x 0 to 420 at the bottom
const CY = 352; // chip row top
const X0 = 600; // text column
const chip = (x, w, text, fill) => `<rect x="${x}" y="${CY}" width="${w}" height="48" rx="24" fill="#0b0d16" fill-opacity="0.72"/><text x="${x + w / 2}" y="${CY + 34}" text-anchor="middle" font-family="Inter" font-weight="800" font-size="25" fill="${fill}" letter-spacing="-0.5">${text}</text>`;
const banner = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1500 500" width="1500" height="500">
<defs>
<linearGradient id="storm" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1c0709"/><stop offset="0.66" stop-color="#3a1016"/><stop offset="1" stop-color="#22080c"/></linearGradient>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2765c4"/><stop offset="0.52" stop-color="#4f93da"/><stop offset="0.655" stop-color="#cfe5f7"/><stop offset="0.675" stop-color="#d9ecfa"/><stop offset="1" stop-color="#4d8fd2"/></linearGradient>
<radialGradient id="sun" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#fffbef"/><stop offset="0.22" stop-color="#fff6dc"/><stop offset="0.5" stop-color="#fff3cf" stop-opacity="0.35"/><stop offset="1" stop-color="#fff3cf" stop-opacity="0"/></radialGradient>
<filter id="lift" x="-5%" y="-20%" width="110%" height="140%"><feDropShadow dx="0" dy="3" stdDeviation="6" flood-color="#000" flood-opacity="0.35"/></filter>
</defs>
<rect width="1500" height="500" fill="url(#sky)"/>
<circle cx="1380" cy="${H - 24}" r="130" fill="url(#sun)"/>
<rect width="750" height="500" fill="url(#storm)"/>
${rain}
<path d="M0 ${H} H750" stroke="${PANIC}" stroke-width="3"/>
<path d="M750 ${H} H1500" stroke="#ffffff" stroke-width="3"/>
<g filter="url(#lift)">
<text x="${X0}" y="196" font-family="Inter" font-weight="800" font-size="70" fill="#f6f4ef" letter-spacing="-2.1">calm is cheap.</text>
<text x="${X0}" y="270" font-family="Inter" font-weight="800" font-size="70" fill="${PANIC_HI}" letter-spacing="-2.1">panic is expensive.</text>
</g>
${chip(X0, 176, '0.11% calm', CALM_HI)}${chip(X0 + 190, 242, 'up to 10% panic', PANIC_HI)}
</svg>`;
writeFileSync(join(OUT, 'launch', 'banner-1500x500.png'), png(banner, 1500));
console.log('drew mark.svg, logo-1000.png, logo-cream-1000.png, logo-panic-1000.png, banner-1500x500.png');
