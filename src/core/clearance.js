// Walls that would run into each other.
//
// Every wall stands centered on its boundary, wallT thick. Where two walls'
// center lines come closer than wallT + slotClear (the room a wall needs to go
// into its slots and be bent), they collide -- typically across a white gap
// thinner than the metal, where both sides are lit. Slot overlaps are caught
// by groundSheet.js; this catches the walls themselves, tabs or not.
//
// A wall is also checked against itself, away from its own neighborhood (a
// U-turn around a thin white slit). Walls MEANT to meet are not clashes: the two
// pieces of a split wall at their shared join, and a wall that runs all the way
// round to its own start.

/**
 * @param {Array<{id, xs, ys, s}>} runs
 * @param {{wallT, slotClear}} s
 * @returns {Array<{a, b, x, y, d}>} one entry per colliding stretch: strip ids,
 *          where (the closest point, mm) and how close (center to center)
 */
export function wallClashes(runs, s) {
  const need = s.wallT + s.slotClear, reach = 4 * need + 1;
  // within `reach` (along both walls) of a join the two strips share
  const atJoin = (r, m, q, n) => {
    for (const [jr, er] of [[r.joinStart, 0], [r.joinEnd, r.L]]) {
      if (jr == null) continue;
      for (const [jq, eq] of [[q.joinStart, 0], [q.joinEnd, q.L]]) {
        if (jq === jr && !(r === q && er === eq) && Math.abs(r.s[m] - er) + Math.abs(q.s[n] - eq) < reach) return true;
      }
    }
    return false;
  };
  const cell = Math.max(need, 0.5);
  const grid = new Map();
  const key = (x, y) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  runs.forEach((r, ri) => {
    for (let m = 0; m < r.xs.length; m++) {
      const k = key(r.xs[m], r.ys[m]);
      (grid.get(k) || grid.set(k, []).get(k)).push([ri, m]);
    }
  });
  // closest approach per (strip pair, 5 mm stretch of the first strip)
  const found = new Map();
  runs.forEach((r, ri) => {
    for (let m = 0; m < r.xs.length; m++) {
      const x = r.xs[m], y = r.ys[m];
      const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
      for (let i = cx - 1; i <= cx + 1; i++) for (let j = cy - 1; j <= cy + 1; j++) {
        for (const [rj, n] of grid.get(`${i},${j}`) || []) {
          if (rj < ri) continue;
          // along the same wall, only points far apart along it count
          if (rj === ri && (n <= m || r.s[n] - r.s[m] < reach)) continue;
          const q = runs[rj];
          if (atJoin(r, m, q, n)) continue;
          const d = Math.hypot(q.xs[n] - x, q.ys[n] - y);
          if (d >= need) continue;
          const k = `${ri},${rj},${Math.floor(r.s[m] / 5)}`;
          const f = found.get(k);
          if (!f || d < f.d) found.set(k, { a: r.id, b: q.id, x: (x + q.xs[n]) / 2, y: (y + q.ys[n]) / 2, d });
        }
      }
    }
  });
  return [...found.values()].sort((p, q) => p.d - q.d || p.a - q.a || p.b - q.b);
}
