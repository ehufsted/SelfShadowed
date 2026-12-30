// core/penumbra.js: the shadow from a light of real size. A soft shadow is the
// mean of point-light shadows over the emitter; its blur must start at zero
// at a wall's base and match, at the tip, the width the geometry predicts.

import { check, section, num, maskOf, plain } from './runner.js';
import { geometryFromMask, buildKit } from '../src/pipeline.js';
import { renderShadow } from '../src/core/shadowRender.js';
import { makeLight } from '../src/core/shadowHeight.js';
import { withDefaults } from '../src/core/units.js';
import { diskSamples, emitterLights, tipBlur, softShadow } from '../src/core/penumbra.js';

const kit = (M, s) => { const g = geometryFromMask(M, s); return { g, res: buildKit(g, s) }; };

/** Penumbra pixels (neither lit nor umbra) along row j, from column i0 on. */
function penumbraRun(soft, w, j, i0, i1) {
  let n = 0;
  for (let i = i0; i < i1; i++) { const v = soft[j * w + i]; if (v > 0.02 && v < 0.98) n++; }
  return n;
}

export function run() {
  section('core.penumbra', 'A real light has a size, so shadow edges blur. The soft shadow averages ' +
    'point-light shadows over the emitter; tipBlur predicts the widest blur from geometry.');

  const pts = diskSamples(16);
  const inside = pts.every(([a, b]) => Math.hypot(a, b) <= 1);
  const mean = pts.reduce((m, [a, b]) => [m[0] + a / 16, m[1] + b / 16], [0, 0]);
  check('the emitter samples lie in the unit disk, centered', inside && Math.hypot(...mean) < 0.1,
    `centroid (${num(mean[0])}, ${num(mean[1])})`);

  // a lamp's disk is its diameter across, and faces the plan
  const ps = withDefaults({ ...plain, lightX: -40, lightY: 30, lightZ: 80 });
  const lights = emitterLights(ps, 10, { W: 100, H: 60 }, 16);
  const off = lights.map((l) => Math.hypot(l.lightX - ps.lightX, l.lightY - ps.lightY, l.lightZ - ps.lightZ));
  const vx = ps.lightX - 50, vy = ps.lightY - 30, vz = ps.lightZ, vl = Math.hypot(vx, vy, vz);
  const facing = lights.every((l) => Math.abs(((l.lightX - ps.lightX) * vx + (l.lightY - ps.lightY) * vy + (l.lightZ - ps.lightZ) * vz) / vl) < 1e-9);
  check("a lamp's samples lie on a disk of its diameter, square to the line to the plan's center",
    Math.max(...off) <= 5 + 1e-9 && facing, `widest offset ${num(Math.max(...off))} mm`);

  // a black band lit from the left by the sun at 45 degrees: the left edge
  // gets a wall 20 mm tall whose shadow ends exactly on the right edge
  const band = maskOf(400, 160, 0.25, (x, y) => x >= 20 && x < 40 && y >= 5 && y < 35);
  const ds = { ...plain, widthMm: 100, maxDim: 400, lightType: 'dir', lightAz: 270, lightElev: 45, maxH: 100 };
  const { g, res } = kit(band, ds);
  check('the band casts a sharp shadow from a sun of no size', res.score.iou > 0.97, `IoU ${num(res.score.iou)}`);

  const none = softShadow(g.M, res.runs, ds, 0);
  const hard = renderShadow(res.runs, makeLight(withDefaults(ds)), g.M);
  check('an emitter of size 0 casts exactly the sharp shadow', none.n === 1 && none.soft.every((v, i) => v === hard[i]));

  const theta = 4, soft = softShadow(g.M, res.runs, ds, theta, 32);
  const want = tipBlur(res.runs, ds, theta).width;
  const exact = ((theta * Math.PI) / 180) * 20 / 0.5;   // theta h / sin^2 e
  check("tipBlur gives theta h / sin^2(e) for the sun", Math.abs(want - exact) < 0.05 * exact,
    `${num(want, 2)} mm, formula ${num(exact, 2)} mm`);

  // along the band's middle row: no blur at the wall's base, blur at the tip
  const j = 80, w = g.M.w;   // y = 20 mm
  const base = penumbraRun(soft.soft, w, j, 76, 84);     // x 19..21 mm
  const tip = penumbraRun(soft.soft, w, j, 120, 200) * g.M.dpx;   // x 30..50 mm
  check("the wall's base is sharp, and the tip's blur matches tipBlur",
    base <= 1 && Math.abs(tip - want) < 0.25 * want + 2 * g.M.dpx,
    `${base} px of blur at the base; ${num(tip, 2)} mm at the tip, predicted ${num(want, 2)} mm`);

  const big = softShadow(g.M, res.runs, ds, 12, 32);
  check('a bigger emitter costs more: lower IoU at half shade, more of the black lost',
    big.half.iou < soft.half.iou && big.lost >= soft.lost,
    `IoU ${num(soft.half.iou)} -> ${num(big.half.iou)}, lost ${num(100 * soft.lost, 1)}% -> ${num(100 * big.lost, 1)}%`);
  check('...and the soft shadow stays a fraction in [0, 1]', big.soft.every((v) => v >= 0 && v <= 1 + 1e-6));

  // a lamp: the tip blur is size * d / (Lz - h), d from the wall's top to its shadow's tip
  const lamp = { ...plain, widthMm: 100, maxDim: 400, lightX: -60, lightY: 20, lightZ: 60, maxH: 100 };
  const L = kit(band, lamp);
  const lb = tipBlur(L.res.runs, lamp, 8);
  const ls = softShadow(L.g.M, L.res.runs, lamp, 8, 32);
  const ltip = penumbraRun(ls.soft, w, j, 120, 260) * L.g.M.dpx;
  check("a lamp's tip blur matches tipBlur too", lb.width > 0 && Math.abs(ltip - lb.width) < 0.3 * lb.width + 2 * L.g.M.dpx,
    `${num(ltip, 2)} mm on the plan, predicted up to ${num(lb.width, 2)} mm (strip ${lb.strip})`);
}
