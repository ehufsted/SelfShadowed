// core/filters.js + core/kuwahara.js: the gray image's filter chain.

import { check, section, num, grayRGBA } from './runner.js';
import { applyFilters, chainOf, defaultFilters } from '../src/core/filters.js';
import { makeImage } from '../src/shim/image.js';
import { buildMask } from '../src/core/mask.js';
import { withDefaults } from '../src/core/units.js';

const img = (w, h, fn) => { const m = makeImage(w, h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m.data[y * w + x] = fn(x, y); return m; };
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const sd = (a) => { const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length); };
const only = (id, params = {}) => {
  const f = defaultFilters();
  f.on[id] = true;
  f.params[id] = { ...f.params[id], ...params };
  return f;
};
// seeded noise
const rng = (seed) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

export function run() {
  section('core.filters', 'Blur, CLAHE and Kuwahara on the gray image, in chain order, sizes in mm; an empty chain is a no-op.');
  const r = rng(3);
  const noisy = img(80, 60, () => 0.5 + 0.3 * (r() - 0.5));

  check('nothing enabled: the very same image comes back', applyFilters(noisy, defaultFilters(), 0.5) === noisy);

  const b = applyFilters(noisy, only('blur', { radius: 1 }), 0.5);
  check('blur keeps the mean and calms the noise', Math.abs(mean(b.data) - mean(noisy.data)) < 1e-3 && sd(b.data) < 0.3 * sd(noisy.data),
    `sd ${num(sd(noisy.data), 3)} -> ${num(sd(b.data), 3)}`);
  check('blur radius 0 is a no-op', applyFilters(noisy, only('blur', { radius: 0 }), 0.5) === noisy);

  // CLAHE: a dim, low-contrast ramp gets stretched toward the full range
  const dim = img(100, 60, (x) => 0.35 + 0.1 * (x / 99));
  const c = applyFilters(dim, only('clahe', { tileSize: 25, clipLimit: 4 }), 0.5);
  const lo = Math.min(...c.data), hi = Math.max(...c.data);
  check('CLAHE stretches a low-contrast ramp (at least doubles it), and stays in [0, 1]', hi - lo > 0.2 && lo >= 0 && hi <= 1, `range 0.10 -> ${num(hi - lo, 2)}`);
  const flat = applyFilters(img(60, 60, () => 0.4), only('clahe'), 0.5);
  check('...but a flat image stays flat (the contrast limit)', sd(Array.from(flat.data)) < 1e-6);

  // Kuwahara: a noisy step edge is flattened on both sides, the edge kept in place
  const r2 = rng(9);
  const step = img(80, 60, (x) => (x < 40 ? 0.2 : 0.8) + 0.15 * (r2() - 0.5));
  const k = applyFilters(step, only('kuwahara', { size: 4, anisotropy: 1, sharpness: 8 }), 0.5);
  const side = (im, x0, x1) => { const v = []; for (let y = 5; y < 55; y++) for (let x = x0; x < x1; x++) v.push(im.data[y * 80 + x]); return v; };
  const colMean = (im, x) => mean(side(im, x, x + 1));
  let edge = 0, best = 0;
  for (let x = 1; x < 79; x++) { const d = colMean(k, x + 1) - colMean(k, x - 1); if (d > best) { best = d; edge = x; } }
  check('Kuwahara flattens noise on both sides of an edge', sd(side(k, 5, 30)) < 0.5 * sd(side(step, 5, 30)) && sd(side(k, 50, 75)) < 0.5 * sd(side(step, 50, 75)),
    `sd ${num(sd(side(step, 5, 30)), 3)} -> ${num(sd(side(k, 5, 30)), 3)}`);
  check('...and keeps the edge where it was, and sharp', Math.abs(edge + 0.5 - 40) <= 1.5 && colMean(k, 36) < 0.3 && colMean(k, 43) > 0.7,
    `edge at x = ${edge}, either side ${num(colMean(k, 36), 2)} / ${num(colMean(k, 43), 2)}`);

  // the chain: order matters, disabled filters drop out
  const two = only('blur', { radius: 2 });
  two.on.clahe = true;
  const ab = applyFilters(dim, { ...two, order: ['blur', 'clahe', 'kuwahara'] }, 0.5);
  const ba = applyFilters(dim, { ...two, order: ['clahe', 'blur', 'kuwahara'] }, 0.5);
  check('the chain runs in its order (blur then CLAHE differs from CLAHE then blur)', ab.data.some((v, i) => Math.abs(v - ba.data[i]) > 1e-3));
  check('the chain lists only enabled filters, in order', chainOf({ ...two, order: ['clahe', 'kuwahara', 'blur'] }).map((q) => q.f.id).join() === 'clahe,blur');

  // through the mask: blur removes a hairline the threshold would otherwise keep
  const hair = grayRGBA(100, 60, (x, y) => (x === 50 && y > 10 && y < 50 ? 0 : 255));
  const s0 = withDefaults({ widthMm: 100, maxDim: 100, despeckleMm2: 0, blurPx: 0 });
  const raw = buildMask(hair, s0), soft = buildMask(hair, { ...s0, filters: only('blur', { radius: 1.5 }) });
  check('in the mask: blurring before the threshold removes a 1 px hairline', raw.dark.reduce((a, v) => a + v, 0) > 30 && soft.dark.reduce((a, v) => a + v, 0) === 0);
  check('...and the mask keeps the filtered gray image', soft.gray.length === 100 * 60 && Math.min(...soft.gray) > 0.5);
}
