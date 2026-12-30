// Pointer, touch and key handling on the canvas: tab edits, moving the light,
// orbiting the 3D view. Importing it wires them up. Hit tests read state.xf,
// which paint.js sets.

import { tabLength } from '../core/units.js';
import { pointAt, project } from '../core/geometry.js';
import { state, $, saveSettings, findRun, findTab, tabView } from './state.js';
import { scheduleRun } from './compute.js';
import { paint, canvas } from './paint.js';
import { writeControls } from './controls.js';

// --------------------------------------------------------------------- tabs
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

