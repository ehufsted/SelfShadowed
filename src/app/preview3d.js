// The 3D view: walls on the ground sheet, with their floor shadows, on a 2D
// canvas -- a perspective projection and the painter's algorithm, no WebGL.
//
// World space is right-handed with z up: X = plan x, Y = -plan y (so the top
// of the image is north), Z = height. The camera orbits the plan's center.
//
// Painter's order: the floor, then every floor shadow (all on the floor, below
// every wall), then the wall quads far to near. Each wall face is lit by how
// squarely it faces the light; the face toward the camera decides which side
// is drawn, lit (warm) or shadow (dim).

import { topShadow } from '../core/shadowRender.js';

export function defaultCamera() {
  return { yaw: -2.2, pitch: 0.95, dist: 1.5 };
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} res  the pipeline result
 * @param {{yaw, pitch, dist}} cam  dist in plan diagonals
 */
export function draw3D(ctx, res, cam, cw, ch) {
  const { W, H } = res.plan;
  const diag = Math.hypot(W, H);
  const c = [W / 2, -H / 2, 0];
  const r = cam.dist * diag;
  const eye = [
    c[0] + r * Math.cos(cam.pitch) * Math.cos(cam.yaw),
    c[1] + r * Math.cos(cam.pitch) * Math.sin(cam.yaw),
    c[2] + r * Math.sin(cam.pitch),
  ];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const fwd = norm(sub(c, eye));
  const right = norm(cross(fwd, [0, 0, 1]));
  const up = cross(right, fwd);
  const F = 0.9 * Math.min(cw, ch) / (diag / r);
  const P = (x, y, z) => {
    const d = sub([x, -y, z], eye);
    const zc = Math.max(1e-3, dot(d, fwd));
    return [cw / 2 + (F * dot(d, right)) / zc, ch / 2 - (F * dot(d, up)) / zc, zc];
  };

  ctx.fillStyle = '#1d1f26';
  ctx.fillRect(0, 0, cw, ch);
  const poly = (pts, fill) => {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  };

  // floor (the plan; the ground margin is left out)
  poly([P(0, 0, 0), P(W, 0, 0), P(W, H, 0), P(0, H, 0)], '#e9e7e2');

  // floor shadows
  const far = 4 * diag;
  ctx.save();
  ctx.beginPath();
  for (const run of res.runs) {
    let prev = topShadow(res.light, run.xs[0], run.ys[0], run.h[0], far);
    for (let i = 0; i + 1 < run.xs.length; i++) {
      const next = topShadow(res.light, run.xs[i + 1], run.ys[i + 1], run.h[i + 1], far);
      const q = [P(run.xs[i], run.ys[i], 0), P(run.xs[i + 1], run.ys[i + 1], 0), P(next[0], next[1], 0), P(prev[0], prev[1], 0)];
      ctx.moveTo(q[0][0], q[0][1]);
      for (let k = 1; k < 4; k++) ctx.lineTo(q[k][0], q[k][1]);
      ctx.closePath();
      prev = next;
    }
  }
  ctx.fillStyle = '#3b3b40';
  ctx.fill('nonzero');
  ctx.restore();

  // walls, far to near
  const quads = [];
  const L = res.light;
  for (const run of res.runs) {
    for (let i = 0; i + 1 < run.xs.length; i++) {
      const x0 = run.xs[i], y0 = run.ys[i], x1 = run.xs[i + 1], y1 = run.ys[i + 1];
      const a = P(x0, y0, 0), b = P(x1, y1, 0), bt = P(x1, y1, run.h[i + 1]), at = P(x0, y0, run.h[i]);
      // lit-side normal on the plan: left of travel, (ty, -tx); in world y flips
      const tx = x1 - x0, ty = y1 - y0, tl = Math.hypot(tx, ty) || 1;
      const nW = [ty / tl, tx / tl, 0];
      const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
      const toEye = sub(eye, [mx, -my, 0]);
      const litSide = dot(nW, toEye) > 0;
      let lam;
      if (L.type === 'dir') lam = Math.max(0, -(L.dx * nW[0] - L.dy * nW[1]));
      else lam = Math.max(0, dot(nW, norm(sub([L.x, -L.y, L.z], [mx, -my, (run.h[i] + run.h[i + 1]) / 4]))));
      const k = litSide ? 0.45 + 0.55 * lam : 0.3;
      const col = litSide ? [222, 196, 150] : [140, 128, 112];
      quads.push({ z: (a[2] + b[2] + at[2] + bt[2]) / 4, pts: [a, b, bt, at], fill: `rgb(${col.map((v) => Math.round(v * k)).join(',')})` });
    }
  }
  quads.sort((p, q) => q.z - p.z);
  for (const q of quads) {
    poly(q.pts, q.fill);
    ctx.strokeStyle = q.fill;
    ctx.lineWidth = 0.6;
    ctx.stroke();
  }

  // the light
  if (L.type === 'point') {
    const top = P(L.x, L.y, L.z), foot = P(L.x, L.y, 0);
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = '#e39820';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(top[0], top[1]); ctx.lineTo(foot[0], foot[1]); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#ffcc55';
    ctx.beginPath(); ctx.arc(top[0], top[1], 6, 0, 2 * Math.PI); ctx.fill();
  }
}
