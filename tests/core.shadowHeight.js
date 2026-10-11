// core/shadowHeight.js: the similar-triangles law, on fixtures whose answers
// are known by hand. An unblurred mask puts a straight edge exactly on a pixel
// boundary, so shadow lengths along an axis are exact to the bisection.

import { check, section, num, maskOf } from './runner.js';
import {
  makeLight, shadowLength, boundaryHeights, heightFor, shadowFor, smoothHeights, sampleField,
} from '../src/core/shadowHeight.js';
import { traceBoundaries } from '../src/core/boundaries.js';

export function run() {
  section('core.shadowHeight', 'Wall height from the shadow it must cast: h = Lz(1 - rB/rS) for a point light, t tan(e) for a directional one.');

  // a vertical black band x in [30, 60) mm, the full height of a 100 x 40 raster
  const band = maskOf(100, 40, 1, (x) => x >= 30 && x < 60);
  check('the field is 0.5 exactly on the band\'s edge', Math.abs(sampleField(band, 30, 20) - 0.5) < 1e-12 && Math.abs(sampleField(band, 60, 20) - 0.5) < 1e-12);
  check('outside the raster reads as white', sampleField(band, -5, 20) === 1 && sampleField(band, 105, 20) === 1);

  const t = shadowLength(band, 30, 20, 1, 0);
  check('shadow length across the band is its width (30 mm)', Math.abs(t - 30) < 1e-5, `t = ${num(t, 6)}`);
  check('a ray that starts into white has no shadow', shadowLength(band, 60, 20, 1, 0) === 0);

  // a grazing ray, 14 degrees to the edge, from a point 0.15 px on the WHITE
  // side of it (where a traced point can sit): it still goes into the black,
  // and runs down to the raster's bottom edge at y = 40
  const ga = (14 * Math.PI) / 180, gdx = Math.sin(ga), gdy = Math.cos(ga);
  const tg = shadowLength(band, 29.85, 20, gdx, gdy, [1, 0]);
  check('a grazing ray from just off the edge, with the boundary\'s normal, finds its shadow', Math.abs(tg - 20 / gdy) < 0.3,
    `t = ${num(tg, 2)}, expected ${num(20 / gdy, 2)}`);
  check('...and the same ray toward the white side of the normal has none', shadowLength(band, 29.85, 20, -gdx, gdy, [1, 0]) === 0);

  const dir = makeLight({ lightType: 'dir', lightAz: 270, lightElev: 35 });
  check('azimuth 270 (light to the left) casts shadows to the right', Math.abs(dir.dx - 1) < 1e-12 && Math.abs(dir.dy) < 1e-12);
  const hd = boundaryHeights(band, dir, [30, 60], [20, 20]).h;
  const want = 30 * Math.tan((35 * Math.PI) / 180);
  check('directional: h = width * tan(elevation) on the lit edge', Math.abs(hd[0] - want) < 1e-4, `h = ${num(hd[0], 5)}, expected ${num(want, 5)}`);
  check('directional: the far edge faces away from the light, h = 0', hd[1] === 0);

  const pt = makeLight({ lightType: 'point', lightX: 0, lightY: 20, lightZ: 100 });
  const hp = boundaryHeights(band, pt, [30, 60], [20, 20]).h;
  check('point light: h = Lz(1 - rB/rS) = 100(1 - 30/60) = 50', Math.abs(hp[0] - 50) < 1e-4, `h = ${num(hp[0], 5)}`);
  check('point light: the far edge gets h = 0', hp[1] === 0);

  const hp2 = boundaryHeights(band, makeLight({ lightType: 'point', lightX: 0, lightY: 20, lightZ: 200 }), [30], [20]).h;
  check('height scales exactly with the light\'s height', Math.abs(hp2[0] - 2 * hp[0]) < 1e-9, `${num(hp2[0], 5)} vs 2 x ${num(hp[0], 5)}`);

  check('right under a point light there is no shadow: h = 0',
    boundaryHeights(band, makeLight({ lightType: 'point', lightX: 30, lightY: 20, lightZ: 100 }), [30], [20]).h[0] === 0);

  for (const [name, L] of [['point', pt], ['directional', dir]]) {
    let worst = 0;
    for (const h of [1, 5, 20, 45]) worst = Math.max(worst, Math.abs(heightFor(L, 30, shadowFor(L, 30, h)) - h));
    check(`${name}: shadowFor inverts heightFor`, worst < 1e-9, `worst ${worst.toExponential(2)}`);
  }

  // an annulus with the light straight above its center: the inner edge faces
  // the light everywhere, rB = 20, rS = 35, so h = 100 (1 - 20/35) all round
  const ring = maskOf(100, 100, 1, (x, y) => { const r = Math.hypot(x - 50, y - 50); return r >= 20 && r < 35; });
  const loops = traceBoundaries(ring, 0.5, 0);
  const above = makeLight({ lightType: 'point', lightX: 50, lightY: 50, lightZ: 100 });
  const meanR = (l) => l.xs.reduce((a, x, i) => a + Math.hypot(x - 50, l.ys[i] - 50), 0) / l.xs.length;
  const inner = loops.reduce((a, b) => (meanR(a) < meanR(b) ? a : b));
  const outer = loops.reduce((a, b) => (meanR(a) > meanR(b) ? a : b));
  const hi = boundaryHeights(ring, above, inner.xs, inner.ys).h;
  const ho = boundaryHeights(ring, above, outer.xs, outer.ys).h;
  const exact = 100 * (1 - 20 / 35);
  let worst = 0;
  for (const v of hi) worst = Math.max(worst, Math.abs(v - exact));
  check('annulus, light above its center: the inner edge is all wall, within a pixel\'s worth of 100(1 - 20/35)',
    loops.length === 2 && worst < 2.5, `${loops.length} loops, h = ${num(exact, 2)} +- ${num(worst, 2)}`);
  check('annulus: the outer edge faces away all round, h = 0', ho.every((v) => v === 0));

  // smoothing
  const raw = Float64Array.from([0, 0, 10, 10, 10, 30, 10, 10, 0, 0]);
  const sm = smoothHeights(raw, 1, 1);
  check('smoothing keeps every zero a zero (walls do not grow into the gaps)', [0, 1, 8, 9].every((i) => sm[i] === 0));
  check('smoothing keeps a wall\'s ends at wall height (zeros do not pull them down)', sm[2] > 9);
  check('smoothing leaves a constant wall constant', smoothHeights(Float64Array.from([5, 5, 5, 5, 5]), 1, 2).every((v) => Math.abs(v - 5) < 1e-12));
}
