// core/shadowRender.js: shadows of known walls land where the geometry says.

import { check, section, num } from './runner.js';
import { renderShadow, compareShadow } from '../src/core/shadowRender.js';
import { makeLight } from '../src/core/shadowHeight.js';

export function run() {
  section('core.shadowRender', 'Casting finished walls: a straight wall\'s shadow is the rectangle (or trapezoid) the light geometry predicts.');
  const grid = { w: 100, h: 50, dpx: 1, W: 100, H: 50 };
  const wall = (h) => ({ xs: [30, 30], ys: [10, 30], h: [h, h] });

  const dir = makeLight({ lightType: 'dir', lightAz: 270, lightElev: 45 });
  const s1 = renderShadow([wall(10)], dir, grid);
  const n1 = s1.reduce((a, b) => a + b, 0);
  check('directional at 45 degrees: a 10 mm wall 20 mm long shades 10 x 20 mm', Math.abs(n1 - 200) <= 20, `${n1} px`);
  check('...right of the wall, not left', s1[20 * 100 + 35] === 1 && s1[20 * 100 + 25] === 0 && s1[20 * 100 + 41] === 0);

  const pt = makeLight({ lightType: 'point', lightX: 0, lightY: 20, lightZ: 100 });
  const s2 = renderShadow([wall(50)], pt, grid);
  check('point light 100 up at x = 0: a 50 mm wall at x = 30 shades out to x = 60', s2[20 * 100 + 58] === 1 && s2[20 * 100 + 61] === 0);

  const t = new Uint8Array(4); t[0] = t[1] = 1;
  const sh = new Uint8Array(4); sh[1] = sh[2] = 1;
  const c = compareShadow(sh, t);
  check('scores: IoU 1/3, half the black missed, extra shade = half the black', Math.abs(c.iou - 1 / 3) < 1e-12 && c.missed === 0.5 && c.extra === 0.5,
    `iou ${num(c.iou)}, missed ${c.missed}, extra ${c.extra}`);
}
