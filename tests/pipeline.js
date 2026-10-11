// pipeline.js end to end. The acceptance test the app exists for: the walls it
// builds, cast by the light, shade the image's black -- measured by the shadow
// check's IoU, from the walls as built (minH, dropped strips, smoothing and all).

import { check, section, num, maskOf, plain } from './runner.js';
import { runPipeline, computeGeometry, geometryFromMask, buildKit } from '../src/pipeline.js';
import { generateSample } from '../src/app/samples.js';
import { withDefaults, maxStripLength } from '../src/core/units.js';
import { chordTurn } from '../src/core/geometry.js';
import { cornerSpan } from '../src/core/corners.js';

export function run() {
  section('pipeline', 'End to end: the walls shade the black (IoU), the kit is consistent (one slot per tab, nothing on a bend, every strip fits the stock), and the run is deterministic.');

  // exact fixtures first
  const band = maskOf(100, 40, 1, (x, y) => x >= 30 && x < 60 && y >= 5 && y < 35);
  const kb = buildKit(geometryFromMask(band, { ...plain, lightX: -50, lightY: 20, lightZ: 100 }), { ...plain, lightX: -50, lightY: 20, lightZ: 100 });
  check('a black rectangle lit from the side: IoU > 0.95', kb.score.iou > 0.95, `IoU ${num(kb.score.iou)}, missed ${num(kb.score.missed)}, extra ${num(kb.score.extra)}`);

  const ringS = { ...plain, lightX: 50, lightY: 50, lightZ: 100 };
  const ring = maskOf(100, 100, 1, (x, y) => { const r = Math.hypot(x - 50, y - 50); return r >= 20 && r < 35; });
  const kr = buildKit(geometryFromMask(ring, ringS), ringS);
  check('an annulus lit from above its center: one closed wall, IoU > 0.95', kr.runs.length === 1 && kr.runs[0].joinStart === kr.runs[0].joinEnd && kr.score.iou > 0.95,
    `${kr.runs.length} strip(s), IoU ${num(kr.score.iou)}`);

  // the procedural samples, with the app's defaults
  for (const [kind, min] of [['star', 0.9], ['blobs', 0.9], ['rings', 0.85]]) {
    for (const lightType of ['point', 'dir']) {
      const s = { lightType };
      const out = runPipeline(generateSample(kind), s);
      check(`${kind}, ${lightType} light: IoU > ${min}`, out.score.iou > min,
        `IoU ${num(out.score.iou)}, missed ${num(out.score.missed)}, extra ${num(out.score.extra)}; ${out.runs.length} strips, ${out.stats.tabs} tabs, ${out.sheets.length} sheets`);
    }
  }

  // a light straight above the star's top tip grazes the tip's edges; those
  // edges used to read as facing away, leaving an 8 mm gap and a missed wedge
  const graze = { widthMm: 200, maxDim: 200, despeckleMm2: 3, blurPx: 2, lightType: 'point', lightX: 100, lightY: -50, lightZ: 50,
    minH: 0.5, maxH: 91, smoothMm: 0, bridgeGapMm: 0, maxStripMm: 5000, frameWalls: true };
  const kg = runPipeline(generateSample('star'), graze);
  const tipWall = kg.runs.some((r) => r.xs.some((x, i) => Math.abs(x - 94.4) < 1 && Math.abs(r.ys[i] - 27.7) < 1));
  check('light above the star\'s tip: the grazing edges of the tip still get walls, IoU > 0.95', tipWall && kg.score.iou > 0.95,
    `IoU ${num(kg.score.iou)}, missed ${num(kg.score.missed)}`);

  // rings, light above the top: rays grazing each white hole make the needed
  // shadow jump; walls interpolated across the jump left lines of missed
  // black running away from the light. What is left: slivers along the edges,
  // and a few pixels right at the tangent points, where the traced wall line
  // sits ~0.2 px off the edge and a grazing ray crosses it where the wall has
  // already ended (snapping the line onto the edge removes those but costs
  // more elsewhere -- see docs/architecture.md, "Grazing rays").
  const ringsS = { ...graze, maxH: 900, minRunMm: 1, bridgeGapMm: 1 };
  const geo = computeGeometry(generateSample('rings'), ringsS);
  const kr2 = buildKit(geo, ringsS);
  const steps = geo.loops.reduce((a, l) => a + l.breaks.reduce((x, y) => x + y, 0), 0);
  let deep = 0, worst = 0;
  const { w: rw, h: rh, dpx: rd } = kr2.plan;
  for (let j = 0; j < rh; j++) for (let i = 0; i < rw; i++) {
    const k = j * rw + i;
    if (!kr2.dark[k] || kr2.shadow[k]) continue;
    const x = (i + 0.5) * rd, y = (j + 0.5) * rd;
    let d = Infinity;
    for (const l of geo.loops) for (let m = 0; m < l.xs.length; m++) d = Math.min(d, Math.hypot(l.xs[m] - x, l.ys[m] - y));
    worst = Math.max(worst, d);
    if (d > 1) deep++;
  }
  check('rings lit from above: height steps found where rays graze the white holes; IoU > 0.985, at most 10 px missed more than 1 mm from an edge',
    steps >= 4 && deep <= 10 && kr2.score.iou > 0.985, `${steps} steps, ${deep} deep misses, farthest miss ${num(worst, 2)} mm from an edge, IoU ${num(kr2.score.iou)}`);

  // step overlap: carrying the long side of each step past the grazing ray
  // closes the hairlines between two walls' shadows
  const noOv = buildKit(computeGeometry(generateSample('rings'), { ...ringsS, stepOverlapMm: 0 }), { ...ringsS, stepOverlapMm: 0 });
  check('step overlap 0.5 mm closes hairlines: fewer misses than with none, and under 1% extra shade',
    kr2.diag.counts.hairline < noOv.diag.counts.hairline && kr2.score.missed < noOv.score.missed && kr2.score.extra < 0.01,
    `hairline px ${noOv.diag.counts.hairline} -> ${kr2.diag.counts.hairline}, missed ${num(noOv.score.missed, 4)} -> ${num(kr2.score.missed, 4)}, extra ${num(kr2.score.extra, 4)}`);

  const s = withDefaults({});
  const out = runPipeline(generateSample('star'), {});
  const allTabs = out.runs.flatMap((r) => r.tabs);
  check('one ground slot per tab', out.sheets[0].inner.length === allTabs.length, `${out.sheets[0].inner.length} slots, ${allTabs.length} tabs`);
  check('the star\'s inner corner inside a lit wall is found as a bend', out.stats.corners >= 1, `${out.stats.corners} bend(s)`);
  // a square white hole in black, light above its center: one wall all the way
  // round the hole, folded at its four corners
  const sqS = { ...plain, lightX: 50, lightY: 50, lightZ: 100, blurPx: 0.8 };
  const sq = maskOf(100, 100, 1, (x, y) => Math.max(Math.abs(x - 50), Math.abs(y - 50)) >= 15 && Math.max(Math.abs(x - 50), Math.abs(y - 50)) < 30, 0.8);
  const ks = buildKit(geometryFromMask(sq, sqS), sqS);
  const r0k = ks.runs[0];
  const peak = r0k ? Math.max(...Array.from(r0k.s, (u) => chordTurn(r0k, u, cornerSpan(1), 2))) : 0;
  check('a square hole lit from above: one wall round it, bent at its 4 corners', ks.runs.length === 1 && ks.stats.corners === 4 && ks.score.iou > 0.95,
    `${ks.runs.length} strip(s), ${ks.stats.corners} bends, peak turn ${num(peak, 1)} deg, L ${num(r0k && r0k.L, 1)}, IoU ${num(ks.score.iou)}`);
  const offBend = [...out.runs, ...ks.runs].every((r) => r.tabs.every((t) => r.corners.every((c) => Math.abs(t.u - c.u) >= s.tabW / 2)));
  check('no tab sits on a bend', offBend && ks.runs[0].tabs.length >= 4, `${ks.runs[0].tabs.length} tabs on the square`);
  check('every auto tab is acceptable', allTabs.every((t) => t.ok), `${allTabs.filter((t) => !t.ok).length} flagged`);
  check('every strip fits the stock length', out.runs.every((r) => r.L <= maxStripLength(s) + 1e-9));
  check('every strip is on a sheet, once', out.sheets.slice(1).reduce((a, sh) => a + sh.places.length, 0) === out.runs.length);
  check('every sheet but the ground fits the stock', out.sheets.slice(1).every((sh) => sh.W <= s.sheetW && sh.H <= s.sheetH));

  const again = runPipeline(generateSample('star'), {});
  check('deterministic: the same image and settings give identical sheets', JSON.stringify(again.sheets) === JSON.stringify(out.sheets));

  // tab edits survive a re-run
  const r0 = out.runs[0];
  const want = [r0.L / 3, (2 * r0.L) / 3];
  const edited = runPipeline(generateSample('star'), { tabEdits: { [r0.id]: { L: r0.L, s: want } } });
  const e0 = edited.runs.find((r) => r.id === r0.id);
  check('an edit to one strip\'s tabs is applied on the next run', e0.tabs.length === 2 && e0.tabs.every((t, i) => Math.abs(t.u - want[i]) < 1e-9 && t.manual));
  check('...and leaves the other strips alone', edited.runs.filter((r) => r.id !== r0.id).every((r, i) =>
    JSON.stringify(r.tabs) === JSON.stringify(out.runs.filter((q) => q.id !== r0.id)[i].tabs)));

  // frame walls: black against the left edge, light from the left
  const edge = maskOf(100, 60, 1, (x, y) => x < 25 && y > 10 && y < 50);
  const es = { ...plain, lightType: 'dir', lightAz: 270, lightElev: 40 };
  const off = buildKit(geometryFromMask(edge, es), { ...es, frameWalls: false });
  const on = buildKit(geometryFromMask(edge, es), { ...es, frameWalls: true });
  check('black touching the edge, frame walls off: no wall can shade it', off.score.missed > 0.9, `missed ${num(off.score.missed)}`);
  check('...frame walls on: a wall along the edge does', on.score.iou > 0.9, `IoU ${num(on.score.iou)}`);
}
