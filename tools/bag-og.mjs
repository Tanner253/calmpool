// web/assets/bag-og.png: the bag check's own picture, and what a shared link shows when its coin has no card: no coin and no
// numbers. tests/bag.mjs checks the file against linkPicture().   node tools/bag-og.mjs
import { writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Raster } from '../web-src/raster.mjs';
import { drawBagCard, SIZE } from '../web-src/bag-card.mjs';

export function linkPicture() { const c = new Raster(SIZE.width, SIZE.height); drawBagCard(c); return c; }

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) writeFileSync(fileURLToPath(new URL('../web/assets/bag-og.png', import.meta.url)), linkPicture().png());
