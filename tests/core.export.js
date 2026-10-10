// core/svg.js, core/dxf.js, core/labels.js: true millimeters, three layers in
// cut order, closed cut paths, open engrave strokes, DXF y flipped.

import { check, section } from './runner.js';
import { sheetSVG, ENGRAVE_STROKE, INNER_STROKE, OUTLINE_STROKE } from '../src/core/svg.js';
import { sheetDXF } from '../src/core/dxf.js';
import { textStrokes, textWidth, arrowStrokes } from '../src/core/labels.js';

export function run() {
  section('core.export', 'SVG and DXF: mm units, engrave -> inner -> outline, every cut closed, engraving open, DXF\'s y axis flipped.');
  const sheet = {
    name: 'test', W: 120, H: 80,
    outlines: [{ xs: [0, 120, 120, 0], ys: [0, 0, 80, 80] }],
    inner: [{ xs: [10, 20, 20, 10], ys: [10, 10, 11, 11] }],
    engrave: textStrokes('12', 30, 30, 6),
  };
  const svg = sheetSVG(sheet);
  check('SVG is sized in mm with a matching viewBox', svg.includes('width="120mm"') && svg.includes('height="80mm"') && svg.includes('viewBox="0 0 120 80"'));
  const iE = svg.indexOf(ENGRAVE_STROKE), iI = svg.indexOf(INNER_STROKE), iO = svg.indexOf(OUTLINE_STROKE);
  check('layers in cut order: engrave, then inner, then outline', iE > 0 && iE < iI && iI < iO);
  const body = (id) => svg.split(`id="${id}"`)[1].split('</g>')[0];
  const closed = (txt) => (txt.match(/<path d="[^"]*"/g) || []).every((p) => p.endsWith('Z"'));
  check('every inner and outline path is closed', closed(body('inner')) && closed(body('outline')));
  check('engrave strokes are open', (body('engrave').match(/<path d="[^"]*"/g) || []).every((p) => !p.endsWith('Z"')));
  check('the engrave layer can be left out', !sheetSVG(sheet, { engrave: false }).includes(ENGRAVE_STROKE));

  const dxf = sheetDXF(sheet);
  check('DXF is R12 with a millimeter hint', dxf.includes('AC1009') && /\$INSUNITS\n70\n4\n/.test(dxf));
  check('DXF has the three layers', ['ENGRAVE', 'INNER', 'OUTLINE'].every((l) => dxf.includes(`LAYER\n2\n${l}\n`)));
  const iDE = dxf.indexOf('POLYLINE\n8\nENGRAVE'), iDI = dxf.indexOf('POLYLINE\n8\nINNER'), iDO = dxf.indexOf('POLYLINE\n8\nOUTLINE');
  check('DXF entities in cut order', iDE > 0 && iDE < iDI && iDI < iDO);
  check('DXF flips y: the slot at y = 10..11 is written at 70..69', dxf.includes('20\n70.0000\n') && dxf.includes('20\n69.0000\n'));
  check('closed polylines for cuts, open for engraving',
    dxf.includes('POLYLINE\n8\nINNER\n66\n1\n70\n1\n') && dxf.includes('POLYLINE\n8\nENGRAVE\n66\n1\n70\n0\n'));

  check('text width: n glyphs of 5 units less 1, scaled to cap height', Math.abs(textWidth('12', 6) - 9) < 1e-12);
  const st = textStrokes('80', 0, 0, 6);
  const inBox = st.every((p) => p.xs.every((x) => x >= 0 && x <= 9) && p.ys.every((y) => y >= 0 && y <= 6));
  check('glyphs stay inside their text box', inBox);
  const rot = textStrokes('1', 0, 0, 6, 0, 1);
  check('text along (0, 1) is turned a quarter clockwise, not mirrored: "down" is -x', rot.every((p) => p.xs.every((x) => x <= 1e-12)));
  const ar = arrowStrokes(0, 0, 10, 4);
  check('an arrow is a shaft and a head pointing along its direction', ar.length === 2 && Math.max(...ar[1].xs) === 10);
}
