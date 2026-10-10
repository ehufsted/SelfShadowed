// Shared harness machinery: output accumulation, pass/fail lines, fixtures.
//
// NOTHING HERE TOUCHES THE DOM. tests/report.js paints the accumulated HTML in a
// browser; run-tests.mjs strips it to text under node/deno. Same test modules both
// ways. (Copied from HalftoneCuttable's runner, with this app's fixtures.)

import { fieldFromDark } from '../src/core/mask.js';

const html = [];
export const say = (s) => html.push(s);
export const getHtml = () => html.join('\n');
export const reset = () => { html.length = 0; };

export const num = (v, dp = 3) => (isFinite(v) ? v.toFixed(dp) : String(v));

const tally = { pass: 0, fail: 0 };
export const getTally = () => ({ ...tally });

/** One checked claim. `detail` is the measurement, so a failure says by how much. */
export function check(label, ok, detail = '') {
  if (ok) tally.pass++; else tally.fail++;
  say(`<p><span class="${ok ? 'pass' : 'fail'}">${ok ? 'PASS' : 'FAIL'}</span> ${label}` +
      (detail ? ` <span class="note">— ${detail}</span>` : '') + '</p>');
  return ok;
}

export const section = (title, blurb = '') => {
  say(`<h2>${title}</h2>`);
  if (blurb) say(`<p class="note">${blurb}</p>`);
};

/**
 * An exact mask: pixel (i, j) is dark when dark(x, y) holds at its center
 * (x, y in mm). No blur, so a straight edge between pixels is exactly on the
 * pixel boundary -- the 0.5 crossing of a bilinear field between a 0 and a 1.
 */
export function maskOf(w, h, dpx, dark, blurPx = 0) {
  const d = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) d[j * w + i] = dark((i + 0.5) * dpx, (j + 0.5) * dpx) ? 1 : 0;
  return fieldFromDark(d, w, h, dpx, blurPx);
}

/** An RGBA fixture from fn(x, y) -> gray 0-255. */
export function grayRGBA(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = fn(x, y), p = 4 * (y * w + x);
      data[p] = data[p + 1] = data[p + 2] = v; data[p + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

/** Settings that make the maths easy to predict. */
export const plain = {
  widthMm: 100, maxDim: 100, blurPx: 0, despeckleMm2: 0, smoothMm: 0,
  minH: 1, maxH: 1000, minRunMm: 2, bridgeGapMm: 0, kerf: 0,
  lightType: 'point', lightX: 0, lightY: 0, lightZ: 100,
};
