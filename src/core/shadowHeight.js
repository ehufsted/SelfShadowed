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
 * Gaussian smoothing of heights along a closed loop, over the walls only: a
 * zero stays zero and does not pull its neighbors down, so a wall's ends keep
 * their height instead of being smeared toward the floor.
 */
export function smoothHeights(h, step, sigmaMm) {
  const n = h.length;
  if (!(sigmaMm > 0) || n < 3) return Float64Array.from(h);
  const sig = sigmaMm / step, r = Math.min(Math.floor(n / 2), Math.ceil(3 * sig));
  const k = new Float64Array(2 * r + 1);
  for (let i = -r; i <= r; i++) k[i + r] = Math.exp(-(i * i) / (2 * sig * sig));
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (!(h[i] > 0)) continue;
    let s = 0, ws = 0;
    for (let j = -r; j <= r; j++) {
      const v = h[(((i + j) % n) + n) % n];
      if (v > 0) { s += v * k[j + r]; ws += k[j + r]; }
    }
    out[i] = s / ws;
  }
  return out;
}
