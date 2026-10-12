// LINE SCREEN: halftone the image with the walls' shadows, like an engraving.
//
// Walls stand on a grid perpendicular to the light, `screenMm` apart --
// straight lines for a directional light, circles round a point light's foot.
// Each wall is responsible for the band behind it, up to the next one, and casts
// a shadow t = (mean darkness along that band) x (band width): so the band's
// shaded fraction is its gray, thick lines where the image is dark, thin where it
// is light, none where it is white. The wall's height is whatever casts t from
// where it stands (shadowHeight.heightFor), so it varies along the wall with the
// image -- the top edge of every strip is the image's tone along that line.
//
// Darkness d = (1 - gray)^gamma from the filtered gray image (gray, not the
// threshold); invert swaps it. A shadow thinner than screenMinMm is not worth a
// wall: those stretches get none, short gaps are bridged at that width, short
// walls dropped, long ones split for the stock, as for every other wall.
//
// toneScore is the screen's shadow check: the cast shadow and the target
// darkness are both blurred to about the screen's scale -- what the eye does
// when it averages lines into gray -- and compared, mean |difference|.

import { shadowDir, heightFor } from './shadowHeight.js';
import { makeRun, splitCuts } from './geometry.js';
import { blurGaussian, makeImage } from '../shim/image.js';

/** Darkness 0..1 at (x, y) mm, bilinear; outside the plan it is white (0). */
export function darknessSampler(M, s) {
  const { w, h, dpx } = M, g = s.toneGamma > 0 ? s.toneGamma : 1;
  const gray = M.gray || M.field;   // (an exact test mask has no image: its field is its gray)
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) {
    const v = s.invert ? gray[i] : 1 - gray[i];
    d[i] = Math.pow(Math.min(1, Math.max(0, v)), g);
  }
  const at = (i, j) => (i < 0 || j < 0 || i >= w || j >= h ? 0 : d[j * w + i]);
  const sample = (x, y) => {
    const fx = x / dpx - 0.5, fy = y / dpx - 0.5, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
    return at(ix, iy) * (1 - tx) * (1 - ty) + at(ix + 1, iy) * tx * (1 - ty) + at(ix, iy + 1) * (1 - tx) * ty + at(ix + 1, iy + 1) * tx * ty;
  };
  return { d, sample };
}

/** The screen's lines: [{pts:[[x, y]...], band}] -- band is the gap to the next line, mm. */
function screenLines(M, light, pitch, step) {
  const { W, H } = M, cs = [[0, 0], [W, 0], [W, H], [0, H]], lines = [];
  if (light.type === 'dir') {
    const dx = light.dx, dy = light.dy, nx = -dy, ny = dx;
    const p = cs.map(([x, y]) => x * dx + y * dy), q = cs.map(([x, y]) => x * nx + y * ny);
    const q0 = Math.min(...q), q1 = Math.max(...q);
    for (let k = Math.floor(Math.min(...p) / pitch); k * pitch <= Math.max(...p); k++) {
      const pts = [];
      for (let t = q0; t <= q1; t += step) pts.push([k * pitch * dx + t * nx, k * pitch * dy + t * ny]);
      lines.push({ pts, band: pitch, closed: false });
    }
  } else {
    const far = Math.max(...cs.map(([x, y]) => Math.hypot(x - light.x, y - light.y)));
    const cx = Math.min(W, Math.max(0, light.x)), cy = Math.min(H, Math.max(0, light.y));
    const near = Math.hypot(cx - light.x, cy - light.y);
    for (let r = Math.max(pitch / 2, Math.ceil(near / pitch) * pitch); r <= far; r += pitch) {
      const n = Math.max(16, Math.ceil((2 * Math.PI * r) / step)), pts = [];
      for (let i = 0; i < n; i++) { const a = (2 * Math.PI * i) / n; pts.push([light.x + r * Math.cos(a), light.y + r * Math.sin(a)]); }
      lines.push({ pts, band: pitch, closed: true });
    }
  }
  return lines;
}

/**
 * The screen's walls, as runs ({xs, ys, s, L, h, screen:true, joinsNext}); the
 * caller numbers them and their joins.
 * @returns {{runs:Array, capped:number}}
 */
export function screenWalls(M, light, s, maxLen = Infinity) {
  const pitch = Math.max(1, s.screenMm), step = Math.min(0.5, M.dpx);
  const { sample } = darknessSampler(M, s);
  const runs = [];
  let capped = 0;
  for (const line of screenLines(M, light, pitch, step)) {
    const n = line.pts.length;
    const t = new Float64Array(n), h = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const [x, y] = line.pts[i];
      if (x < 0 || y < 0 || x > M.W || y > M.H) continue;
      const d = shadowDir(light, x, y);
      if (!d) continue;
      // mean darkness over the band this wall shades
      let acc = 0, k = 0;
      for (let u = 0.5 * step; u < line.band; u += step) { acc += sample(x + u * d.dx, y + u * d.dy); k++; }
      t[i] = k ? (acc / k) * line.band : 0;
      if (t[i] < s.screenMinMm) { t[i] = 0; continue; }
      h[i] = heightFor(light, d.r, t[i]);
      if (h[i] > s.maxH) { h[i] = s.maxH; capped++; }
    }
    // short gaps bridged at the thinnest line
    const minH = (i) => { const d = shadowDir(light, line.pts[i][0], line.pts[i][1]); return d ? heightFor(light, d.r, s.screenMinMm) : 0; };
    let i = 0;
    while (i < n) {
      if (h[i] > 0) { i++; continue; }
      let j = i;
      while (j < n && !(h[j] > 0)) j++;
      if (i > 0 && j < n && (j - i + 1) * step < s.bridgeGapMm) for (let q = i; q < j; q++) h[q] = minH(q);
      i = j;
    }
    // stretches -> walls (a circle's stretch may wrap round its start)
    let start = 0;
    if (line.closed) { start = Array.from(h).findIndex((v) => !(v > 0)); if (start < 0) start = 0; }
    let cur = [];
    const flush = () => {
      if (cur.length >= 2) runs.push(...toWalls(cur, light, s, maxLen));
      cur = [];
    };
    for (let k = 0; k < n; k++) {
      const q = (start + k) % n;
      if (h[q] > 0) cur.push([line.pts[q][0], line.pts[q][1], h[q]]); else flush();
    }
    flush();
  }
  return { runs, capped };
}

/** One stretch of screen line -> oriented, split walls. */
function toWalls(pts, light, s, maxLen) {
  let X = pts.map((p) => p[0]), Y = pts.map((p) => p[1]), H = pts.map((p) => p[2]);
  // lit side (toward the light) on the left, as every wall runs
  const m = pts.length >> 1, d = shadowDir(light, X[m], Y[m]);
  const tx = X[X.length - 1] - X[0], ty = Y[Y.length - 1] - Y[0];
  if (d && -ty * d.dx + tx * d.dy < 0) { X = X.reverse(); Y = Y.reverse(); H = H.reverse(); }
  const whole = makeRun(X, Y);
  if (whole.L < s.minRunMm) return [];
  const cut = splitCuts(whole.s, maxLen), out = [];
  for (let p = 0; p + 1 < cut.length; p++) {
    const a = cut[p], b = cut[p + 1];
    out.push({
      ...makeRun(X.slice(a, b + 1), Y.slice(a, b + 1)), h: Float64Array.from(H.slice(a, b + 1)),
      screen: true, loop: -1, joinStart: null, joinEnd: null, joinsNext: p + 2 < cut.length,
    });
  }
  return out;
}

/**
 * The screen's shadow check: cast shadow vs target darkness, both blurred to
 * the screen's scale. Also returns the blurred shadow as gray, for display.
 */
export function toneScore(M, shadow, s, target = null, scaleMm = s.screenMm) {
  const { w, h, dpx } = M;
  const d = target || darknessSampler(M, s).d;
  const A = makeImage(w, h), D = makeImage(w, h);
  for (let i = 0; i < w * h; i++) { A.data[i] = shadow[i]; D.data[i] = d[i]; }
  const sigma = (0.6 * Math.max(1, scaleMm)) / dpx;
  const a = blurGaussian(A, sigma).data, b = blurGaussian(D, sigma).data;
  let err = 0, bias = 0;
  for (let i = 0; i < w * h; i++) { err += Math.abs(a[i] - b[i]); bias += a[i] - b[i]; }
  return { toneErr: err / (w * h), toneBias: bias / (w * h), seen: a };
}
