// Anisotropic Kuwahara filter (Kyprianidis, Kang & Döllner, "Image and video
// abstraction by anisotropic Kuwahara filtering", 2009): painterly flattening,
// on one gray channel. (After HalftoneCuttable's kuwahara.js, which does RGB.)
//
// Around each pixel, an ELLIPSE stretched along the image's local direction (the
// structure tensor) is split into 8 soft sectors. Each sector's weighted mean and
// spread are measured, and the output is the sector means blended with weight
// 1 / (1 + spread^q): the sectors lying across an edge have a large spread and
// drop out, the ones on one side of it win. So flat areas smooth into even
// patches while edges stay sharp -- which, before a threshold, means cleaner,
// smoother black/white boundaries with the image's own edges kept in place.
//
//   size        brush diameter, mm on the plan (radius r = size / 2)
//   anisotropy  how far the ellipse stretches where the image has a clear
//               direction: semi-axes r(1 + A) and r / (1 + A), A = anisotropy x
//               the local strength. 0 gives the round (generalized) Kuwahara.
//   sharpness   q: higher keeps edges crisper and patches flatter
//
// SPEED. It runs at the resolution where the brush radius is R_PX pixels and is
// scaled back up: the patches it produces carry no detail finer than the brush.
// Sector weights are max(0, cos(theta - theta_k))^4 times a radial Gaussian.

import { makeImage, resize, blurGaussian } from '../shim/image.js';

const SECTORS = 8;
const R_PX = 4;
const COS = Array.from({ length: SECTORS }, (_, k) => Math.cos((2 * Math.PI * k) / SECTORS));
const SIN = Array.from({ length: SECTORS }, (_, k) => Math.sin((2 * Math.PI * k) / SECTORS));

/**
 * Which way the image runs at each point, and how sure we are: the structure
 * tensor, with directions handled as DOUBLED angles (a line has no front or
 * back, so averaging raw directions would cancel opposite ones). Strength is
 * coherence, gated on the tensor's energy relative to its 90th percentile so a
 * nearly flat patch with a faint bias does not read as strongly directed.
 * (HalftoneCuttable's steer.js orientationField, 'edges' only.)
 */
export function orientationField(im, sigmaT) {
  const { w, h } = im;
  const sm = blurGaussian(im, 1).data;
  const n = w * h;
  const j11 = makeImage(w, h), j12 = makeImage(w, h), j22 = makeImage(w, h);
  for (let y = 0; y < h; y++) {
    const yu = y > 0 ? y - 1 : 0, yd = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0; x < w; x++) {
      const xl = x > 0 ? x - 1 : 0, xr = x < w - 1 ? x + 1 : w - 1, i = y * w + x;
      const gx = (sm[y * w + xr] - sm[y * w + xl]) / 2, gy = (sm[yd * w + x] - sm[yu * w + x]) / 2;
      j11.data[i] = gx * gx; j12.data[i] = gx * gy; j22.data[i] = gy * gy;
    }
  }
  const a = blurGaussian(j11, sigmaT).data, b = blurGaussian(j12, sigmaT).data, c = blurGaussian(j22, sigmaT).data;
  const energy = new Float32Array(n);
  for (let i = 0; i < n; i++) energy[i] = a[i] + c[i];
  const sorted = Float32Array.from(energy).sort();
  const ref = sorted[Math.floor(0.9 * (n - 1))] || 1e-12;
  const ux = new Float32Array(n), uy = new Float32Array(n), strength = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const dx = a[i] - c[i], dy = 2 * b[i], mag = Math.hypot(dx, dy);
    const th = 0.5 * Math.atan2(dy, dx) + Math.PI / 2;     // along the edge, not across it
    ux[i] = Math.cos(th); uy[i] = Math.sin(th);
    const coherence = energy[i] > 0 ? mag / energy[i] : 0;
    const gate = Math.max(0, Math.min(1, (energy[i] / ref - 0.02) / 0.18));
    strength[i] = coherence * gate;
  }
  return { ux, uy, strength };
}

/**
 * @param {{w, h, data:Float32Array}} gray  0 = black, 1 = white
 * @param {{size, anisotropy, sharpness}} p
 * @param {number} dpx  mm per pixel
 */
export function kuwahara(gray, p, dpx) {
  const W = gray.w, H = gray.h;
  const rSrc = p.size / 2 / dpx;                             // brush radius, pixels
  const scale = Math.min(1, R_PX / Math.max(rSrc, 1e-6));
  const w = Math.max(4, Math.round(W * scale)), h = Math.max(4, Math.round(H * scale));
  const r = Math.max(1, rSrc * (w / W));
  const small = resize(gray, w, h), pl = small.data;
  const field = orientationField(small, r);

  const q = p.sharpness;
  const out = makeImage(w, h);
  const S = new Float64Array(SECTORS), M = new Float64Array(SECTORS), Q = new Float64Array(SECTORS);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const A = p.anisotropy * Math.min(1, field.strength[i]);
      const a = r * (1 + A), b = r / (1 + A);
      const ux = field.ux[i], uy = field.uy[i];
      const ex = Math.ceil(Math.sqrt((a * ux) ** 2 + (b * uy) ** 2));
      const ey = Math.ceil(Math.sqrt((a * uy) ** 2 + (b * ux) ** 2));
      S.fill(0); M.fill(0); Q.fill(0);
      for (let dy = -ey; dy <= ey; dy++) {
        const yy = y + dy < 0 ? 0 : y + dy >= h ? h - 1 : y + dy;
        for (let dx = -ex; dx <= ex; dx++) {
          const u = (dx * ux + dy * uy) / a, v = (-dx * uy + dy * ux) / b;
          const rho2 = u * u + v * v;
          if (rho2 > 1) continue;
          const xx = x + dx < 0 ? 0 : x + dx >= w ? w - 1 : x + dx;
          const c0 = pl[yy * w + xx];
          const g = Math.exp(-2 * rho2), rho = Math.sqrt(rho2);
          for (let k = 0; k < SECTORS; k++) {
            let wk;
            if (rho < 1e-9) wk = g / SECTORS;                // the center belongs to every sector
            else {
              const c = (u * COS[k] + v * SIN[k]) / rho;
              if (c <= 0) continue;
              const c2 = c * c;
              wk = g * c2 * c2;
            }
            S[k] += wk; M[k] += wk * c0; Q[k] += wk * c0 * c0;
          }
        }
      }
      let wsum = 0, o = 0;
      for (let k = 0; k < SECTORS; k++) {
        if (!(S[k] > 0)) continue;
        const m = M[k] / S[k], v = Math.max(0, Q[k] / S[k] - m * m);
        const alpha = 1 / (1 + Math.pow(255 * Math.sqrt(v), q));   // spread in 8-bit steps, as the paper
        wsum += alpha; o += alpha * m;
      }
      out.data[i] = o / wsum;
    }
  }
  return w === W && h === H ? out : resize(out, W, H);
}
