// core/corners.js + core/tabs.js: tabs only where the wall is straight enough
// to take a rigid tab, never on a bend; user edits kept and validated.

import { check, section, num } from './runner.js';
import { makeRun, chordTurn } from '../src/core/geometry.js';
import { findCorners } from '../src/core/corners.js';
import { placeTabs, autoTabs, tabTurnAt } from '../src/core/tabs.js';
import { withDefaults } from '../src/core/units.js';

/** A polyline through corner points, resampled every `step` mm. */
function polyRun(pts, step = 0.5) {
  const xs = [], ys = [];
  for (let k = 0; k + 1 < pts.length; k++) {
    const [ax, ay] = pts[k], [bx, by] = pts[k + 1];
    const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / step));
    for (let i = 0; i < n; i++) { xs.push(ax + ((bx - ax) * i) / n); ys.push(ay + ((by - ay) * i) / n); }
  }
  const [lx, ly] = pts[pts.length - 1];
  xs.push(lx); ys.push(ly);
  return makeRun(xs, ys);
}

export function run() {
  section('core.tabs', 'Corners are found where the boundary folds; auto tabs avoid them and anything curved; edited tabs are kept but flagged when they land on a bad spot.');
  const s = withDefaults({ tabW: 5, tabSpacing: 30, minTabs: 2, maxTabTurnDeg: 15, tabEndMargin: 2, cornerDeg: 45, notchMm: 0.5 });

  // straight
  const line = { id: 1, ...polyRun([[0, 0], [100, 0]]) };
  const lt = placeTabs(line, s, []);
  const gaps = lt.tabs.slice(1).map((t, i) => t.u - lt.tabs[i].u);
  check('a straight 100 mm strip gets round(100/30) + 1 = 4 tabs, all fine', lt.tabs.length === 4 && lt.tabs.every((t) => t.ok), `${lt.tabs.length} tabs`);
  check('...evenly spaced from end margin to end margin', Math.abs(lt.tabs[0].u - 4.5) < 1e-9 && Math.abs(lt.tabs[3].u - 95.5) < 1e-9 &&
    gaps.every((g) => Math.abs(g - gaps[0]) < 1e-9), `first ${num(lt.tabs[0].u, 2)}, last ${num(lt.tabs[3].u, 2)}`);
  check('a straight line has no turn and no corners', tabTurnAt(line, 50, s) < 1e-9 && findCorners(line, 0.5, 45, 0.5).length === 0);

  // a zigzag: 90 degree corners every 20 mm
  const zz = [[0, 0]];
  for (let k = 1; k <= 6; k++) zz.push(k % 2 ? [zz[k - 1][0] + 20, zz[k - 1][1]] : [zz[k - 1][0], zz[k - 1][1] + 20]);
  const zig = { id: 2, ...polyRun(zz) };
  const corners = findCorners(zig, 0.5, 45, 0.5);
  check('the zigzag\'s five 90-degree corners are found, each at its corner', corners.length === 5 &&
    corners.every((c, i) => Math.abs(c.u - 20 * (i + 1)) <= 0.5), corners.map((c) => num(c.u, 1)).join(', '));
  check('...and measured as about 90 degrees', corners.every((c) => Math.abs(c.deg - 90) < 1), corners.map((c) => num(c.deg, 1)).join(', '));
  // a 72-degree corner rounded to a 1.5 mm radius, as the mask's blur leaves the star's inner corners
  const rc = [[0, 0], [20, 0]];
  const turnR = (72 * Math.PI) / 180, rad = 1.5;
  for (let k = 1; k <= 12; k++) {
    const a = (turnR * k) / 12;
    rc.push([20 + rad * Math.sin(a), rad - rad * Math.cos(a)]);
  }
  const [ex, ey] = rc[rc.length - 1];
  rc.push([ex + 20 * Math.cos(turnR), ey + 20 * Math.sin(turnR)]);
  const rounded = { id: 9, ...polyRun(rc, 0.5) };
  const rcs = findCorners(rounded, 0.5, 45, 0.5);
  const mid = 20 + (rad * turnR) / 2;
  check('a 72-degree corner rounded over 1.9 mm is still one bend of about 72 degrees, at the middle of the rounding',
    rcs.length === 1 && Math.abs(rcs[0].deg - 72) < 3 && Math.abs(rcs[0].u - mid) < 0.3,
    rcs.map((c) => `${num(c.deg, 1)} deg at ${num(c.u, 2)} (middle ${num(mid, 2)})`).join(', '));
  const zt = placeTabs(zig, s, corners);
  const clear = zt.tabs.every((t) => corners.every((c) => Math.abs(t.u - c.u) >= s.tabW / 2 + s.notchMm / 2 + 0.5 - 1e-9));
  check('auto tabs on the zigzag stay clear of every bend', zt.tabs.length >= 2 && clear, zt.tabs.map((t) => num(t.u, 1)).join(', '));
  check('...and every one is straight across (turn <= max)', zt.tabs.every((t) => t.ok && tabTurnAt(zig, t.u, s) <= s.maxTabTurnDeg));

  // a tight arc: nowhere straight enough
  const arc = [];
  for (let k = 0; k <= 60; k++) { const a = (k / 60) * Math.PI; arc.push([4 * Math.cos(a), 4 * Math.sin(a)]); }
  const tight = { id: 3, ...polyRun(arc, 0.25) };
  check('a radius-4 mm arc turns more than 15 degrees across any tab', tabTurnAt(tight, tight.L / 2, s) > 15, `${num(tabTurnAt(tight, tight.L / 2, s), 1)} deg`);
  const tt = placeTabs(tight, s, []);
  check('...so its one tab is placed anyway, flagged, with a warning', tt.tabs.length === 1 && !tt.tabs[0].ok && tt.tabs[0].reason === 'curved' && tt.warnings.length > 0,
    tt.warnings.join('; '));

  // a gentle arc: radius 100
  const garc = [];
  for (let k = 0; k <= 200; k++) { const a = (k / 200) * 1.2; garc.push([100 * Math.cos(a), 100 * Math.sin(a)]); }
  const gentle = { id: 4, ...polyRun(garc, 0.5) };
  const turn = chordTurn(gentle, gentle.L / 2, s.tabW + 1, 4);
  const expect = ((s.tabW + 1) / 100) * (3 / 4) * (180 / Math.PI);
  check('turn across a tab on a radius-100 arc is the arc\'s own (3 of 4 chord gaps)', Math.abs(turn - expect) < 0.05, `${num(turn, 3)} vs ${num(expect, 3)} deg`);
  check('...well under the limit, so every auto tab is fine', placeTabs(gentle, s, []).tabs.every((t) => t.ok));

  // manual edits
  const edited = withDefaults({ ...s, tabEdits: { 2: { L: zig.L, s: [10, 40, 60] } } });
  const et = placeTabs(zig, edited, corners);
  check('edited tabs replace the auto layout exactly', et.tabs.map((t) => t.u).join() === '10,40,60' && et.tabs.every((t) => t.manual));
  check('an edited tab on a bend is kept but flagged \'corner\'', et.tabs[1].reason === 'corner' && !et.tabs[1].ok && et.tabs[0].ok);
  check('...with a warning', et.warnings.some((w) => /edited/.test(w)), et.warnings.join('; '));
  const clashing = placeTabs(line, withDefaults({ ...s, tabEdits: { 1: { L: line.L, s: [30, 33] } } }), []);
  check('two edited tabs closer than a tab width are both flagged \'overlap\'', clashing.tabs.every((t) => t.reason === 'overlap'));
  const stale = placeTabs(line, withDefaults({ ...s, tabEdits: { 1: { L: 60, s: [10] } } }), []);
  check('an edit made for a strip of a different length is dropped (auto layout instead)', stale.editDropped && stale.tabs.length === 4 && !stale.tabs[0].manual);

  const nearEnd = placeTabs(line, withDefaults({ ...s, tabEdits: { 1: { L: line.L, s: [0.5] } } }), []);
  check('an edited tab dragged off the end is kept whole on the strip (and flagged)', nearEnd.tabs[0].u === s.tabW / 2 && nearEnd.tabs[0].reason === 'end',
    `u = ${nearEnd.tabs[0].u}`);

  // too short
  const stub = { id: 5, ...polyRun([[0, 0], [7, 0]]) };
  const sh = autoTabs(stub, s, []);
  check('a strip shorter than a tab plus its end margins gets none, and says so', sh.us.length === 0 && sh.tooShort);
}
