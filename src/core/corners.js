// Sharp corners along a strip: where the metal has to be folded rather than
// curved by hand. Each gets bend notches (strip.js) so the fold lands exactly
// where the boundary turns.
//
// The image's corners do not reach the strip sharp: the mask's blur and the
// boundary's smoothing round each one over a few pixels (a 72-degree corner
// of the star sample is spread over 2.5 mm). So a corner is measured as the
// TOTAL heading change over a window wide enough to hold that rounding --
// the sum of the turns at every vertex within `span` -- and one is declared
// where that total peaks above cornerDeg. Its position is the turn-weighted
// centroid of the window, i.e. the middle of the rounded corner.
//
// A smooth curve of radius R turns span / R over the window, so curves
// tighter than about span / cornerDeg in radius also get bends -- fine for
// thin metal, which would need to be folded there anyway.

export const cornerSpan = (dpx) => Math.max(2, 8 * dpx);

/** |turn| at each vertex of an open polyline, degrees (0 at the ends). */
export function vertexTurns(run) {
  const { xs, ys } = run, n = xs.length, d = new Float64Array(n);
  for (let i = 1; i + 1 < n; i++) {
    const ax = xs[i] - xs[i - 1], ay = ys[i] - ys[i - 1], bx = xs[i + 1] - xs[i], by = ys[i + 1] - ys[i];
    if (Math.hypot(ax, ay) < 1e-12 || Math.hypot(bx, by) < 1e-12) continue;
    d[i] = (Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by)) * 180) / Math.PI;
  }
  return d;
}

/**
 * @param {{xs, ys, s, L}} run
 * @param {number} dpx  raster pixel size, mm
 * @returns {Array<{u:number, deg:number}>}
 */
export function findCorners(run, dpx, cornerDeg, notchMm) {
  const n = run.xs.length, s = run.s, half = cornerSpan(dpx) / 2;
  const d = vertexTurns(run);
  // windowed sums, two pointers
  const W = new Float64Array(n);
  let lo = 0, hi = 0, acc = 0;
  for (let i = 0; i < n; i++) {
    while (hi < n && s[hi] <= s[i] + half) acc += d[hi++];
    while (s[lo] < s[i] - half) acc -= d[lo++];
    W[i] = acc;
  }
  const out = [];
  let lastU = -Infinity;
  for (let i = 0; i < n; i++) {
    if (W[i] < cornerDeg) continue;
    // a local maximum of the windowed turn (the first of a plateau)
    if ((i > 0 && W[i - 1] >= W[i]) || (i + 1 < n && W[i + 1] > W[i])) continue;
    let ws = 0, us = 0;
    for (let j = 0; j < n; j++) if (Math.abs(s[j] - s[i]) <= half) { ws += d[j]; us += d[j] * s[j]; }
    const u = us / ws;
    if (u - lastU < 2 * half) continue;                         // one corner per window
    if (u < notchMm + 0.5 || u > run.L - notchMm - 0.5) continue;
    out.push({ u, deg: W[i] });
    lastU = u;
  }
  return out;
}
