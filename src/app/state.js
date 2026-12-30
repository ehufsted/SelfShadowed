// The app's shared state, and what the browser keeps of it between visits.
// Every other app/ module reads and writes `state`; only this one touches
// localStorage.

import { DEFAULTS } from '../core/units.js';
import { mergeSettings } from '../core/project.js';
import { defaultCamera } from './preview3d.js';

export const $ = (id) => document.getElementById(id);
const STORE = 'selfshadowed.settings.v1';

export const NUM_KEYS = Object.keys(DEFAULTS).filter((k) => typeof DEFAULTS[k] === 'number');
export const BOOL_KEYS = Object.keys(DEFAULTS).filter((k) => typeof DEFAULTS[k] === 'boolean');
export const STR_KEYS = Object.keys(DEFAULTS).filter((k) => typeof DEFAULTS[k] === 'string');   // selects

/** View preferences (not settings: they change no result). */
function loadUi() {
  try { return JSON.parse(localStorage.getItem(STORE + '.ui') || '{}'); } catch { return {}; }
}
const ui = loadUi();

export const state = {
  settings: loadSettings(),
  imageName: 'piece',
  hasImage: false,
  image: null,        // the loaded image's rgba, as the worker has it
  result: null,
  resultSettings: null,   // what the result was built with (export, guide, sweeps)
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
  rulers: ui.rulers === true,
  missSel: null,      // index of the selected miss group
  // light sensitivity sweep (0 is a valid tolerance)
  sensTol: { mm: ui.sensTolMm ?? 5, deg: ui.sensTolDeg ?? 2 },
  // the real light's size, for the soft shadow: a lamp's diameter, the sun's angle
  emitter: { mm: ui.emitterMm ?? 10, deg: ui.emitterDeg ?? 0.53 },
};

function loadSettings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORE) || '{}'); } catch { saved = {}; }
  return mergeSettings(saved);   // edits belong to one image; never restored from here
}

/** The view preferences a project file keeps too. */
export function viewPrefs() {
  return {
    rulers: state.rulers, sensTolMm: state.sensTol.mm, sensTolDeg: state.sensTol.deg,
    emitterMm: state.emitter.mm, emitterDeg: state.emitter.deg,
  };
}
export function applyViewPrefs(v) {
  const n = (x, d) => (typeof x === 'number' && x >= 0 ? x : d);
  if (typeof v.rulers === 'boolean') state.rulers = v.rulers;
  state.sensTol = { mm: n(v.sensTolMm, state.sensTol.mm), deg: n(v.sensTolDeg, state.sensTol.deg) };
  state.emitter = { mm: n(v.emitterMm, state.emitter.mm), deg: n(v.emitterDeg, state.emitter.deg) };
}

export function saveUi() {
  try { localStorage.setItem(STORE + '.ui', JSON.stringify(viewPrefs())); } catch { /* fine */ }
}

export function saveSettings() {
  try {
    const { tabEdits, ...rest } = state.settings;
    localStorage.setItem(STORE, JSON.stringify(rest));
  } catch { /* storage unavailable: fine */ }
}

export function setStatus(text, cls = '') {
  const el = $('status');
  el.textContent = text;
  el.className = cls;
}

export function findRun(id) { return state.result && state.result.runs.find((r) => r.id === id); }
export function findTab(id, idx) { const r = findRun(id); return r && r.tabs[idx]; }

/** Tabs are drawn, and so can be edited, only in these views. */
export const tabView = () => state.view === 'plan' || state.view === 'strips';

/** The export buttons are usable when there is a result with walls in it. */
export function enableExport(on) {
  for (const id of ['exportSVG', 'exportDXF', 'guide']) $(id).disabled = !on;
}
