// core/packing.js: every part on a sheet, inside the margins, none overlapping.

import { check, section } from './runner.js';
import { packShelves } from '../src/core/packing.js';

export function run() {
  section('core.packing', 'Shelf packing: every strip inside its sheet\'s margins, no two overlapping, and the same input always gives the same layout.');
  const s = { sheetW: 300, sheetH: 200, sheetMargin: 5, partGap: 3 };
  const items = [];
  let seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 1; i <= 40; i++) items.push({ id: i, w: 20 + rnd() * 250, h: 8 + rnd() * 40 });
  const a = packShelves(items, s), b = packShelves(items, s);
  const placed = a.sheets.flatMap((sh, k) => sh.places.map((p) => ({ ...p, k, it: items.find((q) => q.id === p.id) })));
  check('every strip is placed exactly once', placed.length === 40 && new Set(placed.map((p) => p.id)).size === 40);
  check('...inside the margins', placed.every((p) => p.x >= 5 - 1e-9 && p.y >= 5 - 1e-9 && p.x + p.it.w <= 295 + 1e-9 && p.y + p.it.h <= 195 + 1e-9));
  let overlaps = 0;
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const p = placed[i], q = placed[j];
      if (p.k !== q.k) continue;
      if (p.x < q.x + q.it.w + 3 - 1e-9 && q.x < p.x + p.it.w + 3 - 1e-9 && p.y < q.y + q.it.h + 3 - 1e-9 && q.y < p.y + p.it.h + 3 - 1e-9) overlaps++;
    }
  }
  check('...with at least the gap between any two', overlaps === 0, `${overlaps} overlaps on ${a.sheets.length} sheets`);
  check('deterministic', JSON.stringify(a) === JSON.stringify(b));
  const big = packShelves([{ id: 1, w: 50, h: 10 }, { id: 2, w: 400, h: 10 }], s);
  check('a strip too big for the stock gets its own sheet, flagged', big.sheets.length === 2 && big.sheets.some((sh) => sh.oversize && sh.W === 410));
}
