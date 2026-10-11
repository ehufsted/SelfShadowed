// Image filters, applied to the grayscale image before the threshold: a CHAIN,
// run in the order given, each filter on or off. (After HalftoneCuttable's
// style.js, on one gray channel instead of RGB.)
//
// They run on the working raster (maxDim on the long side), with sizes in mm on
// the plan, so a filter means the same thing at any resolution. An empty chain
// passes the image through untouched (the very same object).
//
// settings.filters = {order: [id...], on: {id: bool}, params: {id: {key: value}}}
//
//   BLUR (Gaussian)  softens grain and noise into an even gradient, so the
//     threshold traces smooth boundaries instead of ragged ones
//   CLAHE (Contrast Limited Adaptive Histogram Equalization, Pizer et al. 1987)
//     equalizes contrast tile by tile: each tile's histogram, its tall bins
//     clipped at a multiple of the average and the excess spread evenly, becomes
//     its own curve, and each pixel's curve is interpolated between its four
//     nearest tiles, so tiles do not show as seams. A flat or unevenly lit photo
//     then splits into black and white by local detail rather than by where the
//     light happened to fall.
//   PAINTERLY (Kuwahara)  flattens the image into even patches with crisp edges
//     (core/kuwahara.js), which a threshold turns into clean shapes
//
// Each filter is a registry entry {id, label, blurb, params, apply(gray, p, dpx)};
// params are {key, label, min, max, step, def, unit}.

import { blurGaussian } from '../shim/image.js';
import { kuwahara } from './kuwahara.js';

const blurFilter = {
  id: 'blur',
  label: 'Blur (Gaussian)',
  blurb: 'Softens grain and noise into an even gradient, so the threshold traces smooth boundaries.',
  params: [{ key: 'radius', label: 'Blur radius', min: 0, max: 10, step: 0.1, def: 1, unit: 'mm' }],
  apply: (g, p, dpx) => (p.radius / dpx > 0.3 ? blurGaussian(g, p.radius / dpx) : g),
};

const claheFilter = {
  id: 'clahe',
  label: 'Local contrast (CLAHE)',
  blurb: 'Equalizes contrast within local tiles, so an unevenly lit photo splits into black and white by its detail, not by where the light fell. Contrast limit keeps a flat tile from being stretched into noise.',
  params: [
    { key: 'tileSize', label: 'Tile size', min: 5, max: 100, step: 1, def: 25, unit: 'mm' },
    { key: 'clipLimit', label: 'Contrast limit', min: 1, max: 8, step: 0.5, def: 2, unit: '' },
  ],
  apply: clahe,
};

const kuwaharaFilter = {
  id: 'kuwahara',
  label: 'Painterly (Kuwahara)',
  blurb: 'Flattens the image into even patches with crisp edges, stretched along the form, which the threshold turns into clean shapes.',
  params: [
    { key: 'size', label: 'Brush size', min: 0.5, max: 10, step: 0.1, def: 2, unit: 'mm' },
    { key: 'anisotropy', label: 'Anisotropy', min: 0, max: 3, step: 0.1, def: 1, unit: '' },
    { key: 'sharpness', label: 'Sharpness', min: 2, max: 16, step: 1, def: 8, unit: '' },
  ],
  apply: kuwahara,
};

export const FILTERS = [blurFilter, claheFilter, kuwaharaFilter];
export const filterById = (id) => FILTERS.find((f) => f.id === id);

/** The default chain settings: every filter off, in registry order, at its defaults. */
export function defaultFilters() {
  return {
    order: FILTERS.map((f) => f.id),
    on: Object.fromEntries(FILTERS.map((f) => [f.id, false])),
    params: Object.fromEntries(FILTERS.map((f) => [f.id, Object.fromEntries(f.params.map((p) => [p.key, p.def]))])),
  };
}

/**
 * Filter settings made whole, over the defaults: unknown ids dropped, new
 * filters appended to the order (off), every param filled in. The one place
 * this is done -- settings, saved settings and the chain all go through it.
 */
export function normalizeFilters(f = {}) {
  const d = defaultFilters();
  const order = (f.order || []).filter((id) => filterById(id));
  for (const id of d.order) if (!order.includes(id)) order.push(id);
  return {
    order,
    on: Object.fromEntries(d.order.map((id) => [id, !!(f.on && f.on[id])])),
    params: Object.fromEntries(d.order.map((id) => [id, { ...d.params[id], ...(f.params && f.params[id]) }])),
  };
}

/** The enabled filters, in chain order, each with its params. */
export function chainOf(filters) {
  if (!filters) return [];
  const n = normalizeFilters(filters);
  return n.order.filter((id) => n.on[id]).map((id) => ({ f: filterById(id), p: n.params[id] }));
}

/**
 * @param {{w, h, data:Float32Array}} gray  0 = black, 1 = white
 * @param {object} filters  settings.filters
 * @param {number} dpx  mm per pixel
 * @returns the filtered image, or `gray` itself when nothing is enabled
 */
export function applyFilters(gray, filters, dpx) {
  let out = gray;
  for (const { f, p } of chainOf(filters)) out = f.apply(out, p, dpx);
  return out;
}

const BINS = 256;

function clahe(gray, p, dpx) {
  const { w, h, data } = gray, n = w * h;
  const Y = new Uint8Array(n);
  for (let i = 0; i < n; i++) Y[i] = Math.max(0, Math.min(255, Math.round(255 * data[i])));

  // one contrast-limited equalization curve per tile
  const tilePx = Math.max(8, p.tileSize / dpx);
  const tx = Math.max(1, Math.round(w / tilePx)), ty = Math.max(1, Math.round(h / tilePx));
  const tw = w / tx, th = h / ty;
  const luts = new Array(tx * ty);
  for (let j = 0; j < ty; j++) {
    const y0 = Math.floor(j * th), y1 = j === ty - 1 ? h : Math.floor((j + 1) * th);
    for (let i = 0; i < tx; i++) {
      const x0 = Math.floor(i * tw), x1 = i === tx - 1 ? w : Math.floor((i + 1) * tw);
      const hist = new Float64Array(BINS);
      let count = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { hist[Y[y * w + x]]++; count++; }
      const clip = Math.max(1, (p.clipLimit * count) / BINS);
      let excess = 0;
      for (let b = 0; b < BINS; b++) if (hist[b] > clip) { excess += hist[b] - clip; hist[b] = clip; }
      const bonus = excess / BINS;
      const lut = new Float32Array(BINS);
      let acc = 0;
      for (let b = 0; b < BINS; b++) { acc += hist[b] + bonus; lut[b] = count > 0 ? acc / count : b / 255; }
      luts[j * tx + i] = lut;
    }
  }

  // each pixel's curve, bilinearly interpolated from its four nearest tiles
  const out = { w, h, data: new Float32Array(n) };
  for (let py = 0; py < h; py++) {
    const gy = (py + 0.5) / th - 0.5, gy0 = Math.floor(gy), fy = gy - gy0;
    const ty0 = Math.max(0, Math.min(ty - 1, gy0)), ty1 = Math.max(0, Math.min(ty - 1, gy0 + 1));
    for (let px = 0; px < w; px++) {
      const gx = (px + 0.5) / tw - 0.5, gx0 = Math.floor(gx), fx = gx - gx0;
      const tx0 = Math.max(0, Math.min(tx - 1, gx0)), tx1 = Math.max(0, Math.min(tx - 1, gx0 + 1));
      const i = py * w + px, y = Y[i];
      const top = luts[ty0 * tx + tx0][y] * (1 - fx) + luts[ty0 * tx + tx1][y] * fx;
      const bot = luts[ty1 * tx + tx0][y] * (1 - fx) + luts[ty1 * tx + tx1][y] * fx;
      out.data[i] = top + (bot - top) * fy;
    }
  }
  return out;
}
