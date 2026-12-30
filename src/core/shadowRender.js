// The shadow check: cast the finished walls' real shadows and compare them
// with the image.
//
// The heights were found one boundary point at a time; this checks the
// result as a whole, from the walls actually built (after minH, the gaps,
// dropped strips, capped heights and smoothing). Each pair of neighboring
// wall points is a flat vertical quad; its shadow on the floor is the quad
// through the two base points and the two top points projected from the light:
//
//   point light:   Q = L + (P - L) * Lz / (Lz - h)      (in xy)
//   directional:   Q = P + (h / tan e) * d
//
// A plane quad below a point light projects to a convex quad, so a convex
// scanline fill is exact. The floor's shadow is the UNION of every wall's own
// shadow -- a floor point is dark if anything blocks its view of the light --
// so this union is the true floor shadow, walls shading walls included. (What
// it leaves out is shadow falling ON walls, which the floor never sees.)

import { shadowDir, shadowFor } from './shadowHeight.js';
import { toneScore } from './screen.js';

/** Fill a convex polygon (mm) into mask at pixel centers. */
function fillConvex(mask, w, h, dpx, xs, ys) {
  let y0 = Infinity, y1 = -Infinity;
  for (const y of ys) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const j0 = Math.max(0, Math.ceil(y0 / dpx - 0.5)), j1 = Math.min(h - 1, Math.floor(y1 / dpx - 0.5));
  const n = xs.length;
  for (let j = j0; j <= j1; j++) {
    const yc = (j + 0.5) * dpx;
    let a = Infinity, b = -Infinity;
    for (let i = 0; i < n; i++) {
      const k = (i + 1) % n;
      const ya = ys[i], yb = ys[k];
      if ((ya <= yc && yb >= yc) || (yb <= yc && ya >= yc)) {
        if (ya === yb) { a = Math.min(a, xs[i], xs[k]); b = Math.max(b, xs[i], xs[k]); continue; }
        const x = xs[i] + ((yc - ya) / (yb - ya)) * (xs[k] - xs[i]);
        a = Math.min(a, x); b = Math.max(b, x);
      }
    }
    if (!(b >= a)) continue;
    const i0 = Math.max(0, Math.ceil(a / dpx - 0.5)), i1 = Math.min(w - 1, Math.floor(b / dpx - 0.5));
    for (let i = i0; i <= i1; i++) mask[j * w + i] = 1;
  }
}

/** Where the top of a wall of height hh at (x, y) casts onto the floor. */
export function topShadow(light, x, y, hh, far) {
  if (!(hh > 0)) return [x, y];
  const d = shadowDir(light, x, y);
  if (!d) return [x, y];
  const t = Math.min(far, shadowFor(light, d.r, hh));
  return [x + t * d.dx, y + t * d.dy];
}

/**
 * @param {Array<{xs, ys, h}>} walls
 * @param {object} light  shadowHeight.makeLight
 * @param {{w, h, dpx, W, H}} grid
 * @returns {Uint8Array} 1 = in shadow
 */
export function renderShadow(walls, light, grid) {
  const { w, h, dpx } = grid;
  const far = 4 * Math.hypot(grid.W, grid.H);
  const mask = new Uint8Array(w * h);
  for (const run of walls) {
    const n = run.xs.length;
    let prev = topShadow(light, run.xs[0], run.ys[0], run.h[0], far);
    for (let i = 0; i + 1 < n; i++) {
      const next = topShadow(light, run.xs[i + 1], run.ys[i + 1], run.h[i + 1], far);
      fillConvex(mask, w, h, dpx,
        [run.xs[i], run.xs[i + 1], next[0], prev[0]],
        [run.ys[i], run.ys[i + 1], next[1], prev[1]]);
      prev = next;
    }
  }
  return mask;
}

/**
 * Shadow vs target.
 *   iou     |S and T| / |S or T|: 1 is a perfect match
 *   missed  black the walls fail to shade, as a fraction of the black
 *   extra   shade where the image is white, as a fraction of the black
 */
export function compareShadow(shadow, target) {
  let both = 0, either = 0, t = 0, missed = 0, extra = 0;
  for (let i = 0; i < target.length; i++) {
    const a = shadow[i], b = target[i];
    if (a && b) both++;
    if (a || b) either++;
    if (b) t++;
    if (b && !a) missed++;
    if (a && !b) extra++;
  }
  return {
    iou: either ? both / either : 1,
    missed: t ? missed / t : 0,
    extra: t ? extra / t : 0,
    darkPx: t,
  };
}

/**
 * A shadow judged the way its tone mode is: black for black (IoU) in threshold
 * mode, by averaged tone (screen.js toneScore) for a line screen. The measure
 * the mode does not use is NaN.
 * @param {{dark, gray?, field?, w, h, dpx}} M
 * @param {ArrayLike<number>} shadow  1 (or a fraction, for a soft shadow) = shaded
 * @param {object} s  merged settings (toneMode, and toneScore's)
 */
export function judgeShadow(M, shadow, s) {
  if (s.toneMode === 'lines') {
    const t = toneScore(M, shadow, s);
    return { iou: NaN, missed: NaN, extra: NaN, toneErr: t.toneErr, toneBias: t.toneBias };
  }
  return { ...compareShadow(shadow, M.dark), toneErr: NaN, toneBias: NaN };
}

/** Whether score a is worse than score b, by the measure its tone mode uses. */
export const worseScore = (a, b) => (isNaN(a.iou) ? a.toneErr > b.toneErr : a.iou < b.iou);
