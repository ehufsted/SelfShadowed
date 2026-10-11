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
