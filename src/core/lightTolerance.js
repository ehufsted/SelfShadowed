// How sensitive the finished walls' shadow is to the light being slightly off
// from where it was designed for. The walls are a fixed cut shape once built;
// in reality it is only ever the light's real position or aim that is off from
// the plan, never the metal.
//
// A point light's error is a position, in mm (x, y, z). A directional light has
// no position: its only error is in its aim (azimuth, elevation, degrees).
//
// The check is a small GRID over the axes that matter, not one nudge: sensitivity
// is rarely symmetric (a point light close to the plan is far more sensitive
// across it than straight up, say), so a single perturbed run can miss the worst
// one. The grid's corners and mid-points cover that without needing a fine sweep.

import { makeLight } from './shadowHeight.js';
import { renderShadow, compareShadow } from './shadowRender.js';

/** n evenly spaced values across [-tol, tol] (n odd keeps 0, the nominal light, in it). */
function levels(tol, n) {
  if (!(tol > 0) || n <= 1) return [0];
  const out = [];
  for (let i = 0; i < n; i++) out.push(-tol + (2 * tol * i) / (n - 1));
  return out;
}

/**
 * Settings for every light in the sweep.
 * @param {object} s  settings: lightType, and the nominal lightX/Y/Z or lightAz/lightElev
 * @param {object|number} tol  one number for every axis (mm for a point light, degrees
 *        for a directional one), or per-axis: {dx, dy, dz} (point, mm) / {az, elev}
 *        (directional, degrees)
 * @param {number} n  samples per axis (3: corners + the nominal light; more for a finer grid)
 * @returns {Array<object>} settings, one per light in the sweep
 */
export function sweepLights(s, tol, n = 3) {
  const t = (k) => (typeof tol === 'number' ? tol : tol[k] || 0);
  const out = [];
  if (s.lightType === 'dir') {
    for (const daz of levels(t('az'), n)) {
      for (const delev of levels(t('elev'), n)) {
        // elevation must stay a true angle above the floor (withDefaults: 0 < elev < 90)
        const lightElev = Math.min(89.9, Math.max(0.1, s.lightElev + delev));
        out.push({ ...s, lightAz: s.lightAz + daz, lightElev });
      }
    }
  } else {
    for (const dx of levels(t('dx'), n)) {
      for (const dy of levels(t('dy'), n)) {
        for (const dz of levels(t('dz'), n)) {
          out.push({ ...s, lightX: s.lightX + dx, lightY: s.lightY + dy, lightZ: s.lightZ + dz });
        }
      }
    }
  }
  return out;
}

/**
 * How the walls as built hold up across a sweep of nearby lights.
 * @param {{w, h, dpx, W, H, dark}} M
 * @param {Array<{xs, ys, h}>} runs  the walls as built (fixed; only the light moves)
 * @param {object} s  nominal settings
 * @param {object|number} tol  see sweepLights
 * @param {number} n  samples per axis
 * @returns {{avg: Float64Array, nominal, worst, scores, n: number}}
 *   avg[i] is the fraction of the sweep's lights that shade pixel i: 1 where the
 *   shade is certain whatever the light's real position, down toward 0 where it
 *   depends on exactly where the light ends up. `worst` is the sweep light (and
 *   its score) with the lowest IoU; `nominal` is the score at the design light.
 */
export function lightSensitivity(M, runs, s, tol, n = 3) {
  const lights = sweepLights(s, tol, n);
  const avg = new Float64Array(M.w * M.h);
  const scores = [];
  let worst = null;
  for (const ls of lights) {
    const shadow = renderShadow(runs, makeLight(ls), M);
    for (let i = 0; i < avg.length; i++) avg[i] += shadow[i];
    const sc = { ...compareShadow(shadow, M.dark), settings: ls };
    scores.push(sc);
    if (!worst || sc.iou < worst.iou) worst = sc;
  }
  for (let i = 0; i < avg.length; i++) avg[i] /= lights.length;
  const nominal = compareShadow(renderShadow(runs, makeLight(s), M), M.dark);
  return { avg, nominal, worst, scores, n: lights.length };
}

/** Fraction of the target black that is NOT reliably shaded across the sweep (avg < threshold). */
export function fringeFraction(avg, dark, threshold = 0.98) {
  let t = 0, fringe = 0;
  for (let i = 0; i < dark.length; i++) {
    if (!dark[i]) continue;
    t++;
    if (avg[i] < threshold) fringe++;
  }
  return t ? fringe / t : 0;
}
