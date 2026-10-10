// core/strip.js: the flat outline's area is known exactly from its parts.

import { check, section, num } from './runner.js';
import { makeRun } from '../src/core/geometry.js';
import { buildStrip } from '../src/core/strip.js';
import { polyArea } from '../src/core/polygon.js';
import { withDefaults, tabLength } from '../src/core/units.js';

function straight(L, h, step = 0.5) {
  const n = Math.round(L / step), xs = [], ys = [];
  for (let i = 0; i <= n; i++) { xs.push((L * i) / n); ys.push(0); }
  return { id: 7, ...makeRun(xs, ys), h: new Float64Array(n + 1).fill(h), joinStart: null, joinEnd: null };
}

export function run() {
  section('core.strip', 'Unrolled wall: area = length x height + tabs - chamfers - notches, exactly; the cut path is grown by kerf/2.');
  const s = withDefaults({ tabW: 5, groundT: 1, foldMm: 3, kerf: 0, notchMm: 0.5, labelMm: 3 });
  const T = tabLength(s), w = s.tabW, ch = Math.min(0.5, w / 5, T / 3);
  const run = straight(100, 20);
  const tabs = [{ u: 20 }, { u: 50 }, { u: 80 }];

  const st = buildStrip(run, tabs, [], s);
  const area = Math.abs(polyArea(st.outline));
  const expect = 100 * 20 + 3 * (w * T - ch * ch);
  check('outline area = 100 x 20 + 3 tabs (less their chamfers)', Math.abs(area - expect) < 1e-6, `${num(area, 4)} vs ${num(expect, 4)}`);
  check('the strip spans 0..L, from the wall top down to the tab tips', Math.abs(st.bbox.x0) < 1e-9 && Math.abs(st.bbox.x1 - 100) < 1e-9 &&
    Math.abs(st.bbox.y0 + 20) < 1e-9 && Math.abs(st.bbox.y1 - T) < 1e-9);

  const notched = buildStrip(run, tabs, [{ u: 35 }], s);
  const an = Math.abs(polyArea(notched.outline));
  const n = s.notchMm;
  check('a bend takes a V notch from the top and the bottom (n^2/2 each)', Math.abs(expect - an - n * n) < 1e-6, `removed ${num(expect - an, 4)}`);

  const kerfed = buildStrip(run, tabs, [], withDefaults({ ...s, kerf: 0.2 }));
  const ak = Math.abs(polyArea(kerfed.cut));
  check('the cut path is outside the part by kerf/2 (male part)', ak > area && Math.abs(kerfed.bbox.x0 + 0.1) < 1e-6 && Math.abs(kerfed.bbox.x1 - 100.1) < 1e-6,
    `area ${num(ak, 2)} > ${num(area, 2)}, x ${num(kerfed.bbox.x0, 3)}..${num(kerfed.bbox.x1, 3)}`);

  check('with numbers and arrows on, the strip has engraving', st.engrave.length > 0 && st.warnings.length === 0, `${st.engrave.length} strokes`);
  const blank = buildStrip(run, tabs, [], withDefaults({ ...s, partNumbers: false, arrows: false }));
  check('with numbers and arrows off, none', blank.engrave.length === 0);
  const inBounds = st.engrave.every((p) => p.xs.every((x) => x > 0 && x < 100) && p.ys.every((y) => y < 0 && y > -20));
  check('every engraved stroke is on the wall itself, above the floor line', inBounds);
  const lowish = buildStrip(straight(100, 4), tabs, [], s);
  const tallest = (st2) => Math.max(...st2.engrave.flatMap((p) => p.ys)) - Math.min(...st2.engrave.flatMap((p) => p.ys));
  check('a wall too low for full-size labels gets smaller ones', lowish.engrave.length > 0 && lowish.warnings.length === 0 && tallest(lowish) < s.labelMm,
    `label ${num(tallest(lowish), 2)} mm tall on a 4 mm wall`);
  const low = buildStrip(straight(100, 2.5), tabs, [], s);
  check('a wall too low for even the smallest label warns instead', low.engrave.length === 0 && low.warnings.length === 1, low.warnings.join('; '));
  const joined = buildStrip({ ...run, joinStart: 3, joinEnd: 4 }, tabs, [], s);
  check('join numbers add engraving at both ends', joined.engrave.length > st.engrave.length &&
    joined.engrave.some((p) => p.xs.every((x) => x < 10)) && joined.engrave.some((p) => p.xs.every((x) => x > 90)));
  const bends = buildStrip(run, tabs, [{ u: 35 }], withDefaults({ ...s, bendLines: true, partNumbers: false, arrows: false }));
  check('bend lines engrave one vertical stroke per bend', bends.engrave.length === 1 && bends.engrave[0].xs.every((x) => x === 35));
}
