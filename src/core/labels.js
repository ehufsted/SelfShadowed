// Single-stroke text and arrows for the engrave layer. A laser engraves a
// stroke as one pass, so text is centerlines, not outlined glyphs.
//
// Glyphs sit on a 4 x 6 grid, y DOWN (row 0 is the top of a capital), advance 5.
// Output: open polylines {xs, ys} in mm.

const G = {
  0: [[[1, 0], [3, 0], [4, 1], [4, 5], [3, 6], [1, 6], [0, 5], [0, 1], [1, 0]]],
  1: [[[1, 1], [2, 0], [2, 6]], [[1, 6], [3, 6]]],
  2: [[[0, 1], [1, 0], [3, 0], [4, 1], [4, 2], [0, 6], [4, 6]]],
  3: [[[0, 0], [4, 0], [2, 2.5], [3, 2.5], [4, 3.5], [4, 5], [3, 6], [1, 6], [0, 5]]],
  4: [[[3, 6], [3, 0], [0, 4], [4, 4]]],
  5: [[[4, 0], [0, 0], [0, 2.5], [3, 2.5], [4, 3.5], [4, 5], [3, 6], [0, 6]]],
  6: [[[3, 0], [1, 0], [0, 1], [0, 5], [1, 6], [3, 6], [4, 5], [4, 3.5], [3, 2.5], [0, 2.5]]],
  7: [[[0, 0], [4, 0], [1.5, 6]]],
  8: [[[1, 3], [0, 2], [0, 1], [1, 0], [3, 0], [4, 1], [4, 2], [3, 3], [1, 3], [0, 4], [0, 5], [1, 6], [3, 6], [4, 5], [4, 4], [3, 3]]],
  9: [[[4, 3.5], [1, 3.5], [0, 2.5], [0, 1], [1, 0], [3, 0], [4, 1], [4, 5], [3, 6], [1, 6]]],
  J: [[[1, 0], [4, 0]], [[3, 0], [3, 5], [2, 6], [1, 6], [0, 5]]],
  '-': [[[0.5, 3], [3.5, 3]]],
  ' ': [],
};

export const ADVANCE = 5, CAP = 6;

/** Width of a string at cap height `size` mm. */
export const textWidth = (str, size) => (Math.max(0, String(str).length * ADVANCE - 1) * size) / CAP;

/**
 * Strokes for `str` with its top-left at (x, y), cap height `size`, running
 * along unit vector (ax, ay); glyph "down" is (-ay, ax), a quarter turn
 * clockwise on a y-down page, so the text is never mirrored.
 */
export function textStrokes(str, x, y, size, ax = 1, ay = 0) {
  const k = size / CAP, dx = -ay, dy = ax;
  const out = [];
  let pen = 0;
  for (const ch of String(str)) {
    const g = G[ch] || G['-'];
    for (const stroke of g) {
      out.push({
        xs: stroke.map(([gx, gy]) => x + ((pen + gx) * ax + gy * dx) * k),
        ys: stroke.map(([gx, gy]) => y + ((pen + gx) * ay + gy * dy) * k),
      });
    }
    pen += ADVANCE;
  }
  return out;
}

/** An arrow `len` long pointing along (ax, ay), its shaft centered `size/2` below (x, y). */
export function arrowStrokes(x, y, len, size, ax = 1, ay = 0) {
  const dx = -ay, dy = ax, m = size / 2, head = Math.min(len / 2, size / 2);
  const P = (u, v) => [x + u * ax + v * dx, y + u * ay + v * dy];
  const pts = (arr) => ({ xs: arr.map((p) => p[0]), ys: arr.map((p) => p[1]) });
  return [
    pts([P(0, m), P(len, m)]),
    pts([P(len - head, m - head * 0.7), P(len, m), P(len - head, m + head * 0.7)]),
  ];
}
