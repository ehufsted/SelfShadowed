// PENUMBRA: the shadow from a real light, which has a size.
//
// Every other check treats the light as a point (or the sun as one exact
// direction), so shadow edges are sharp. A real emitter is a small disk, and
// a floor point near a shadow's edge sees part of it: the edge blurs into a
// penumbra. An area light is the average of point lights spread over it, so
// the soft shadow is the mean of renderShadow over samples of the emitter:
//
//   point light (a lamp)   a disk of diameter `size` mm, centered on the
//                          light, facing the plan's center (a bulb looks the
//                          same from every side; one facing serves the plan)
//   directional (the sun)  a cone of directions `size` degrees across (the
//                          sun's is about 0.53)
//
// The samples are a sunflower spiral over the disk: even by area,
// deterministic, and one sample (the light itself) when size is 0.
//
// tipBlur is the same blur from geometry, wall by wall. The base of a wall
// stands on the floor, so its shadow there is sharp; the blur grows toward
// the tip. For a top edge at height h whose shadow tip lands d away from it
// (along the ray, in 3D), the emitter subtends size / |L - top| as seen from
// the top, and that angle spreads over d along the ray, then stretches by
// d / h where the ray meets the floor:
//
//   point:  width = size * d / (Lz - h)       (similar triangles: d/|L-top| = h/(Lz-h))
//   sun:    width = theta * h / sin^2(e)
//
// That is the width across a tip edge that runs across the ray, the widest
// case; edges that run along the ray blur less.

import { makeLight, shadowDir, shadowFor } from './shadowHeight.js';
import { renderShadow, judgeShadow } from './shadowRender.js';
import { withDefaults } from './units.js';

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** n points evenly by area over the unit disk: [[a, b], ...], the center first. */
export function diskSamples(n) {
  if (n <= 1) return [[0, 0]];
  const out = [];
  for (let i = 0; i < n; i++) {
    const r = Math.sqrt((i + 0.5) / n), t = i * GOLDEN;
    out.push([r * Math.cos(t), r * Math.sin(t)]);
  }
  return out;
}

/**
 * Settings for each sample of the emitter.
 * @param {object} s  merged settings (the nominal light)
 * @param {number} size  point: diameter, mm; directional: angular diameter, degrees
 * @param {{W, H}} plan  the plan's size, mm (a point light's disk faces its center)
 * @param {number} n  samples
 */
export function emitterLights(s, size, plan, n = 16) {
  if (!(size > 0)) return [s];
  const R = size / 2, pts = diskSamples(n);
  if (s.lightType === 'dir') {
    const ce = Math.max(0.05, Math.cos((s.lightElev * Math.PI) / 180));
    return pts.map(([a, b]) => ({
      ...s,
      lightAz: s.lightAz + (R * a) / ce,   // a degree of azimuth is cos(e) degrees of arc
      lightElev: Math.min(89.9, Math.max(0.1, s.lightElev + R * b)),
    }));
  }
  // the disk's axes: across (horizontal) and up-ish, both square to the view
  const vx = s.lightX - plan.W / 2, vy = s.lightY - plan.H / 2, vz = s.lightZ;
  const vl = Math.hypot(vx, vy, vz);
  let ux = -vy, uy = vx;
  const ul = Math.hypot(ux, uy);
  if (ul < 1e-9) { ux = 1; uy = 0; } else { ux /= ul; uy /= ul; }
  // w = v x u, normalized (u is horizontal, so w is the in-plane "up")
  const nx = vx / vl, ny = vy / vl, nz = vz / vl;
  const wx = -nz * uy, wy = nz * ux, wz = nx * uy - ny * ux;
  return pts.map(([a, b]) => ({
    ...s,
    lightX: s.lightX + R * (a * ux + b * wx),
    lightY: s.lightY + R * (a * uy + b * wy),
    // a sample may not drop to the floor
    lightZ: Math.max(1e-3, s.lightZ + R * b * wz),
  }));
}

/**
 * The widest penumbra any wall's tip casts, from geometry (see the top).
 * @returns {{width: number, strip: number|null, x: number, y: number}} width mm,
 *   at (x, y) on the plan: the tip of the shadow strip `strip`'s top edge casts
 */
export function tipBlur(runs, settings, size) {
  const s = withDefaults(settings), light = makeLight(s);
  const best = { width: 0, strip: null, x: NaN, y: NaN };
  if (!(size > 0)) return best;
  const theta = (size * Math.PI) / 180, sinE = Math.sin((s.lightElev * Math.PI) / 180);
  for (const r of runs) {
    for (let i = 0; i < r.xs.length; i++) {
      const h = r.h[i];
      if (!(h > 0) || (light.type === 'point' && !(h < light.z))) continue;
      const d = shadowDir(light, r.xs[i], r.ys[i]);
      if (!d) continue;
      const t = shadowFor(light, d.r, h);
      const width = light.type === 'dir' ? (theta * h) / (sinE * sinE) : (size * Math.hypot(t, h)) / (light.z - h);
      if (width > best.width) Object.assign(best, { width, strip: r.id, x: r.xs[i] + t * d.dx, y: r.ys[i] + t * d.dy });
    }
  }
  return best;
}

/**
 * The soft shadow of the walls as built, from an emitter of `size`.
 * @param {{w, h, dpx, W, H, dark}} M  (and gray or field, to judge a line screen)
 * @param {Array<{xs, ys, h, id}>} runs
 * @param {object} settings  the nominal light, and toneMode
 * @param {number} size  see emitterLights
 * @param {number} n  emitter samples
 * @returns {{soft: Float32Array, sharp, half, lost: number, blur, n: number}}
 *   soft[i] is how much of the emitter pixel i cannot see, 0 (lit) to 1
 *   (umbra). `sharp` scores the point light's shadow and `half` the soft one
 *   read as shaded where at least half the emitter is hidden (judgeShadow;
 *   a line screen is judged on the soft shadow itself, as its tone).
 *   `lost` is the fraction of the black shaded by the point light but under
 *   half shade from the real one (NaN for a line screen). `blur` is tipBlur.
 */
export function softShadow(M, runs, settings, size, n = 16) {
  const s = withDefaults(settings);
  const lights = emitterLights(s, size, M, n);
  const soft = new Float32Array(M.w * M.h);
  for (const ls of lights) {
    const sh = renderShadow(runs, makeLight(ls), M);
    for (let i = 0; i < soft.length; i++) soft[i] += sh[i];
  }
  for (let i = 0; i < soft.length; i++) soft[i] /= lights.length;
  const hard = renderShadow(runs, makeLight(s), M);
  const lines = s.toneMode === 'lines';
  let half = soft, lost = NaN;
  if (!lines) {
    half = Uint8Array.from(soft, (v) => (v >= 0.5 ? 1 : 0));
    let dark = 0, k = 0;
    for (let i = 0; i < soft.length; i++) {
      if (!M.dark[i]) continue;
      dark++;
      if (hard[i] && !half[i]) k++;
    }
    lost = dark ? k / dark : 0;
  }
  return {
    soft, sharp: judgeShadow(M, hard, s), half: judgeShadow(M, half, s), lost,
    blur: tipBlur(runs, s, size), n: lights.length,
  };
}
