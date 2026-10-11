// Polylines in mm: arc length, resampling, interpolation, projection, and the
// chord-based turning measure that tabs and corners are judged by.
//
// A RUN is an open polyline {xs, ys, s, L}: s[i] the arc length at vertex i,
// L = s[n-1].

/** Cumulative arc length of an open polyline. */
export function cumLength(xs, ys) {
  const n = xs.length, s = new Float64Array(n);
  for (let i = 1; i < n; i++) s[i] = s[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]);
  return s;
}

/**
 * A closed loop resampled to evenly spaced points (spacing as close to `step`
 * as divides the perimeter). The closing point is not repeated.
 */
export function resampleClosed(xs, ys, step) {
  const n0 = xs.length;
  const c = new Float64Array(n0 + 1);   // arc length at vertex i, c[n0] = perimeter
  for (let i = 0; i < n0; i++) {
    const j = (i + 1) % n0;
    c[i + 1] = c[i] + Math.hypot(xs[j] - xs[i], ys[j] - ys[i]);
  }
  const P = c[n0];
  const n = Math.max(8, Math.round(P / step));
  const d = P / n;
  const ox = new Float64Array(n), oy = new Float64Array(n);
  let e = 0;
  for (let k = 0; k < n; k++) {
    const u = k * d;
    while (e < n0 - 1 && c[e + 1] < u) e++;
    const len = c[e + 1] - c[e];
    const t = len > 0 ? Math.min(1, Math.max(0, (u - c[e]) / len)) : 0;
    const j = (e + 1) % n0;
    ox[k] = xs[e] + t * (xs[j] - xs[e]);
    oy[k] = ys[e] + t * (ys[j] - ys[e]);
  }
  return { xs: ox, ys: oy, step: d, perimeter: P };
}

/** Index i with s[i] <= u < s[i+1] (clamped). */
function seg(s, u) {
  let lo = 0, hi = s.length - 1;
  if (u <= 0) return 0;
  if (u >= s[hi]) return Math.max(0, hi - 1);
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (s[m] <= u) lo = m; else hi = m;
  }
  return lo;
}

/** Point at arc length u along a run, clamped to its ends. */
export function pointAt(run, u) {
  const { xs, ys, s } = run;
  if (xs.length === 1) return [xs[0], ys[0]];
  const i = seg(s, u);
  const len = s[i + 1] - s[i];
  const t = len > 0 ? Math.min(1, Math.max(0, (u - s[i]) / len)) : 0;
  return [xs[i] + t * (xs[i + 1] - xs[i]), ys[i] + t * (ys[i + 1] - ys[i])];
}

/** Value of a per-vertex array at arc length u (linear). */
export function valueAt(run, arr, u) {
  const { s } = run;
  if (arr.length === 1) return arr[0];
  const i = seg(s, u);
  const len = s[i + 1] - s[i];
  const t = len > 0 ? Math.min(1, Math.max(0, (u - s[i]) / len)) : 0;
  return arr[i] + t * (arr[i + 1] - arr[i]);
}

/** Unit tangent of the chord from u - span/2 to u + span/2. */
export function chordTangent(run, u, span) {
  const a = pointAt(run, u - span / 2), b = pointAt(run, u + span / 2);
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
  return [dx / L, dy / L];
}

const angleBetween = (ax, ay, bx, by) => Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));

/**
 * How much the run turns across [u - span/2, u + span/2], in degrees: the sum of
 * |heading change| between `k` equal chords. Chords, not vertices, so the
 * half-pixel staircase a raster contour leaves does not add up into a false
 * curve, while an S-bend (whose net turn is zero) still counts both of its turns.
 * The window is clipped to the run.
 */
export function chordTurn(run, u, span, k = 4) {
  const a = Math.max(0, u - span / 2), b = Math.min(run.L, u + span / 2);
  if (b - a <= 1e-9) return 0;
  let total = 0, px = null, py = null;
  let prev = pointAt(run, a);
  for (let i = 1; i <= k; i++) {
    const p = pointAt(run, a + ((b - a) * i) / k);
    const dx = p[0] - prev[0], dy = p[1] - prev[1];
    if (Math.hypot(dx, dy) > 1e-12) {
      if (px !== null) total += angleBetween(px, py, dx, dy);
      px = dx; py = dy;
    }
    prev = p;
  }
  return (total * 180) / Math.PI;
}

/** Nearest point on a run to (x, y): {u, d}. */
export function project(run, x, y) {
  const { xs, ys, s } = run;
  let best = { u: 0, d: Infinity };
  for (let i = 0; i + 1 < xs.length; i++) {
    const ex = xs[i + 1] - xs[i], ey = ys[i + 1] - ys[i];
    const L2 = ex * ex + ey * ey;
    let t = L2 > 0 ? ((x - xs[i]) * ex + (y - ys[i]) * ey) / L2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = Math.hypot(xs[i] + t * ex - x, ys[i] + t * ey - y);
    if (d < best.d) best = { u: s[i] + t * (s[i + 1] - s[i]), d };
  }
  return best;
}

/** Make a run object (with s and L) from coordinate arrays. */
export function makeRun(xs, ys) {
  const s = cumLength(xs, ys);
  return { xs: Float64Array.from(xs), ys: Float64Array.from(ys), s, L: s[s.length - 1] || 0 };
}

/** A spatial hash of points {x, y, value}, for nearest-point queries (value of the nearest within r, or null). */
export function pointGrid(cell) {
  const map = new Map();
  const key = (x, y) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  return {
    add(x, y, v) { const k = key(x, y); (map.get(k) || map.set(k, []).get(k)).push([x, y, v]); },
    nearest(x, y, r) {
      let best = null, bd = r;
      const cx = Math.floor(x / cell), cy = Math.floor(y / cell), reach = Math.ceil(r / cell);
      for (let i = cx - reach; i <= cx + reach; i++) for (let j = cy - reach; j <= cy + reach; j++) {
        for (const p of map.get(`${i},${j}`) || []) {
          const d = Math.hypot(p[0] - x, p[1] - y);
          if (d <= bd) { bd = d; best = p[2]; }
        }
      }
      return best;
    },
  };
}

/** Do segments a-b and c-d cross (properly or touching)? */
export function segmentsCross(ax, ay, bx, by, cx, cy, dx, dy) {
  const o = (px, py, qx, qy, rx, ry) => Math.sign((qx - px) * (ry - py) - (qy - py) * (rx - px));
  const o1 = o(ax, ay, bx, by, cx, cy), o2 = o(ax, ay, bx, by, dx, dy);
  const o3 = o(cx, cy, dx, dy, ax, ay), o4 = o(cx, cy, dx, dy, bx, by);
  return o1 !== o2 && o3 !== o4;
}

/**
 * Where to cut a polyline (cumulative arc lengths `cum`) into pieces no longer
 * than maxLen: vertex indices [0, ..., n-1]. Each cut snaps to the last vertex
 * at or before an equal division of the length, so a piece can run one
 * segment past L / pieces: the count leaves room for that.
 */
export function splitCuts(cum, maxLen) {
  const n = cum.length, L = cum[n - 1];
  let gMax = 0;
  for (let q = 1; q < n; q++) gMax = Math.max(gMax, cum[q] - cum[q - 1]);
  const pieces = Math.max(1, Math.ceil(L / Math.max(maxLen / 2, maxLen - gMax) - 1e-9));
  const cut = [0];
  for (let p = 1; p < pieces; p++) {
    const want = (p * L) / pieces;
    let q = cut[cut.length - 1] + 1;
    while (q < n - 2 && cum[q + 1] <= want) q++;
    cut.push(q);
  }
  cut.push(n - 1);
  return cut;
}
