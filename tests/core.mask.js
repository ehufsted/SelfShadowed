// core/mask.js: threshold, despeckle both ways, scale.

import { check, section, grayRGBA } from './runner.js';
import { buildMask } from '../src/core/mask.js';
import { withDefaults } from '../src/core/units.js';

export function run() {
  section('core.mask', 'Image -> black/white plan: small black specks and small white holes are both removed, the scale is widthMm / pixels.');

  // 60 x 60: a 20 x 20 black square holding a 2 x 2 white hole, plus a 2 x 2 black speck
  const img = grayRGBA(60, 60, (x, y) => {
    const inSq = x >= 10 && x < 30 && y >= 10 && y < 30;
    const hole = x >= 18 && x < 20 && y >= 18 && y < 20;
    const speck = x >= 45 && x < 47 && y >= 45 && y < 47;
    return (inSq && !hole) || speck ? 0 : 255;
  });
  const s = withDefaults({ widthMm: 60, maxDim: 60, despeckleMm2: 10, blurPx: 0 });
  const M = buildMask(img, s);
  const dark = M.dark.reduce((a, b) => a + b, 0);
  check('the scale is widthMm / pixels', M.dpx === 1 && M.W === 60 && M.H === 60, `dpx ${M.dpx}`);
  check('the speck is gone and the hole is filled: exactly the 20 x 20 square is black', dark === 400, `${dark} black px`);
  check('the speck\'s pixel is white', M.dark[46 * 60 + 46] === 0);
  check('the hole\'s pixel is black', M.dark[18 * 60 + 18] === 1);

  const keep = buildMask(img, withDefaults({ widthMm: 60, maxDim: 60, despeckleMm2: 0, blurPx: 0 }));
  check('with despeckle off, the speck and the hole stay', keep.dark.reduce((a, b) => a + b, 0) === 400 - 4 + 4);

  const inv = buildMask(img, withDefaults({ widthMm: 60, maxDim: 60, despeckleMm2: 0, blurPx: 0, invert: true }));
  check('invert swaps black and white', inv.dark.reduce((a, b) => a + b, 0) === 3600 - 400);

  const half = buildMask(img, withDefaults({ widthMm: 120, maxDim: 30, despeckleMm2: 0, blurPx: 0 }));
  check('maxDim sets the working raster; the plan keeps its width in mm', half.w === 30 && half.h === 30 && half.dpx === 4 && half.W === 120);
}
