// core/segments.js: heights along a loop -> strips. Synthetic heights on a real
// traced loop (a black disc), so the white-side check sees a real field.

import { check, section, num, maskOf } from './runner.js';
import { traceBoundaries } from '../src/core/boundaries.js';
import { buildStrips } from '../src/core/segments.js';
import { pointAt } from '../src/core/geometry.js';
import { sampleField } from '../src/core/shadowHeight.js';
import { withDefaults } from '../src/core/units.js';

export function run() {
  section('core.segments', 'Walls are the stretches at least minH tall; short gaps are bridged, short walls dropped, long ones split with matching join numbers, and every wall runs with white on its left.');

  const M = maskOf(100, 100, 1, (x, y) => Math.hypot(x - 50, y - 50) < 30);
  const [loop] = traceBoundaries(M, 0.5, 0);
  const n = loop.xs.length, P = loop.perimeter;
  // A strip is cut as long as its traced boundary, so a staircase left in the
  // trace would make every strip too long for its slots. Unsmoothed, this
  // binary disc traced 5% long.
  check('a binary-raster disc of radius 30 traces within 2% of its circle (no staircase left)',
    Math.abs(P / (2 * Math.PI * 30) - 1) < 0.02, `${num(P, 2)} mm vs ${num(2 * Math.PI * 30, 2)}`);
  const soft = { w: 100, h: 100, dpx: 1, W: 100, H: 100, field: new Float32Array(100 * 100) };
  for (let j = 0; j < 100; j++) for (let i = 0; i < 100; i++) {
    soft.field[j * 100 + i] = Math.min(1, Math.max(0, 0.5 + (Math.hypot(i + 0.5 - 50, j + 0.5 - 50) - 30) / 2));
  }
  const [sl] = traceBoundaries(soft, 0.5, 0);
  check('an antialiased disc traces within 0.5% of its circle (smoothing does not shrink it)',
    Math.abs(sl.perimeter / (2 * Math.PI * 30) - 1) < 0.005, `${num(sl.perimeter, 2)} mm vs ${num(2 * Math.PI * 30, 2)}`);
  const ang = Array.from(loop.xs, (x, i) => (Math.atan2(loop.ys[i] - 50, x - 50) + 2 * Math.PI) % (2 * Math.PI));
  const withH = (fn) => ({ ...loop, h: Float64Array.from(ang, fn) });
  const base = { minH: 2, minRunMm: 2, bridgeGapMm: 0, maxStripMm: 1000, sheetW: 2000 };

  // a quarter of the loop is wall
  let r = buildStrips(M, [withH((a) => (a < Math.PI / 2 ? 10 : 0))], withDefaults(base));
  check('one stretch of wall -> one strip, a quarter of the perimeter long',
    r.strips.length === 1 && Math.abs(r.strips[0].L - P / 4) < 1.5, `${r.strips.length} strip(s), L = ${num(r.strips[0] && r.strips[0].L, 2)} of ${num(P / 4, 2)}`);
  check('an open strip has no joins', r.strips[0].joinStart === null && r.strips[0].joinEnd === null);

  const st = r.strips[0];
  const [mx, my] = pointAt(st, st.L / 2), [ax, ay] = pointAt(st, st.L / 2 - 1), [bx, by] = pointAt(st, st.L / 2 + 1);
  const tx = bx - ax, ty = by - ay, tl = Math.hypot(tx, ty);
  const left = sampleField(M, mx + (2 * ty) / tl, my - (2 * tx) / tl), right = sampleField(M, mx - (2 * ty) / tl, my + (2 * tx) / tl);
  check('the strip runs with white on its left (as seen on the plan)', left > 0.9 && right < 0.1, `left ${num(left, 2)}, right ${num(right, 2)}`);

  // a 1 mm dip in the middle of that quarter
  const dip = (a) => (a < Math.PI / 2 ? (Math.abs(a - Math.PI / 4) * 30 < 0.5 ? 0 : 10) : 0);
  r = buildStrips(M, [withH(dip)], withDefaults({ ...base, bridgeGapMm: 0 }));
  check('without bridging, a dip splits the wall in two', r.strips.length === 2, `${r.strips.length} strips`);
  r = buildStrips(M, [withH(dip)], withDefaults({ ...base, bridgeGapMm: 2 }));
  check('a dip shorter than bridgeGapMm is filled at minH: one strip again', r.strips.length === 1 &&
    Math.min(...r.strips[0].h) >= 2, `${r.strips.length} strip(s), lowest ${num(Math.min(...r.strips[0].h), 2)}`);

  // too short
  r = buildStrips(M, [withH((a) => (a < 0.05 ? 10 : 0))], withDefaults({ ...base, minRunMm: 5 }));
  check('a wall shorter than minRunMm is dropped and counted', r.strips.length === 0 && r.dropped === 1);

  // all wall: opened at the lowest point, ends meet at one join
  r = buildStrips(M, [withH((a) => 10 + 5 * Math.cos(a))], withDefaults(base));
  const c = r.strips[0];
  check('a loop that is wall all round makes one strip the full perimeter long', r.strips.length === 1 && Math.abs(c.L - P) < 0.5, `L = ${num(c.L, 2)} of ${num(P, 2)}`);
  check('...opened at its lowest point', Math.abs(c.h[0] - 5) < 0.05, `h at the ends ${num(c.h[0], 3)}`);
  check('...and its two ends share a join number', c.joinStart !== null && c.joinStart === c.joinEnd);

  // split by length
  r = buildStrips(M, [withH((a) => 10 + 5 * Math.cos(a))], withDefaults({ ...base, maxStripMm: 50 }));
  const pieces = Math.ceil(P / 50);
  const chained = r.strips.every((q, i) => q.joinEnd === r.strips[(i + 1) % r.strips.length].joinStart);
  check(`a ${num(P, 0)} mm loop with 50 mm stock splits into ${pieces} pieces`, r.strips.length === pieces && r.strips.every((q) => q.L <= 50 + 1e-9),
    `${r.strips.length} pieces, longest ${num(Math.max(...r.strips.map((q) => q.L)), 2)}`);
  check('each piece\'s end join is the next piece\'s start join, round the loop', chained);
  check('the pieces add up to the loop', Math.abs(r.strips.reduce((a, q) => a + q.L, 0) - P) < 0.5);
  check('ids run 1..n', r.strips.map((q) => q.id).join() === Array.from({ length: pieces }, (_, i) => i + 1).join());

  // a one-point dip with a step pair at each side (as refineSteps leaves at
  // wall ends): its true length is still 2 steps, so 1.5 mm bridges it
  const dipAt = 40;
  const dl = { ...loop, xs: [], ys: [], h: [], border: [] };
  for (let i = 0; i < n; i++) {
    const copies = i === dipAt - 1 || i === dipAt + 1 ? 2 : 1;   // a near-coincident pair either side
    for (let c = 0; c < copies; c++) {
      dl.xs.push(loop.xs[i]); dl.ys.push(loop.ys[i]); dl.border.push(0);
      dl.h.push(i === dipAt || (c === 1 && i === dipAt - 1) || (c === 0 && i === dipAt + 1) ? 0 : 10);
    }
  }
  const bridged = buildStrips(M, [dl], withDefaults({ ...base, bridgeGapMm: 1.5 }));
  check('a gap is measured by its length, not its point count: a 1 mm dip with step pairs bridges at 1.5 mm',
    bridged.strips.length === 1 && bridged.strips[0].joinStart !== null, `${bridged.strips.length} strip(s)`);

  // pieces never exceed the stock, even when L / pieces is a hair under it
  let worstOver = -Infinity;
  for (const k of [2, 3, 4]) {
    for (const d of [0.01, 0.1, 0.24, 0.26]) {
      const maxStripMm = P / k + d;
      const rr = buildStrips(M, [withH((a) => 10 + 5 * Math.cos(a))], withDefaults({ ...base, maxStripMm }));
      worstOver = Math.max(worstOver, ...rr.strips.map((q) => q.L - maxStripMm));
    }
  }
  check('split pieces stay within the max strip length however close L / pieces is to it', worstOver <= 1e-9, `worst ${num(worstOver, 3)} mm over`);

  // the image edge
  const E = maskOf(60, 40, 1, (x) => x < 20);
  const [el] = traceBoundaries(E, 0.5, 0);
  const eh = { ...el, h: new Float64Array(el.xs.length).fill(10) };
  const off = buildStrips(E, [eh], withDefaults({ ...base, frameWalls: false }));
  const on = buildStrips(E, [eh], withDefaults({ ...base, frameWalls: true }));
  const lenOff = off.strips.reduce((a, q) => a + q.L, 0), lenOn = on.strips.reduce((a, q) => a + q.L, 0);
  check('frame walls off: no wall along the image edge, only the 40 mm inner edge', Math.abs(lenOff - 40) < 2, `${num(lenOff, 1)} mm`);
  check('frame walls on: the edge stretches are walls too', lenOn > lenOff + 30, `${num(lenOn, 1)} mm`);
  check('the loop is mostly on the image edge (flagged border)', el.border.reduce((a, b) => a + b, 0) > el.xs.length / 2);
}
