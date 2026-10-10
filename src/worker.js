// All compute, off the main thread. A thin wrapper: the pipeline itself is
// src/pipeline.js, which the harness also calls directly.
//
// Messages in:
//   {type:'image', rgba}                    keep this image for later runs
//   {type:'run', jobId, settings}           compute; reuses the geometry stage
//                                           when no setting it depends on changed
// Messages out: 'progress', 'done', 'error' -- all carry jobId, and the app drops
// any whose jobId is stale.

import { computeGeometry, buildKit, geometryKey } from './pipeline.js';
import { withDefaults } from './core/units.js';

let image = null;
let cache = null;   // {key, geom}

self.onmessage = (ev) => {
  const msg = ev.data;
  if (msg.type === 'image') { image = msg.rgba; cache = null; return; }
  if (msg.type !== 'run') return;
  try {
    if (!image) throw new Error('no image loaded');
    const onProgress = (stage) => self.postMessage({ type: 'progress', jobId: msg.jobId, stage });
    const s = withDefaults(msg.settings);
    const key = geometryKey(s);
    if (!cache || cache.key !== key) cache = { key, geom: computeGeometry(image, s, onProgress) };
    const out = buildKit(cache.geom, s, onProgress);
    self.postMessage({ type: 'done', jobId: msg.jobId, ...out });
  } catch (err) {
    self.postMessage({
      type: 'error', jobId: msg.jobId,
      message: String((err && err.message) || err), stack: err && err.stack,
    });
  }
};
