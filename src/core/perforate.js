// PERFORATED WALLS: holes in a wall let light into its shadow, so the shadow
// carries tone instead of solid black.
//
// A wall is a slide projector. A point on its face at (u along it, z up it)
// lands on the floor at F(u, z) = P(u) + t(z) d(u): the same place across the
// shadow, and t(z) = shadowFor(z) out from the foot -- z / tan(e) for a
// directional light, z rB / (Lz - z) for a point light. Holes are laid out in
// that FLOOR geometry (rows a pitch apart in t), each sized or placed for the
// tone at the floor point it will light, then mapped back onto the wall, where
// their heights are squashed by dz/dt so they land round.
//
//   stipple  one hole size; a hole wherever an ordered blue-noise threshold
//            says the cell's open fraction (1 - darkness) calls for one
//   grid     one hole per cell, a rounded square (superellipse) sized so the
//            cell is open by (1 - darkness)
//
// HOW LIGHT CAN THEY GO. Holes with a web between them can only open so much
// of a cell: round stipple holes at most pi/4 (h / (h + web))^2 -- 35% at the
// defaults, so stipple renders tones darker than about 65% -- and the grid's
// rounded squares about 0.93 ((p - web) / p)^2, 54% at the defaults. Lighter
// tones saturate at that.
//   slots    vertical slots in columns, each segment (slotLenMm, then a bridge)
//            as wide as its mean tone needs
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

const SEGS = 16;

/** Blue-noise-ish ordered threshold in [0, 1) for cell (i, j): interleaved gradient noise. */
const thresholdAt = (i, j) => {
  const f = (v) => v - Math.floor(v);
  return f(52.9829189 * f(0.06711056 * i + 0.00583715 * j));
};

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
  const style = s.perforate;
  const cut = [], open = [];
  if (!style || style === 'off') return { cut, open };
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
  const dzdt = (o, z) => (light.type === 'dir' ? light.tanE : ((light.z - z) ** 2) / (o.d.r * light.z));
  const floorPt = (o, z) => { const t = shadowFor(light, o.d.r, z); return [o.x + t * o.d.dx, o.y + t * o.d.dy]; };

  // an ellipse (n = 2) or a rounded square (superellipse, n = 4) centered at
  // (u, z), semi-axes a (along u), b (along z)
  const ellipse = (u, z, a, b, n = 2) => {
    const us = [], zs = [], segs = n === 2 ? SEGS : 2 * SEGS;
    for (let i = 0; i < segs; i++) {
      const th = (2 * Math.PI * i) / segs, c = Math.cos(th), sn = Math.sin(th);
      us.push(u + a * Math.sign(c) * Math.pow(Math.abs(c), 2 / n)); zs.push(z + b * Math.sign(sn) * Math.pow(Math.abs(sn), 2 / n));
    }
    return { us, zs };
  };
  const SQ = 0.927;   // a superellipse (n = 4)'s area, as a fraction of its bounding square's
  const rect = (u, z0, z1, a) => ({ us: [u - a, u + a, u + a, u - a], zs: [z0, z0, z1, z1] });
  const toCut = (P) => ({ xs: P.us.slice(), ys: P.zs.map((z) => -z) });

  // columns along u (pitch p), rows out across the shadow (pitch p in t)
  const p = Math.max(0.5, style === 'stipple' ? s.holeMm + web : s.perfPitchMm);
  for (let u = p / 2; u < run.L; u += p) {
    const o = at(u);
    if (!o || o.cosB < 0.3) continue;
    const zMax = o.hTop - band;
    if (zMax <= band) continue;

    if (style === 'slots') {
      // vertical slots: segments slotLenMm long in t, bridged by the web
      const tTop = shadowFor(light, o.d.r, zMax);
      for (let t = shadowFor(light, o.d.r, band); t < tTop;) {
        const z0 = heightFor(light, o.d.r, t), tb = Math.min(tTop, t + s.slotLenMm), z1 = heightFor(light, o.d.r, tb);
        // mean tone along the segment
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
      continue;
    }

    // stipple and grid: rows a pitch apart in t, at least a web apart on the metal
    // (the band is solid metal already: a hole may start right at its edge)
    let zPrevTop = band - web, row = 0;
    for (let t = shadowFor(light, o.d.r, band) + p / 2; ; row++) {
      const z = heightFor(light, o.d.r, t);
      if (!(z < zMax)) break;
      const [fx, fy] = floorPt(o, z);
      const openFrac = 1 - toneAt(fx, fy);
      const sq = dzdt(o, z);                       // wall height per floor distance
      let dF;                                      // the dot's diameter on the floor
      if (style === 'stipple') {
        const cellOpen = (Math.PI * s.holeMm * s.holeMm) / 4 / (p * p);
        dF = thresholdAt(Math.round(u / p), row) < openFrac / cellOpen ? s.holeMm : 0;
      } else {
        dF = Math.min(p - web, Math.sqrt((openFrac * p * p) / SQ));
      }
      const shape = style === 'grid' ? 4 : 2;
      const a = dF / 2, b = (dF / 2) * sq;                    // the opening, on the wall
      const ca = a + (T * o.tanB) / 2 - k2, cb = b + (T * tanE(o, z)) / (2 * o.cosB) - k2;   // its cut
      const ok = dF > 0 && 2 * ca >= s.perfMinHoleMm && 2 * cb >= s.perfMinHoleMm &&
        z - cb - k2 >= zPrevTop + web && z + cb + k2 <= zMax && !blocked(u - ca, u + ca, z - cb, z + cb);
      if (ok) {
        open.push(ellipse(u, z, a, b, shape));
        cut.push(toCut(ellipse(u, z, ca, cb, shape)));
        zPrevTop = z + cb + k2;
      }
      // next row: a pitch on in t, and its CENTER far enough up that its bottom
      // clears this hole's top by the web (taking its half height as this one's)
      const zMin = ok ? zPrevTop + web + cb + k2 : z;
      t = Math.max(t + p, shadowFor(light, o.d.r, Math.min(zMin, zMax)));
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
