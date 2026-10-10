// Procedural sample images. Pure pixel generation (no DOM), so the harness uses
// the same ones the app offers.

const smooth = (e) => Math.max(0, Math.min(1, 0.5 - e));   // e: signed distance in px

/**
 * @param {'star'|'rings'|'blobs'|'band'} kind
 * @returns {{width, height, data:Uint8ClampedArray}}  black shapes on white
 */
export function generateSample(kind, w = 600, h = 400) {
  const data = new Uint8ClampedArray(w * h * 4);
  const cx = w / 2, cy = h / 2, R = Math.min(w, h);
  const star = [];
  for (let k = 0; k < 10; k++) {
    const a = -Math.PI / 2 + (k * Math.PI) / 5, rr = (k % 2 ? 0.16 : 0.42) * R;
    star.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let ink;   // 1 = black
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
      const r = Math.hypot(dx, dy);
      if (kind === 'rings') {
        ink = Math.max(smooth(Math.abs(r - 0.18 * R) - 0.05 * R), smooth(Math.abs(r - 0.38 * R) - 0.04 * R));
      } else if (kind === 'blobs') {
        const b = (bx, by, br) => smooth(Math.hypot(x - bx * w, y - by * h) - br * R);
        ink = Math.max(b(0.25, 0.35, 0.12), b(0.62, 0.3, 0.09), b(0.5, 0.7, 0.14), b(0.82, 0.68, 0.07));
      } else if (kind === 'band') {
        ink = Math.abs(x - 0.55 * w) < 0.1 * w && Math.abs(y - cy) < 0.3 * h ? 1 : 0;
      } else {
        // a five-pointed star: signed distance to its outline
        const px = x + 0.5, py = y + 0.5;
        let d = Infinity, inside = false;
        for (let i = 0, j = 9; i < 10; j = i++) {
          const [ax, ay] = star[j], [bx, by] = star[i];
          if ((ay > py) !== (by > py) && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) inside = !inside;
          const ex = bx - ax, ey = by - ay;
          const t = Math.max(0, Math.min(1, ((px - ax) * ex + (py - ay) * ey) / (ex * ex + ey * ey)));
          d = Math.min(d, Math.hypot(ax + t * ex - px, ay + t * ey - py));
        }
        ink = smooth(inside ? -d : d);
      }
      const v = Math.round(255 * (1 - ink)), p = 4 * (y * w + x);
      data[p] = data[p + 1] = data[p + 2] = v; data[p + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}
