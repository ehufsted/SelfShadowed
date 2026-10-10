// Closed polygons {xs, ys} in mm, y down. Signed shoelace area: positive is
// clockwise on screen.

export function polyArea(P) {
  const { xs, ys } = P, n = xs.length;
  let a = 0;
  for (let i = 0; i < n; i++) {
    const j = i + 1 === n ? 0 : i + 1;
    a += xs[i] * ys[j] - xs[j] * ys[i];
  }
  return a / 2;
}

export function polyPerimeter(P) {
  const { xs, ys } = P, n = xs.length;
  let L = 0;
  for (let i = 0; i < n; i++) {
    const j = i + 1 === n ? 0 : i + 1;
    L += Math.hypot(xs[j] - xs[i], ys[j] - ys[i]);
  }
  return L;
}

export function polyBounds(P) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < P.xs.length; i++) {
    x0 = Math.min(x0, P.xs[i]); x1 = Math.max(x1, P.xs[i]);
    y0 = Math.min(y0, P.ys[i]); y1 = Math.max(y1, P.ys[i]);
  }
  return { x0, y0, x1, y1 };
}

export const translatePoly = (P, dx, dy) => ({
  xs: Array.from(P.xs, (x) => x + dx), ys: Array.from(P.ys, (y) => y + dy),
});

/** Even-odd point in polygon. */
export function pointInPoly(P, x, y) {
  let c = false;
  const { xs, ys } = P;
  for (let i = 0, n = xs.length, j = n - 1; i < n; j = i++) {
    if ((ys[i] > y) !== (ys[j] > y) && x < ((xs[j] - xs[i]) * (y - ys[i])) / (ys[j] - ys[i]) + xs[i]) c = !c;
  }
  return c;
}

/**
 * Do two CONVEX polygons overlap (with positive area)? Separating-axis test on
 * every edge normal of both. Touching counts as apart.
 */
export function convexOverlap(A, B, eps = 1e-9) {
  for (const P of [A, B]) {
    const n = P.xs.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const nx = -(P.ys[j] - P.ys[i]), ny = P.xs[j] - P.xs[i];
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (let k = 0; k < A.xs.length; k++) { const d = nx * A.xs[k] + ny * A.ys[k]; a0 = Math.min(a0, d); a1 = Math.max(a1, d); }
      for (let k = 0; k < B.xs.length; k++) { const d = nx * B.xs[k] + ny * B.ys[k]; b0 = Math.min(b0, d); b1 = Math.max(b1, d); }
      const L = Math.hypot(nx, ny) || 1;
      if (a1 <= b0 + eps * L || b1 <= a0 + eps * L) return false;
    }
  }
  return true;
}
