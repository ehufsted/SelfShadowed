// Image -> the plan's black/white mask and the smooth field every later stage
// reads.
//
//   gray -> working raster (maxDim on the long side) -> filters -> threshold
//   -> despeckle black, then white (MATLAB's ~bwareaopen(~bwareaopen(im)))
//   -> FIELD: 1 = white (lit floor), 0 = black (shadow), Gaussian-blurred
//
// THE FIELD IS THE GEOMETRY. Boundaries are its 0.5 contour, shadow lengths end
// where a ray first climbs back through 0.5, and the target the shadow check
// scores against is field < 0.5. Using the one level for all three is what makes
// "the wall's shadow lands exactly on the far boundary" a checkable statement.
//
// Pixel (i, j) covers [i, i+1) x [j, j+1) px; its sample sits at the center.
// mm = px * dpx.

import { fromImageData, resize, makeImage, blurGaussian } from '../shim/image.js';
import { applyFilters } from './filters.js';

/**
 * 4-connected components of the set pixels (from HalftoneCuttable's edt.js).
 * @returns {{id:Int32Array, sizes:number[]}} id -1 off the set
 */
export function components(mask, w, h) {
  const id = new Int32Array(w * h).fill(-1);
  const stack = new Int32Array(w * h);
  const sizes = [];
  for (let s = 0; s < w * h; s++) {
    if (!mask[s] || id[s] >= 0) continue;
    const c = sizes.length;
    let top = 0, n = 0;
    stack[top++] = s; id[s] = c;
    while (top > 0) {
      const k = stack[--top];
      n++;
      const x = k % w;
      if (x > 0 && mask[k - 1] && id[k - 1] < 0) { id[k - 1] = c; stack[top++] = k - 1; }
      if (x < w - 1 && mask[k + 1] && id[k + 1] < 0) { id[k + 1] = c; stack[top++] = k + 1; }
      if (k >= w && mask[k - w] && id[k - w] < 0) { id[k - w] = c; stack[top++] = k - w; }
      if (k + w < w * h && mask[k + w] && id[k + w] < 0) { id[k + w] = c; stack[top++] = k + w; }
    }
    sizes.push(n);
  }
  return { id, sizes };
}

/** Clear every 4-connected component of `mask` smaller than minPx. In place. */
export function removeSmall(mask, w, h, minPx) {
  if (!(minPx > 1)) return 0;
  const { id, sizes } = components(mask, w, h);
  let removed = 0;
  for (let i = 0; i < mask.length; i++) {
    if (id[i] >= 0 && sizes[id[i]] < minPx) { mask[i] = 0; removed++; }
  }
  return removed;
}

/**
 * @param {{width,height,data}} rgba
 * @param {object} s  merged settings (units.js)
 * @returns {{w, h, dpx, W, H, dark:Uint8Array, field:Float32Array}}
 */
export function buildMask(rgba, s) {
  const gray0 = fromImageData(rgba);
  const k = s.maxDim / Math.max(gray0.w, gray0.h);
  const w = Math.max(4, Math.round(gray0.w * k));
  const h = Math.max(4, Math.round(gray0.h * k));
  const dpx = s.widthMm / w;
  // the image filters (core/filters.js) run on the working raster, before the threshold
  const gray = applyFilters(resize(gray0, w, h), s.filters, dpx);

  const dark = new Uint8Array(w * h);
  for (let i = 0; i < dark.length; i++) {
    const v = gray.data[i];
    dark[i] = (s.invert ? v >= s.threshold : v < s.threshold) ? 1 : 0;
  }
  const minPx = s.despeckleMm2 / (dpx * dpx);
  removeSmall(dark, w, h, minPx);
  const light = dark.map((v) => 1 - v);
  removeSmall(light, w, h, minPx);
  for (let i = 0; i < dark.length; i++) dark[i] = 1 - light[i];

  return { ...fieldFromDark(dark, w, h, dpx, s.blurPx), gray: gray.data };
}

/** The blurred field from a binary dark mask. Also how tests build exact fixtures. */
export function fieldFromDark(dark, w, h, dpx, blurPx = 0) {
  const im = makeImage(w, h);
  for (let i = 0; i < dark.length; i++) im.data[i] = dark[i] ? 0 : 1;
  const field = blurGaussian(im, blurPx).data;
  // the target: what the field says is shadow (blur can shave a corner)
  const target = new Uint8Array(w * h);
  for (let i = 0; i < target.length; i++) target[i] = field[i] < 0.5 ? 1 : 0;
  return { w, h, dpx, W: w * dpx, H: h * dpx, dark: target, field };
}
