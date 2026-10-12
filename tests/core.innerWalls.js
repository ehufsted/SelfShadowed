// core/innerWalls.js: where walls are capped at maxH, inner walls standing in
// the black carry the shade on, layer by layer, and run straighter than the
// edge they follow.

import { check, section, num, maskOf, plain } from './runner.js';
import { geometryFromMask, buildKit, runPipeline } from '../src/pipeline.js';
import { generateSample } from '../src/app/samples.js';
import { sampleField } from '../src/core/shadowHeight.js';
import { vertexTurns } from '../src/core/corners.js';
import { simplifyOpen, innerWalls } from '../src/core/innerWalls.js';
import { withDefaults } from '../src/core/units.js';

const kit = (M, s) => buildKit(geometryFromMask(M, s), s);
const totalTurn = (r) => vertexTurns(r).reduce((a, b) => a + b, 0);

export function run() {
  section('core.innerWalls', 'Capped walls cast short shadows; inner walls behind their tips, inside the black, carry the shade on, and may run straighter than the tip line they follow.');

  // a 70 mm long black band lit end-on from the left; 35 degrees and
  // maxH 15 cast 21.4 mm, so it takes the boundary wall and three inner layers
  const band = maskOf(120, 50, 1, (x, y) => x >= 20 && x < 90 && y >= 10 && y < 40);
  const s = { ...plain, lightType: 'dir', lightAz: 270, lightElev: 35, maxH: 15, minH: 1 };
  const off = kit(band, { ...s, innerWalls: false });
  const on = kit(band, { ...s, innerWalls: true });
  const inner = on.runs.filter((r) => r.inner);
  const layers = Math.max(0, ...inner.map((r) => r.inner));
  check('without inner walls a capped wall shades only its first 21 mm', off.score.iou < 0.4, `IoU ${num(off.score.iou)}`);
  check('with them, three layers of inner walls shade the rest', layers === 3 && on.score.iou > 0.97,
    `${inner.length} inner wall(s) in ${layers} layer(s), IoU ${num(on.score.iou)}`);
  check('with inner walls off, the shortfall is reported as a warning', off.warnings.some((w) => /capped at the max height/.test(w)), off.warnings.join('; '));
  const inBlack = inner.every((r) => Array.from(r.xs).every((x, i) => sampleField(band, x, r.ys[i]) < 0.5));
  check('every inner wall stands in the black', inBlack);
  check('every wall stays within the max height', on.runs.every((r) => Math.max(...r.h) <= s.maxH + 1e-9));
  const lit = inner.every((r) => {
    const m = r.xs.length >> 1, tx = r.xs[m + 1] - r.xs[m - 1], ty = r.ys[m + 1] - r.ys[m - 1];
    return ty * -1 + -tx * 0 > 0;   // left normal . toward the light (-1, 0)
  });
  check('inner walls run with the light on their left, like every wall', lit);
  check('they get tabs and slots like any wall', inner.every((r) => r.tabs.length >= 1) &&
    on.sheets[0].inner.length === on.runs.reduce((a, r) => a + r.tabs.length, 0));

  // a wavy lit edge: its tip line is just as wavy; straightened, the inner
  // walls turn far less and still close the shade
  const wavy = maskOf(140, 60, 1, (x, y) => x >= 20 + 3 * Math.sin(y / 4) && x < 60 && y >= 5 && y < 55);
  const ws = { ...s, maxH: 12 };
  const fine = kit(wavy, { ...ws, innerWalls: true, innerSimplifyMm: 0.25 });
  const straight = kit(wavy, { ...ws, innerWalls: true, innerSimplifyMm: 3 });
  const turnOf = (k) => k.runs.filter((r) => r.inner).reduce((a, r) => a + totalTurn(r), 0);
  check('straightened inner walls turn far less than ones that follow the wavy edge', turnOf(straight) < 0.5 * turnOf(fine),
    `${num(turnOf(fine), 0)} deg -> ${num(turnOf(straight), 0)} deg in all`);
  check('...and shade as well', straight.score.iou > 0.95 && straight.score.iou >= fine.score.iou - 0.01,
    `IoU ${num(fine.score.iou)} -> ${num(straight.score.iou)}`);

  // longer than the stock: split. (Boundary walls are split first, so each
  // piece's inner wall is usually short enough already; ask for less.)
  const geo = geometryFromMask(band, s);
  const whole = buildKit(geo, { ...s, innerWalls: false });
  const pieces = innerWalls(band, geo.light, whole.runs, withDefaults(s), 10);
  check('an inner wall longer than the stock is split, each piece but the last joining the next',
    pieces.length > 3 && pieces.every((r) => r.L <= 10 + 1e-9) && pieces.some((r) => r.joinsNext) && !pieces[pieces.length - 1].joinsNext,
    `${pieces.length} pieces: ${pieces.map((r) => num(r.L, 1)).join(', ')} mm`);

  // the reported case: the star lit from the top at maxH 20, with a 1.75 mm
  // step overlap. The overlap raises a few samples to maxH whose own shadows
  // end early, so their tips fall in white; that used to drop the whole wall.
  const rep = { widthMm: 200, maxDim: 200, threshold: 0.35, despeckleMm2: 3, blurPx: 2, lightType: 'dir', lightAz: 0, lightElev: 35,
    minH: 0.5, maxH: 20, smoothMm: 0, stepOverlapMm: 1.75, minRunMm: 4, bridgeGapMm: 6.5, maxStripMm: 5000, frameWalls: true, innerSimplifyMm: 2 };
  const repOff = runPipeline(generateSample('star'), { ...rep, innerWalls: false });
  const repOn = runPipeline(generateSample('star'), { ...rep, innerWalls: true });
  check('star lit from the top, maxH 20: inner walls are made even where part of the tip line is white',
    repOn.runs.some((r) => r.inner) && repOn.score.iou > 0.9 && repOn.score.iou > repOff.score.iou + 0.2,
    `${repOn.runs.filter((r) => r.inner).length} inner wall(s); IoU ${num(repOff.score.iou)} -> ${num(repOn.score.iou)}`);

  // the reported case: a big black field (white discs in it, black to the
  // edges), a low max height under a point light: each layer carries the shade
  // only ~rB/9 further, so it takes far more than the 4 layers there used to be
  const field = maskOf(200, 130, 1, (x, y) => ![[55, 40, 15], [140, 35, 12], [110, 90, 18], [175, 85, 9]].some(([cx, cy, r]) => Math.hypot(x - cx, y - cy) < r));
  const fs = { ...plain, lightType: 'point', lightX: 100, lightY: -50, lightZ: 100, maxH: 10, minH: 0.5, frameWalls: true, stepOverlapMm: 1.5, innerSimplifyMm: 2 };
  const kf = kit(field, fs);
  const depth = Math.max(0, ...kf.runs.filter((r) => r.inner).map((r) => r.inner));
  check('a big black field under a low max height: as many layers as it takes, and it is shaded', depth > 4 && kf.score.iou > 0.95 && !kf.warnings.some((w) => /layer limit/.test(w)),
    `${depth} layers, ${kf.runs.filter((r) => r.inner).length} inner walls, IoU ${num(kf.score.iou)}`);
  check('...and any miss left at a wall held at max height reads as capped, not too low', kf.diag.counts.short <= kf.diag.counts.capped || kf.diag.counts.short < 20,
    JSON.stringify(kf.diag.counts));

  // the reported case: a low point light (30 mm up) and a big step overlap
  // threw long shadows across the white between the star's points. The
  // overlap is a width across the rays; at the default it stays out of the white.
  const low = { lightType: 'point', lightX: 80, lightY: -1, lightZ: 30, minH: 0.5, maxH: 20, smoothMm: 0, minRunMm: 3, bridgeGapMm: 5.5, maxStripMm: 200, frameWalls: true, innerStyle: 'grid' };
  const lowBig = runPipeline(generateSample('star'), { ...low, stepOverlapMm: 3.75 });
  const lowDef = runPipeline(generateSample('star'), { ...low, stepOverlapMm: 0.5 });
  check('a low light: at the default step overlap, under 1% extra shade on white (a big overlap shows as blue)',
    lowDef.score.extra < 0.01 && lowBig.score.extra > lowDef.score.extra,
    `extra ${num(100 * lowDef.score.extra, 1)}% at 0.5 mm, ${num(100 * lowBig.score.extra, 1)}% at 3.75 mm; IoU ${num(lowDef.score.iou)}`);

  const P = simplifyOpen([0, 1, 2, 3, 4], [0, 0.1, 0, -0.1, 0], 0.5);
  check('open simplification keeps both ends', P.xs.length === 2 && P.xs[0] === 0 && P.xs[1] === 4);
}
