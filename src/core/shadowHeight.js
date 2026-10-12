// Wall height from the shadow it has to cast. Ported from
// reference scripts/shadow2Height.m.
//
// For a boundary point P, follow the horizontal ray from the light through P
// and on, away from the light. If it goes into black, a wall at P must shadow
// the floor up to where the ray first comes back out into white: the shadow
// tip S, at distance t past P. Then, by similar triangles,
//
//   point light at (Lx, Ly, Lz):   h = Lz * (1 - rB/rS) = Lz * t / (rB + t)
//                                  rB = |P - L|xy, rS = rB + t
//   directional, elevation e:      h = t * tan(e)
//
// If the ray goes into white, the black is on the light's side of P (P faces
// away from the light) and the wall there casts nothing it needs: h = 0.
//
// The MATLAB version stops at a 0.9 cutoff on a lightly blurred image; this one
// stops at the 0.5 level, the same level the boundaries are traced at, and
// bisects the crossing, so a shadow ends exactly on the traced far boundary.
// Out of the raster counts as white, as interp2's fill value of 1 does there.

export const LEVEL = 0.5;

/** The light, from settings: {type:'point', x, y, z} or {type:'dir', dx, dy, tanE}. */
export function makeLight(s) {
  if (s.lightType === 'dir') {
    const az = (s.lightAz * Math.PI) / 180, el = (s.lightElev * Math.PI) / 180;
    // toward the light is (sin az, -cos az) in y-down plan coordinates; the
    // shadows run the other way
    return { type: 'dir', dx: -Math.sin(az), dy: Math.cos(az), tanE: Math.tan(el), az: s.lightAz, elev: s.lightElev };
  }
  return { type: 'point', x: s.lightX, y: s.lightY, z: s.lightZ };
}

/**
 * Direction the shadow of a wall at (x, y) runs, and the horizontal distance
 * from the light (Infinity for a directional one). null right under the light.
 */
export function shadowDir(light, x, y) {
  if (light.type === 'dir') return { dx: light.dx, dy: light.dy, r: Infinity };
  const vx = x - light.x, vy = y - light.y, r = Math.hypot(vx, vy);
  if (r < 1e-9) return null;
  return { dx: vx / r, dy: vy / r, r };
}

/** Height of a wall at horizontal distance rB from the light whose shadow is t long. */
export function heightFor(light, rB, t) {
  if (!(t > 0)) return 0;
  return light.type === 'dir' ? t * light.tanE : (light.z * t) / (rB + t);
}

/** Inverse: shadow length cast by a wall of height h (Infinity at or above a point light). */
export function shadowFor(light, rB, h) {
  if (!(h > 0)) return 0;
  if (light.type === 'dir') return h / light.tanE;
  return h >= light.z ? Infinity : (h * rB) / (light.z - h);
}

/** Bilinear sample of the field at (x, y) mm; outside the raster is white (1). */
export function sampleField(M, x, y) {
  const { w, h, dpx, field } = M;
  const fx = x / dpx - 0.5, fy = y / dpx - 0.5;
  const ix = Math.floor(fx), iy = Math.floor(fy);
  const tx = fx - ix, ty = fy - iy;
  const at = (i, j) => (i < 0 || j < 0 || i >= w || j >= h ? 1 : field[j * w + i]);
  return at(ix, iy) * (1 - tx) * (1 - ty) + at(ix + 1, iy) * tx * (1 - ty) +
    at(ix, iy + 1) * (1 - tx) * ty + at(ix + 1, iy + 1) * tx * ty;
}

/**
 * Shadow length from (x, y) along (dx, dy): 0 if the ray goes into white,
 * else the distance to where it first climbs back through LEVEL.
 *
 * Which side the ray goes to is decided by `dark`, the boundary's normal
 * toward the black, when given: d . dark > 0 means into the black. Then the
 * ray is marched until it really is in the black (field < LEVEL) before the
 * exit is looked for. Without the normal, one step of 0.75 px decides -- which
 * is wrong at a grazing ray: a traced point sits a fraction of a pixel off the
 * true 0.5 line, and a ray at 14 degrees to the edge moves only 0.18 px across
 * it in that step, so a lit edge read as facing away and lost its wall.
 */
export function shadowLength(M, x, y, dx, dy, dark = null) {
  const step = 0.5 * M.dpx;
  const tMax = Math.hypot(M.W, M.H) + 2 * M.dpx;
  let a;
  if (dark) {
    if (dx * dark[0] + dy * dark[1] <= 0) return 0;
    // find the entry into the black: within a few pixels, or there is none
    const reach = 4 * M.dpx;
    a = -1;
    for (let t = 0.25 * M.dpx; t <= reach; t += 0.25 * M.dpx) {
      if (sampleField(M, x + t * dx, y + t * dy) < LEVEL) { a = t; break; }
    }
    if (a < 0) return 0;
  } else {
    a = 0.75 * M.dpx;
    if (sampleField(M, x + a * dx, y + a * dy) >= LEVEL) return 0;
  }
  let b = a;
  for (;;) {
    b = a + step;
    if (sampleField(M, x + b * dx, y + b * dy) >= LEVEL) break;
    a = b;
    if (a > tMax) return a;     // cannot happen: outside is white
  }
  for (let k = 0; k < 24; k++) {
    const m = (a + b) / 2;
    if (sampleField(M, x + m * dx, y + m * dy) >= LEVEL) b = m; else a = m;
  }
  return (a + b) / 2;
}

/**
 * Heights along a boundary.
 * @returns {{h:Float64Array, t:Float64Array}} wall height and shadow length per point
 */
export function boundaryHeights(M, light, xs, ys, darkNormals = null) {
  const n = xs.length, h = new Float64Array(n), t = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const d = shadowDir(light, xs[i], ys[i]);
    if (!d) continue;
    t[i] = shadowLength(M, xs[i], ys[i], d.dx, d.dy, darkNormals && darkNormals[i]);
    h[i] = heightFor(light, d.r, t[i]);
  }
  return { h, t };
}

/**
 * Exact steps in a closed loop's heights.
 *
 * The shadow a boundary point needs can JUMP: at the ray that just grazes a
 * white hole beyond it, rays on one side stop at the hole (short shadow), rays
 * on the other run on past it (long). Between two samples straddling such a
 * ray, a wall interpolated from one height to the other casts a straight far
 * edge from one shadow tip to the other, which cuts a wedge off the shadow the
 * long side needs -- a line of missed black running away from the light.
 *
 * So where neighboring shadow lengths differ by more than `jump`, the switch
 * is bisected along the segment between them and the loop gets two points
 * there, a hair apart, one with each shadow: the wall has a vertical step at
 * exactly the grazing ray.
 *
 * OVERLAP. The step sits on the exact grazing ray, measured on the field; the
 * wall beyond the grazed hole ends at a traced point a fraction of a pixel off
 * that field's edge. Between those two rays is a hairline strip neither wall
 * shades, which runs as far as the long shadow does (dotted lines of missed
 * black). So the long side is carried past the step, over the short side,
 * casting its long shadow a little across the hole's tip -- until the strip it
 * adds is `overlapMm` WIDE, measured across the rays (not along the wall: near
 * a grazing angle a millimeter along the wall is almost nothing across the
 * rays, and far from one it is a full millimeter of extra shade, all the way out
 * along the long shadow; under a low light that shade lands on white). Only
 * where both sides cast a shadow: a step down to zero is where a wall really
 * ends, and carrying that on would throw its shadow across white.
 *
 * @returns the loop with points inserted: {xs, ys, h, t, border, normals, breaks}
 *          breaks[i] = 1 when there is a step between point i and point i+1
 */
export function refineSteps(M, light, loop, normals, jump, overlapMm = 0) {
  const { xs, ys } = loop, n = xs.length;
  const { h, t } = boundaryHeights(M, light, xs, ys, normals);
  const O = { xs: [], ys: [], h: [], t: [], border: [], normals: [], breaks: [] };
  const tAt = (x, y, nrm) => {
    const d = shadowDir(light, x, y);
    if (!d) return { t: 0, h: 0 };
    const tt = shadowLength(M, x, y, d.dx, d.dy, nrm);
    return { t: tt, h: heightFor(light, d.r, tt) };
  };
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    O.xs.push(xs[i]); O.ys.push(ys[i]); O.h.push(h[i]); O.t.push(t[i]);
    O.border.push(loop.border[i]); O.normals.push(normals[i]);
    O.breaks.push(0);
    if (!(Math.abs(t[i] - t[j]) > jump)) continue;
    const nrm = normals[i];
    let a = 0, b = 1;
    for (let k = 0; k < 30; k++) {
      const m = (a + b) / 2;
      const r = tAt(xs[i] + m * (xs[j] - xs[i]), ys[i] + m * (ys[j] - ys[i]), nrm);
      if (Math.abs(r.t - t[i]) < Math.abs(r.t - t[j])) a = m; else b = m;
    }
    for (const f of [a, b]) {
      const x = xs[i] + f * (xs[j] - xs[i]), y = ys[i] + f * (ys[j] - ys[i]);
      const r = tAt(x, y, nrm);
      O.xs.push(x); O.ys.push(y); O.h.push(r.h); O.t.push(r.t);
      O.border.push(loop.border[i]); O.normals.push(nrm);
      O.breaks.push(f === a ? 1 : 0);
    }
  }
  const R = {
    xs: Float64Array.from(O.xs), ys: Float64Array.from(O.ys), h: Float64Array.from(O.h), t: Float64Array.from(O.t),
    border: Uint8Array.from(O.border), normals: O.normals, breaks: Uint8Array.from(O.breaks),
  };
  if (overlapMm > 0) overlapSteps(R, light, overlapMm);
  return R;
}

/** Carry the long side of each step overlapMm over the short side (see refineSteps). In place. */
function overlapSteps(R, light, overlapMm) {
  const n = R.xs.length, at = (q) => (((q % n) + n) % n);
  const steps = [];
  for (let k = 0; k < n; k++) if (R.breaks[k]) steps.push(k);
  for (const k of steps) {
    const k1 = at(k + 1);
    if (!(Math.min(R.t[k], R.t[k1]) > 0)) continue;
    const long = R.t[k] > R.t[k1] ? k : k1, dir = long === k ? 1 : -1;
    const tl = R.t[long];
    let across = 0, along = 0, prev = long, last = long;
    for (let q = at(long + dir); q !== long; q = at(q + dir)) {
      const d = shadowDir(light, R.xs[q], R.ys[q]);
      const ex = R.xs[q] - R.xs[prev], ey = R.ys[q] - R.ys[prev];
      across += d ? Math.abs(ex * d.dy - ey * d.dx) : Math.hypot(ex, ey);
      along += Math.hypot(ex, ey);
      // (along the wall, never more than 10x: a wall almost along the rays)
      if (across > overlapMm + 1e-9 || along > 10 * overlapMm || !(R.t[q] > 0) || R.t[q] >= tl) break;
      R.t[q] = tl;
      R.h[q] = d ? heightFor(light, d.r, tl) : 0;
      prev = q; last = q;
    }
    if (last !== long) {
      R.breaks[k] = 0;
      R.breaks[dir > 0 ? last : at(last - 1)] = 1;
    }
  }
}

/**
 * Gaussian smoothing of heights along a closed loop, over the walls only: a
 * zero stays zero and does not pull its neighbors down, so a wall's ends keep
 * their height instead of being smeared toward the floor. Nor does it reach
 * across a step (breaks[i]: a step between i and i+1, see refineSteps).
 */
export function smoothHeights(h, step, sigmaMm, breaks = null) {
  const n = h.length;
  if (!(sigmaMm > 0) || n < 3) return Float64Array.from(h);
  const sig = sigmaMm / step, r = Math.min(Math.floor(n / 2), Math.ceil(3 * sig));
  const k = new Float64Array(2 * r + 1);
  for (let i = -r; i <= r; i++) k[i + r] = Math.exp(-(i * i) / (2 * sig * sig));
  const at = (q) => (((q % n) + n) % n);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (!(h[i] > 0)) continue;
    let s = h[i] * k[r], ws = k[r];
    for (const dir of [1, -1]) {
      for (let j = 1; j <= r; j++) {
        const q = at(i + dir * j);
        // crossing from q-dir to q: the break sits on the lower index of the pair
        if (breaks && breaks[dir > 0 ? at(q - 1) : q]) break;
        const v = h[q];
        if (v > 0) { s += v * k[j + r]; ws += k[j + r]; }
      }
    }
    out[i] = s / ws;
  }
  return out;
}
