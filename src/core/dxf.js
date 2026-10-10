// DXF writer for one sheet: AutoCAD R12 (AC1009), the version laser and CAM
// software imports most reliably. (After HalftoneCuttable's dxf.js.)
//
// The same three layers as svg.js, in the same order: ENGRAVE (color 3,
// green; open polylines), INNER (5, blue; closed), OUTLINE (1, red; closed).
//
// DXF's y axis runs UP and the sheet's runs down, so y becomes H - y; written
// as-is every part would come out mirrored. R12 has no units field; $INSUNITS
// (4 = mm) is written as a hint.

const f = (v) => (isFinite(v) ? (Math.abs(v) < 5e-5 ? 0 : v).toFixed(4) : '0.0000');
const pair = (code, value) => `${code}\n${value}\n`;

export const LAYERS = [['ENGRAVE', 3], ['INNER', 5], ['OUTLINE', 1]];

function polyline(layer, P, H, closed) {
  let s = pair(0, 'POLYLINE') + pair(8, layer) + pair(66, 1) + pair(70, closed ? 1 : 0) +
    pair(10, f(0)) + pair(20, f(0)) + pair(30, f(0));
  for (let i = 0; i < P.xs.length; i++) {
    s += pair(0, 'VERTEX') + pair(8, layer) + pair(10, f(P.xs[i])) + pair(20, f(H - P.ys[i])) + pair(30, f(0));
  }
  return s + pair(0, 'SEQEND') + pair(8, layer);
}

/**
 * @param {{W, H, outlines, inner, engrave}} sheet
 * @param {{engrave?:boolean}} opts
 */
export function sheetDXF(sheet, opts = {}) {
  const { W, H } = sheet;
  let s = '';
  s += pair(0, 'SECTION') + pair(2, 'HEADER');
  s += pair(9, '$ACADVER') + pair(1, 'AC1009');
  s += pair(9, '$INSUNITS') + pair(70, 4);
  s += pair(9, '$MEASUREMENT') + pair(70, 1);
  s += pair(9, '$EXTMIN') + pair(10, f(0)) + pair(20, f(0));
  s += pair(9, '$EXTMAX') + pair(10, f(W)) + pair(20, f(H));
  s += pair(0, 'ENDSEC');
  s += pair(0, 'SECTION') + pair(2, 'TABLES');
  s += pair(0, 'TABLE') + pair(2, 'LTYPE') + pair(70, 1);
  s += pair(0, 'LTYPE') + pair(2, 'CONTINUOUS') + pair(70, 0) + pair(3, 'Solid line') +
    pair(72, 65) + pair(73, 0) + pair(40, f(0));
  s += pair(0, 'ENDTAB');
  s += pair(0, 'TABLE') + pair(2, 'LAYER') + pair(70, LAYERS.length);
  for (const [name, color] of LAYERS) {
    s += pair(0, 'LAYER') + pair(2, name) + pair(70, 0) + pair(62, color) + pair(6, 'CONTINUOUS');
  }
  s += pair(0, 'ENDTAB');
  s += pair(0, 'ENDSEC');
  s += pair(0, 'SECTION') + pair(2, 'ENTITIES');
  if (opts.engrave !== false) for (const P of sheet.engrave) s += polyline('ENGRAVE', P, H, false);
  for (const P of sheet.inner) s += polyline('INNER', P, H, true);
  for (const P of sheet.outlines) s += polyline('OUTLINE', P, H, true);
  s += pair(0, 'ENDSEC') + pair(0, 'EOF');
  return s;
}
