// core/groundSheet.js: one slot per tab, where the tab lands, at the right size.

import { check, section, num } from './runner.js';
import { makeRun, pointAt } from '../src/core/geometry.js';
import { buildGround } from '../src/core/groundSheet.js';
import { polyArea } from '../src/core/polygon.js';
import { withDefaults } from '../src/core/units.js';

function arcRun(id, cx, cy, R, a0, a1) {
  const xs = [], ys = [];
  for (let k = 0; k <= 200; k++) { const a = a0 + ((a1 - a0) * k) / 200; xs.push(cx + R * Math.cos(a)); ys.push(cy + R * Math.sin(a)); }
  return { id, ...makeRun(xs, ys) };
}

export function run() {
  section('core.ground', 'Ground slots: one per tab, centered on the boundary where the tab is, along it, sized tab + clearance by wall + clearance, cut inside by kerf/2.');
  const s = withDefaults({ tabW: 5, wallT: 0.5, slotClear: 0.2, kerf: 0.1, groundMargin: 5 });
  const r1 = arcRun(1, 50, 50, 30, 0, Math.PI);
  r1.tabs = [{ u: 15, ok: true }, { u: 45, ok: true }, { u: 75, ok: true }];
  const M = { W: 100, H: 100 };
  const g = buildGround(M, [r1], s);

  check('one slot per tab', g.inner.length === 3 && g.slots.length === 3);
  const o = s.groundMargin + s.kerf / 2;
  let worstC = 0, worstDir = 0;
  g.slots.forEach((sl, i) => {
    const cx = sl.nominal.xs.reduce((a, b) => a + b, 0) / 4 - o, cy = sl.nominal.ys.reduce((a, b) => a + b, 0) / 4 - o;
    const [px, py] = pointAt(r1, r1.tabs[i].u);
    worstC = Math.max(worstC, Math.hypot(cx - px, cy - py));
    // the long side is tangent: perpendicular to the radius
    const lx = sl.nominal.xs[1] - sl.nominal.xs[0], ly = sl.nominal.ys[1] - sl.nominal.ys[0];
    const rx = px - 50, ry = py - 50;
    worstDir = Math.max(worstDir, Math.abs(lx * rx + ly * ry) / (Math.hypot(lx, ly) * Math.hypot(rx, ry)));
  });
  check('each slot is centered on its tab\'s point of the boundary', worstC < 1e-9, `off by ${worstC.toExponential(2)} mm`);
  check('...and lies along the boundary', worstDir < 1e-3, `cos to the radius ${worstDir.toExponential(2)}`);
  const nomA = (s.tabW + s.slotClear) * (s.wallT + s.slotClear);
  const cutA = (s.tabW + s.slotClear - s.kerf) * (s.wallT + s.slotClear - s.kerf);
  check('nominal slot = (tab + clearance) x (wall + clearance)', Math.abs(Math.abs(polyArea(g.slots[0].nominal)) - nomA) < 1e-9);
  check('the cut path is inside it by kerf/2 (female part)', Math.abs(Math.abs(polyArea(g.inner[0])) - cutA) < 1e-9, `${num(Math.abs(polyArea(g.inner[0])), 4)} vs ${num(cutA, 4)}`);
  check('the sheet is the plan plus the margin, plus the kerf', Math.abs(g.W - 110.1) < 1e-9 && Math.abs(g.H - 110.1) < 1e-9);
  check('labels are engraved', g.engrave.length > 0 && g.warnings.length === 0, g.warnings.join('; '));

  // labels on the dark side: from angle 0 to pi the arc runs clockwise on
  // screen (y down), so its left is the outside and its right, where the
  // labels belong, the inside
  const inside = g.engrave.every((p) => p.xs.every((x, i) => Math.hypot(x - o - 50, p.ys[i] - o - 50) < 30));
  check('labels sit on the wall\'s right (shadow) side', inside);

  // two walls crossing: overlapping slots are reported
  const r2 = arcRun(2, 50, 50, 30, 0, Math.PI);
  r2.tabs = [{ u: 15, ok: true }];
  const g2 = buildGround(M, [r1, r2], s);
  check('overlapping slots are reported', g2.warnings.some((w) => /overlap/.test(w)), g2.warnings.join('; '));
  const edge = arcRun(3, 0.2, 50, 10, -Math.PI / 2, Math.PI / 2);
  edge.tabs = [{ u: 2, ok: true }];
  check('a slot off the sheet\'s edge is reported', buildGround(M, [edge], withDefaults({ ...s, groundMargin: 0 })).warnings.some((w) => /edge/.test(w)));
}
