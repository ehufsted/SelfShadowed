// core/diagnose.js: every missed pixel is traced back to the wall that should
// have shaded it, and the cause is named. Fixtures where the cause is known.

import { check, section, num, maskOf, plain } from './runner.js';
import { geometryFromMask, buildKit } from '../src/pipeline.js';

const kit = (M, s) => buildKit(geometryFromMask(M, s), s);
const main = (k) => Object.entries(k.diag.counts).filter(([kk]) => kk !== 'sliver').sort((a, b) => b[1] - a[1])[0];

export function run() {
  section('core.diagnose', 'Shadow misses, explained: each missed pixel is traced back toward the light to where a wall should stand, and why it does not shade there is named.');

  // a black rectangle lit from the left, everything shaded
  const band = maskOf(100, 40, 1, (x, y) => x >= 30 && x < 60 && y >= 5 && y < 35);
  const base = { ...plain, lightType: 'dir', lightAz: 270, lightElev: 35 };
  const ok = kit(band, base);
  const nonSliver = Object.entries(ok.diag.counts).reduce((a, [k, n]) => a + (k === 'sliver' ? 0 : n), 0);
  check('a fully shaded rectangle has no misses to explain (slivers aside)', nonSliver === 0, JSON.stringify(ok.diag.counts));

  // min height too high: the wall is left out, the misses say why
  const tall = kit(band, { ...base, minH: 30 });
  check('min height above the wall needed: the misses are "below min height"', main(tall)[0] === 'low' && tall.diag.groups[0].kind === 'low',
    `${JSON.stringify(tall.diag.counts)}; top: needs ${num(tall.diag.groups[0] && tall.diag.groups[0].need, 1)} mm`);
  const want = 30 * Math.tan((35 * Math.PI) / 180);
  check('...and the group reports the height that is needed', Math.abs(tall.diag.groups[0].need - want) < 1, `${num(tall.diag.groups[0].need, 2)} vs ${num(want, 2)}`);

  // max height too low: capped
  const capped = kit(band, { ...base, maxH: 10, innerWalls: false });
  check('max height below the wall needed: the misses are "capped", naming the strip', main(capped)[0] === 'capped' && capped.diag.groups[0].strip === capped.runs[0].id,
    JSON.stringify(capped.diag.counts));

  // black against the image's left edge, light from the left, frame walls off
  const edge = maskOf(100, 60, 1, (x, y) => x < 25 && y > 10 && y < 50);
  const ek = kit(edge, { ...base, lightElev: 40, frameWalls: false });
  check('black at the image edge with frame walls off: "black at the image edge"', main(ek)[0] === 'edge', JSON.stringify(ek.diag.counts));

  // a wall too short for minRunMm
  const dot = maskOf(100, 40, 1, (x, y) => Math.hypot(x - 50, y - 20) < 2.5);
  const dk = kit(dot, { ...base, minRunMm: 20 });
  check('a wall shorter than the min strip length: "wall left out"', main(dk)[0] === 'dropped', JSON.stringify(dk.diag.counts));

  check('every missed pixel gets exactly one cause', [ok, tall, capped, ek, dk].every((k) => {
    let missed = 0;
    for (let i = 0; i < k.dark.length; i++) if (k.dark[i] && !k.shadow[i]) missed++;
    return missed === Object.values(k.diag.counts).reduce((a, b) => a + b, 0);
  }));
}
