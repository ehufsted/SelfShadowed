// core/gridWalls.js: inner walls on one global grid across the light, spaced
// so none shades the next -- lines for a directional light, circles round a
// point light with the spacing growing outward.

import { check, section, num, maskOf, plain } from './runner.js';
import { geometryFromMask, buildKit } from '../src/pipeline.js';
import { sampleField } from '../src/core/shadowHeight.js';

const kit = (M, s) => buildKit(geometryFromMask(M, s), s);
const mod = (v, S) => { const m = ((v % S) + S) % S; return Math.min(m, S - m); };

export function run() {
  section('core.gridWalls', 'Grid inner walls: perpendicular to the light, one global grid, spaced so each max-height wall\'s shadow just reaches the next.');

  // lit end-on from the left: lines x = k S, S = maxH / tan(elev) - overlap
  const band = maskOf(120, 50, 1, (x, y) => x >= 20 && x < 90 && y >= 10 && y < 40);
  const s = { ...plain, lightType: 'dir', lightAz: 270, lightElev: 35, maxH: 15, minH: 1, innerStyle: 'grid', innerOverlapMm: 0.5 };
  const S = 15 / Math.tan((35 * Math.PI) / 180) - 0.5;
  const k = kit(band, s);
  const grid = k.runs.filter((r) => r.grid);
  const off = Math.max(...grid.flatMap((r) => Array.from(r.xs, (x) => mod(x, S))));
  check('directional, light from the left: grid walls are vertical lines at x = k S', grid.length >= 3 && off < 1e-6,
    `${grid.length} walls at x = ${grid.map((r) => num(r.xs[0], 2)).join(', ')} (S = ${num(S, 2)}), worst off-grid ${num(off, 6)}`);
  check('...they shade the band', k.score.iou > 0.95, `IoU ${num(k.score.iou)}`);
  check('...stand in the black, clear of the boundary walls', grid.every((r) => Array.from(r.xs).every((x, i) => sampleField(band, x, r.ys[i]) < 0.5)) && k.clashes.length === 0);

  // lit from the top: lines y = k S
  const tall = maskOf(60, 100, 1, (x, y) => x >= 20 && x < 40 && y >= 10 && y < 90);
  const kt = kit(tall, { ...s, lightAz: 0 });
  const gt = kt.runs.filter((r) => r.grid);
  const offY = Math.max(...gt.flatMap((r) => Array.from(r.ys, (y) => mod(y, S))));
  check('azimuth 0 (light from the top): grid walls are horizontal lines at y = k S', gt.length >= 3 && offY < 1e-6 && kt.score.iou > 0.95,
    `${gt.length} walls at y = ${gt.map((r) => num(r.ys[0], 1)).join(', ')}, IoU ${num(kt.score.iou)}`);

  // a point light above the top edge: circles round its foot, r[k+1] = r[k] Lz / (Lz - maxH) - overlap
  const sq = maskOf(100, 100, 1, (x, y) => x >= 10 && x < 90 && y >= 10 && y < 95);
  const ps = { ...s, lightType: 'point', lightX: 50, lightY: -40, lightZ: 100, maxH: 30 };
  const kp = kit(sq, ps);
  const gp = kp.runs.filter((r) => r.grid);
  const radii = gp.map((r) => {
    const ds = Array.from(r.xs, (x, i) => Math.hypot(x - 50, r.ys[i] + 40));
    return { r: ds.reduce((a, b) => a + b, 0) / ds.length, spread: Math.max(...ds) - Math.min(...ds) };
  });
  const distinct = [...new Set(radii.map((q) => q.r.toFixed(1)))].map(Number).sort((a, b) => a - b);
  const ratioOk = distinct.slice(1).every((r, i) => Math.abs(r - (distinct[i] * 100 / 70 - 0.5)) < 0.2);
  check('point light: grid walls are arcs centered on the light\'s foot', gp.length >= 2 && radii.every((q) => q.spread < 0.05),
    `${gp.length} arcs, radii ${distinct.join(', ')} mm, worst spread ${num(Math.max(...radii.map((q) => q.spread)), 4)}`);
  check('...their radii grow by Lz / (Lz - maxH), less the overlap, from one to the next', distinct.length >= 2 && ratioOk);
  check('...and they shade the square', kp.score.iou > 0.95, `IoU ${num(kp.score.iou)}`);

  // a light right over the plan (over a white hole in a black ring): the
  // circles near the light barely advance; they used to stop the grid dead
  const ringM = maskOf(100, 100, 1, (x, y) => { const r = Math.hypot(x - 50, y - 50); return r >= 15 && r < 45; });
  const kr = kit(ringM, { ...s, lightType: 'point', lightX: 50, lightY: 50, lightZ: 100, maxH: 20 });
  check('point light over the plan: grid circles start near the light and still reach the black', kr.runs.some((r) => r.grid) && kr.score.iou > 0.9,
    `${kr.runs.filter((r) => r.grid).length} grid walls, IoU ${num(kr.score.iou)}`);

  // grid walls longer than the stock are split, and each split carries its join both ways
  const ks = kit(band, { ...s, maxStripMm: 18, sheetW: 1000 });
  const gs = ks.runs.filter((r) => r.grid);
  const joined = gs.filter((r) => r.joinEnd).every((r) => gs.some((q) => q.joinStart === r.joinEnd));
  check("split inner walls: every piece's end join is some piece's start join", gs.some((r) => r.joinEnd) && joined,
    gs.map((r) => `${r.id}:J${r.joinStart}-J${r.joinEnd}`).join(' '));
  check('...and the joins are not reported as colliding walls', ks.clashes.length === 0, `${ks.clashes.length} clash(es)`);

  // nothing capped, nothing to do
  const none = kit(band, { ...s, maxH: 1000 });
  check('with no wall capped, the grid adds no walls', !none.runs.some((r) => r.grid));
}
