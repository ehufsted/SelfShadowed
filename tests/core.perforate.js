// core/perforate.js: holes in walls let light into their shadows. The light
// that gets through should match the tone asked for; the metal should stay
// whole (web, bands, tabs); the cut should allow for the metal's thickness.

import { check, section, num, maskOf, plain } from './runner.js';
import { geometryFromMask, buildKit } from '../src/pipeline.js';
import { perforateWall } from '../src/core/perforate.js';
import { makeRun } from '../src/core/geometry.js';
import { makeLight } from '../src/core/shadowHeight.js';
import { withDefaults } from '../src/core/units.js';
import { polyArea } from '../src/core/polygon.js';

const kit = (M, s) => buildKit(geometryFromMask(M, s), s);

/** A straight wall along y = 0 from x = 0 to L, height h, lit from -y (light on its left as it runs +x... toward -y). */
function straightWall(L, h) {
  const n = Math.round(L / 0.5), xs = [], ys = [];
  for (let i = 0; i <= n; i++) { xs.push((L * i) / n); ys.push(20); }
  return { id: 1, ...makeRun(xs, ys), h: new Float64Array(n + 1).fill(h), tabs: [{ u: 10 }, { u: L - 10 }], corners: [] };
}

export function run() {
  section('core.perforate', 'Perforated walls: light through the holes matches the tone asked for; the metal keeps its web, bands and tabs; cuts allow for the thickness.');
  // directional light from the top (azimuth 0): shadows run +y from a wall along x
  const light = makeLight({ lightType: 'dir', lightAz: 0, lightElev: 45 });
  const wall = straightWall(80, 20);
  const base = withDefaults({ wallT: 0, kerf: 0, perfWebMm: 0.6, perfMinHoleMm: 0.3, perfBandMm: 1.5, holeMm: 1.2, perfPitchMm: 2.5, tabW: 5 });
  const flat = { engrave: [] };
  // each style at a tone it can reach (round stipple holes open at most ~35%,
  // the grid's rounded squares ~54%)
  for (const [style, tone] of [['stipple', 0.8], ['grid', 0.6], ['slots', 0.5]]) {
    const r = perforateWall(light, wall, flat, { ...base, perforate: style }, () => tone);
    // open area of the openings, on the floor; at 45 degrees floor and wall heights match
    const openA = r.open.reduce((a, P) => a + Math.abs(polyArea({ xs: P.us, ys: P.zs })), 0);
    // the area the holes may use: between the bands, outside the tab and end spans
    const usable = (20 - 2 * 1.5) * (80 - 2 * (1 + 0.6));
    // (the grid's holes come in whole cells, so judge it per holed cell)
    const frac = style === 'grid' ? openA / (r.open.length * 2.5 * 2.5) : openA / usable;
    check(`${style}: holes open the wall by (1 - tone) = ${num(1 - tone, 1)}${style === 'grid' ? ', cell by cell' : ''}`, r.open.length > 10 && Math.abs(frac - (1 - tone)) < 0.08,
      `${r.open.length} holes, open ${num(frac, 3)}`);
    const zs = r.cut.flatMap((P) => P.ys.map((y) => -y));
    check(`${style}: no hole in the bottom or top band`, Math.min(...zs) >= 1.5 - 1e-9 && Math.max(...zs) <= 20 - 1.5 + 1e-9,
      `z ${num(Math.min(...zs), 2)}..${num(Math.max(...zs), 2)}`);
    check(`${style}: over a tab, holes stay above its deeper band`, r.cut.every((P) => P.xs.every((x, i) =>
      (Math.abs(x - 10) >= 2.5 + 0.6 - 1e-9 && Math.abs(x - 70) >= 2.5 + 0.6 - 1e-9) || -P.ys[i] >= 1.5 + 1 - 1e-9)));
  }

  // darker tone, fewer openings; white, none at all (well -- all of them); black, none
  const open = (tone, style) => perforateWall(light, wall, flat, { ...base, perforate: style }, () => tone).open
    .reduce((a, P) => a + Math.abs(polyArea({ xs: P.us, ys: P.zs })), 0);
  check('grid: more light where the tone is lighter, none where it is black', open(0.5, 'grid') > open(0.7, 'grid') && open(0.7, 'grid') > open(0.9, 'grid') && open(1, 'grid') === 0,
    `${num(open(0.5, 'grid'), 0)} > ${num(open(0.7, 'grid'), 0)} > ${num(open(0.9, 'grid'), 0)} > ${num(open(1, 'grid'), 0)} mm2`);

  // the web: no two stipple holes closer than it
  const st = perforateWall(light, wall, flat, { ...base, perforate: 'stipple' }, () => 0.1).cut;
  let worst = Infinity;
  for (let i = 0; i < st.length; i++) for (let j = i + 1; j < st.length; j++) {
    const A = st[i], B = st[j];
    if (Math.abs(A.xs[0] - B.xs[0]) > 4 || Math.abs(A.ys[0] - B.ys[0]) > 4) continue;
    for (let a = 0; a < A.xs.length; a++) for (let b = 0; b < B.xs.length; b++) worst = Math.min(worst, Math.hypot(A.xs[a] - B.xs[b], A.ys[a] - B.ys[b]));
  }
  check('stipple: every two holes keep the min web between them', worst >= 0.6 - 0.05, `closest ${num(worst, 3)} mm`);

  // thickness: the cut is bigger than the opening by T tan(e) (cos beta = 1 here) top to bottom
  const thick = perforateWall(light, wall, flat, { ...base, perforate: 'grid', wallT: 0.5 }, () => 0.5);
  const P0 = thick.open[0], C0 = thick.cut[0];
  const hOpen = Math.max(...P0.zs) - Math.min(...P0.zs), hCut = Math.max(...C0.ys) - Math.min(...C0.ys);
  check('thickness: each cut is taller than its opening by T tan(e)', Math.abs(hCut - hOpen - 0.5 * Math.tan(Math.PI / 4)) < 1e-6,
    `opening ${num(hOpen, 3)}, cut ${num(hCut, 3)} mm`);

  // end to end: a 50%-gray black rectangle lit from the side, perforated
  const M = maskOf(100, 40, 1, (x, y) => x >= 30 && x < 70 && y >= 5 && y < 35);
  M.gray = Float32Array.from(M.field, (v) => (v < 0.5 ? 0.3 : 1));   // the black is a 70% gray in the image
  const ps = { ...plain, lightType: 'dir', lightAz: 270, lightElev: 45, kerf: 0, wallT: 0.5, perforate: 'grid' };
  const solid = kit(M, { ...ps, perforate: 'off' }), perf = kit(M, ps);
  let lit = 0, n = 0;
  for (let y = 8; y < 32; y++) for (let x = 34; x < 66; x++) { n++; if (!perf.shadow[y * 100 + x]) lit++; }
  check('end to end: a perforated wall lights about 30% of a 70%-dark region', perf.stats.holes > 50 && Math.abs(lit / n - 0.3) < 0.08,
    `${perf.stats.holes} holes, ${num(lit / n, 3)} lit (solid: IoU ${num(solid.score.iou, 3)})`);
  check('...scored by tone: much closer than the solid wall', perf.score.toneErr < 0.12, `tone error ${num(perf.score.toneErr, 3)}`);
  check('...and the holes go onto the strip sheet as inner cuts', perf.sheets.slice(1).reduce((a, sh) => a + sh.inner.length, 0) === perf.stats.holes);
}
