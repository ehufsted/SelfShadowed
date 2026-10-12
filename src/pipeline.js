// The whole chain, DOM-free: settings + pixels -> walls, strips, sheets, check.
// worker.js wraps it; the harness calls it directly.
//
// Two stages, so the app can re-run the second alone (moving a tab must not
// re-trace the image):
//
//   computeGeometry   image -> mask -> boundary loops -> heights along them
//   buildKit          heights -> strips -> corners, tabs -> flat outlines,
//                     ground slots, packed sheets -> the shadow check

import { withDefaults, maxStripLength } from './core/units.js';
import { buildMask } from './core/mask.js';
import { traceBoundaries, darkNormals, whiteSide } from './core/boundaries.js';
import { makeLight, refineSteps, smoothHeights } from './core/shadowHeight.js';
import { buildStrips } from './core/segments.js';
import { findCorners } from './core/corners.js';
import { placeTabs, tabTurnAt } from './core/tabs.js';
import { buildStrip } from './core/strip.js';
import { buildGround } from './core/groundSheet.js';
import { packShelves } from './core/packing.js';
import { renderShadow, compareShadow } from './core/shadowRender.js';
import { diagnoseMisses } from './core/diagnose.js';
import { wallClashes } from './core/clearance.js';
import { innerWalls } from './core/innerWalls.js';
import { gridWalls } from './core/gridWalls.js';
import { screenWalls, toneScore, darknessSampler } from './core/screen.js';
import { perforateWall, projectOpening } from './core/perforate.js';

/** The settings computeGeometry depends on; anything else only needs buildKit. */
export const GEOMETRY_KEYS = [
  'widthMm', 'maxDim', 'threshold', 'invert', 'despeckleMm2', 'blurPx', 'filters',
  'lightType', 'lightX', 'lightY', 'lightZ', 'lightAz', 'lightElev',
  'maxH', 'smoothMm', 'stepOverlapMm',
];
export const geometryKey = (s) => JSON.stringify(GEOMETRY_KEYS.map((k) => s[k]));

/** Boundary sample spacing: half a millimeter, or finer on a fine raster. */
export const sampleStep = (dpx) => Math.min(0.5, dpx);

/** Image -> plan mask and boundary loops with their wall heights. */
export function computeGeometry(rgba, settings, onProgress = () => {}) {
  const s = withDefaults(settings);
  onProgress('mask');
  const M = buildMask(rgba, s);
  return geometryFromMask(M, s, onProgress);
}

/** The same, from a mask already built (tests build exact ones). */
export function geometryFromMask(M, settings, onProgress = () => {}) {
  const s = withDefaults(settings);
  const step = sampleStep(M.dpx);
  onProgress('boundaries');
  const loops = traceBoundaries(M, step, 0);
  const light = makeLight(s);
  onProgress('heights');
  let capped = 0;
  const jump = Math.max(1, 4 * M.dpx);
  for (const loop of loops) {
    const side = whiteSide(M, loop.xs, loop.ys);
    const r = refineSteps(M, light, loop, darkNormals(M, loop.xs, loop.ys, side), jump, s.stepOverlapMm);
    Object.assign(loop, { xs: r.xs, ys: r.ys, border: r.border, breaks: r.breaks, side });
    loop.rawH = r.h;
    loop.t = r.t;
    const sm = smoothHeights(r.h, loop.step, s.smoothMm, r.breaks);
    for (let i = 0; i < sm.length; i++) if (sm[i] > s.maxH) { sm[i] = s.maxH; capped++; }
    loop.h = sm;
  }
  return { M, loops, light, step, capped };
}

/**
 * Ids, and join numbers between consecutive pieces flagged joinsNext, from
 * `id` and `join` on. In place.
 */
function numberWalls(walls, id, join) {
  walls.forEach((r, k) => {
    r.id = id++;
    if (k > 0 && walls[k - 1].joinsNext) r.joinStart = walls[k - 1].joinEnd;
    if (r.joinsNext) r.joinEnd = join++;
  });
  for (const r of walls) delete r.joinsNext;   // only after: the next piece reads it
}

/** Heights -> the kit and its check. */
export function buildKit(geom, settings, onProgress = () => {}) {
  const s = withDefaults(settings);
  const { M, loops, light, step } = geom;
  const warnings = [];

  onProgress('strips');
  const lines = s.toneMode === 'lines';
  let runs;
  if (lines) {
    // a line screen replaces the boundary and inner walls (screen.js)
    const sc = screenWalls(M, light, s, maxStripLength(s));
    runs = sc.runs;
    numberWalls(runs, 1, 1);
    if (sc.capped) warnings.push(`screen walls capped at the max height (${sc.capped} points): the darkest lines come out thinner`);
  } else {
    const b = buildStrips(M, loops, s);
    runs = b.strips;
    if (b.dropped) warnings.push(`${b.dropped} wall${b.dropped > 1 ? 's' : ''} shorter than the min strip length left out`);
  }

  // inner walls carry on the shade where capped walls' shadows fall short
  if (!lines && s.innerStyle !== 'off') {
    onProgress('inner walls');
    let id = runs.reduce((m, r) => Math.max(m, r.id), 0) + 1;
    let join = runs.reduce((m, r) => Math.max(m, r.joinStart || 0, r.joinEnd || 0), 0) + 1;
    const inner = (s.innerStyle === 'grid' ? gridWalls : innerWalls)(M, light, runs, s, maxStripLength(s));
    if (inner.limitHit) warnings.push('inner walls stopped at their layer limit; raise the max height');
    numberWalls(inner, id, join);
    runs.push(...inner);
  }

  onProgress('tabs');
  let editsDropped = 0;
  const flats = [];
  for (const run of runs) {
    run.corners = findCorners(run, M.dpx, s.cornerDeg, s.notchMm);
    const t = placeTabs(run, s, run.corners);
    run.tabs = t.tabs;
    if (t.editDropped) editsDropped++;
    warnings.push(...t.warnings);
    run.turn = Float64Array.from(run.s, (u) => tabTurnAt(run, u, s));
    const flat = buildStrip(run, run.tabs, run.corners, s);
    warnings.push(...flat.warnings);
    flats.push(flat);
  }
  if (editsDropped) warnings.push(`tab edits on ${editsDropped} strip${editsDropped > 1 ? 's' : ''} no longer fit and were reset`);

  const clashes = wallClashes(runs, s);
  if (clashes.length) {
    const c = clashes[0];
    warnings.push(`walls collide in ${clashes.length} place${clashes.length > 1 ? 's' : ''} (closest: strip${c.a === c.b ? ` ${c.a} with itself` : `s ${c.a} and ${c.b}`}, ` +
      `${c.d.toFixed(2)} mm apart near (${c.x.toFixed(0)}, ${c.y.toFixed(0)}) mm; they need ${(s.wallT + s.slotClear).toFixed(2)})`);
  }

  // perforations: holes for tone inside the walls' shadows (perforate.js); the
  // tone comes from one function, so another source (posterized levels) can
  // feed it instead of the image's gray
  const perforated = !lines && s.perforate !== 'off';
  if (perforated) {
    onProgress('perforations');
    const { sample } = darknessSampler(M, s);
    runs.forEach((run, i) => {
      const { cut, open } = perforateWall(light, run, flats[i], s, sample);
      flats[i].holes = cut;
      run.openings = open.map((P) => projectOpening(light, run, P));
      run.holes = cut.length;
    });
  }

  onProgress('ground');
  const ground = buildGround(M, runs, s);
  warnings.push(...ground.warnings);

  onProgress('packing');
  const items = flats.map((f) => ({ id: f.id, w: f.bbox.x1 - f.bbox.x0, h: f.bbox.y1 - f.bbox.y0 }));
  const packed = packShelves(items, s);
  const byId = new Map(flats.map((f) => [f.id, f]));
  const runById = new Map(runs.map((r) => [r.id, r]));
  const sheets = [ground];
  packed.sheets.forEach((ps, k) => {
    const sheet = {
      name: `strips-${k + 1}`, kind: 'strips', W: ps.W, H: ps.H, oversize: ps.oversize,
      outlines: [], inner: [], engrave: [], places: [],
    };
    for (const p of ps.places) {
      const f = byId.get(p.id);
      const dx = p.x - f.bbox.x0, dy = p.y - f.bbox.y0;
      const mv = (P) => ({ xs: P.xs.map((x) => x + dx), ys: P.ys.map((y) => y + dy) });
      sheet.outlines.push(mv(f.cut));
      if (f.holes) sheet.inner.push(...f.holes.map(mv));
      sheet.engrave.push(...f.engrave.map(mv));
      sheet.places.push({ id: p.id, dx, dy });
      runById.get(p.id).sheet = sheets.length;
    }
    if (ps.oversize) warnings.push(`strip ${ps.places[0].id} does not fit the stock sheet`);
    sheets.push(sheet);
  });
  if (ground.W > s.sheetW + 1e-9 || ground.H > s.sheetH + 1e-9) {
    warnings.push(`the ground sheet (${ground.W.toFixed(0)} x ${ground.H.toFixed(0)} mm) is bigger than the stock sheet`);
  }

  onProgress('shadow check');
  const shadow = renderShadow(runs, light, M);
  let score, diag, seen = null;
  if (lines || perforated) {
    // a screen, or perforated walls, are judged by their averaged tone, not
    // black-for-black (screen.js). Perforated: the target is the image's
    // darkness inside the black, white outside it.
    let target = null;
    if (perforated) {
      target = darknessSampler(M, s).d.slice();
      for (let i = 0; i < target.length; i++) if (!M.dark[i]) target[i] = 0;
    }
    const t = toneScore(M, shadow, s, target, lines ? s.screenMm : Math.max(s.holeMm + s.perfWebMm, s.perfPitchMm) * 2);
    score = { iou: NaN, missed: NaN, extra: NaN, toneErr: t.toneErr, toneBias: t.toneBias };
    seen = t.seen;
    diag = { kinds: new Uint8Array(M.w * M.h), counts: {}, groups: [] };
  } else {
    score = compareShadow(shadow, M.dark);
    diag = diagnoseMisses(M, light, loops, runs, shadow, s);
    // capped walls whose shortfall nothing made up (inner walls off, or none fit)
    if (diag.counts.capped > 20) {
      warnings.push(`${diag.counts.capped} px of black left unshaded where walls are capped at the max height`);
    }
    diag.groups = diag.groups.slice(0, 60);
  }
  // many low strips (a screen's light lines) would each say so: once, counted
  const low = warnings.filter((w) => /too low for all of its labels/.test(w)).length;
  if (low > 3) {
    for (let i = warnings.length - 1; i >= 0; i--) if (/too low for all of its labels/.test(warnings[i])) warnings.splice(i, 1);
    warnings.push(`${low} strips too low for all of their labels`);
  }

  let total = 0, maxWall = 0, nTabs = 0, bad = 0;
  for (const r of runs) {
    total += r.L;
    for (const v of r.h) maxWall = Math.max(maxWall, v);
    nTabs += r.tabs.length;
    bad += r.tabs.filter((t) => !t.ok).length;
  }
  return {
    plan: { w: M.w, h: M.h, dpx: M.dpx, W: M.W, H: M.H },
    dark: M.dark,
    gray: M.gray,   // the filtered gray image the threshold read (undefined for test masks)
    loops: loops.map((l) => ({ xs: l.xs, ys: l.ys, h: l.h, border: l.border })),
    light, runs, flats, sheets, shadow, score, diag, clashes, warnings, toneMode: perforated ? 'perforated' : s.toneMode, seen,
    stats: {
      strips: runs.length, lengthMm: total, maxWallMm: maxWall, tabs: nTabs, badTabs: bad,
      sheets: sheets.length, corners: runs.reduce((a, r) => a + r.corners.length, 0),
      holes: runs.reduce((a, r) => a + (r.holes || 0), 0),
    },
  };
}

/** Both stages. */
export function runPipeline(rgba, settings, opts = {}) {
  const geom = computeGeometry(rgba, settings, opts.onProgress);
  return buildKit(geom, settings, opts.onProgress);
}
