// Boundary loops with heights -> wall strips.
//
//   1. a point carries a wall if its height is at least minH (and, with frame
//      walls off, it is not on the image edge)
//   2. gaps shorter than bridgeGapMm are filled at minH, so a wall that dips for
//      a moment is not cut into confetti
//   3. each unbroken stretch is a wall; one shorter than minRunMm is dropped. A
//      loop that is wall all the way round is opened at its lowest point.
//   4. every wall runs with WHITE ON ITS LEFT (as seen on the plan): the lit face
//      on the left, the shadow face on the right. That fixes how a flat strip
//      maps back onto the plan -- see strip.js
//   5. walls longer than the stock allows are split into equal pieces; the two
//      ends of each split share a join number (J1, J2, ...), and so do the two
//      ends of a loop that closes on itself
//
// The prototype (shadows2.m) dropped only the longest zero stretch of each loop
// and kept the rest as one strip; this drops every one.

import { makeRun } from './geometry.js';
import { whiteSide } from './boundaries.js';
import { maxStripLength } from './units.js';

/**
 * @param {object} M  mask (for which side is white)
 * @param {Array<{xs, ys, step, border, h}>} loops  with heights
 * @param {object} s  merged settings
 * @returns {{strips:Array, dropped:number}}
 */
export function buildStrips(M, loops, s) {
  const maxLen = maxStripLength(s);
  const strips = [];
  let nextId = 1, nextJoin = 1, dropped = 0;

  loops.forEach((loop, li) => {
    const n = loop.xs.length;
    const seg = (a, b) => Math.hypot(loop.xs[b] - loop.xs[a], loop.ys[b] - loop.ys[a]);
    const banned = (i) => !s.frameWalls && loop.border[i];
    const on = new Uint8Array(n), hh = Float64Array.from(loop.h);
    for (let i = 0; i < n; i++) on[i] = hh[i] >= s.minH && !banned(i) ? 1 : 0;

    let count = on.reduce((a, b) => a + b, 0);
    if (!count) return;

    // 2. bridge short gaps (cyclic), never across the banned image edge
    if (count < n) {
      const start = on.indexOf(1);
      let i = 0;
      while (i < n) {
        const k = (start + i) % n;
        if (on[k]) { i++; continue; }
        let j = i;
        while (j < n && !on[(start + j) % n]) j++;
        // true arc length from the wall point before the gap to the one after
        // (refineSteps puts a close pair at each wall end, so counting points
        // would overstate it)
        let gapLen = 0;
        for (let g = i - 1; g < j; g++) gapLen += seg((start + g + n) % n, (start + g + 1) % n);
        let ok = gapLen < s.bridgeGapMm;
        for (let g = i; ok && g < j; g++) if (banned((start + g) % n)) ok = false;
        if (ok) for (let g = i; g < j; g++) { const q = (start + g) % n; on[q] = 1; hh[q] = Math.max(hh[q], s.minH); }
        i = j;
      }
      count = on.reduce((a, b) => a + b, 0);
    }

    // 3. the stretches, as index lists
    const stretches = [];
    let closedLoop = false;
    if (count === n) {
      let lo = 0;
      for (let i = 1; i < n; i++) if (hh[i] < hh[lo]) lo = i;
      const idx = [];
      for (let i = 0; i <= n; i++) idx.push((lo + i) % n);   // round and back to the start
      stretches.push(idx);
      closedLoop = true;
    } else {
      const start = on.indexOf(0);
      let cur = null;
      for (let i = 1; i <= n; i++) {
        const k = (start + i) % n;
        if (on[k]) { (cur || (cur = [])).push(k); } else if (cur) { stretches.push(cur); cur = null; }
      }
      if (cur) stretches.push(cur);
    }

    const side = loop.side || whiteSide(M, loop.xs, loop.ys);
    for (let idx of stretches) {
      // true arc length: points are evenly spaced except at height steps,
      // where refineSteps added a close pair
      const cum = [0];
      for (let q = 1; q < idx.length; q++) {
        cum.push(cum[q - 1] + seg(idx[q - 1], idx[q]));
      }
      const L = cum[cum.length - 1];
      if (L < s.minRunMm) { dropped++; continue; }
      if (side < 0) {                              // 4. white on the left
        idx = idx.slice().reverse();
        for (let q = 0; q < cum.length; q++) cum[q] = L - cum[q];
        cum.reverse();
      }
      const xs = idx.map((k) => loop.xs[k]), ys = idx.map((k) => loop.ys[k]);
      const hs = idx.map((k) => hh[k]);
      // the height each point would need uncapped (grid inner walls fill the difference)
      const need = idx.map((k) => Math.max(hh[k], loop.rawH ? loop.rawH[k] : hh[k]));
      // Cuts snap to the last vertex at or before each equal division of L, so
      // a piece can run one segment past L / pieces: size pieces for that.
      let gMax = 0;
      for (let q = 1; q < cum.length; q++) gMax = Math.max(gMax, cum[q] - cum[q - 1]);
      const pieces = Math.max(1, Math.ceil(L / Math.max(maxLen / 2, maxLen - gMax) - 1e-9));
      const cut = [0];
      for (let p = 1; p < pieces; p++) {
        const want = (p * L) / pieces;
        let q = cut[cut.length - 1] + 1;
        while (q < cum.length - 2 && cum[q + 1] <= want) q++;
        cut.push(q);
      }
      cut.push(idx.length - 1);
      const loopJoin = closedLoop ? nextJoin++ : null;
      let prevJoin = loopJoin;
      for (let p = 0; p < pieces; p++) {
        const a = cut[p], b = cut[p + 1];
        const run = makeRun(xs.slice(a, b + 1), ys.slice(a, b + 1));
        const last = p === pieces - 1;
        const joinEnd = last ? loopJoin : nextJoin++;
        strips.push({
          id: nextId++, loop: li, ...run,
          h: Float64Array.from(hs.slice(a, b + 1)), need: Float64Array.from(need.slice(a, b + 1)),
          joinStart: prevJoin, joinEnd,
        });
        prevJoin = joinEnd;
      }
    }
  });
  return { strips, dropped };
}
