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
  section('core.perforate', 'Slotted walls: light through the slots matches the tone asked for; the metal keeps its web, bands and tabs; cuts allow for the thickness.');
  // directional light from the top (azimuth 0): shadows run +y from a wall along x
  const light = makeLight({ lightType: 'dir', lightAz: 0, lightElev: 45 });
  const wall = straightWall(80, 20);
  const base = withDefaults({ wallT: 0, kerf: 0, perfWebMm: 0.6, perfMinHoleMm: 0.3, perfBandMm: 1.5, perfPitchMm: 2.5, slotLenMm: 4, tabW: 5, perforate: 'slots' });
  const flat = { engrave: [] };
  const slots = (tone, extra = {}) => perforateWall(light, wall, flat, { ...base, ...extra }, typeof tone === 'function' ? tone : () => tone);
  const openArea = (r) => r.open.reduce((a, P) => a + Math.abs(polyArea({ xs: P.us, ys: P.zs })), 0);
  // the area slots may use: between the bands, outside the end spans
  const usable = (20 - 2 * 1.5) * (80 - 2 * (1 + 0.6));

  const r = slots(0.5);
  check('a 50% tone opens about half the wall (less its bridges)', r.open.length > 10 && Math.abs(openArea(r) / usable - 0.5) < 0.1,
    `${r.open.length} slots, open ${num(openArea(r) / usable, 3)}`);
  const centers = r.open.map((P) => (Math.min(...P.us) + Math.max(...P.us)) / 2);
  check('slots are vertical, centered a pitch apart', r.open.every((P) => P.us[0] === P.us[3] && P.us[1] === P.us[2]) &&
    centers.every((c) => Math.abs((c - 1.25) / 2.5 - Math.round((c - 1.25) / 2.5)) < 1e-9));
  const zs = r.cut.flatMap((P) => P.ys.map((y) => -y));
  check('no slot in the bottom or top band', Math.min(...zs) >= 1.5 - 1e-9 && Math.max(...zs) <= 20 - 1.5 + 1e-9,
    `z ${num(Math.min(...zs), 2)}..${num(Math.max(...zs), 2)}`);
  check('over a tab, slots stay above its deeper band', r.cut.every((P) => P.xs.every((x, i) =>
    (Math.abs(x - 10) >= 2.5 + 0.6 - 1e-9 && Math.abs(x - 70) >= 2.5 + 0.6 - 1e-9) || -P.ys[i] >= 1.5 + 1 - 1e-9)));
  check('more light where the tone is lighter, none where it is black', openArea(slots(0.3)) > openArea(slots(0.5)) &&
    openArea(slots(0.5)) > openArea(slots(0.8)) && openArea(slots(1)) === 0,
    `${num(openArea(slots(0.3)), 0)} > ${num(openArea(slots(0.5)), 0)} > ${num(openArea(slots(0.8)), 0)} > ${num(openArea(slots(1)), 0)} mm2`);
  // the width follows the tone along the shadow: lighter farther out
  const grad = slots((x, y) => Math.max(0, 1 - (y - 20) / 20));   // darkest at the wall, lighter out to 20 mm
  const near = grad.open.filter((P) => Math.max(...P.zs) < 8), far = grad.open.filter((P) => Math.min(...P.zs) > 12);
  const wOf = (P) => Math.max(...P.us) - Math.min(...P.us);
  check("a slot's width follows the tone where it lands: wider farther out, where the tone is lighter",
    near.length && far.length && Math.max(...near.map(wOf)) < Math.min(...far.map(wOf)), `${num(Math.max(...near.map(wOf)), 2)} < ${num(Math.min(...far.map(wOf)), 2)} mm`);

  // the web between neighboring columns and between a column's segments
  const cuts = slots(0.1).cut;
  let worst = Infinity;
  for (let i = 0; i < cuts.length; i++) for (let j = i + 1; j < cuts.length; j++) {
    const A = cuts[i], B = cuts[j];
    const gx = Math.max(Math.min(...B.xs) - Math.max(...A.xs), Math.min(...A.xs) - Math.max(...B.xs));
    const gy = Math.max(Math.min(...B.ys) - Math.max(...A.ys), Math.min(...A.ys) - Math.max(...B.ys));
    worst = Math.min(worst, Math.max(gx, gy));
  }
  check('every two slots keep the min web between them', worst >= 0.6 - 1e-6, `closest ${num(worst, 3)} mm`);

  // thickness: each cut is longer than its opening by T tan(e) (cos beta = 1 here)
  const thick = slots(0.5, { wallT: 0.5 });
  const P0 = thick.open[0], C0 = thick.cut[0];
  const hOpen = Math.max(...P0.zs) - Math.min(...P0.zs), hCut = Math.max(...C0.ys) - Math.min(...C0.ys);
  check('thickness: each cut is longer than its opening by T tan(e)', Math.abs(hCut - hOpen - 0.5 * Math.tan(Math.PI / 4)) < 1e-6,
    `opening ${num(hOpen, 3)}, cut ${num(hCut, 3)} mm`);

  // end to end: a black rectangle that is a 70%-dark gray in the image, slotted
  const M = maskOf(100, 40, 1, (x, y) => x >= 30 && x < 70 && y >= 5 && y < 35);
  M.gray = Float32Array.from(M.field, (v) => (v < 0.5 ? 0.3 : 1));
  const ps = { ...plain, lightType: 'dir', lightAz: 270, lightElev: 45, kerf: 0, wallT: 0.5, perforate: 'slots' };
  const perf = kit(M, ps);
  let lit = 0, n = 0;
  for (let y = 8; y < 32; y++) for (let x = 34; x < 66; x++) { n++; if (!perf.shadow[y * 100 + x]) lit++; }
  check('end to end: a slotted wall lights about 30% of a 70%-dark region', perf.stats.holes > 20 && Math.abs(lit / n - 0.3) < 0.08,
    `${perf.stats.holes} slots, ${num(lit / n, 3)} lit`);
  check('...scored by tone', perf.score.toneErr < 0.12, `tone error ${num(perf.score.toneErr, 3)}`);
  check('...and the slots go onto the strip sheet as inner cuts', perf.sheets.slice(1).reduce((a, sh) => a + sh.inner.length, 0) === perf.stats.holes);
  check('old perforation styles (stipple, grid) read as none', withDefaults({ perforate: 'stipple' }).perforate === 'off' && withDefaults({ perforate: 'grid' }).perforate === 'off');
}
