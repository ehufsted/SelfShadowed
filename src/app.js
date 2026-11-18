// UI wiring. Compute happens in worker.js; this module gathers settings, paints
// results, edits tabs and exports. The only file that knows what a DOM is (plus
// svg.js's download helper and app/preview3d.js's canvas drawing).

import { DEFAULTS, tabLength } from './core/units.js';
import { sheetSVG, downloadFile, ENGRAVE_STROKE, INNER_STROKE, OUTLINE_STROKE } from './core/svg.js';
import { sheetDXF } from './core/dxf.js';
import { guideHTML } from './core/guide.js';
import { pointAt, chordTangent, project } from './core/geometry.js';
import { generateSample } from './app/samples.js';
import { draw3D, defaultCamera } from './app/preview3d.js';
import { KINDS, KIND_CODES, describeGroup } from './core/diagnose.js';
import { filterById, normalizeFilters } from './core/filters.js';
import { lightSensitivity, fringeFraction } from './core/lightTolerance.js';

/** Shadow-check colors for each kind of miss (see core/diagnose.js). */
const MISS_COLORS = {
  hairline: [200, 60, 210], short: [240, 130, 40], capped: [235, 180, 40], low: [224, 80, 90],
  dropped: [170, 20, 50], edge: [120, 70, 200], sliver: [245, 175, 175],
};
const rgb = (c) => `rgb(${c.join(',')})`;

const $ = (id) => document.getElementById(id);
const STORE = 'selfshadowed.settings.v1';

const NUM_KEYS = Object.keys(DEFAULTS).filter((k) => typeof DEFAULTS[k] === 'number');
const BOOL_KEYS = Object.keys(DEFAULTS).filter((k) => typeof DEFAULTS[k] === 'boolean');
const STR_KEYS = Object.keys(DEFAULTS).filter((k) => typeof DEFAULTS[k] === 'string');   // selects

const state = {
  settings: loadSettings(),
  imageName: 'piece',
  hasImage: false,
  result: null,
  view: 'plan',
  sheet: 0,
  sel: null,          // {id, idx}: a selected tab
  selStrip: null,     // the strip last touched
  drag: null,         // {id, idx, view}
  cam: defaultCamera(),
  orbit: null,
  jobId: 0,
  pending: false,
  xf: null,           // the current view's transform, for hit tests
  rulers: loadUi().rulers === true,
  missSel: null,      // index of the selected miss group
  sensTol: { mm: loadUi().sensTolMm ?? 5, deg: loadUi().sensTolDeg ?? 2 },   // light sensitivity sweep (0 is a valid tolerance)
};

function loadSettings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORE) || '{}'); } catch { saved = {}; }
  // an older version saved an innerWalls checkbox; it is innerStyle now
  if (saved.innerWalls === false) saved.innerStyle = 'off';
  delete saved.innerWalls;
  const s = { ...DEFAULTS, ...saved };
  s.filters = normalizeFilters(saved.filters);   // a newly added filter appears, off
  s.tabEdits = {};       // edits belong to one image; never restored
  return s;
}
/** View preferences (not settings: they change no result). */
function loadUi() {
  try { return JSON.parse(localStorage.getItem(STORE + '.ui') || '{}'); } catch { return {}; }
}
function saveUi() {
  try {
    localStorage.setItem(STORE + '.ui', JSON.stringify({
      rulers: state.rulers, sensTolMm: state.sensTol.mm, sensTolDeg: state.sensTol.deg,
    }));
  } catch { /* fine */ }
}

function saveSettings() {
  try {
    const { tabEdits, ...rest } = state.settings;
    localStorage.setItem(STORE, JSON.stringify(rest));
  } catch { /* storage unavailable: fine */ }
}

// ------------------------------------------------------------------ worker
let worker = null;
function spawnWorker() {
  try {
    const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    w.onmessage = onWorkerMessage;
    w.onerror = (e) => setStatus(`worker error: ${e.message}`, 'bad');
    return w;
  } catch (err) {
    setStatus('module workers unavailable — see console', 'bad');
    console.error(err);
    return null;
  }
}
worker = spawnWorker();
let lastImage = null;

function onWorkerMessage(ev) {
  const msg = ev.data;
  if (msg.jobId !== state.jobId) return;
  if (msg.type === 'progress') { setStatus(msg.stage + '…'); return; }
  state.pending = false;
  if (msg.type === 'error') {
    // the last good result (and its settings) still stands: export it as it was
    for (const id of ['exportSVG', 'exportDXF', 'guide']) $(id).disabled = !(state.result && state.result.runs.length);
    setStatus(`error: ${msg.message}`, 'bad');
    console.error(msg.stack || msg.message);
    return;
  }
  if (msg.type === 'done') {
    state.result = msg;
    state.resultSettings = state.jobSettings;   // what this result was built with (export, guide)
    if (state.sel && !findTab(state.sel.id, state.sel.idx)) state.sel = null;
    state.missSel = null;
    setStatus('ready');
    updateStats();
    buildSheetPick();
    paint();
  }
}

let timer = null;
function scheduleRun(delay = 250) {
  clearTimeout(timer);
  timer = setTimeout(run, delay);
}
function run() {
  if (!worker || !state.hasImage) return;
  if (state.pending) {
    // a busy worker cannot see a new message until it finishes; restart it
    worker.terminate();
    worker = spawnWorker();
    worker.postMessage({ type: 'image', rgba: lastImage });
  }
  state.jobId++;
  state.pending = true;
  setStatus('working…');
  state.jobSettings = JSON.parse(JSON.stringify(state.settings));
  for (const id of ['exportSVG', 'exportDXF', 'guide']) $(id).disabled = true;
  worker.postMessage({ type: 'run', jobId: state.jobId, settings: state.jobSettings });
}

function setStatus(text, cls = '') {
  const el = $('status');
  el.textContent = text;
  el.className = cls;
}

// ----------------------------------------------------------------- settings
function writeControls() {
  const s = state.settings;
  for (const k of NUM_KEYS) if ($(k)) $(k).value = s[k];
  for (const k of BOOL_KEYS) if ($(k)) $(k).checked = s[k];
  for (const k of STR_KEYS) if ($(k)) $(k).value = s[k];
  showLightRows();
}
function showLightRows() {
  for (const el of document.querySelectorAll('[data-light]')) el.hidden = el.dataset.light !== state.settings.lightType;
  for (const el of document.querySelectorAll('[data-inner]')) el.hidden = !el.dataset.inner.split(' ').includes(state.settings.innerStyle);
  for (const el of document.querySelectorAll('[data-tone]')) el.hidden = el.dataset.tone !== state.settings.toneMode;
  const perf = state.settings.toneMode === 'threshold' ? state.settings.perforate : 'off';
  for (const el of document.querySelectorAll('[data-perf]')) el.hidden = !el.dataset.perf.split(' ').includes(perf);
}
// ------------------------------------------------------------------ filters
/** The Filters section: one card per filter, in chain order, built from the registry. */
function buildFilters() {
  const F = state.settings.filters;
  const host = $('filters');
  host.innerHTML = F.order.map((id, i) => {
    const f = filterById(id), on = !!F.on[id], p = F.params[id] || {};
    const rows = f.params.map((q) => `<div class="row"><label for="f-${id}-${q.key}">${q.label}</label>` +
      `<input id="f-${id}-${q.key}" data-f="${id}" data-k="${q.key}" type="number" min="${q.min}" max="${q.max}" step="${q.step}" value="${p[q.key] ?? q.def}">` +
      `<span class="unit">${q.unit}</span></div>`).join('');
    return `<div class="fcard${on ? ' on' : ''}"><div class="fhead">` +
      `<label class="check"><input type="checkbox" data-on="${id}"${on ? ' checked' : ''}> ${f.label}</label>` +
      `<button data-up="${i}"${i === 0 ? ' disabled' : ''} title="earlier">↑</button>` +
      `<button data-down="${i}"${i === F.order.length - 1 ? ' disabled' : ''} title="later">↓</button></div>` +
      `<div class="fbody"${on ? '' : ' hidden'}><p class="fblurb">${f.blurb}</p>${rows}</div></div>`;
  }).join('');
}
$('filters').addEventListener('change', (e) => {
  const F = state.settings.filters, t = e.target;
  if (t.dataset.on) { F.on[t.dataset.on] = t.checked; buildFilters(); }
  else if (t.dataset.f) {
    const v = parseFloat(t.value);
    if (!isFinite(v)) return;
    F.params[t.dataset.f] = { ...F.params[t.dataset.f], [t.dataset.k]: v };
  } else return;
  saveSettings(); scheduleRun();
});
$('filters').addEventListener('click', (e) => {
  const t = e.target.closest('button');
  if (!t) return;
  const o = state.settings.filters.order, i = parseInt(t.dataset.up ?? t.dataset.down, 10), j = t.dataset.up != null ? i - 1 : i + 1;
  if (!(j >= 0 && j < o.length)) return;
  [o[i], o[j]] = [o[j], o[i]];
  buildFilters(); saveSettings(); scheduleRun();
});

function onControl(ev) {
  const el = ev.target, k = el.id;
  if (STR_KEYS.includes(k)) { state.settings[k] = el.value; showLightRows(); }
  else if (NUM_KEYS.includes(k)) {
    const v = parseFloat(el.value);
    if (!isFinite(v)) return;
    state.settings[k] = v;
  } else if (BOOL_KEYS.includes(k)) state.settings[k] = el.checked;
  else return;
  saveSettings();
  scheduleRun();
}
for (const el of document.querySelectorAll('aside input, aside select')) {
  if (el.id === 'file' || el.closest('#filters')) continue;
  el.addEventListener('change', onControl);
}

// -------------------------------------------------------------------- image
function setImage(rgba, name) {
  state.imageName = name;
  state.hasImage = true;
  state.settings.tabEdits = {};
  state.sel = null;
  lastImage = rgba;
  worker.postMessage({ type: 'image', rgba });
  run();
}

async function loadFile(file) {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k));
    c.height = Math.max(1, Math.round(bmp.height * k));
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, 0, 0, c.width, c.height);
    const id = g.getImageData(0, 0, c.width, c.height);
    setImage({ width: id.width, height: id.height, data: id.data }, file.name.replace(/\.[^.]+$/, '') || 'piece');
  } catch (err) {
    setStatus(`could not read that image: ${err.message}`, 'bad');
  }
}

function textSample() {
  const c = document.createElement('canvas');
  c.width = 900; c.height = 360;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#000';
  g.font = 'bold 230px Georgia, serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('Hi!', c.width / 2, c.height / 2 + 10);
  const id = g.getImageData(0, 0, c.width, c.height);
  return { width: id.width, height: id.height, data: id.data };
}

const drop = $('drop');
drop.addEventListener('click', () => $('file').click());
$('file').addEventListener('change', (e) => { if (e.target.files[0]) loadFile(e.target.files[0]); });
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault(); drop.classList.remove('over');
  if (e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0]);
});
for (const b of document.querySelectorAll('[data-sample]')) {
  b.addEventListener('click', () => {
    const k = b.dataset.sample;
    if (k === 'rhino') {
      // a photo (HalftoneCuttable's sample)
      fetch('assets/rhino.jpg').then((r) => { if (!r.ok) throw new Error(`${r.status} ${r.statusText}`); return r.blob(); })
        .then((blob) => loadFile(new File([blob], 'rhino.jpg')))
        .catch((err) => setStatus(`could not load the sample: ${err.message}`, 'bad'));
      return;
    }
    setImage(k === 'text' ? textSample() : generateSample(k), k);
  });
}

// --------------------------------------------------------------------- tabs
/** Tabs are drawn, and so can be edited, only in these views. */
const tabView = () => state.view === 'plan' || state.view === 'strips';
function findRun(id) { return state.result && state.result.runs.find((r) => r.id === id); }
function findTab(id, idx) { const r = findRun(id); return r && r.tabs[idx]; }

/** Make the strip's current tabs its edit, then apply fn to the positions. */
function editTabs(id, fn) {
  const r = findRun(id);
  if (!r) return;
  const us = fn(r.tabs.map((t) => t.u)).map((u) => Math.min(r.L, Math.max(0, u)));
  state.settings.tabEdits = { ...state.settings.tabEdits, [id]: { L: r.L, s: us } };
  state.selStrip = id;
  $('resetStripTabs').disabled = false;
  scheduleRun(0);
}
$('resetTabs').addEventListener('click', () => { state.settings.tabEdits = {}; state.sel = null; scheduleRun(0); });
$('resetStripTabs').addEventListener('click', () => {
  if (state.selStrip == null) return;
  const { [state.selStrip]: _, ...rest } = state.settings.tabEdits;
  state.settings.tabEdits = rest;
  state.sel = null;
  scheduleRun(0);
});
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Delete' || e.key === 'Backspace') && state.sel && tabView() && !/INPUT|SELECT/.test(document.activeElement.tagName)) {
    const { id, idx } = state.sel;
    state.sel = null;
    editTabs(id, (us) => us.filter((_, i) => i !== idx));
    e.preventDefault();
  }
});

// -------------------------------------------------------------------- views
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

$('sensTolMm').value = state.sensTol.mm;
$('sensTolDeg').value = state.sensTol.deg;
$('sensTolMm').addEventListener('change', () => {
  const v = parseFloat($('sensTolMm').value);
  if (isFinite(v) && v >= 0) { state.sensTol.mm = v; saveUi(); paint(); }
});
$('sensTolDeg').addEventListener('change', () => {
  const v = parseFloat($('sensTolDeg').value);
  if (isFinite(v) && v >= 0) { state.sensTol.deg = v; saveUi(); paint(); }
});

function buildSheetPick() {
  const sel = $('sheetPick'), res = state.result;
  sel.innerHTML = res.sheets.map((sh, i) => `<option value="${i}">${i === 0 ? 'Ground sheet' : `Strips ${i}`}${sh.oversize ? ' (oversize)' : ''}</option>`).join('');
  state.sheet = Math.min(state.sheet, res.sheets.length - 1);
  sel.value = String(state.sheet);
}

const canvas = $('canvas'), stage = $('stage');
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
  sensitivity: 'Average shading over a sweep of lights near this one (see the tolerance, left): white/black where every light in the sweep agrees, orange where it depends on exactly where the real light ends up',
};
// a phone or tablet: the same edits, by the gestures the pointer handlers take
if (matchMedia('(pointer: coarse)').matches) Object.assign(HINTS, {
  plan: 'Drag a tab along its wall · double-tap a wall to add one · long-press a tab to remove it · long-press elsewhere to move the light',
  '3d': 'Drag to orbit · pinch to zoom',
  strips: 'Each strip flat, as cut (engraved face up). Red under the floor line: too curved for a tab. Drag, double-tap and long-press tabs as in the plan.',
});

function paint() {
  $('planColor').hidden = state.view !== 'plan';
  $('sheetPick').hidden = state.view !== 'sheets';
  $('sensTolBox').hidden = state.view !== 'sensitivity';
  $('rulersBox').hidden = state.view === '3d' || state.view === 'strips';
  const screenHints = {
    shadow: "The screen's shadow lines as they fall; the footer's tone error compares them, averaged at the screen's scale, with the image's gray",
    plan: "The image's gray under the screen's walls · edit tabs as usual",
  };
  const tm = state.result && state.result.toneMode;
  const perfHint = tm === 'perforated' && state.view === 'shadow'
    ? "The walls' shadows with the light their holes let through; the footer's tone error compares them, averaged, with the image's tones inside the black" : null;
  $('viewHint').textContent = perfHint || (tm === 'lines' && screenHints[state.view]) || HINTS[state.view];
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

$('rulers').checked = state.rulers;
$('rulers').addEventListener('change', () => { state.rulers = $('rulers').checked; saveUi(); paint(); });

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
  // a screen, or perforated walls: the shadow check shows the cast shadow itself
  // (black-for-black misses mean nothing there); a screen's plan shows its gray
  const lines = res.toneMode !== 'threshold' && res.gray && (check || res.toneMode === 'lines');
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

/**
 * How much the shadow would change if the real light lands a little off from
 * this one (core/lightTolerance.js): a sweep of nearby lights over the walls
 * as built, cached on the result until the tolerance or light type changes.
 */
function ensureSensitivity(res) {
  // the light these walls were built for, not the sidebar's: those can be
  // ahead of the result while a rebuild is pending, or after one failed
  const s = state.resultSettings, tol = s.lightType === 'dir' ? state.sensTol.deg : state.sensTol.mm;
  const key = `${s.lightType}:${tol}`;
  if (res._sens && res._sens.key === key) return res._sens.data;
  const grid = { ...res.plan, dark: res.dark };
  const tolSpec = s.lightType === 'dir' ? { az: tol, elev: tol } : { dx: tol, dy: tol, dz: tol };
  const data = lightSensitivity(grid, res.runs, s, tolSpec, 3);
  res._sens = { key, data };
  return data;
}

/** The average-shading image over the sensitivity sweep, plus its worst-case score. */
function paintSensitivity(res, sw, sh) {
  const f = planFit(res, sw, sh);
  const ctx = sizeCanvas(f.cw, f.ch);
  state.xf = { kind: 'plan', ...f };
  const X = (x) => f.ox + x * f.k, Y = (y) => f.oy + y * f.k;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, f.cw, f.ch);
  const sens = ensureSensitivity(res);
  const img = rasterImage(res, (i) => {
    const v = sens.avg[i];
    // reliably shaded or not, across the whole sweep: gray, by how dark.
    // in between: orange, brighter the less the sweep agrees (0.5 brightest)
    if (v > 0.02 && v < 0.98) { const t = 1 - 2 * Math.abs(v - 0.5); return [255, Math.round(170 - 90 * t), 30]; }
    const g = Math.round(255 * (1 - v));
    return [g, g, g];
  });
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, X(0), Y(0), res.plan.W * f.k, res.plan.H * f.k);
  ctx.strokeStyle = '#999';
  ctx.lineWidth = 1;
  ctx.strokeRect(X(0), Y(0), res.plan.W * f.k, res.plan.H * f.k);
  drawLight(ctx, res, f, X, Y);
  drawRulers(ctx, f.ox, f.oy, f.k, res.plan.W, res.plan.H);
  const fringe = fringeFraction(sens.avg, res.dark);
  $('viewHint').textContent = `Worst IoU in the sweep: ${sens.worst.iou.toFixed(3)} (nominal ${sens.nominal.iou.toFixed(3)}) · ` +
    `${(100 * fringe).toFixed(1)}% of the black is not reliably shaded across it · orange: depends on exactly where the real light ends up`;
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
    // perforations
    if (flat.holes && flat.holes.length) {
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#3355cc'; ctx.lineWidth = 0.6;
      for (const p of flat.holes) {
        ctx.beginPath();
        p.xs.forEach((x, i) => (i ? ctx.lineTo(X(x), Y(p.ys[i])) : ctx.moveTo(X(x), Y(p.ys[i]))));
        ctx.closePath(); ctx.fill(); ctx.stroke();
      }
    }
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

// ------------------------------------------------------------- interaction
function eventPos(e) {
  const r = canvas.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
}

/** The tab under the pointer: {id, idx} or null. */
function hitTab(px, py) {
  const xf = state.xf, res = state.result, s = state.settings;
  if (!xf || !res) return null;
  let best = null, bd = 10;
  if (xf.kind === 'plan') {
    for (const r of res.runs) {
      r.tabs.forEach((t, idx) => {
        const [x, y] = pointAt(r, t.u);
        const d = Math.hypot(xf.ox + x * xf.k - px, xf.oy + y * xf.k - py);
        if (d < Math.max(bd, (s.tabW / 2) * xf.k) && (!best || d < best.d)) best = { id: r.id, idx, d };
      });
    }
  } else if (xf.kind === 'strips') {
    const T = tabLength(s);
    res.runs.forEach((r, n) => {
      const row = xf.rows[n];
      r.tabs.forEach((t, idx) => {
        const x0 = row.x0 + (t.u - s.tabW / 2) * row.k, x1 = row.x0 + (t.u + s.tabW / 2) * row.k;
        if (px >= x0 - 3 && px <= x1 + 3 && py >= row.yBase - 4 && py <= row.yBase + T * row.k + 4) best = { id: r.id, idx, d: 0 };
      });
    });
  }
  return best;
}

/** Arc length along strip `id` under the pointer. */
function pointerU(id, px, py) {
  const xf = state.xf, r = findRun(id);
  if (!r) return null;
  if (xf.kind === 'plan') return project(r, (px - xf.ox) / xf.k, (py - xf.oy) / xf.k).u;
  const n = state.result.runs.indexOf(r), row = xf.rows[n];
  return (px - row.x0) / row.k;
}

/** The wall under the pointer (for double-click to add). */
function hitRun(px, py) {
  const xf = state.xf, res = state.result;
  if (!xf || !res) return null;
  if (xf.kind === 'plan') {
    let best = null;
    for (const r of res.runs) {
      const p = project(r, (px - xf.ox) / xf.k, (py - xf.oy) / xf.k);
      if (p.d * xf.k < 8 && (!best || p.d < best.d)) best = { id: r.id, u: p.u, d: p.d };
    }
    return best;
  }
  const T = tabLength(state.settings);
  for (let n = 0; n < res.runs.length; n++) {
    const r = res.runs[n], row = xf.rows[n];
    const top = Math.max(...r.h);
    if (py >= row.yBase - top * row.k && py <= row.yBase + T * row.k) {
      const u = (px - row.x0) / row.k;
      if (u >= 0 && u <= r.L) return { id: r.id, u };
    }
  }
  return null;
}

// Mouse and touch both arrive as pointer events. A touch screen has no
// shift, right button or wheel, so on it: long-press a tab to remove it,
// long-press elsewhere on the plan to move the light, double-tap a wall to add
// a tab, pinch to zoom the 3D view. The page has to stay scrollable with a
// finger, so the canvas claims a touch (touchstart's preventDefault, below)
// only in the 3D view or when it lands on a tab.
const TAP_SLOP = 8, LONG_PRESS_MS = 500, DOUBLE_TAP_MS = 350;
const fingers = new Map();   // pointerId -> [clientX, clientY] of each touch on the canvas
let lastPointerType = 'mouse';
let press = null;            // a touch not yet moved: {id, x, y, t, timer}
let lastTap = null;          // {t, x, y}, for double-tap

function moveLightTo(px, py) {
  state.settings.lightX = Math.round((px - state.xf.ox) / state.xf.k);
  state.settings.lightY = Math.round((py - state.xf.oy) / state.xf.k);
  writeControls(); saveSettings(); scheduleRun(0);
}
function removeTab(hit) {
  state.sel = null;
  editTabs(hit.id, (us) => us.filter((_, i) => i !== hit.idx));
}
function addTabAt(px, py) {
  const hit = hitRun(px, py);
  if (hit) editTabs(hit.id, (us) => [...us, hit.u].sort((a, b) => a - b));
}
function canMoveLight() {
  return state.view === 'plan' && state.settings.lightType === 'point' && state.xf;
}
function fingerSpread() {
  const [a, b] = [...fingers.values()];
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}
/** End a tab drag. A drag moves the tab in the shown result as it goes; this commits it as the edit. */
function commitDrag() {
  const d = state.drag;
  state.drag = null;
  if (!d || !d.moved) return;
  const r = findRun(d.id);
  // the dragged position is already in r.tabs; commit them all as the edit
  const us = r.tabs.map((t) => t.u);
  const moved = us[d.idx];
  editTabs(d.id, () => us);
  state.sel = { id: d.id, idx: us.slice().sort((a, b) => a - b).indexOf(moved) };
}
function cancelPress() {
  if (press && press.timer) { clearTimeout(press.timer); press.timer = null; press.fire = null; }
}

canvas.addEventListener('touchstart', (e) => {
  if (!state.result) return;
  if (state.view === '3d') { e.preventDefault(); return; }
  if (tabView() && e.touches.length === 1) {
    const [px, py] = eventPos(e.touches[0]);
    if (hitTab(px, py)) e.preventDefault();
  }
}, { passive: false });

canvas.addEventListener('pointerdown', (e) => {
  lastPointerType = e.pointerType;
  const touch = e.pointerType === 'touch';
  if ((!touch && e.button !== 0) || !state.result) return;
  const [px, py] = eventPos(e);
  if (touch) {
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (fingers.size > 1) {   // a second finger: no tap or long-press, and the tab drag ends where it got to
      cancelPress(); press = null; commitDrag();
      if (state.view === '3d' && fingers.size === 2) { state.orbit = null; state.pinch = { spread: fingerSpread(), dist: state.cam.dist }; }
      return;
    }
  }
  canvas.setPointerCapture(e.pointerId);   // keep getting moves when the drag leaves the canvas
  if (state.view === '3d') { state.orbit = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw: state.cam.yaw, pitch: state.cam.pitch }; return; }
  if (!touch && e.shiftKey && canMoveLight()) { moveLightTo(px, py); return; }
  const hit = tabView() ? hitTab(px, py) : null;
  if (touch) {
    const p = press = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, timer: null, fire: null };
    if (hit || canMoveLight()) {
      p.fire = () => {
        cancelPress();
        p.fire = null; p.fired = true;
        state.drag = null;
        if (hit) removeTab(hit); else moveLightTo(px, py);
      };
      p.timer = setTimeout(p.fire, LONG_PRESS_MS);
    }
  }
  if (!tabView()) return;
  state.sel = hit ? { id: hit.id, idx: hit.idx } : null;
  if (hit) { state.drag = { id: hit.id, idx: hit.idx, moved: false }; state.selStrip = hit.id; $('resetStripTabs').disabled = false; }
  paint();
});
canvas.addEventListener('pointermove', (e) => {
  if (fingers.has(e.pointerId)) fingers.set(e.pointerId, [e.clientX, e.clientY]);
  if (state.pinch) {
    if (fingers.size >= 2) {
      state.cam.dist = Math.max(0.3, Math.min(6, state.pinch.dist * state.pinch.spread / Math.max(1, fingerSpread())));
      paint();
    }
    return;
  }
  if (press && press.id === e.pointerId) {
    // until a finger has moved past the slop it is a tap or a long-press, not a drag
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) <= TAP_SLOP) return;
    cancelPress(); press = null;
  }
  if (state.orbit) {
    if (state.orbit.id !== e.pointerId) return;
    state.cam.yaw = state.orbit.yaw - (e.clientX - state.orbit.x) * 0.008;
    state.cam.pitch = Math.max(0.05, Math.min(1.5, state.orbit.pitch + (e.clientY - state.orbit.y) * 0.006));
    paint();
    return;
  }
  if (!state.drag) return;
  const [px, py] = eventPos(e);
  const u = pointerU(state.drag.id, px, py);
  const t = findTab(state.drag.id, state.drag.idx);
  if (u == null || !t) return;
  t.u = Math.min(findRun(state.drag.id).L, Math.max(0, u));
  state.drag.moved = true;
  paint();
});
function endPointer(e) {
  fingers.delete(e.pointerId);
  if (state.pinch) { if (fingers.size < 2) state.pinch = null; return; }   // the finger left over does not orbit
  const p = press && press.id === e.pointerId ? press : null;
  cancelPress(); press = null;
  state.orbit = null;
  commitDrag();
  // a quick touch that never moved is a tap; two in a row on a wall add a tab
  if (p && !p.fired && e.type === 'pointerup' && e.timeStamp - p.t < LONG_PRESS_MS && tabView()) {
    if (lastTap && e.timeStamp - lastTap.t < DOUBLE_TAP_MS && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 3 * TAP_SLOP) {
      lastTap = null;
      const [px, py] = eventPos(e);
      addTabAt(px, py);
    } else lastTap = { t: e.timeStamp, x: p.x, y: p.y };
  }
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);   // e.g. the browser took the touch to scroll
canvas.addEventListener('dblclick', (e) => {
  if (!tabView() || lastPointerType === 'touch') return;   // touch handles its own double-tap
  addTabAt(...eventPos(e));
});
canvas.addEventListener('contextmenu', (e) => {
  if (lastPointerType === 'touch') {
    // a long-press: act on it now (the browser may cancel the pointer right
    // after showing a menu) and keep the browser's menu away
    e.preventDefault();
    if (press && press.fire) press.fire();
    return;
  }
  if (!tabView()) return;
  const hit = hitTab(...eventPos(e));
  if (!hit) return;
  e.preventDefault();
  removeTab(hit);
});
canvas.addEventListener('wheel', (e) => {
  if (state.view !== '3d') return;
  e.preventDefault();
  state.cam.dist = Math.max(0.3, Math.min(6, state.cam.dist * Math.exp(e.deltaY * 0.001)));
  paint();
}, { passive: false });

// ------------------------------------------------------------------- stats
function updateStats() {
  const res = state.result, st = res.stats, sc = res.score;
  const pct = (v) => `${(100 * v).toFixed(1)}%`;
  const screen = res.toneMode !== 'threshold';   // a line screen or perforated walls: scored by tone
  // a screen is scored by tone (averaged at its own scale), not black-for-black
  $('sScoreLabel').textContent = screen ? 'tone error' : 'IoU';
  $('sMissedLabel').textContent = screen ? 'tone bias' : 'missed';
  $('sExtraBox').hidden = screen;
  if (screen) {
    $('sIoU').textContent = sc.toneErr.toFixed(3);
    $('sIoU').className = sc.toneErr > 0.1 ? 'warn' : '';
    $('sMissed').textContent = `${sc.toneBias >= 0 ? '+' : ''}${(100 * sc.toneBias).toFixed(1)}%`;
  } else {
    $('sIoU').textContent = sc.iou.toFixed(3);
    $('sIoU').className = sc.iou < 0.85 ? 'warn' : '';
    $('sMissed').textContent = pct(sc.missed);
    $('sExtra').textContent = pct(sc.extra);
  }
  $('sStrips').textContent = String(st.strips);
  $('sLength').textContent = `${(st.lengthMm / 1000).toFixed(2)} m`;
  $('sMaxH').textContent = `${st.maxWallMm.toFixed(1)} mm`;
  $('sTabs').textContent = st.badTabs ? `${st.tabs} (${st.badTabs} flagged)` : String(st.tabs);
  $('sTabs').className = st.badTabs ? 'warn' : '';
  $('sSheets').textContent = String(st.sheets);
  $('sHolesBox').hidden = !st.holes;
  $('sHoles').textContent = String(st.holes || 0);
  $('warnings').innerHTML = res.warnings.map((w) => `<li>${w.replace(/</g, '&lt;')}</li>`).join('');
  buildMissList();
  for (const id of ['exportSVG', 'exportDXF', 'guide']) $(id).disabled = !res.runs.length;
}

$('frameOn').addEventListener('click', () => {
  state.settings.frameWalls = true;
  writeControls(); saveSettings(); scheduleRun(0);
});

function buildMissList() {
  const d = state.result.diag;
  const parts = Object.entries(d.counts).filter(([, n]) => n).map(([k, n]) => `${n} ${KINDS[k].label}`);
  $('missCounts').textContent = parts.length ? `Missed px: ${parts.join(', ')}.` : 'Every black pixel is shaded.';
  // black at the image edge is the commonest big miss, and frame walls are one click away
  const real = Object.entries(d.counts).reduce((a, [k, n]) => a + (k === 'sliver' ? 0 : n), 0);
  $('frameHint').hidden = state.settings.frameWalls || !(d.counts.edge > 0.3 * real && d.counts.edge > 20);
  const ul = $('misses');
  ul.innerHTML = d.groups.slice(0, 20).map((g, i) =>
    `<li data-i="${i}"${i === state.missSel ? ' class="on"' : ''}><span class="sw" style="background:${rgb(MISS_COLORS[g.kind])}"></span><span>${describeGroup(g, state.settings).replace(/</g, '&lt;')}</span></li>`).join('');
}
$('misses').addEventListener('click', (e) => {
  const li = e.target.closest('li[data-i]');
  if (!li) return;
  const i = parseInt(li.dataset.i, 10);
  state.missSel = state.missSel === i ? null : i;
  const g = state.result.diag.groups[i];
  if (g && g.strip != null) { state.selStrip = g.strip; $('resetStripTabs').disabled = false; }
  if (state.view !== 'shadow') document.querySelector('[data-view=shadow]').click();
  buildMissList();
  paint();
});

// ------------------------------------------------------------------ export
const fileName = (sheet, ext) => `${state.imageName}-${sheet.name}.${ext}`;

/** Cutting metal is the expensive step: say what is wrong first, and let the user back out. */
function okToCut() {
  const res = state.result, bad = res.stats.badTabs, cl = res.clashes.length;
  if (!bad && !cl) return true;
  const what = [
    bad && `${bad} tab${bad > 1 ? 's are' : ' is'} on a bad spot (red in the Plan and Strips views)`,
    cl && `walls collide in ${cl} place${cl > 1 ? 's' : ''} (red X in the Plan view)`,
  ].filter(Boolean).join(', and ');
  return window.confirm(`Before cutting: ${what}. Export anyway?`);
}
$('exportSVG').addEventListener('click', () => {
  if (!okToCut()) return;
  state.result.sheets.forEach((sh, i) => setTimeout(() => downloadFile(sheetSVG(sh), fileName(sh, 'svg'), 'image/svg+xml'), i * 250));
});
$('exportDXF').addEventListener('click', () => {
  if (!okToCut()) return;
  state.result.sheets.forEach((sh, i) => setTimeout(() => downloadFile(sheetDXF(sh), fileName(sh, 'dxf'), 'application/dxf'), i * 250));
});
$('guide').addEventListener('click', () => {
  const html = guideHTML(state.result, state.resultSettings, state.imageName);
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60000);
});

// -------------------------------------------------------------------- boot
window.selfShadowed = state;   // for poking at from the console (and the UI drive test)
writeControls();
buildFilters();
setStatus('ready');
setImage(generateSample('star'), 'star');
