// Why is this black missed? The shadow check's misses, traced back to the
// walls that should have shaded them.
//
// A floor point Q is shaded by whatever stands where the ray from the light to
// Q last enters the black: walk from Q toward the light until the field climbs
// back through LEVEL. That entry point E is where a wall of height
// heightFor(t = |Q - E|) would have to stand. Then:
//
//   sliver     E is within a pixel of Q: raster noise along an edge
//   edge       E is the image's edge (frame walls off, or no wall there)
//   low        nothing stands at E: its needed height is under minH
//   dropped    nothing stands at E although it should: a wall too short for
//              minRunMm, or cut out some other way
//   capped     a wall stands at E but is lower than needed, held at maxH
//   short      a wall stands at E but is lower than needed (smoothing, bridging)
//   hairline   a wall at E is tall enough: the miss is a hairline between two
//              walls' shadows, at a height step (raise the step overlap)
//
// Misses are grouped by kind and by where along the boundary E falls (5 mm
// buckets), so a list can say "12 px, past strip 7 at 41 mm: needs 23 mm".

import { LEVEL, sampleField, shadowDir, heightFor } from './shadowHeight.js';
import { project, cumLength, pointGrid, segmentsCross } from './geometry.js';

export const KINDS = {
  hairline: { label: 'hairline between walls', advice: 'raise Step overlap' },
  short: { label: 'wall too low', advice: 'lower Height smoothing' },
  capped: { label: 'wall capped at max height', advice: 'turn on Inner walls, or raise Max height' },
  low: { label: 'below min height', advice: 'lower Min height' },
  dropped: { label: 'wall left out', advice: 'lower Min strip length or raise Bridge gaps' },
  edge: { label: 'black at the image edge', advice: 'turn on Frame walls' },
  sliver: { label: 'edge sliver', advice: 'raster noise; ignore' },
};
export const KIND_CODES = ['', ...Object.keys(KINDS)];   // per-pixel code -> kind


/**
 * @param {object} M      mask (field, dark target)
 * @param {object} light
 * @param {Array} loops   with xs, ys, rawH, border
 * @param {Array} runs    the strips, with xs, ys, h, s, L, id
 * @param {Uint8Array} shadow  the rendered shadow
 * @param {object} s      merged settings
 * @returns {{kinds:Uint8Array, counts:object, groups:Array}}
 */
export function diagnoseMisses(M, light, loops, runs, shadow, s) {
  const { w, h, dpx } = M;
  const near = 1.5 * dpx;
  const runPts = pointGrid(2), loopPts = pointGrid(2);
  runs.forEach((r, ri) => { for (let m = 0; m < r.xs.length; m++) runPts.add(r.xs[m], r.ys[m], [ri, m]); });
  // inner walls stand inside the black, so a ray walked back from a miss can
  // meet one before it reaches the boundary: that wall is the one responsible
  // (a crossing test against the inner walls' SEGMENTS: a ray can pass between
  // two of a wall's points without coming near either)
  const segCell = 2, innerSegs = new Map();
  let anyInner = false;
  runs.forEach((r) => {
    if (!r.inner) return;
    anyInner = true;
    for (let m = 0; m + 1 < r.xs.length; m++) {
      const k = `${Math.floor((r.xs[m] + r.xs[m + 1]) / 2 / segCell)},${Math.floor((r.ys[m] + r.ys[m + 1]) / 2 / segCell)}`;
      (innerSegs.get(k) || innerSegs.set(k, []).get(k)).push([r.xs[m], r.ys[m], r.xs[m + 1], r.ys[m + 1]]);
    }
  });
  const crossesInner = (x0, y0, x1, y1) => {
    const cx = Math.floor(x1 / segCell), cy = Math.floor(y1 / segCell);
    for (let i = cx - 1; i <= cx + 1; i++) for (let j = cy - 1; j <= cy + 1; j++) {
      for (const [ax, ay, bx2, by2] of innerSegs.get(`${i},${j}`) || []) if (segmentsCross(x0, y0, x1, y1, ax, ay, bx2, by2)) return true;
    }
    return false;
  };
  // arc length along each loop (its points are not evenly spaced at height steps)
  const loopS = loops.map((l) => cumLength(l.xs, l.ys));
  loops.forEach((l, li) => { for (let m = 0; m < l.xs.length; m++) loopPts.add(l.xs[m], l.ys[m], [li, m]); });

  const kinds = new Uint8Array(w * h);
  const counts = Object.fromEntries(Object.keys(KINDS).map((k) => [k, 0]));
  const groups = new Map();
  const tMax = Math.hypot(M.W, M.H) + 2 * dpx;

  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const p = j * w + i;
    if (!M.dark[p] || shadow[p]) continue;
    const qx = (i + 0.5) * dpx, qy = (j + 0.5) * dpx;
    // back toward the light
    let bx, by;
    if (light.type === 'dir') { bx = -light.dx; by = -light.dy; } else {
      const d = Math.hypot(light.x - qx, light.y - qy) || 1;
      bx = (light.x - qx) / d; by = (light.y - qy) / d;
    }
    let t = 0, viaInner = false;
    const st = 0.25 * dpx;
    while (t < tMax && sampleField(M, qx + t * bx, qy + t * by) < LEVEL) {
      if (anyInner && t > dpx && crossesInner(qx + (t - st) * bx, qy + (t - st) * by, qx + t * bx, qy + t * by)) { viaInner = true; break; }
      t += st;
    }
    if (!viaInner) {
      // refine the crossing
      let a = Math.max(0, t - st), b = t;
      for (let k = 0; k < 12; k++) { const m = (a + b) / 2; if (sampleField(M, qx + m * bx, qy + m * by) < LEVEL) a = m; else b = m; }
      t = (a + b) / 2;
    }
    const ex = qx + t * bx, ey = qy + t * by;
    const outside = ex < 0.5 * dpx || ey < 0.5 * dpx || ex > M.W - 0.5 * dpx || ey > M.H - 0.5 * dpx;
    const sd = shadowDir(light, ex, ey);
    const need = sd ? heightFor(light, sd.r, t) : 0;

    let kind, key, ref = null, have = 0;
    if (t < dpx) kind = 'sliver';
    else {
      const rp = runPts.nearest(ex, ey, near);
      if (rp) {
        const r = runs[rp[0]];
        have = r.h[rp[1]];
        ref = { strip: r.id, u: r.s[rp[1]] };
        if (have + 1e-6 >= need) kind = 'hairline';
        else {
          const lp = loopPts.nearest(ex, ey, near);
          const raw = lp ? loops[lp[0]].rawH[lp[1]] : 0;
          // held at maxH (a boundary wall that needed more, or an inner wall,
          // which has no uncapped height of its own) -> capped
          kind = raw > s.maxH || have >= s.maxH - 1e-6 ? 'capped' : 'short';
        }
      } else {
        const lp = loopPts.nearest(ex, ey, near);
        const l = lp && loops[lp[0]];
        if (outside || (l && l.border[lp[1]] && !s.frameWalls)) kind = 'edge';
        else if (need < s.minH) kind = 'low';
        else kind = 'dropped';
        if (lp) ref = { loop: lp[0], u: loopS[lp[0]][lp[1]] };
      }
    }
    kinds[p] = KIND_CODES.indexOf(kind);
    counts[kind]++;
    if (kind === 'sliver') continue;
    key = ref ? `${kind}|${ref.strip ?? 'L' + ref.loop}|${Math.floor(ref.u / 5)}` : `${kind}|${Math.round(ex / 5)},${Math.round(ey / 5)}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { kind, strip: ref && ref.strip, u: ref ? ref.u : null, count: 0, sx: 0, sy: 0, need: 0, have }));
    g.count++;
    g.sx += ex; g.sy += ey;
    g.need = Math.max(g.need, need);
    g.have = Math.max(g.have, have);
  }

  const list = [...groups.values()].map((g) => ({
    kind: g.kind, strip: g.strip, u: g.u, count: g.count, x: g.sx / g.count, y: g.sy / g.count, need: g.need, have: g.have,
  }));
  // a strip's position, measured where the misses cluster
  for (const g of list) if (g.strip != null) g.u = project(runs.find((r) => r.id === g.strip), g.x, g.y).u;
  list.sort((p, q) => q.count - p.count || p.x - q.x || p.y - q.y);
  return { kinds, counts, groups: list };
}

/** One line of advice for a group. */
export function describeGroup(g, s = {}) {
  const where = g.strip != null ? `strip ${g.strip} at ${g.u.toFixed(0)} mm` : `near (${g.x.toFixed(0)}, ${g.y.toFixed(0)}) mm`;
  const k = KINDS[g.kind];
  // with no smoothing, a wall a little short is the sampling between two points
  const advice = g.kind === 'short' && !(s.smoothMm > 0) ? 'between two samples; usually harmless' : k.advice;
  const need = g.kind === 'hairline' ? '' : g.kind === 'edge' ? '' : `, needs ${g.need.toFixed(1)} mm${g.have ? ` (has ${g.have.toFixed(1)})` : ''}`;
  return `${g.count} px · ${k.label}, ${where}${need} — ${advice}`;
}
