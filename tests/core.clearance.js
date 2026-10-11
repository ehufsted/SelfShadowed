// core/clearance.js: walls closer than the metal plus its clearance collide.

import { check, section, num } from './runner.js';
import { makeRun } from '../src/core/geometry.js';
import { wallClashes } from '../src/core/clearance.js';
import { runPipeline } from '../src/pipeline.js';
import { generateSample } from '../src/app/samples.js';

const line = (id, x0, y0, x1, y1, n = 100) => ({
  id, ...makeRun(Array.from({ length: n + 1 }, (_, i) => x0 + ((x1 - x0) * i) / n), Array.from({ length: n + 1 }, (_, i) => y0 + ((y1 - y0) * i) / n)),
});

export function run() {
  section('core.clearance', 'Walls stand centered on their boundaries: two closer than wallT + slotClear collide, wherever they are and whatever their tabs.');
  const s = { wallT: 0.5, slotClear: 0.15 };

  const a = line(1, 0, 0, 50, 0);
  const near = wallClashes([a, line(2, 0, 0.4, 50, 0.4)], s);
  check('two parallel walls 0.4 mm apart collide (they need 0.65)', near.length > 0 && near.every((c) => c.a === 1 && c.b === 2 && Math.abs(c.d - 0.4) < 1e-9),
    `${near.length} stretch(es), closest ${num(near[0] && near[0].d, 3)} mm`);
  check('...reported once per 5 mm stretch (0..50 mm: 11), not per point', near.length === 11, `${near.length}`);
  check('two walls 1 mm apart do not', wallClashes([a, line(2, 0, 1, 50, 1)], s).length === 0);
  check('a straight wall does not collide with itself', wallClashes([a], s).length === 0);

  // one wall doubling back on itself across a thin slit
  const xs = [], ys = [];
  for (let i = 0; i <= 100; i++) { xs.push(i * 0.4); ys.push(0); }
  for (let i = 0; i <= 10; i++) { const t = (Math.PI * i) / 10; xs.push(40 + 0.15 * Math.sin(t)); ys.push(0.15 - 0.15 * Math.cos(t)); }
  for (let i = 100; i >= 0; i--) { xs.push(i * 0.4); ys.push(0.3); }
  const hair = { id: 7, ...makeRun(xs, ys) };
  const self = wallClashes([hair], s);
  check('a wall doubling back 0.3 mm from itself collides with itself', self.length > 0 && self.every((c) => c.a === 7 && c.b === 7), `${self.length} stretch(es)`);

  const clean = ['star', 'blobs', 'rings'].every((k) => runPipeline(generateSample(k), {}).clashes.length === 0);
  check('the samples, at default settings, have no colliding walls', clean);
}
