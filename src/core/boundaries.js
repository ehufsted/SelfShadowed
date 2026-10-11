// The black/white boundaries, as closed loops in mm, evenly resampled.
//
// The field's 0.5 contour (marching squares, core/contour.js), with the
// half-pixel staircase simplified away, then resampled to `step` so every later
// stage can treat arc length and index as the same thing.
//
// The raster's outside counts as white, so black touching the image edge is
// closed off by a stretch of loop running along the edge. Those points are
// flagged `border`: with frame walls off no wall stands there.

import { traceLoops, simplifyLoop } from './contour.js';
import { resampleClosed } from './geometry.js';
import { LEVEL, sampleField } from './shadowHeight.js';

/**
 * @param {{w,h,dpx,field}} M  from mask.js
 * @param {number} step  resample spacing, mm
 * @param {number} minLen  loops shorter than this are dropped
 * @returns {Array<{xs, ys, step, perimeter, border:Uint8Array}>}
 */
export function traceBoundaries(M, step, minLen = 0) {
  const { w, h, dpx } = M;
  const raw = traceLoops(M.field, w, h, LEVEL);
  const loops = [];
  for (const L of raw) {
    const simp = simplifyLoop(L.xs, L.ys, 0.3);
    const xs = simp.xs.map((x) => x * dpx), ys = simp.ys.map((y) => y * dpx);
    const r0 = resampleClosed(xs, ys, step);
    const sm = smoothClosed(r0.xs, r0.ys, (0.6 * dpx) / r0.step);
    const r = resampleClosed(sm.xs, sm.ys, step);
    const n = r.xs.length, border = new Uint8Array(n);
    // the perimeter the strips will have: chords between the final samples
    r.perimeter = 0;
    for (let i = 0; i < n; i++) r.perimeter += Math.hypot(r.xs[(i + 1) % n] - r.xs[i], r.ys[(i + 1) % n] - r.ys[i]);
    if (r.perimeter < minLen) continue;
    const lo = 0.75 * dpx, hiX = (w - 0.75) * dpx, hiY = (h - 0.75) * dpx;
    for (let i = 0; i < n; i++) {
      const x = r.xs[i], y = r.ys[i];
      border[i] = x < lo || y < lo || x > hiX || y > hiY ? 1 : 0;
    }
    loops.push({ ...r, border });
  }
  return loops;
}

/**
 * Gaussian smoothing of a closed loop's points, sigma in samples. What simplify
 * leaves of the raster's staircase still zigzags by a fraction of a pixel, and
 * a zigzag is longer than the curve it follows -- by several percent on a
 * diagonal, which a strip would inherit: its tabs would come out farther apart
 * than the slots they must reach. Smoothing over about a pixel takes the
 * zigzag out and moves a real curve by only sigma^2 / 2R.
 */
export function smoothClosed(xs, ys, sigma) {
  const n = xs.length;
  if (!(sigma > 0) || n < 5) return { xs, ys };
  const r = Math.min(Math.floor((n - 1) / 2), Math.ceil(3 * sigma));
  const k = [];
  let ks = 0;
  for (let i = -r; i <= r; i++) { const v = Math.exp(-(i * i) / (2 * sigma * sigma)); k.push(v); ks += v; }
  const ox = new Float64Array(n), oy = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sx = 0, sy = 0;
    for (let j = -r; j <= r; j++) {
      const q = (((i + j) % n) + n) % n;
      sx += xs[q] * k[j + r]; sy += ys[q] * k[j + r];
    }
    ox[i] = sx / ks; oy[i] = sy / ks;
  }
  return { xs: ox, ys: oy };
}

/** Unit normal toward the black at every point of a closed loop. */
export function darkNormals(M, xs, ys, side = whiteSide(M, xs, ys)) {
  const n = xs.length, out = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n, b = (i + 1) % n;
    const tx = xs[b] - xs[a], ty = ys[b] - ys[a], L = Math.hypot(tx, ty) || 1;
    // left normal (ty, -tx) points to white when side > 0
    out[i] = [(-side * ty) / L, (side * tx) / L];
  }
  return out;
}

/**
 * Which way is white? +1 if the white side is on the LEFT of the loop's
 * direction of travel as seen on the plan (y down: left of (1,0) is (0,-1)),
 * -1 if on the right. Marching squares keeps the dark side consistent, but this
 * measures rather than trusts it: a majority vote over the loop.
 */
export function whiteSide(M, xs, ys) {
  const n = xs.length, eps = 0.75 * M.dpx;
  let vote = 0;
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n, b = (i + 1) % n;
    const tx = xs[b] - xs[a], ty = ys[b] - ys[a], L = Math.hypot(tx, ty) || 1;
    const lx = ty / L, ly = -tx / L;     // left normal on the plan
    const fl = sampleField(M, xs[i] + eps * lx, ys[i] + eps * ly);
    const fr = sampleField(M, xs[i] - eps * lx, ys[i] - eps * ly);
    vote += Math.sign(fl - fr);
  }
  return vote >= 0 ? 1 : -1;
}
