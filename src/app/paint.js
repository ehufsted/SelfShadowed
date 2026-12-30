// Every view's drawing, and the view bar. Reads state.result; writes only
// state.xf (the current view's transform, for the hit tests in interaction.js).

import { tabLength } from '../core/units.js';
import { ENGRAVE_STROKE, INNER_STROKE, OUTLINE_STROKE } from '../core/svg.js';
import { pointAt, chordTangent } from '../core/geometry.js';
import { KIND_CODES } from '../core/diagnose.js';
import { fringeFraction } from '../core/lightTolerance.js';
import { draw3D } from './preview3d.js';
import { state, $, saveUi } from './state.js';
import { sweep } from './compute.js';

/** Shadow-check colors for each kind of miss (see core/diagnose.js). */
export const MISS_COLORS = {
  hairline: [200, 60, 210], short: [240, 130, 40], capped: [235, 180, 40], low: [224, 80, 90],
  dropped: [170, 20, 50], edge: [120, 70, 200], sliver: [245, 175, 175],
};
export const rgb = (c) => `rgb(${c.join(',')})`;

// ----------------------------------------------------------------- view bar
/** A number box in the view bar that sets state[group][unit] (>= 0) and repaints. */
function prefInput(id, group, unit) {
  $(id).addEventListener('change', () => {
    const v = parseFloat($(id).value);
    if (isFinite(v) && v >= 0) { state[group][unit] = v; saveUi(); paint(); }
  });
}

/** The view bar's own inputs, from state (at start, and after a project loads). */
export function writeViewControls() {
  $('sensTolMm').value = state.sensTol.mm;
  $('sensTolDeg').value = state.sensTol.deg;
  $('emitterMm').value = state.emitter.mm;
  $('emitterDeg').value = state.emitter.deg;
  $('rulers').checked = state.rulers;
}

export function initViews() {
  for (const b of document.querySelectorAll('#views button')) {
    b.addEventListener('click', () => {
      state.view = b.dataset.view;
      for (const o of document.querySelectorAll('#views button')) o.setAttribute('aria-pressed', String(o === b));
      paint();
    });
  }
  $('planColor').addEventListener('change', paint);
  $('sheetPick').addEventListener('change', () => { state.sheet = parseInt($('sheetPick').value, 10); paint(); });
  window.addEventListener('resize', () => paint());
  prefInput('sensTolMm', 'sensTol', 'mm');
  prefInput('sensTolDeg', 'sensTol', 'deg');
  prefInput('emitterMm', 'emitter', 'mm');
  prefInput('emitterDeg', 'emitter', 'deg');
  $('rulers').addEventListener('change', () => { state.rulers = $('rulers').checked; saveUi(); paint(); });
  writeViewControls();
}

export function buildSheetPick() {
  const sel = $('sheetPick'), res = state.result;
  sel.innerHTML = res.sheets.map((sh, i) => `<option value="${i}">${i === 0 ? 'Ground sheet' : `Strips ${i}`}${sh.oversize ? ' (oversize)' : ''}</option>`).join('');
  state.sheet = Math.min(state.sheet, res.sheets.length - 1);
  sel.value = String(state.sheet);
}

export const canvas = $('canvas');
const stage = $('stage');
const NARROW = matchMedia('(max-width: 760px)');   // as index.html's stacked layout

function sizeCanvas(w, h) {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

const HINTS = {
  image: 'The gray image after the filters, as the threshold reads it; red: the traced black/white boundary',
  plan: 'Drag a tab along its wall · double-click a wall to add one · right-click a tab to remove it · shift-click to move the light',
  shadow: 'Gray: shaded as wanted · blue: shade where the image is white · other colors: missed black, by cause (see Shadow misses)',
  '3d': 'Drag to orbit · wheel to zoom',
  strips: 'Each strip flat, as cut (engraved face up). Red under the floor line: too curved for a tab. Drag, double-click and right-click tabs as in the plan.',
  sheets: 'Green: engrave · blue: slots · red: outlines',
  soft: "The shadow from a light of real size (its size, left): edges blur into a penumbra, widest at the tallest walls' tips; red: the image's boundary",
  sensitivity: 'Average shading over a sweep of lights near this one (see the tolerance, left): white/black where every light in the sweep agrees, orange where it depends on exactly where the real light ends up',
};
// a phone or tablet: the same edits, by the gestures the pointer handlers take
if (matchMedia('(pointer: coarse)').matches) Object.assign(HINTS, {
  plan: 'Drag a tab along its wall · double-tap a wall to add one · long-press a tab to remove it · long-press elsewhere to move the light',
  '3d': 'Drag to orbit · pinch to zoom',
  strips: 'Each strip flat, as cut (engraved face up). Red under the floor line: too curved for a tab. Drag, double-tap and long-press tabs as in the plan.',
});

export function paint() {
  $('planColor').hidden = state.view !== 'plan';
  $('sheetPick').hidden = state.view !== 'sheets';
  $('sensTolBox').hidden = state.view !== 'sensitivity';
  $('emitterBox').hidden = state.view !== 'soft';
  $('rulersBox').hidden = state.view === '3d' || state.view === 'strips';
  const screenHints = {
    shadow: "The screen's shadow lines as they fall; the footer's tone error compares them, averaged at the screen's scale, with the image's gray",
    plan: "The image's gray under the screen's walls · edit tabs as usual",
  };
  const tm = state.result && state.result.toneMode;
  $('viewHint').textContent = (tm === 'lines' && screenHints[state.view]) || HINTS[state.view];
  const res = state.result;
  // stacked (phone) layout: views fit the stylesheet's stage height, read off
  // #stageProbe, and the stage then hugs the drawing (below)
  const narrow = NARROW.matches;
  if (!narrow) stage.style.height = '';
  const sw = stage.clientWidth, sh = narrow ? $('stageProbe').clientHeight : stage.clientHeight;
  canvas.classList.toggle('free', state.view === '3d');
  if (!res) {
    if (narrow) stage.style.height = `${sh}px`;
    const ctx = sizeCanvas(Math.max(10, sw - 28), Math.max(10, sh - 28)); ctx.clearRect(0, 0, sw, sh); return;
  }
  if (state.view === 'image') paintImage(res, sw, sh);
  else if (state.view === 'plan') paintPlan(res, sw, sh, false);
  else if (state.view === 'shadow') paintPlan(res, sw, sh, true);
  else if (state.view === '3d') { const ctx = sizeCanvas(sw, sh); draw3D(ctx, res, state.cam, sw, sh); state.xf = null; }
  else if (state.view === 'strips') paintStrips(res, sw);
  else if (state.view === 'sensitivity') paintSensitivity(res, sw, sh);
  else if (state.view === 'soft') paintSoft(res, sw, sh);
  else paintSheet(res, sw, sh);
  // 16 = the canvas's narrow-layout margins. The 3D view keeps the full height to orbit in.
  if (narrow) stage.style.height = `${state.view === '3d' ? sh : canvas.offsetHeight + 16}px`;
}

/** Plan-to-screen transform that fits the plan into the stage. */
function planFit(res, sw, sh) {
  const pad = state.rulers ? RULER + 10 : 24, { W, H } = res.plan;
  const k = Math.max(0.5, Math.min((sw - 28 - 2 * pad) / W, (sh - 28 - 2 * pad) / H));
  return { k, ox: pad, oy: pad, cw: W * k + 2 * pad, ch: H * k + 2 * pad };
}

// ------------------------------------------------------------------ rulers
// (HalftoneCuttable's, drawn in the canvas's own margin rather than in
// canvases of their own: every view here has its own scale and padding, and
// this way 0 sits exactly on the plan's -- or the sheet's -- origin, in the
// same mm the light's position and the plan's coordinates are given in.)
const RULER = 20;

/** The mm spacing between labeled major ticks: labels at least ~45 css px apart. */
function rulerStep(pxPerMm) {
  const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
  for (const s of steps) if (s * pxPerMm >= 45) return s;
  return steps[steps.length - 1];
}

/** Top and left rulers for content whose mm origin is at (ox, oy), k px per mm, Wmm x Hmm. */
function drawRulers(ctx, ox, oy, k, Wmm, Hmm) {
  if (!state.rulers) return;
  const major = rulerStep(k), minor = major / 5, gap = 4;
  ctx.save();
  ctx.fillStyle = '#20232b';
  ctx.fillRect(ox, oy - gap - RULER, Wmm * k, RULER);
  ctx.fillRect(ox - gap - RULER, oy, RULER, Hmm * k);
  ctx.strokeStyle = '#8a92a6';
  ctx.fillStyle = '#c6cad6';
  ctx.font = '10px sans-serif';
  ctx.lineWidth = 1;
  for (const vertical of [false, true]) {
    const len = vertical ? Hmm : Wmm;
    ctx.save();
    ctx.beginPath();   // a label at the far end must not spill past its band
    if (vertical) ctx.rect(ox - gap - RULER, oy, RULER, Hmm * k); else ctx.rect(ox, oy - gap - RULER, Wmm * k, RULER);
    ctx.clip();
    for (let i = 0; i * minor <= len + 1e-9; i++) {
      const mm = i * minor, isMajor = i % 5 === 0;
      const pos = Math.round((vertical ? oy : ox) + mm * k) + 0.5;
      const tick = isMajor ? RULER : RULER * 0.4;
      ctx.beginPath();
      if (vertical) { ctx.moveTo(ox - gap - tick, pos); ctx.lineTo(ox - gap, pos); }
      else { ctx.moveTo(pos, oy - gap - tick); ctx.lineTo(pos, oy - gap); }
      ctx.stroke();
      if (isMajor && mm > 0) {
        const label = String(Math.round(mm));
        if (vertical) {
          ctx.save();
          ctx.translate(ox - gap - 6, pos + 2);
          ctx.rotate(-Math.PI / 2);
          ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
          ctx.fillText(label, 0, 0);
          ctx.restore();
        } else {
          ctx.textAlign = 'left'; ctx.textBaseline = 'top';
          ctx.fillText(label, pos + 2, oy - gap - RULER + 1);
        }
      }
    }
    ctx.restore();
  }
  ctx.restore();
}


function heightColor(t) {   // 0..1 -> a blue-to-yellow ramp
  const stops = [[49, 54, 149], [69, 117, 180], [116, 173, 209], [254, 224, 144], [244, 109, 67], [165, 0, 38]];
  const x = Math.min(0.9999, Math.max(0, t)) * (stops.length - 1), i = Math.floor(x), f = x - i;
  const c = stops[i].map((v, j) => Math.round(v + f * (stops[i + 1][j] - v)));
  return `rgb(${c.join(',')})`;
}

function rasterImage(res, colorOf) {
  const { w, h } = res.plan;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d'), id = g.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const [r, gg, b] = colorOf(i);
    id.data[4 * i] = r; id.data[4 * i + 1] = gg; id.data[4 * i + 2] = b; id.data[4 * i + 3] = 255;
  }
  g.putImageData(id, 0, 0);
  return c;
}

function paintPlan(res, sw, sh, check) {
  const f = planFit(res, sw, sh);
  const ctx = sizeCanvas(f.cw, f.ch);
  state.xf = { kind: 'plan', ...f };
  const X = (x) => f.ox + x * f.k, Y = (y) => f.oy + y * f.k;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, f.cw, f.ch);
  // built once per result, not on every paint (a drag repaints per mousemove)
  const key = check ? '_checkImg' : '_planImg';
  const lines = res.toneMode === 'lines' && res.gray;
  const img = res[key] || (res[key] = lines
    // a screen: its cast lines over white, or the gray it should average to
    ? rasterImage(res, check ? (i) => (res.shadow[i] ? [55, 55, 60] : [255, 255, 255])
      : (i) => { const v = Math.round(150 + 105 * res.gray[i]); return [v, v, v]; })
    : check
    ? rasterImage(res, (i) => {
      const t = res.dark[i], s = res.shadow[i];
      if (t && !s) return MISS_COLORS[KIND_CODES[res.diag.kinds[i]]] || [224, 80, 90];
      return t && s ? [70, 70, 76] : s ? [80, 130, 235] : [255, 255, 255];
    })
    : rasterImage(res, (i) => (res.dark[i] ? [200, 200, 205] : [255, 255, 255])));
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, X(0), Y(0), res.plan.W * f.k, res.plan.H * f.k);
  ctx.strokeStyle = '#999';
  ctx.lineWidth = 1;
  ctx.strokeRect(X(0), Y(0), res.plan.W * f.k, res.plan.H * f.k);

  // every boundary, faint
  ctx.strokeStyle = '#00000030';
  for (const l of res.loops) {
    ctx.beginPath();
    for (let i = 0; i <= l.xs.length; i++) {
      const j = i % l.xs.length;
      if (i === 0) ctx.moveTo(X(l.xs[j]), Y(l.ys[j])); else ctx.lineTo(X(l.xs[j]), Y(l.ys[j]));
    }
    ctx.stroke();
  }

  const s = state.settings, byTurn = !check && $('planColor').value === 'turn';
  const maxH = Math.max(1, res.stats.maxWallMm);
  ctx.lineCap = 'round';
  for (const r of res.runs) {
    const sel = state.sel && state.sel.id === r.id;
    ctx.lineWidth = sel ? 5 : 3.5;
    for (let i = 0; i + 1 < r.xs.length; i++) {
      ctx.strokeStyle = check ? '#e39820'
        : byTurn ? (r.turn[i] > s.maxTabTurnDeg ? '#e06c75' : '#6cc070')
          : heightColor(r.h[i] / maxH);
      ctx.beginPath(); ctx.moveTo(X(r.xs[i]), Y(r.ys[i])); ctx.lineTo(X(r.xs[i + 1]), Y(r.ys[i + 1])); ctx.stroke();
    }
    if (r.inner) {
      // inner walls: a dashed white line over their color
      ctx.save(); ctx.setLineDash([3, 3]); ctx.strokeStyle = '#ffffffcc'; ctx.lineWidth = 1.2;
      ctx.beginPath();
      r.xs.forEach((x, i) => (i ? ctx.lineTo(X(x), Y(r.ys[i])) : ctx.moveTo(X(x), Y(r.ys[i]))));
      ctx.stroke(); ctx.restore();
    }
    if (check) continue;
    // bends
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 1.5;
    for (const c of r.corners) {
      const [cx, cy] = pointAt(r, c.u);
      ctx.beginPath(); ctx.arc(X(cx), Y(cy), 4, 0, 2 * Math.PI); ctx.stroke();
    }
    // tabs
    r.tabs.forEach((t, idx) => {
      const [cx, cy] = pointAt(r, t.u), [tx, ty] = chordTangent(r, t.u, s.tabW);
      const a = (s.tabW / 2) * f.k, b = Math.max(2.5, (s.wallT / 2 + 0.6) * f.k);
      ctx.save();
      ctx.translate(X(cx), Y(cy));
      ctx.rotate(Math.atan2(ty, tx));
      ctx.fillStyle = t.ok ? '#1a1a1a' : '#e06c75';
      ctx.fillRect(-a, -b, 2 * a, 2 * b);
      if (t.manual) { ctx.strokeStyle = '#ababff'; ctx.lineWidth = 1.5; ctx.strokeRect(-a - 1.5, -b - 1.5, 2 * a + 3, 2 * b + 3); }
      if (state.sel && state.sel.id === r.id && state.sel.idx === idx) { ctx.strokeStyle = '#e39820'; ctx.lineWidth = 2; ctx.strokeRect(-a - 3, -b - 3, 2 * a + 6, 2 * b + 6); }
      ctx.restore();
    });
    // number at the start
    const [x0, y0] = pointAt(r, 0);
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.fillStyle = '#000';
    ctx.strokeText(String(r.id), X(x0) + 4, Y(y0) - 4);
    ctx.fillText(String(r.id), X(x0) + 4, Y(y0) - 4);
  }
  if (check) drawMissMarkers(ctx, res, X, Y);
  else drawClashes(ctx, res, X, Y);
  drawLight(ctx, res, f, X, Y);
  drawRulers(ctx, f.ox, f.oy, f.k, res.plan.W, res.plan.H);
}

/** A red X wherever two walls would collide. */
function drawClashes(ctx, res, X, Y) {
  ctx.strokeStyle = '#e0303a';
  ctx.lineWidth = 2.5;
  for (const c of res.clashes) {
    const x = X(c.x), y = Y(c.y);
    ctx.beginPath();
    ctx.moveTo(x - 6, y - 6); ctx.lineTo(x + 6, y + 6);
    ctx.moveTo(x + 6, y - 6); ctx.lineTo(x - 6, y + 6);
    ctx.stroke();
  }
}

/** The filtered gray image, with the traced boundaries over it. */
function paintImage(res, sw, sh) {
  const f = planFit(res, sw, sh);
  const ctx = sizeCanvas(f.cw, f.ch);
  state.xf = null;
  const X = (x) => f.ox + x * f.k, Y = (y) => f.oy + y * f.k;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, f.cw, f.ch);
  if (res.gray) {
    const img = res._grayImg || (res._grayImg = rasterImage(res, (i) => { const v = Math.round(255 * res.gray[i]); return [v, v, v]; }));
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(img, X(0), Y(0), res.plan.W * f.k, res.plan.H * f.k);
  }
  ctx.strokeStyle = '#e0303a';
  ctx.lineWidth = 1.25;
  for (const l of res.loops) {
    ctx.beginPath();
    for (let i = 0; i <= l.xs.length; i++) {
      const j = i % l.xs.length;
      if (i === 0) ctx.moveTo(X(l.xs[j]), Y(l.ys[j])); else ctx.lineTo(X(l.xs[j]), Y(l.ys[j]));
    }
    ctx.stroke();
  }
  drawRulers(ctx, f.ox, f.oy, f.k, res.plan.W, res.plan.H);
}

/** A plan-sized canvas, white, with the transform set for hit tests. */
function planCanvas(res, sw, sh) {
  const f = planFit(res, sw, sh);
  const ctx = sizeCanvas(f.cw, f.ch);
  state.xf = { kind: 'plan', ...f };
  const X = (x) => f.ox + x * f.k, Y = (y) => f.oy + y * f.k;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, f.cw, f.ch);
  return { ctx, f, X, Y };
}

/** A sweep's raster over the plan, framed, with the light and rulers. */
function drawSweep(res, { ctx, f, X, Y }, img) {
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, X(0), Y(0), res.plan.W * f.k, res.plan.H * f.k);
  ctx.strokeStyle = '#999';
  ctx.lineWidth = 1;
  ctx.strokeRect(X(0), Y(0), res.plan.W * f.k, res.plan.H * f.k);
  drawLight(ctx, res, f, X, Y);
  drawRulers(ctx, f.ox, f.oy, f.k, res.plan.W, res.plan.H);
}

/** While a sweep is in the worker: the plan's black, faint, and a note. */
function drawWaiting(res, c, what) {
  drawSweep(res, c, res._waitImg || (res._waitImg = rasterImage(res, (i) => (res.dark[i] ? [225, 225, 230] : [255, 255, 255]))));
  $('viewHint').textContent = `Computing the ${what}…`;
}

/** How a score reads in a hint: IoU, or tone error for a line screen. */
const scoreText = (sc) => (isNaN(sc.iou) ? `tone error ${sc.toneErr.toFixed(3)}` : `IoU ${sc.iou.toFixed(3)}`);

/**
 * How much the shadow would change if the real light lands a little off from
 * this one (core/lightTolerance.js): a sweep of nearby lights over the walls
 * as built, run in the worker and kept on the result.
 */
function paintSensitivity(res, sw, sh) {
  const c = planCanvas(res, sw, sh);
  // the light these walls were built for, not the sidebar's: those can be
  // ahead of the result while a rebuild is pending, or after one failed
  const s = state.resultSettings, dir = s.lightType === 'dir', tol = dir ? state.sensTol.deg : state.sensTol.mm;
  const sens = sweep('sensitivity', dir ? { az: tol, elev: tol } : { dx: tol, dy: tol, dz: tol });
  if (!sens) { drawWaiting(res, c, 'light sweep'); return; }
  const img = res._sensImg && res._sensImg.data === sens ? res._sensImg.img : rasterImage(res, (i) => {
    const v = sens.avg[i];
    // reliably shaded or not, across the whole sweep: gray, by how dark.
    // in between: orange, brighter the less the sweep agrees (0.5 brightest)
    if (v > 0.02 && v < 0.98) { const t = 1 - 2 * Math.abs(v - 0.5); return [255, Math.round(170 - 90 * t), 30]; }
    const g = Math.round(255 * (1 - v));
    return [g, g, g];
  });
  res._sensImg = { data: sens, img };
  drawSweep(res, c, img);
  const screen = res.toneMode === 'lines';
  const fringe = fringeFraction(sens.avg, screen ? null : res.dark);
  $('viewHint').textContent = `Worst in the sweep: ${scoreText(sens.worst)} (nominal ${scoreText(sens.nominal).replace(/^\D+/, '')}) · ` +
    `${(100 * fringe).toFixed(1)}% of ${screen ? 'the shaded area' : 'the black'} is not reliably shaded across it · orange: depends on exactly where the real light ends up`;
}

/**
 * The shadow from a light of real size (core/penumbra.js): soft edges, darker
 * where more of the emitter is hidden, with the image's boundary over it.
 */
function paintSoft(res, sw, sh) {
  const c = planCanvas(res, sw, sh);
  const dir = state.resultSettings.lightType === 'dir', size = dir ? state.emitter.deg : state.emitter.mm;
  const soft = sweep('soft', size);
  if (!soft) { drawWaiting(res, c, 'soft shadow'); return; }
  const img = res._softImg && res._softImg.data === soft ? res._softImg.img : rasterImage(res, (i) => {
    const g = Math.round(255 - 205 * soft.soft[i]);
    return [g, g, g + 4];
  });
  res._softImg = { data: soft, img };
  drawSweep(res, c, img);
  const { ctx, X, Y } = c;
  ctx.strokeStyle = '#e0303a90';
  ctx.lineWidth = 1;
  if (res.toneMode !== 'lines') {
    for (const l of res.loops) {
      ctx.beginPath();
      for (let i = 0; i <= l.xs.length; i++) {
        const j = i % l.xs.length;
        if (i === 0) ctx.moveTo(X(l.xs[j]), Y(l.ys[j])); else ctx.lineTo(X(l.xs[j]), Y(l.ys[j]));
      }
      ctx.stroke();
    }
  }
  const b = soft.blur, what = dir ? `Sun ${size}° across` : `Lamp ${size} mm across`;
  if (b.strip != null) {
    ctx.strokeStyle = '#e39820'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(X(b.x), Y(b.y), 9, 0, 2 * Math.PI); ctx.stroke();
  }
  const parts = [`${what}: ${scoreText(soft.half)} at half shade (point light ${scoreText(soft.sharp).replace(/^\D+/, '')})`];
  if (!isNaN(soft.lost)) parts.push(`${(100 * soft.lost).toFixed(1)}% of the black falls under half shade`);
  if (b.strip != null) parts.push(`penumbra up to ${b.width.toFixed(1)} mm wide, at the tip of strip ${b.strip}'s shadow (ringed)`);
  $('viewHint').textContent = parts.join(' · ');
}

/** Rings at the walls the misses trace back to; the selected one large. */
function drawMissMarkers(ctx, res, X, Y) {
  res.diag.groups.forEach((g, i) => {
    const sel = i === state.missSel;
    if (!sel && g.count < 3) return;
    ctx.strokeStyle = rgb(MISS_COLORS[g.kind]);
    ctx.lineWidth = sel ? 3 : 1.5;
    ctx.beginPath();
    ctx.arc(X(g.x), Y(g.y), sel ? 14 : 4 + Math.min(8, Math.sqrt(g.count)), 0, 2 * Math.PI);
    ctx.stroke();
  });
}

function drawLight(ctx, res, f, X, Y) {
  const L = res.light;
  ctx.fillStyle = '#e39820';
  ctx.strokeStyle = '#e39820';
  ctx.lineWidth = 2;
  if (L.type === 'point') {
    const px = X(L.x), py = Y(L.y);
    const inside = px >= 0 && py >= 0 && px <= f.cw && py <= f.ch;
    if (inside) { ctx.beginPath(); ctx.arc(px, py, 7, 0, 2 * Math.PI); ctx.fill(); return; }
    // off the canvas: an arrow at the edge, pointing at it
    const cx = f.cw / 2, cy = f.ch / 2, dx = px - cx, dy = py - cy;
    const t = Math.min((f.cw / 2 - 10) / Math.abs(dx || 1e-9), (f.ch / 2 - 10) / Math.abs(dy || 1e-9));
    arrow(ctx, cx + dx * t * 0.82, cy + dy * t * 0.82, cx + dx * t, cy + dy * t);
  } else {
    const ax = -L.dx, ay = -L.dy, cx = f.cw - 34, cy = 34;
    arrow(ctx, cx + ax * 20, cy + ay * 20, cx - ax * 20, cy - ay * 20);
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillText('light', cx - 13, cy + 32);
  }
}
function arrow(ctx, x0, y0, x1, y1) {
  const a = Math.atan2(y1 - y0, x1 - x0);
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x1 - 10 * Math.cos(a - 0.45), y1 - 10 * Math.sin(a - 0.45));
  ctx.lineTo(x1 - 10 * Math.cos(a + 0.45), y1 - 10 * Math.sin(a + 0.45));
  ctx.closePath(); ctx.fill();
}

function paintStrips(res, sw) {
  const s = state.settings, T = tabLength(s);
  const maxL = Math.max(10, ...res.runs.map((r) => r.L));
  const k = Math.max(0.5, Math.min(6, (sw - 60) / maxL));
  const rows = [];
  let y = 18;
  for (const r of res.runs) {
    const top = Math.max(...r.h);
    rows.push({ id: r.id, x0: 20, yBase: y + 18 + top * k, k });
    y += 18 + (top + T) * k + 26;
  }
  const ctx = sizeCanvas(Math.max(200, sw - 28), Math.max(100, y));
  state.xf = { kind: 'strips', rows };
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, sw, y);
  res.runs.forEach((r, n) => {
    const row = rows[n], flat = res.flats[n];
    const X = (u) => row.x0 + u * k, Y = (v) => row.yBase + v * k;
    ctx.fillStyle = '#000';
    ctx.font = 'bold 12px system-ui, sans-serif';
    const joins = [r.joinStart && `from J${r.joinStart}`, r.joinEnd && `to J${r.joinEnd}`].filter(Boolean).join(', ');
    ctx.fillText(`${r.id}${r.inner ? ' (inner wall)' : ''}  ·  ${r.L.toFixed(1)} mm  ·  tallest ${Math.max(...r.h).toFixed(1)} mm  ·  ${r.tabs.length} tabs, ${r.corners.length} bends${joins ? '  ·  ' + joins : ''}`, row.x0, row.yBase - Math.max(...r.h) * k - 6);
    // curvature: red band under the floor line where no tab can go
    ctx.fillStyle = '#e06c7555';
    for (let i = 0; i + 1 < r.s.length; i++) if (r.turn[i] > s.maxTabTurnDeg) ctx.fillRect(X(r.s[i]), Y(0), (r.s[i + 1] - r.s[i]) * k + 0.5, T * k);
    // outline
    ctx.beginPath();
    flat.outline.xs.forEach((x, i) => (i ? ctx.lineTo(X(x), Y(flat.outline.ys[i])) : ctx.moveTo(X(x), Y(flat.outline.ys[i]))));
    ctx.closePath();
    ctx.fillStyle = '#d9d4cc'; ctx.fill();
    ctx.strokeStyle = '#555'; ctx.lineWidth = 1; ctx.stroke();
    // tabs, colored
    r.tabs.forEach((t, idx) => {
      const a = X(t.u - s.tabW / 2), b = s.tabW * k;
      ctx.fillStyle = t.ok ? '#1a1a1a' : '#e06c75';
      ctx.fillRect(a, Y(0), b, T * k);
      if (t.manual) { ctx.strokeStyle = '#7f7fff'; ctx.lineWidth = 1.5; ctx.strokeRect(a - 1.5, Y(0) - 1.5, b + 3, T * k + 3); }
      if (state.sel && state.sel.id === r.id && state.sel.idx === idx) { ctx.strokeStyle = '#e39820'; ctx.lineWidth = 2; ctx.strokeRect(a - 3, Y(0) - 3, b + 6, T * k + 6); }
    });
    // engraving
    ctx.strokeStyle = '#00a000'; ctx.lineWidth = 1;
    for (const p of flat.engrave) {
      ctx.beginPath();
      p.xs.forEach((x, i) => (i ? ctx.lineTo(X(x), Y(p.ys[i])) : ctx.moveTo(X(x), Y(p.ys[i]))));
      ctx.stroke();
    }
    // bends
    ctx.setLineDash([3, 3]); ctx.strokeStyle = '#c33';
    for (const c of r.corners) { ctx.beginPath(); ctx.moveTo(X(c.u), Y(0)); ctx.lineTo(X(c.u), Y(-Math.max(...r.h))); ctx.stroke(); }
    ctx.setLineDash([]);
  });
}

function paintSheet(res, sw, sh) {
  const sheet = res.sheets[state.sheet] || res.sheets[0];
  const pad = state.rulers ? RULER + 10 : 16;
  const k = Math.max(0.3, Math.min((sw - 28 - 2 * pad) / sheet.W, (sh - 28 - 2 * pad) / sheet.H));
  const cw = sheet.W * k + 2 * pad, ch = sheet.H * k + 2 * pad;
  const ctx = sizeCanvas(cw, ch);
  state.xf = null;
  const X = (x) => pad + x * k, Y = (y) => pad + y * k;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cw, ch);
  ctx.strokeStyle = '#ccc'; ctx.setLineDash([4, 4]);
  ctx.strokeRect(X(0), Y(0), sheet.W * k, sheet.H * k);
  ctx.setLineDash([]);
  const path = (P, closed) => {
    ctx.beginPath();
    P.xs.forEach((x, i) => (i ? ctx.lineTo(X(x), Y(P.ys[i])) : ctx.moveTo(X(x), Y(P.ys[i]))));
    if (closed) ctx.closePath();
    ctx.stroke();
  };
  ctx.lineWidth = 1;
  ctx.strokeStyle = OUTLINE_STROKE; for (const P of sheet.outlines) path(P, true);
  ctx.strokeStyle = INNER_STROKE; for (const P of sheet.inner) path(P, true);
  ctx.strokeStyle = ENGRAVE_STROKE.replace('e0', 'a0'); for (const P of sheet.engrave) path(P, false);
  drawRulers(ctx, pad, pad, k, sheet.W, sheet.H);
}

