// One wall, unrolled flat: the closed outline that gets cut, and its engraving.
//
// STRIP COORDINATES. x = u, the arc length along the wall (its direction of
// travel); y = -height, so y runs DOWN the way a cut file does and the top of
// the wall is at negative y. The bottom edge (the floor line) is y = 0, and
// tabs hang below it to y = tabLength.
//
// WHICH FACE IS WHICH. Walls run with white (the lit side) on their left
// (segments.js). Looking at this drawing, x increases to the right and the
// wall's top is up, which is what someone standing on the wall's RIGHT -- in
// its shadow -- sees. So the face toward you in the cut file, the one the laser
// engraves, is the SHADOW face: labels end up hidden from the light, and the
// arrow points the way the wall runs on the ground sheet.
//
//   top edge    the height profile, with a small V notch at each bend
//   ends        straight down to the floor line
//   bottom      the floor line, with a V notch at each bend and the tabs
//   tabs        tabW wide, tabLength deep, tips chamfered to start in the slot
//
// The cut path is the outline grown by kerf/2, so the finished part comes out
// at its nominal size.

import { offsetLoop } from './contour.js';
import { valueAt } from './geometry.js';
import { tabLength } from './units.js';
import { textStrokes, textWidth, arrowStrokes } from './labels.js';

/** Drop consecutive duplicates (offsetLoop needs every edge to have a length). */
function dedupe(xs, ys) {
  const ox = [], oy = [];
  for (let i = 0; i < xs.length; i++) {
    const j = ox.length - 1;
    if (j >= 0 && Math.abs(ox[j] - xs[i]) < 1e-7 && Math.abs(oy[j] - ys[i]) < 1e-7) continue;
    ox.push(xs[i]); oy.push(ys[i]);
  }
  while (ox.length > 1 && Math.abs(ox[0] - ox[ox.length - 1]) < 1e-7 && Math.abs(oy[0] - oy[oy.length - 1]) < 1e-7) {
    ox.pop(); oy.pop();
  }
  return { xs: ox, ys: oy };
}

/**
 * @param {{id, xs, ys, s, L, h, joinStart, joinEnd}} run
 * @param {Array<{u}>} tabs
 * @param {Array<{u}>} corners
 * @param {object} s  merged settings
 * @returns {{id, outline, cut, engrave, bbox, warnings}}
 */
export function buildStrip(run, tabs, corners, s) {
  const L = run.L, w = s.tabW, T = tabLength(s), nch = s.notchMm;
  const hAt = (u) => valueAt(run, run.h, Math.min(L, Math.max(0, u)));
  const ch = Math.min(0.5, w / 5, T / 3);

  // ---- top edge, left to right, with notches spliced in
  const top = [];
  const cs = corners.map((c) => c.u).sort((a, b) => a - b);
  let ci = 0;
  for (let i = 0; i < run.s.length; i++) {
    const u = run.s[i];
    while (ci < cs.length && cs[ci] - nch / 2 <= u) {
      const c = cs[ci++];
      top.push([c - nch / 2, -hAt(c - nch / 2)], [c, -hAt(c) + nch], [c + nch / 2, -hAt(c + nch / 2)]);
    }
    if (cs.some((c) => Math.abs(u - c) < nch / 2 + 1e-9)) continue;
    if (top.length && u <= top[top.length - 1][0]) continue;
    top.push([u, -run.h[i]]);
  }
  while (ci < cs.length) {
    const c = cs[ci++];
    top.push([c - nch / 2, -hAt(c - nch / 2)], [c, -hAt(c) + nch], [c + nch / 2, -hAt(c + nch / 2)]);
  }

  // ---- bottom edge, right to left
  const feats = [
    ...tabs.map((t) => ({ kind: 'tab', u: Math.min(L - w / 2, Math.max(w / 2, t.u)) })),
    ...cs.map((u) => ({ kind: 'notch', u })),
  ].sort((a, b) => b.u - a.u);
  const bottom = [[L, 0]];
  for (const f of feats) {
    if (f.kind === 'tab') {
      const a = f.u + w / 2, b = f.u - w / 2;
      bottom.push([a, 0], [a, T - ch], [a - ch, T], [b + ch, T], [b, T - ch], [b, 0]);
    } else {
      bottom.push([f.u + nch / 2, 0], [f.u, -nch], [f.u - nch / 2, 0]);
    }
  }
  bottom.push([0, 0]);

  const pts = [...top, ...bottom];
  const outline = dedupe(pts.map((p) => p[0]), pts.map((p) => p[1]));
  const cutRaw = offsetLoop(outline.xs, outline.ys, s.kerf / 2);
  const cut = { xs: Array.from(cutRaw.xs), ys: Array.from(cutRaw.ys) };

  // ---- engraving (shadow face)
  // Each label tries the set height, then smaller ones (down to 1.2 mm), so a
  // low wall still gets its number.
  const engrave = [], warnings = [];
  const sizes = [s.labelMm, 0.7 * s.labelMm, Math.max(1.2, 0.5 * s.labelMm)].filter((v, i, a) => i === 0 || v < a[i - 1]);
  const avoid = cs.map((c) => [c - 1, c + 1]);
  const fits = (u0, width, size) => {
    if (u0 < 0.5 || u0 + width > L - 0.5) return false;
    for (let u = u0; u <= u0 + width + 1e-9; u += 0.25) {
      if (hAt(u) < size + 1.5) return false;
      if (avoid.some(([a, b]) => u >= a && u <= b)) return false;
    }
    return true;
  };
  /** The first spot, scanning from `from` in direction dir, at the largest size that fits. */
  const place = (widthOf, from, dir, minU) => {
    for (const size of sizes) {
      const width = widthOf(size);
      const start = dir > 0 ? from : from - width;
      for (let u = start; dir > 0 ? u + width <= L : u >= minU; u += 0.5 * dir) {
        if (fits(u, width, size)) return { u, size, width };
      }
    }
    return null;
  };
  const textTop = (size) => -1 - size;   // text top: the text sits 1 mm above the floor line
  let cursor = 1;
  let lost = false;
  if (s.partNumbers && run.joinStart) {
    const str = `J${run.joinStart}`;
    const p = place((z) => textWidth(str, z), 1, 1);
    if (!p) lost = true; else { engrave.push(...textStrokes(str, p.u, textTop(p.size), p.size)); cursor = p.u + p.width + p.size; }
  }
  if (s.partNumbers || s.arrows) {
    const str = s.partNumbers ? String(run.id) : '';
    const parts = (z) => {
      const tw = str ? textWidth(str, z) : 0, aw = s.arrows ? 1.6 * z : 0;
      return { tw, aw, gap: str && aw ? z * 0.6 : 0 };
    };
    const p = place((z) => { const q = parts(z); return q.tw + q.gap + q.aw; }, cursor, 1);
    if (!p) lost = true;
    else {
      const q = parts(p.size);
      if (str) engrave.push(...textStrokes(str, p.u, textTop(p.size), p.size));
      if (q.aw) engrave.push(...arrowStrokes(p.u + q.tw + q.gap, textTop(p.size), q.aw, p.size));
      cursor = p.u + p.width + p.size;
    }
  }
  if (s.partNumbers && run.joinEnd) {
    const str = `J${run.joinEnd}`;
    const p = place((z) => textWidth(str, z), L - 1, -1, cursor);
    if (!p) lost = true; else engrave.push(...textStrokes(str, p.u, textTop(p.size), p.size));
  }
  if (lost) warnings.push(`strip ${run.id}: too low for all of its labels`);
  if (s.bendLines) {
    for (const c of cs) engrave.push({ xs: [c, c], ys: [-nch - 0.4, -(hAt(c) - nch - 0.4)] });
  }

  let y1 = -Infinity, yTop = Infinity, x0 = Infinity, x1 = -Infinity;
  for (let i = 0; i < cut.xs.length; i++) {
    x0 = Math.min(x0, cut.xs[i]); x1 = Math.max(x1, cut.xs[i]);
    yTop = Math.min(yTop, cut.ys[i]); y1 = Math.max(y1, cut.ys[i]);
  }
  return { id: run.id, outline, cut, engrave, bbox: { x0, y0: yTop, x1, y1 }, warnings };
}
