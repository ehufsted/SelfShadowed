// core/screen.js: the line screen. Each band's shaded fraction should be its
// darkness; lines sit on the grid across the light; white gets no walls.

import { check, section, num, maskOf, plain } from './runner.js';
import { geometryFromMask, buildKit } from '../src/pipeline.js';

/** A mask whose gray is fn(x, y) in mm (no threshold involved: the screen reads gray). */
function grayMask(w, h, fn) {
  const M = maskOf(w, h, 1, () => false);
  const g = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) g[j * w + i] = fn(i + 0.5, j + 0.5);
  return { ...M, gray: g, field: Float32Array.from(g) };
}
const kit = (M, s) => buildKit(geometryFromMask(M, s), s);

/** Shaded fraction of shadow over x in [x0, x1), rows y0..y1. */
function covered(k, x0, x1, y0, y1) {
  const { w } = k.plan;
  let a = 0, n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { a += k.shadow[y * w + x]; n++; }
  return a / n;
}

export function run() {
  section('core.screen', 'Line screen: walls across the light every pitch; each band\'s shaded fraction is its darkness.');
  const s = { ...plain, toneMode: 'lines', screenMm: 6, screenMinMm: 0.3, lightType: 'dir', lightAz: 270, lightElev: 35, maxH: 100, minRunMm: 2 };

  // a flat 50% gray: every band half shaded, walls on x = 6k, all the same height
  const half = kit(grayMask(120, 60, () => 0.5), s);
  const xs = [...new Set(half.runs.map((r) => Math.round(r.xs[0] * 1000) / 1000))].sort((a, b) => a - b);
  const want = 0.5 * 6 * Math.tan((35 * Math.PI) / 180);
  check('flat 50% gray, light from the left: vertical walls every 6 mm', half.runs.length >= 15 && xs.every((x) => Math.abs(x / 6 - Math.round(x / 6)) < 1e-6),
    `${half.runs.length} walls at x = ${xs.slice(0, 5).join(', ')}...`);
  // (away from the image's edges, where its gray blends with the white beyond)
  const hs = half.runs.filter((r) => r.xs[0] <= 120 - 6).flatMap((r) => Array.from(r.h).filter((_, i) => r.ys[i] > 1 && r.ys[i] < 59));
  check('...each as tall as casts half a pitch: 0.5 x 6 x tan 35 (away from the edges)', hs.every((v) => Math.abs(v - want) < 0.05), `h = ${num(Math.min(...hs), 3)}..${num(Math.max(...hs), 3)} (want ${num(want, 3)})`);
  const c = covered(half, 12, 108, 10, 50);
  check('...and half of each band is shaded', Math.abs(c - 0.5) < 0.05, `covered ${num(c, 3)}`);
  check('...the tone score agrees: error small, no bias to speak of', half.score.toneErr < 0.06 && Math.abs(half.score.toneBias) < 0.03,
    `error ${num(half.score.toneErr, 3)}, bias ${num(half.score.toneBias, 3)}`);

  // a ramp across the walls' direction: darker toward the bottom
  const ramp = kit(grayMask(120, 60, (x, y) => 1 - y / 60), s);
  const top = covered(ramp, 12, 108, 5, 15), bot = covered(ramp, 12, 108, 45, 55);
  check('a ramp along the walls: lines thicken where it darkens, about in proportion', Math.abs(top - 10 / 60) < 0.06 && Math.abs(bot - 50 / 60) < 0.06,
    `covered ${num(top, 2)} (want ${num(10 / 60, 2)}) .. ${num(bot, 2)} (want ${num(50 / 60, 2)})`);

  // white gets nothing
  const blank = kit(grayMask(120, 60, () => 1), s);
  check('a white image gets no walls', blank.runs.length === 0);

  // a point light: arcs round its foot, a pitch apart
  // gray 0.4: 60% dark
  const pk = kit(grayMask(120, 80, () => 0.4), { ...s, lightType: 'point', lightX: 60, lightY: -40, lightZ: 150 });
  const radii = pk.runs.map((r) => {
    const ds = Array.from(r.xs, (x, i) => Math.hypot(x - 60, r.ys[i] + 40));
    return { r: ds.reduce((a, b) => a + b, 0) / ds.length, spread: Math.max(...ds) - Math.min(...ds) };
  });
  check('point light: screen walls are arcs round its foot, at whole pitches', pk.runs.length > 5 && radii.every((q) => q.spread < 0.05 && Math.abs(q.r / 6 - Math.round(q.r / 6)) < 0.01),
    `${pk.runs.length} arcs, worst spread ${num(Math.max(...radii.map((q) => q.spread)), 3)}`);
  const pc = covered(pk, 20, 100, 20, 60);
  check('...and shade a 60%-dark gray 60% (away from the edges)', Math.abs(pc - 0.6) < 0.04, `covered ${num(pc, 3)}; whole-plan bias ${num(pk.score.toneBias, 3)}`);

  // the walls are ordinary strips: tabs, slots, and their sheets
  check('screen walls get tabs and ground slots like any wall', half.runs.every((r) => r.tabs.length >= 1) &&
    half.sheets[0].inner.length === half.runs.reduce((a, r) => a + r.tabs.length, 0));
}
