// All compute, off the main thread. A thin wrapper: the pipeline itself is
// src/pipeline.js, which the harness also calls directly.
//
// Messages in:
//   {type:'image', rgba}                    keep this image for later runs
//   {type:'run', jobId, settings}           compute; reuses the geometry stage
//                                           when no setting it depends on changed
//   {type:'sweep', jobId, key, kind, arg,   re-cast a result's walls from other
//    settings, grid, runs}                  lights: kind 'sensitivity'
//                                           (arg = the tolerance) or 'soft'
//                                           (arg = the emitter's size)
// Messages out: 'progress', 'done', 'sweep', 'error' -- all carry jobId, and the
// app drops any whose jobId is stale.

import { computeGeometry, buildKit, geometryKey } from './pipeline.js';
import { withDefaults } from './core/units.js';
import { lightSensitivity } from './core/lightTolerance.js';
import { softShadow } from './core/penumbra.js';

let image = null;
let cache = null;   // {key, geom}

self.onmessage = (ev) => {
  const msg = ev.data;
  if (msg.type === 'image') { image = msg.rgba; cache = null; return; }
  try {
    if (msg.type === 'run') {
      if (!image) throw new Error('no image loaded');
      const onProgress = (stage) => self.postMessage({ type: 'progress', jobId: msg.jobId, stage });
      const s = withDefaults(msg.settings);
      const key = geometryKey(s);
      if (!cache || cache.key !== key) cache = { key, geom: computeGeometry(image, s, onProgress) };
      const out = buildKit(cache.geom, s, onProgress);
      self.postMessage({ type: 'done', jobId: msg.jobId, ...out });
    } else if (msg.type === 'sweep') {
      // the walls, plan and settings of the result the app is showing (not
      // whatever this worker last built: it may since have been restarted)
      const { grid: M, runs, settings: s } = msg;
      const data = msg.kind === 'soft' ? softShadow(M, runs, s, msg.arg) : lightSensitivity(M, runs, s, msg.arg, 3);
      const big = data.soft || data.avg;
      self.postMessage({ type: 'sweep', jobId: msg.jobId, key: msg.key, data }, [big.buffer]);
    }
  } catch (err) {
    self.postMessage({
      type: 'error', jobId: msg.jobId, sweep: msg.type === 'sweep' ? msg.key : undefined,
      message: String((err && err.message) || err), stack: err && err.stack,
    });
  }
};
