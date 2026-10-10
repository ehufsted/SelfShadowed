// The ground sheet: the plan plus a plain margin, with one slot per tab.
//
// A slot is a rectangle centered on the boundary (walls stand centered on it),
// lying along the chord across the tab, (tabW + slotClear) long and
// (wallT + slotClear) wide. Holes are cut on their inside, so the cut path is
// the slot shrunk by kerf/2; the outline is cut on its outside, grown by kerf/2.
//
// SHEET COORDINATES. Plan coordinates shifted by groundMargin + kerf/2, so the
// outline's cut path starts at 0.
//
// Labels go on the dark side of each wall (to its right as it runs), where
// they sit in its shadow: the strip's number and an arrow along its direction,
// matching the arrow engraved on the strip.

import { pointAt, chordTangent } from './geometry.js';
import { convexOverlap } from './polygon.js';
import { textStrokes, textWidth, arrowStrokes } from './labels.js';

/** A rectangle centered at (cx, cy) along unit (tx, ty), half sizes a (along) and b (across). */
export function orientedRect(cx, cy, tx, ty, a, b) {
  const nx = -ty, ny = tx;
  const P = (p, q) => [cx + p * tx + q * nx, cy + p * ty + q * ny];
  const c = [P(-a, -b), P(a, -b), P(a, b), P(-a, b)];
  return { xs: c.map((p) => p[0]), ys: c.map((p) => p[1]) };
}

/**
 * @param {{W, H}} M  plan size, mm
 * @param {Array} strips  runs with .tabs
 * @param {object} s  merged settings
 */
export function buildGround(M, strips, s) {
  const k2 = s.kerf / 2, m = s.groundMargin, o = m + k2;
  const W = M.W + 2 * m + s.kerf, H = M.H + 2 * m + s.kerf;
  const inner = [], slots = [], engrave = [], warnings = [];

  for (const run of strips) {
    for (const t of run.tabs) {
      const [cx, cy] = pointAt(run, t.u);
      const [tx, ty] = chordTangent(run, t.u, s.tabW);
      const a = (s.tabW + s.slotClear) / 2, b = (s.wallT + s.slotClear) / 2;
      const nominal = orientedRect(cx + o, cy + o, tx, ty, a, b);
      const cut = orientedRect(cx + o, cy + o, tx, ty, Math.max(0.05, a - k2), Math.max(0.05, b - k2));
      slots.push({ stripId: run.id, u: t.u, nominal, ok: t.ok });
      inner.push(cut);
    }
    if (s.partNumbers || s.arrows) {
      const size = s.labelMm;
      const u0 = Math.min(2, run.L / 4);
      const [px, py] = pointAt(run, u0);
      const [tx, ty] = chordTangent(run, u0 + size, 2 * size);
      const off = s.wallT / 2 + 0.8;
      const x = px + o + off * -ty, y = py + o + off * tx;   // dark side: (-ty, tx)
      const str = s.partNumbers ? String(run.id) : '';
      const tw = str ? textWidth(str, size) : 0;
      if (str) engrave.push(...textStrokes(str, x, y, size, tx, ty));
      if (s.arrows) {
        const g = str ? size * 0.6 : 0;
        engrave.push(...arrowStrokes(x + (tw + g) * tx, y + (tw + g) * ty, 1.6 * size, size, tx, ty));
      }
    }
  }

  // slots that run into each other, or off the sheet
  let clashes = 0;
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      if (convexOverlap(slots[i].nominal, slots[j].nominal)) clashes++;
    }
  }
  if (clashes) warnings.push(`${clashes} pair${clashes > 1 ? 's' : ''} of ground slots overlap`);
  const off = slots.filter((sl) => sl.nominal.xs.some((x) => x < 0.5 || x > W - 0.5) ||
    sl.nominal.ys.some((y) => y < 0.5 || y > H - 0.5)).length;
  if (off) warnings.push(`${off} slot${off > 1 ? 's' : ''} too close to the ground sheet's edge (raise the ground margin)`);

  const outline = { xs: [0, W, W, 0], ys: [0, 0, H, H] };
  return {
    name: 'ground', kind: 'ground', W, H,
    outlines: [outline], inner, engrave, slots, offset: o, warnings,
  };
}
