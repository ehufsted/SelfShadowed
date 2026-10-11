// Grid inner walls: instead of following each short shadow's tip, inner walls
// stand on one global grid perpendicular to the light, spaced so each wall's
// shadow at maxH just reaches the next wall's foot -- they never shade each
// other, and together they carry the shade on as far as any black runs.
//
//   directional   straight lines across the light's direction, every
//                 S = maxH / tan(elev) - overlap
//   point         circles round the light's foot; a wall at radius r and
//                 height maxH shades to r Lz / (Lz - maxH), so
//                 r[k+1] = r[k] Lz / (Lz - maxH) - overlap  (spacing grows)
//
// Why one global grid still covers: a capped wall's shadow is exactly one
// spacing long (directional), or reaches r Lz / (Lz - maxH) (point), so
// whatever grid line comes next behind it is inside its shadow.
//
// WHERE. Only where the boundary walls' shade falls short because they are
// capped: the DEFICIT is what the boundary walls would shade at their needed
// heights but do not at their capped ones. A grid point gets a wall when it
// is black, clear of every boundary wall, and some deficit lies along its ray
// between it and the next grid line (before the ray leaves the black). The
// marked stretches of each grid line become walls (innerWalls.wallAlong:
// heights measured where they stand, trimmed, oriented, split for the stock).

import { LEVEL, sampleField, shadowDir } from './shadowHeight.js';
import { renderShadow } from './shadowRender.js';
import { wallAlong, innerOverlap } from './innerWalls.js';
import { pointGrid } from './geometry.js';

/** The grid: each line as {pts:[[x, y]...], next(x, y) -> distance along the ray to the next line}. */
function gridLines(M, light, s, ov, step) {
  const { W, H } = M;
  const lines = [];
  if (light.type === 'dir') {
    const S = s.maxH / light.tanE - ov;
    if (!(S > 1)) return lines;
    const dx = light.dx, dy = light.dy, nx = -dy, ny = dx;
    const cs = [[0, 0], [W, 0], [W, H], [0, H]];
    const p = cs.map(([x, y]) => x * dx + y * dy), q = cs.map(([x, y]) => x * nx + y * ny);
    const q0 = Math.min(...q), q1 = Math.max(...q);
    // global anchor: lines at p = k S, k an integer
    for (let k = Math.floor(Math.min(...p) / S); k * S <= Math.max(...p); k++) {
      const pts = [];
      for (let t = q0; t <= q1; t += step) pts.push([k * S * dx + t * nx, k * S * dy + t * ny]);
      lines.push({ pts, next: () => S, closed: false });
    }
  } else {
    if (!(light.z > s.maxH)) return lines;
    const grow = (r) => (r * light.z) / (light.z - s.maxH) - ov;
    const cs = [[0, 0], [W, 0], [W, H], [0, H]];
    const far = Math.max(...cs.map(([x, y]) => Math.hypot(x - light.x, y - light.y)));
    // global anchor: the first circle 1 mm out (inside the plan) or at the plan's nearest point
    const cx = Math.min(W, Math.max(0, light.x)), cy = Math.min(H, Math.max(0, light.y));
    let r = Math.max(1, Math.hypot(cx - light.x, cy - light.y));
    // near the light the circles crowd (r Lz / (Lz - maxH) - overlap barely
    // exceeds r): step out at least a pixel or two there -- closer than the
    // no-shading spacing, which only adds walls, never gaps
    const minStep = Math.max(1, 2 * M.dpx);
    while (r <= far) {
      const rn = Math.max(grow(r), r + minStep);
      const n = Math.max(16, Math.ceil((2 * Math.PI * r) / step));
      const pts = [];
      for (let i = 0; i < n; i++) {
        const a = (2 * Math.PI * i) / n;
        pts.push([light.x + r * Math.cos(a), light.y + r * Math.sin(a)]);
      }
      const rr = r;
      lines.push({ pts, next: () => rn - rr, closed: true });
      r = rn;
    }
  }
  return lines;
}

/**
 * @param {object} M
 * @param {object} light
 * @param {Array} runs  boundary walls, with h (capped) and need (uncapped)
 * @param {object} s
 * @returns new runs, as innerWalls returns them
 */
export function gridWalls(M, light, runs, s, maxLen = Infinity) {
  const { w, h, dpx } = M;
  const ov = innerOverlap(s);
  // the deficit: shaded at needed heights, not at capped ones
  const full = renderShadow(runs.map((r) => ({ xs: r.xs, ys: r.ys, h: r.need || r.h })), light, M);
  const capped = renderShadow(runs, light, M);
  const deficit = new Uint8Array(w * h);
  let any = false;
  for (let i = 0; i < deficit.length; i++) if (M.dark[i] && full[i] && !capped[i]) { deficit[i] = 1; any = true; }
  if (!any) return [];
  const at = (x, y) => {
    const i = Math.floor(x / dpx), j = Math.floor(y / dpx);
    return i >= 0 && j >= 0 && i < w && j < h ? deficit[j * w + i] : 0;
  };

  // boundary walls to keep clear of: closer than the metal plus its clearance
  // they would collide. (A grid line can fall anywhere behind a boundary wall,
  // so skipping one leaves at most a sliver of clear - overlap unshaded.)
  const clear = s.wallT + s.slotClear;
  const near = pointGrid(Math.max(1, clear));
  for (const r of runs) for (let m = 0; m < r.xs.length; m++) near.add(r.xs[m], r.ys[m], true);
  const crowded = (x, y) => near.nearest(x, y, clear) !== null;

  const step = Math.min(0.5, dpx);
  const out = [];
  for (const line of gridLines(M, light, s, ov, step)) {
    const n = line.pts.length;
    const mark = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const [x, y] = line.pts[i];
      if (x < 0 || y < 0 || x > M.W || y > M.H) continue;
      if (sampleField(M, x, y) >= LEVEL || crowded(x, y)) continue;
      const d = shadowDir(light, x, y);
      if (!d) continue;
      const reach = line.next(x, y) + ov;
      for (let t = 0.5 * dpx; t <= reach; t += 0.5 * dpx) {
        const px = x + t * d.dx, py = y + t * d.dy;
        if (sampleField(M, px, py) >= LEVEL) break;      // left the black: not this wall's job
        if (at(px, py)) { mark[i] = 1; break; }
      }
    }
    // marked stretches -> paths (a circle's stretch may wrap round its start)
    let start = 0, whole = false;
    if (line.closed) { start = mark.indexOf(0); if (start < 0) { start = 0; whole = true; } }
    let cur = [];
    const flush = () => {
      if (cur.length >= 2) out.push(...wallAlong(M, light, { xs: cur.map((p) => p[0]), ys: cur.map((p) => p[1]) }, s, 1, maxLen).map((r) => ({ ...r, grid: true })));
      cur = [];
    };
    for (let k = 0; k < n; k++) {
      const i = (start + k) % n;
      if (mark[i]) cur.push(line.pts[i]); else flush();
    }
    if (whole) cur.push(line.pts[0]);   // marked all the way round: close the circle
    flush();
  }
  return out;
}
