// The app's entry: wires the app/ modules together and starts on a sample.
// Compute happens in worker.js (app/compute.js talks to it); app/ is the only
// code that knows what a DOM is.
//
//   app/state.js        shared state, and what the browser keeps between visits
//   app/compute.js      the worker: runs and sweeps
//   app/controls.js     the sidebar's settings and filters
//   app/paint.js        every view, and the view bar
//   app/interaction.js  pointer, touch and keys on the canvas
//   app/panels.js       footer stats, warnings, shadow misses
//   app/files.js        images, project files, export

import { state, setStatus } from './app/state.js';
import { onCompute } from './app/compute.js';
import { writeControls, buildFilters } from './app/controls.js';
import { paint, initViews, buildSheetPick } from './app/paint.js';
import './app/interaction.js';
import { updateStats } from './app/panels.js';
import { initFiles, loadSample } from './app/files.js';

onCompute({
  done() { updateStats(); buildSheetPick(); paint(); },
  failed() { paint(); },   // the last result still stands; its views carry on
  // a sweep only changes the view that asked for it
  sweep(key) { if (key.startsWith(state.view === 'soft' ? 'soft:' : 'sensitivity:')) paint(); },
});

window.selfShadowed = state;   // for poking at from the console (and the UI drive test)
writeControls();
buildFilters();
initViews();
initFiles();
setStatus('ready');
loadSample('star');
