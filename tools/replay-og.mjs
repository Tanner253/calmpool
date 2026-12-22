// The fee replay's two fixed pictures, drawn as a shared coin's card is (coin-card.mjs drawCard on raster.mjs):
//   web/assets/replay-link-og.png  what a shared link shows when its coin has no card: no numbers, and water that is
//                                  no coin's. tests/replay-card.mjs checks the file against linkPicture()
//   web/assets/replay-og.png       the page's own, over $calm's trades. Only with a saved answer of /api/gt/replay for $calm
//   node tools/replay-og.mjs [answer.json]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { drawCard, cardDate, CARD } from '../web-src/coin-card.mjs';
import { Raster } from '../web-src/raster.mjs';
import { replayCoin } from '../web-src/coin-replay.mjs';
import { sayReplay } from '../web-src/coin-words.mjs';
import { layout, pace } from '../web-src/shadow-river.mjs';

const TITLE = ['what would calm', 'have charged?'];
const picture = (state) => { const c = new Raster(CARD.width, CARD.height); drawCard(c, state); return c; };
/** The picture for a link whose coin has no card, as its canvas. */
export function linkPicture() {
  const W = CARD.width, col = Float32Array.from({ length: W + 1 }, (_, x) => 3200 * Math.exp(0.75 * Math.sin(x / 96) + 0.5 * Math.sin(x / 41 + 2) + 0.28 * Math.sin(x / 187 + 4)));
  return picture({ title: TITLE, L: { width: W, col } });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const to = (name, c) => writeFileSync(fileURLToPath(new URL(`../web/assets/${name}`, import.meta.url)), c.png());
  to('replay-link-og.png', linkPicture());
  if (process.argv[2]) {
    const body = JSON.parse(readFileSync(process.argv[2], 'utf8')), r = replayCoin(body), say = sayReplay(r, body);
    if (say.label !== '$calm') throw new Error(`that is ${say.label}'s answer, not $calm's`);
    to('replay-og.png', picture({ say, L: layout(r.done, r.rule, pace(r.done)), date: cardDate(r.sum.to), title: TITLE }));
  }
}
