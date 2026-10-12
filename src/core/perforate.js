// PERFORATED WALLS: slots in a wall let light into its shadow, so the shadow
// carries tone instead of solid black.
//
// A wall is a slide projector. A point on its face at (u along it, z up it)
// lands on the floor at F(u, z) = P(u) + t(z) d(u): the same place across the
// shadow, and t(z) = shadowFor(z) out from the foot -- z / tan(e) for a
// directional light, z rB / (Lz - z) for a point light.
//
// SLOTS: vertical slots in columns a pitch apart along the wall. Each column is
// cut into segments slotLenMm long as they land on the floor (in t), bridged by
// the web, and each segment is as wide as the mean tone along its strip of
// floor needs: width = (1 - darkness) x pitch, up to pitch - web. So the shadow
// becomes stripes running away from the wall, wide where the image is light.
// (Round holes -- stipple and grid -- were tried, and dropped: they did not look
// good.)
//
// THICKNESS. Light crosses the metal at an angle: through a plate T thick it
// shifts T tan(beta) along the wall (beta: the ray's angle off the wall's normal,
// seen from above) and T tan(e) / cos(beta) down it, which shrinks the opening by
// that much. The cut is enlarged by the same amount, so the opening the light
// sees -- the one the shadow check projects -- is the one intended. Rays within
// ~72 degrees of grazing the wall get no holes.
//
// STRENGTH. Holes keep a web of perfWebMm between each other (measured on the
// metal, cut sizes and all), and stay out of the solid bands along the floor
// line and the top edge (perfBandMm), the bends, the ends and the engraving.
// Tabs hang below the floor line, so the wall above one is not kept solid --
// that would leave a solid-black stripe in the shadow behind every tab -- only
// its band is a millimeter deeper there. The cut path is inside the hole by
// kerf/2 (a female cut).
//
// TONE comes from toneAt(x, y) on the floor, 0 = white .. 1 = black, so a
// caller can feed it anything (the image's gray today; posterized levels next).

import { pointAt, valueAt, chordTangent } from './geometry.js';
import { shadowDir, shadowFor, heightFor } from './shadowHeight.js';

/**
 * @param {object} light
 * @param {{id, xs, ys, s, L, h, tabs, corners}} run
 * @param {{engrave}} flat   the strip's engraving, in strip coordinates (x = u, y = -z)
 * @param {object} s         merged settings
 * @param {(x, y) => number} toneAt  darkness on the floor
 * @returns {{cut:Array<{xs, ys}>, open:Array<{us, zs}>}}
 *   cut: hole cut paths in strip coordinates; open: the openings the light
 *   sees, in wall coordinates (u, z), for the shadow check
 */
export function perforateWall(light, run, flat, s, toneAt) {
  const cut = [], open = [];
  if (s.perforate !== 'slots') return { cut, open };
  const T = s.wallT, web = s.perfWebMm, band = s.perfBandMm, k2 = s.kerf / 2;

  // keep-out boxes in wall coordinates (u, z): the ends and bends full height,
  // a deeper band over each tab, and the engraving
  const boxes = [
    { x0: -Infinity, x1: 1 + web, z0: -Infinity, z1: Infinity },
    { x0: run.L - 1 - web, x1: Infinity, z0: -Infinity, z1: Infinity },
    ...run.corners.map((c) => ({ x0: c.u - s.notchMm - web - 0.5, x1: c.u + s.notchMm + web + 0.5, z0: -Infinity, z1: Infinity })),
    ...run.tabs.map((t) => ({ x0: t.u - s.tabW / 2 - web, x1: t.u + s.tabW / 2 + web, z0: -Infinity, z1: band + 1 })),
    ...flat.engrave.map((p) => ({
      x0: Math.min(...p.xs) - web, x1: Math.max(...p.xs) + web, z0: -Math.max(...p.ys) - web, z1: -Math.min(...p.ys) + web,
    })),
  ];
  const blocked = (u0, u1, z0, z1) => boxes.some((b) => u1 > b.x0 && u0 < b.x1 && z1 > b.z0 && z0 < b.z1);

  // local optics at u: the wall's foot, the shadow direction, distance, the ray's angle off the normal
  const at = (u) => {
    const [x, y] = pointAt(run, u), d = shadowDir(light, x, y);
    if (!d) return null;
    const [tx, ty] = chordTangent(run, u, 1);
    const cosB = Math.abs(d.dx * ty - d.dy * tx);   // |d . n|, n = (ty, -tx)
    return { x, y, d, cosB, tanB: Math.sqrt(Math.max(0, 1 - cosB * cosB)) / Math.max(cosB, 1e-9), hTop: valueAt(run, run.h, u) };
  };
  const tanE = (o, z) => (light.type === 'dir' ? light.tanE : (light.z - z) / o.d.r);
  const floorPt = (o, z) => { const t = shadowFor(light, o.d.r, z); return [o.x + t * o.d.dx, o.y + t * o.d.dy]; };

  const rect = (u, z0, z1, a) => ({ us: [u - a, u + a, u + a, u - a], zs: [z0, z0, z1, z1] });
  const toCut = (P) => ({ xs: P.us.slice(), ys: P.zs.map((z) => -z) });

  // columns along u, a pitch apart; segments out across the shadow (in t)
  const p = Math.max(0.5, s.perfPitchMm);
  for (let u = p / 2; u < run.L; u += p) {
    const o = at(u);
    if (!o || o.cosB < 0.3) continue;
    const zMax = o.hTop - band;
    if (zMax <= band) continue;
    const tTop = shadowFor(light, o.d.r, zMax);
    for (let t = shadowFor(light, o.d.r, band); t < tTop;) {
      const z0 = heightFor(light, o.d.r, t), tb = Math.min(tTop, t + s.slotLenMm), z1 = heightFor(light, o.d.r, tb);
      // mean tone along the segment's strip of floor
      let acc = 0, n = 0;
      for (let q = t; q <= tb; q += 0.5) { const [fx, fy] = floorPt(o, heightFor(light, o.d.r, q)); acc += 1 - toneAt(fx, fy); n++; }
      const w = Math.min(p - web - T * o.tanB, (acc / n) * p);
      const shiftZ = (T * tanE(o, z1)) / o.cosB, shiftU = T * o.tanB;
      const a = w / 2 + shiftU / 2 - k2;
      if (w >= s.perfMinHoleMm && z1 - z0 > s.perfMinHoleMm && !blocked(u - a, u + a, z0 - shiftZ, z1)) {
        open.push(rect(u, z0, z1, w / 2));
        cut.push(toCut(rect(u, z0 - shiftZ + k2, z1 - k2, a)));
      }
      // the next segment starts a web beyond this one's cut (on the metal)
      const zNext = z1 + web + shiftZ;
      t = Math.max(tb + 0.5, shadowFor(light, o.d.r, Math.min(zNext, zMax)));
      if (zNext >= zMax) break;
    }
  }
  return { cut, open };
}

/** An opening (wall coordinates) projected onto the floor: {xs, ys}. */
export function projectOpening(light, run, P) {
  const xs = [], ys = [];
  for (let i = 0; i < P.us.length; i++) {
    const [x, y] = pointAt(run, P.us[i]), d = shadowDir(light, x, y);
    const t = d ? shadowFor(light, d.r, P.zs[i]) : 0;
    xs.push(x + t * (d ? d.dx : 0)); ys.push(y + t * (d ? d.dy : 0));
  }
  return { xs, ys };
}
