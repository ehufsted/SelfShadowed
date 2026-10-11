// Where the tabs go on a strip.
//
// A tab is a rigid straight piece that goes through a straight slot, so the
// wall cannot curve across it: a tab may only sit where the boundary turns by
// at most maxTabTurnDeg over the tab's width (plus a little either side), and
// never on a bend notch. Within that:
//
//   AUTO      evenly spaced targets from end to end (tabs near the ends hold
//             the ends down); each moves to the nearest acceptable spot within
//             half a spacing, or is skipped with a warning. Then, if a strip
//             has fewer than minTabs, the flattest acceptable spots are added.
//             A strip with none at all gets one at its flattest spot, flagged.
//   MANUAL    s.tabEdits[stripId] = {L, s:[u...]} replaces the auto layout,
//             as long as the strip is still about that long (an edit made for
//             a different strip of the same number is dropped). Manual tabs are
//             validated like auto ones, and a bad one is kept but flagged.
//
// Tab positions are arc lengths u along the strip, at the tab's center.

import { chordTurn } from './geometry.js';

const TURN_MARGIN = 0.5;   // mm either side of a tab that must be straight too
const MIN_GAP = 1;         // mm of metal between two neighboring slots
const CORNER_CLEAR = 0.5;  // mm between a tab and a bend notch

export const tabTurnAt = (run, u, s) => chordTurn(run, u, s.tabW + 2 * TURN_MARGIN, 4);

/** Range of tab centers that keep the end margin. */
export function tabRange(run, s) {
  return { lo: s.tabEndMargin + s.tabW / 2, hi: run.L - s.tabEndMargin - s.tabW / 2 };
}

/** Why a tab at u is not acceptable (ignoring other tabs), or null. */
export function tabProblem(run, u, s, corners) {
  const { lo, hi } = tabRange(run, s);
  if (u < lo - 1e-9 || u > hi + 1e-9) return 'end';
  for (const c of corners) if (Math.abs(u - c.u) < s.tabW / 2 + s.notchMm / 2 + CORNER_CLEAR) return 'corner';
  if (tabTurnAt(run, u, s) > s.maxTabTurnDeg) return 'curved';
  return null;
}

const clash = (u, others, s) => others.some((v) => Math.abs(u - v) < s.tabW + MIN_GAP);

/** The automatic layout: tab centers, plus how many targets were skipped. */
export function autoTabs(run, s, corners) {
  const { lo, hi } = tabRange(run, s);
  if (hi < lo) return { us: [], skipped: 0, tooShort: true };
  const fit = Math.floor((hi - lo) / (s.tabW + MIN_GAP)) + 1;
  const n = Math.min(fit, Math.max(s.minTabs, Math.round(run.L / s.tabSpacing) + 1));
  const targets = n === 1 ? [(lo + hi) / 2] : Array.from({ length: n }, (_, k) => lo + ((hi - lo) * k) / (n - 1));
  const radius = n === 1 ? (hi - lo) / 2 : (hi - lo) / (n - 1) / 2;
  const dStep = 0.25;
  const us = [];
  let skipped = 0;
  for (const t of targets) {
    let found = null;
    for (let d = 0; d <= radius + 1e-9 && found === null; d += dStep) {
      for (const u of d === 0 ? [t] : [t - d, t + d]) {
        if (u < lo || u > hi || clash(u, us, s)) continue;
        if (!tabProblem(run, u, s, corners)) { found = u; break; }
      }
    }
    if (found === null) skipped++; else us.push(found);
  }
  // top up to minTabs at the flattest acceptable spots
  if (us.length < s.minTabs) {
    const cand = [];
    for (let u = lo; u <= hi + 1e-9; u += 0.5) {
      if (!tabProblem(run, u, s, corners)) cand.push([tabTurnAt(run, u, s), u]);
    }
    cand.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [, u] of cand) {
      if (us.length >= s.minTabs) break;
      if (!clash(u, us, s)) us.push(u);
    }
  }
  us.sort((a, b) => a - b);
  return { us, skipped, tooShort: false };
}

/**
 * The tabs for one strip, auto or from the user's edits, each validated.
 * @returns {{tabs:Array<{u, manual, ok, reason}>, warnings:string[], editDropped:boolean}}
 */
export function placeTabs(run, s, corners) {
  const warnings = [];
  const edit = s.tabEdits && s.tabEdits[run.id];
  let us, manual = false, editDropped = false;
  const { lo, hi } = tabRange(run, s);
  const fit = hi < lo ? 0 : Math.floor((hi - lo) / (s.tabW + MIN_GAP)) + 1;
  if (edit && Array.isArray(edit.s) && Math.abs(edit.L - run.L) <= Math.max(1, 0.05 * run.L)) {
    // kept whole on the strip, so the cut tab and its ground slot agree
    const lo0 = Math.min(s.tabW / 2, run.L / 2), hi0 = Math.max(run.L - s.tabW / 2, run.L / 2);
    us = edit.s.map((u) => Math.min(hi0, Math.max(lo0, u))).sort((a, b) => a - b);
    manual = true;
  } else {
    if (edit) editDropped = true;
    const a = autoTabs(run, s, corners);
    us = a.us;
    if (a.tooShort) warnings.push(`strip ${run.id} is too short for a tab`);
    if (a.skipped) warnings.push(`strip ${run.id}: ${a.skipped} tab${a.skipped > 1 ? 's' : ''} skipped (too curved)`);
    if (!us.length && !a.tooShort) {
      // nowhere is flat enough: the flattest spot, flagged
      let best = (lo + hi) / 2, bt = Infinity;
      for (let u = lo; u <= hi + 1e-9; u += 0.5) {
        const t = tabTurnAt(run, u, s);
        if (t < bt) { bt = t; best = u; }
      }
      us = [best];
      warnings.push(`strip ${run.id}: no straight enough spot for a tab; one placed anyway`);
    }
  }
  const tabs = us.map((u, i) => {
    let reason = tabProblem(run, u, s, corners);
    if (!reason && clash(u, us.filter((_, j) => j !== i), s)) reason = 'overlap';
    return { u, manual, ok: !reason, reason };
  });
  const bad = tabs.filter((t) => !t.ok).length;
  if (bad && manual) warnings.push(`strip ${run.id}: ${bad} edited tab${bad > 1 ? 's are' : ' is'} on a bad spot`);
  // (only when more would fit: a short strip with one tab is no news)
  if (tabs.length < Math.min(s.minTabs, fit) && tabs.length) warnings.push(`strip ${run.id} has only ${tabs.length} tab${tabs.length > 1 ? 's' : ''}`);
  return { tabs, warnings, editDropped };
}
