// Strips onto sheets of stock: next-fit decreasing height (shelves).
//
// Strips are long and fairly level-topped, so sorting by height and filling
// rows left to right wastes little, and it is deterministic: the same strips
// always land in the same places. A strip bigger than a sheet (taller than the
// stock; splitting already keeps them short enough) gets a sheet of its own,
// sized to fit, and is reported.

/**
 * @param {Array<{id, w, h}>} items  bounding boxes, mm
 * @param {{sheetW, sheetH, sheetMargin, partGap}} s
 * @returns {{sheets:Array<{W, H, oversize:boolean, places:Array<{id, x, y}>}>}}
 */
export function packShelves(items, s) {
  const m = s.sheetMargin, gap = s.partGap;
  const uw = s.sheetW - 2 * m, uh = s.sheetH - 2 * m;
  const order = items.slice().sort((a, b) => b.h - a.h || b.w - a.w || a.id - b.id);
  const sheets = [];
  let cur = null, x = 0, shelfY = 0, shelfH = 0;
  const open = () => {
    cur = { W: s.sheetW, H: s.sheetH, oversize: false, places: [] };
    sheets.push(cur);
    x = 0; shelfY = 0; shelfH = 0;
  };
  for (const it of order) {
    if (it.w > uw + 1e-9 || it.h > uh + 1e-9) {
      sheets.push({ W: it.w + 2 * m, H: it.h + 2 * m, oversize: true, places: [{ id: it.id, x: m, y: m }] });
      continue;
    }
    if (!cur) open();
    if (x > 0 && x + it.w > uw + 1e-9) { shelfY += shelfH + gap; x = 0; shelfH = 0; }
    if (shelfY + it.h > uh + 1e-9) open();
    cur.places.push({ id: it.id, x: m + x, y: m + shelfY });
    x += it.w + gap;
    shelfH = Math.max(shelfH, it.h);
  }
  return { sheets };
}
