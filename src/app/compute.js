// The worker, from the page's side: runs, and the sweeps (light sensitivity,
// soft shadow) that re-cast the built walls from other lights. Every job
// carries the jobId of the run it belongs to, and anything stale is dropped.

import { state, $, setStatus, findTab, enableExport } from './state.js';

let worker = null;
let handlers = { done() {}, failed() {}, sweep() {} };
const sweeps = new Map();   // key -> true while one is in the worker
/** No run going and no error showing: a sweep may say what it is doing. */
const quiet = () => !state.pending && $('status').className !== 'bad';

/** What to call when a run finishes or fails, and when a sweep comes back. */
export function onCompute(h) { handlers = { ...handlers, ...h }; }

function spawnWorker() {
  try {
    const w = new Worker(new URL('../worker.js', import.meta.url), { type: 'module' });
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

function onWorkerMessage(ev) {
  const msg = ev.data;
  if (msg.type === 'sweep' || (msg.type === 'error' && msg.sweep)) {
    // a sweep belongs to the result it was asked for, which a newer run may
    // not have replaced yet (or ever, if that run fails)
    if (msg.jobId !== state.resultJob) return;
    sweeps.delete(msg.key || msg.sweep);
    if (msg.type === 'error') { setStatus(`error: ${msg.message}`, 'bad'); console.error(msg.stack || msg.message); return; }
    (state.result._sweeps ||= {})[msg.key] = msg.data;
    if (!sweeps.size && quiet()) setStatus('ready');
    handlers.sweep(msg.key);
    return;
  }
  if (msg.jobId !== state.jobId) return;
  if (msg.type === 'progress') { setStatus(msg.stage + '…'); return; }
  state.pending = false;
  if (msg.type === 'error') {
    // the last good result (and its settings) still stands: export it as it was
    enableExport(state.result && state.result.runs.length);
    setStatus(`error: ${msg.message}`, 'bad');
    console.error(msg.stack || msg.message);
    // a sweep cut off by this run's restart is asked for again
    handlers.failed();
    return;
  }
  if (msg.type === 'done') {
    state.result = msg;
    state.resultJob = msg.jobId;
    sweeps.clear();   // any still in the worker were for the old result, and are dropped
    state.resultSettings = state.jobSettings;
    if (state.sel && !findTab(state.sel.id, state.sel.idx)) state.sel = null;
    state.missSel = null;
    setStatus('ready');
    handlers.done();
  }
}

/** Hand the worker a new image (it then waits for a run). */
export function postImage(rgba) {
  if (worker) worker.postMessage({ type: 'image', rgba });
}

let timer = null;
export function scheduleRun(delay = 250) {
  clearTimeout(timer);
  timer = setTimeout(run, delay);
}
export function run() {
  if (!worker || !state.hasImage) return;
  if (state.pending || sweeps.size) {
    // a busy worker cannot see a new message until it finishes; restart it
    worker.terminate();
    worker = spawnWorker();
    sweeps.clear();
    worker.postMessage({ type: 'image', rgba: state.image });
  }
  state.jobId++;
  state.pending = true;
  setStatus('working…');
  state.jobSettings = JSON.parse(JSON.stringify(state.settings));
  enableExport(false);
  worker.postMessage({ type: 'run', jobId: state.jobId, settings: state.jobSettings });
}

/**
 * A sweep of the result on screen: its data if it has come back, else null
 * (and it is asked for, once; handlers.sweep(key) is called when it arrives).
 * The request carries that result's walls, plan and settings, so it does not
 * depend on what the worker last built (a restarted worker, or one whose last
 * run failed, has nothing).
 * @param {'sensitivity'|'soft'} kind
 * @param {*} arg  the tolerance, or the emitter's size
 */
export function sweep(kind, arg) {
  const res = state.result, key = `${kind}:${JSON.stringify(arg)}`;
  if (!res) return null;
  if (res._sweeps && res._sweeps[key]) return res._sweeps[key];
  // a run going will replace this result (paint asks again when it lands, or
  // when it fails): a sweep of this one now would only be thrown away
  if (state.pending) return null;
  if (!sweeps.has(key) && worker) {
    sweeps.set(key, true);
    if ($('status').className !== 'bad') setStatus(kind === 'soft' ? 'soft shadow…' : 'light sweep…');
    worker.postMessage({
      type: 'sweep', jobId: state.resultJob, key, kind, arg, settings: state.resultSettings,
      grid: { ...res.plan, dark: res.dark, gray: res.gray },
      runs: res.runs.map((r) => ({ id: r.id, xs: r.xs, ys: r.ys, h: r.h })),
    });
  }
  return null;
}
