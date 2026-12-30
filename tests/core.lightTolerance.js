// core/lightTolerance.js: the walls are a fixed cut shape once built; in
// reality the light that lands on them is only ever close to, not exactly at,
// the one they were designed for. This checks how much that costs.

import { check, section, num, maskOf, plain } from './runner.js';
import { computeGeometry, geometryFromMask, buildKit } from '../src/pipeline.js';
import { generateSample } from '../src/app/samples.js';
import { lightSensitivity, fringeFraction } from '../src/core/lightTolerance.js';

const kit = (M, s) => buildKit(geometryFromMask(M, s), s);
/** The grid+target shape lightSensitivity wants, from a built kit's result. */
const gridOf = (res) => ({ ...res.plan, dark: res.dark });

export function run() {
  runLights();
  runScreen();
}

function runLights() {
  section('core.lightTolerance', "The walls are cut to a fixed shape; only the real light's position or " +
    'aim can be off from the design. A sweep of nearby lights over the finished walls shows how much ' +
    'that costs, pixel by pixel (the average shaded fraction) and worst-case (the lowest IoU in the sweep).');

  // a band lit at a shallow angle from a point light well off to the side: the
  // kind of placement a point light sits in on a tabletop piece
  const band = maskOf(120, 60, 1, (x, y) => x >= 20 && x < 100 && y >= 15 && y < 45);
  const ps = { ...plain, lightX: -80, lightY: -60, lightZ: 90, maxH: 40, minH: 1 };
  const pr = kit(band, ps);
  check('the nominal point light shades the band well', pr.score.iou > 0.97, `IoU ${num(pr.score.iou)}`);

  // a tabletop placement by eye, with a ruler for height: +-5 mm in x and y,
  // +-3 mm in z (easier to get right, set against the ground sheet)
  const tightTol = { dx: 5, dy: 5, dz: 3 };
  const tight = lightSensitivity(gridOf(pr), pr.runs, ps, tightTol, 3);
  check('within a realistic placement tolerance (+-5 mm xy, +-3 mm z), the worst case in the sweep still shades well',
    tight.worst.iou > 0.85,
    `worst IoU ${num(tight.worst.iou)} at (${num(tight.worst.settings.lightX, 0)}, ${num(tight.worst.settings.lightY, 0)}, ${num(tight.worst.settings.lightZ, 0)}), nominal ${num(tight.nominal.iou)}`);
  check('...and the average-shading image stays a fraction in [0, 1] everywhere',
    tight.avg.every((v) => v >= 0 && v <= 1));

  // the same sweep 4x wider: not a realistic placement error, but it must cost
  // visibly more, or the sweep is not actually sensitive to anything
  const looseTol = { dx: 20, dy: 20, dz: 12 };
  const loose = lightSensitivity(gridOf(pr), pr.runs, ps, looseTol, 3);
  check('a much larger (unrealistic) tolerance costs visibly more: lower worst-case IoU, more fringe',
    loose.worst.iou < tight.worst.iou && fringeFraction(loose.avg, pr.dark) > fringeFraction(tight.avg, pr.dark),
    `worst IoU ${num(tight.worst.iou)} -> ${num(loose.worst.iou)}, fringe ${num(100 * fringeFraction(tight.avg, pr.dark), 1)}% -> ${num(100 * fringeFraction(loose.avg, pr.dark), 1)}%`);

  // a finer grid (5 per axis instead of 3) should not find a materially worse
  // case than the corners + nominal already did: the corners are where a
  // roughly monotonic shadow length is worst
  const fine = lightSensitivity(gridOf(pr), pr.runs, ps, tightTol, 5);
  check('a finer sweep (5 per axis) does not find a materially worse case than the coarse one (3)',
    fine.worst.iou > tight.worst.iou - 0.02,
    `3-per-axis worst ${num(tight.worst.iou)}, 5-per-axis worst ${num(fine.worst.iou)}`);

  // a directional light: no position, only aim. A hand-set azimuth/elevation,
  // read off a protractor or inclinometer, within a degree or two
  const ds = { widthMm: 200, maxDim: 200, lightType: 'dir', lightAz: 45, lightElev: 35, maxH: 30, minH: 1, maxStripMm: 5000 };
  const dgeo = computeGeometry(generateSample('star'), ds);
  const dr = buildKit(dgeo, ds);
  check('the nominal directional light shades the star well', dr.score.iou > 0.9, `IoU ${num(dr.score.iou)}`);

  const dTight = lightSensitivity(gridOf(dr), dr.runs, ds, { az: 2, elev: 2 }, 3);
  check('within +-2 degrees of aim, the worst case still shades well',
    dTight.worst.iou > 0.85,
    `worst IoU ${num(dTight.worst.iou)} at az ${num(dTight.worst.settings.lightAz, 1)}, elev ${num(dTight.worst.settings.lightElev, 1)}, nominal ${num(dr.score.iou)}`);

  const dLoose = lightSensitivity(gridOf(dr), dr.runs, ds, { az: 10, elev: 10 }, 3);
  check('...and, as with the point light, a much larger aim error costs visibly more',
    dLoose.worst.iou < dTight.worst.iou,
    `worst IoU ${num(dTight.worst.iou)} (+-2 deg) -> ${num(dLoose.worst.iou)} (+-10 deg)`);

  // elevation is the more sensitive of the two near a shallow light (h = t tan e
  // grows fast there): the same +-2 degrees costs more at a shallow elevation
  const shallowDs = { ...ds, lightElev: 15 };
  const shallowGeo = computeGeometry(generateSample('star'), shallowDs);
  const shallowRes = buildKit(shallowGeo, shallowDs);
  const shallow = lightSensitivity(gridOf(shallowRes), shallowRes.runs, shallowDs, { az: 2, elev: 2 }, 3);
  check('a shallow light (15 deg) is more sensitive to the same +-2 degree aim error than a steeper one (35 deg)',
    shallowRes.score.iou - shallow.worst.iou > dr.score.iou - dTight.worst.iou,
    `IoU drop at 35 deg: ${num(dr.score.iou - dTight.worst.iou)}; at 15 deg: ${num(shallowRes.score.iou - shallow.worst.iou)}`);
}

/** A line screen has no black to match: its sweep is judged by tone. */
function runScreen() {
  const s = { widthMm: 120, maxDim: 120, lightType: 'dir', lightAz: 270, lightElev: 40, toneMode: 'lines', screenMm: 6, maxH: 30 };
  const gray = maskOf(120, 60, 1, (x) => x > 30 && x < 90, 4);   // a soft dark band
  const geo = geometryFromMask(gray, s);
  const res = buildKit(geo, s);
  const sw = lightSensitivity(geo.M, res.runs, s, { az: 3, elev: 3 }, 3);
  check('a line screen\'s sweep is scored by tone error, not IoU: the worst is no better than nominal',
    isNaN(sw.worst.iou) && sw.worst.toneErr >= sw.nominal.toneErr && Math.abs(sw.nominal.toneErr - res.score.toneErr) < 1e-9,
    `tone error ${num(sw.nominal.toneErr)} nominal, ${num(sw.worst.toneErr)} worst`);
  const f = fringeFraction(sw.avg, null);
  check('...and its fringe is measured over what the sweep shades, not over a black it does not have',
    f > 0 && f < 1, `${num(100 * f, 1)}% of the shaded area changes across the sweep`);
}
