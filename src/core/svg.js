// SVG writer for one sheet, in millimeters with a matching viewBox, so it
// imports at true size in LightBurn, RDWorks, Inkscape and friends.
//
// THREE LAYERS, by stroke color, in the order they should run:
//   engrave  green  part numbers, arrows, bend lines (open strokes)
//   inner    blue   holes in a part: the ground sheet's slots
//   outline  red    each part's outline -- last, or a part drops out of the
//                   sheet and shifts before its holes are cut
// Every cut path is closed and already offset for the kerf.
//
// (After HalftoneCuttable's svg.js; the sheet model here is plain polygons.)

const NS = 'http://www.w3.org/2000/svg';
const INK = 'http://www.inkscape.org/namespaces/inkscape';
export const ENGRAVE_STROKE = '#00e000';
export const INNER_STROKE = '#0000ff';
export const OUTLINE_STROKE = '#ff0000';

export const fmt = (v, dp = 3) => {
  if (!isFinite(v)) return '0';
  const s = v.toFixed(dp);
  const t = s.includes('.') ? s.replace(/\.?0+$/, '') || '0' : s;
  return t === '-0' ? '0' : t;
};

export function pathData(P, closed = true) {
  const n = P.xs.length;
  if (!n) return '';
  let d = `M${fmt(P.xs[0])} ${fmt(P.ys[0])}`;
  for (let i = 1; i < n; i++) d += `L${fmt(P.xs[i])} ${fmt(P.ys[i])}`;
  return closed ? d + 'Z' : d;
}

function escapeXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * @param {{name, W, H, outlines, inner, engrave}} sheet
 * @param {{engrave?:boolean}} opts  false leaves the engrave layer out
 */
export function sheetSVG(sheet, opts = {}) {
  const { W, H } = sheet;
  const layer = (id, color, paths, closed) => [
    `<g inkscape:groupmode="layer" inkscape:label="${id}" id="${id}" stroke="${color}">`,
    ...paths.map((p) => `<path d="${pathData(p, closed)}"/>`),
    '</g>',
  ];
  const parts = [
    `<svg xmlns="${NS}" xmlns:inkscape="${INK}" version="1.1" ` +
    `width="${fmt(W)}mm" height="${fmt(H)}mm" viewBox="0 0 ${fmt(W)} ${fmt(H)}">`,
    `<title>${escapeXml(sheet.name || 'sheet')}</title>`,
    '<g fill="none" stroke-width="0.1" stroke-linecap="round" stroke-linejoin="round">',
  ];
  if (opts.engrave !== false && sheet.engrave.length) parts.push(...layer('engrave', ENGRAVE_STROKE, sheet.engrave, false));
  if (sheet.inner.length) parts.push(...layer('inner', INNER_STROKE, sheet.inner, true));
  parts.push(...layer('outline', OUTLINE_STROKE, sheet.outlines, true));
  parts.push('</g>', '</svg>');
  return parts.join('\n');
}

/** Trigger a download of any text. The only DOM-touching function in core/. */
export function downloadFile(text, filename, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
