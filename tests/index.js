// The ordered section list. Order is part of the contract: the transcript is
// diffed between runs, so a reordering reads as a change.

import { reset, say, getTally } from './runner.js';
import * as mask from './core.mask.js';
import * as filters from './core.filters.js';
import * as shadowHeight from './core.shadowHeight.js';
import * as segments from './core.segments.js';
import * as tabs from './core.tabs.js';
import * as strip from './core.strip.js';
import * as ground from './core.ground.js';
import * as packing from './core.packing.js';
import * as exportMod from './core.export.js';
import * as shadowRender from './core.shadowRender.js';
import * as diagnose from './core.diagnose.js';
import * as clearance from './core.clearance.js';
import * as innerWalls from './core.innerWalls.js';
import * as gridWalls from './core.gridWalls.js';
import * as screen from './core.screen.js';
import * as lightTolerance from './core.lightTolerance.js';
import * as penumbra from './core.penumbra.js';
import * as files from './core.files.js';
import * as pipeline from './pipeline.js';

export const SECTIONS = [
  ['core.mask', mask],
  ['core.filters', filters],
  ['core.shadowHeight', shadowHeight],
  ['core.segments', segments],
  ['core.tabs', tabs],
  ['core.strip', strip],
  ['core.ground', ground],
  ['core.packing', packing],
  ['core.export', exportMod],
  ['core.shadowRender', shadowRender],
  ['core.diagnose', diagnose],
  ['core.clearance', clearance],
  ['core.innerWalls', innerWalls],
  ['core.gridWalls', gridWalls],
  ['core.screen', screen],
  ['core.lightTolerance', lightTolerance],
  ['core.penumbra', penumbra],
  ['core.files', files],
  ['pipeline', pipeline],
];

/** Headless: run every section (or those named) synchronously. */
export function runAll(only = null) {
  reset();
  for (const [name, mod] of SECTIONS) {
    if (only && !only.includes(name)) continue;
    mod.run();
  }
  summary();
}

export function summary() {
  const t = getTally();
  say(`<h2>Summary</h2><p class="${t.fail ? 'fail' : 'pass'}">${t.pass} passed, ${t.fail} failed</p>`);
}
