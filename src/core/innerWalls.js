// Inner walls: where a wall is capped at maxH, its shadow stops short, at a
// tip line inside the black. A second wall standing just behind that line --
// inside the first shadow -- carries the shade on: its own height is measured
// from where it stands, exactly like a boundary wall's (and if that is capped
// too, the same again, a layer deeper).
//
// AN INNER WALL'S PATH IS FREE. It need not follow the tip line, only cross
// every ray of the capped stretch somewhere within the first shadow (no
// farther than the tip, or a gap opens), and stay in the black. So the tip
// line is simplified (Douglas-Peucker) and pulled back toward the light by
// `overlap`; the result is straight runs with a few clean folds, far easier
// to bend and seat than a copy of the boundary's wiggles. The path is checked
// -- every ray must meet it before its tip, every point of it must be black
// -- and the tolerance halved until it passes.
//
// An inner wall's lit side faces the light; like every wall it runs with that
// side on its left (segments.js), so strip.js engraves its shadow face.

import { makeRun, pointAt } from './geometry.js';
import { LEVEL, sampleField, shadowDir, shadowFor, shadowLength, heightFor } from './shadowHeight.js';

const MAX_LAYERS = 4;

/** Douglas-Peucker on an open polyline, both ends kept. */
export function simplifyOpen(xs, ys, tol) {
  const n = xs.length;
  if (n <= 2) return { xs: xs.slice(), ys: ys.slice() };
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = xs[a], ay = ys[a], ex = xs[b] - ax, ey = ys[b] - ay, L2 = ex * ex + ey * ey;
    let worst = -1, wi = -1;
    for (let i = a + 1; i < b; i++) {
      let t = L2 > 0 ? ((xs[i] - ax) * ex + (ys[i] - ay) * ey) / L2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = (ax + t * ex - xs[i]) ** 2 + (ay + t * ey - ys[i]) ** 2;
      if (d > worst) { worst = d; wi = i; }
    }
    if (worst > tol * tol) { keep[wi] = 1; stack.push([a, wi], [wi, b]); }
  }
  const ox = [], oy = [];
  for (let i = 0; i < n; i++) if (keep[i]) { ox.push(xs[i]); oy.push(ys[i]); }
  return { xs: ox, ys: oy };
}

/** Distance along ray (px, py) + t (dx, dy) to its first crossing of a polyline, or Infinity. */
function rayHit(px, py, dx, dy, P) {
  let best = Infinity;
  for (let k = 0; k + 1 < P.xs.length; k++) {
    const ax = P.xs[k], ay = P.ys[k], ex = P.xs[k + 1] - ax, ey = P.ys[k + 1] - ay;
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((ax - px) * ey - (ay - py) * ex) / den;
    const u = ((ax - px) * dy - (ay - py) * dx) / den;
    if (u >= -1e-9 && u <= 1 + 1e-9 && t >= 0 && t < best) best = t;
  }
  return best;
}

/**
 * The inner wall behind one capped stretch, as a polyline, or null.
 * @param {Array<{x, y, dx, dy, tc}>} rays  the stretch's points, their shadow
 *        directions and capped shadow lengths
 */
function innerPath(M, light, rays, s) {
  const ov = s.stepOverlapMm > 0 ? Math.max(0.5, s.stepOverlapMm) : 0.5;
  // the tip line, pulled back by the overlap
  const tx = rays.map((r) => r.x + (r.tc - ov) * r.dx), ty = rays.map((r) => r.y + (r.tc - ov) * r.dy);
  const black = (P) => {
    for (let k = 0; k + 1 < P.xs.length; k++) {
      const L = Math.hypot(P.xs[k + 1] - P.xs[k], P.ys[k + 1] - P.ys[k]), n = Math.max(1, Math.ceil(L / (0.5 * M.dpx)));
      for (let i = 0; i <= n; i++) {
        const x = P.xs[k] + ((P.xs[k + 1] - P.xs[k]) * i) / n, y = P.ys[k] + ((P.ys[k + 1] - P.ys[k]) * i) / n;
        if (sampleField(M, x, y) >= LEVEL) return false;
      }
    }
    return true;
  };
  // every ray meets the path past the boundary and no farther than its tip
  const covers = (P) => rays.every((r) => { const t = rayHit(r.x, r.y, r.dx, r.dy, P); return t <= r.tc + 1e-6 && t > 0.25 * M.dpx; });
  for (let tol = s.innerSimplifyMm; tol >= 0.25; tol /= 2) {
    const P = simplifyOpen(tx, ty, tol);
    // a straightened path passes beyond the tip line where that line bowed
    // toward the light: move it back toward the light by the worst overshoot
    let over = 0;
    for (const r of rays) over = Math.max(over, rayHit(r.x, r.y, r.dx, r.dy, P) - (r.tc - ov));
    if (!isFinite(over)) continue;
    if (over > 0) {
      for (let k = 0; k < P.xs.length; k++) {
        const d = shadowDir(light, P.xs[k], P.ys[k]);
        if (d) { P.xs[k] -= (over + 1e-6) * d.dx; P.ys[k] -= (over + 1e-6) * d.dy; }
      }
    }
    if (covers(P) && black(P)) return P;
  }
  const raw = { xs: tx, ys: ty };
  return black(raw) ? raw : null;
}

/** Stretches of a run where its height is held at maxH (index ranges). */
function cappedStretches(run, maxH) {
  const out = [];
  let a = -1;
  for (let i = 0; i <= run.h.length; i++) {
    const c = i < run.h.length && run.h[i] >= maxH - 1e-9;
    if (c && a < 0) a = i;
    if (!c && a >= 0) { if (i - a >= 2) out.push([a, i - 1]); a = -1; }
  }
  return out;
}

/**
 * Inner walls for every capped stretch of `runs`, layer by layer.
 * @returns {Array} new runs ({xs, ys, s, L, h, inner: layer, joinStart, joinEnd}),
 *          ids not yet assigned
 */
export function innerWalls(M, light, runs, s, maxLen = Infinity) {
  const out = [];
  let layer = runs;
  for (let depth = 1; depth <= MAX_LAYERS && layer.length; depth++) {
    const next = [];
    for (const run of layer) {
      for (const [a, b] of cappedStretches(run, s.maxH)) {
        const rays = [];
        for (let i = a; i <= b; i++) {
          const d = shadowDir(light, run.xs[i], run.ys[i]);
          if (d) rays.push({ x: run.xs[i], y: run.ys[i], dx: d.dx, dy: d.dy, tc: shadowFor(light, d.r, s.maxH) });
        }
        if (rays.length < 2) continue;
        const P = innerPath(M, light, rays, s);
        if (!P) continue;
        // resample, measure, trim what needs no wall
        const path = makeRun(P.xs, P.ys);
        const n = Math.max(2, Math.ceil(path.L / Math.min(0.5, M.dpx)));
        const xs = [], ys = [], hs = [];
        for (let k = 0; k <= n; k++) {
          const [x, y] = pointAt(path, (path.L * k) / n);
          const d = shadowDir(light, x, y);
          const t = d ? shadowLength(M, x, y, d.dx, d.dy) : 0;
          xs.push(x); ys.push(y); hs.push(Math.min(s.maxH, d ? heightFor(light, d.r, t) : 0));
        }
        let i0 = 0, i1 = hs.length - 1;
        while (i0 < i1 && hs[i0] < s.minH) i0++;
        while (i1 > i0 && hs[i1] < s.minH) i1--;
        if (i1 - i0 < 1) continue;
        let X = xs.slice(i0, i1 + 1), Y = ys.slice(i0, i1 + 1), H = hs.slice(i0, i1 + 1);
        for (let k = 0; k < H.length; k++) H[k] = Math.max(H[k], s.minH);   // a dip inside is bridged
        // lit side (toward the light) on the left: left normal (ty, -tx) . toward-light > 0
        const mx = X[X.length >> 1], my = Y[Y.length >> 1], d = shadowDir(light, mx, my);
        const tx = X[X.length - 1] - X[0], ty = Y[Y.length - 1] - Y[0];
        if (d && ty * -d.dx + -tx * -d.dy < 0) { X = X.reverse(); Y = Y.reverse(); H = H.reverse(); }
        const whole = makeRun(X, Y);
        if (whole.L < s.minRunMm) continue;
        // longer than the stock: equal pieces, cut at vertices (with room for
        // the snap), each joined to the next (the caller numbers the joins)
        let gMax = 0;
        for (let k = 1; k < whole.s.length; k++) gMax = Math.max(gMax, whole.s[k] - whole.s[k - 1]);
        const pieces = Math.max(1, Math.ceil(whole.L / Math.max(maxLen / 2, maxLen - gMax) - 1e-9));
        let a0 = 0;
        for (let p = 1; p <= pieces; p++) {
          let b0 = X.length - 1;
          if (p < pieces) { b0 = a0 + 1; while (b0 < X.length - 2 && whole.s[b0 + 1] <= (p * whole.L) / pieces) b0++; }
          next.push({
            ...makeRun(X.slice(a0, b0 + 1), Y.slice(a0, b0 + 1)), h: Float64Array.from(H.slice(a0, b0 + 1)),
            inner: depth, loop: -1, joinStart: null, joinEnd: null, joinsNext: p < pieces,
          });
          a0 = b0;
        }
      }
    }
    out.push(...next);
    layer = next;
  }
  return out;
}
