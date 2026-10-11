// The printable assembly guide: a self-contained HTML page (the app opens it in
// a new tab; print it or save it as PDF). DOM-free: it is a string.

import { pointAt } from './geometry.js';
import { pathData, fmt } from './svg.js';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The plan with every strip's number and direction, and the slots. */
function planSVG(res, s) {
  const { W, H } = res.plan, m = s.groundMargin;
  const g = res.sheets[0], o = g.offset;
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${fmt(-m)} ${fmt(-m)} ${fmt(W + 2 * m)} ${fmt(H + 2 * m)}" style="width:100%;max-height:70vh;background:#fff">`];
  out.push(`<rect x="${fmt(-m)}" y="${fmt(-m)}" width="${fmt(W + 2 * m)}" height="${fmt(H + 2 * m)}" fill="none" stroke="#999" stroke-width="0.4"/>`);
  // the black, faint
  const { w, h, dpx } = res.plan;
  let d = '';
  for (let j = 0; j < h; j++) {
    let i = 0;
    while (i < w) {
      if (!res.dark[j * w + i]) { i++; continue; }
      const i0 = i;
      while (i < w && res.dark[j * w + i]) i++;
      d += `M${fmt(i0 * dpx)} ${fmt(j * dpx)}h${fmt((i - i0) * dpx)}v${fmt(dpx)}h${fmt(-(i - i0) * dpx)}z`;
    }
  }
  out.push(`<path d="${d}" fill="#ddd"/>`);
  for (const sl of g.slots) {
    out.push(`<path d="${pathData({ xs: sl.nominal.xs.map((x) => x - o), ys: sl.nominal.ys.map((y) => y - o) })}" fill="#36c"/>`);
  }
  const size = Math.max(3, Math.hypot(W, H) / 60);
  for (const r of res.runs) {
    out.push(`<path d="${pathData(r, false)}" fill="none" stroke="#c33" stroke-width="${fmt(size / 8)}"/>`);
    const [x0, y0] = pointAt(r, 0), [x1, y1] = pointAt(r, Math.min(r.L, size * 1.5));
    const a = Math.atan2(y1 - y0, x1 - x0) * 180 / Math.PI;
    out.push(`<circle cx="${fmt(x0)}" cy="${fmt(y0)}" r="${fmt(size * 0.25)}" fill="#c33"/>`);
    out.push(`<g transform="translate(${fmt(x1)} ${fmt(y1)}) rotate(${fmt(a)})"><path d="M${fmt(-size * 0.5)} ${fmt(-size * 0.35)}L0 0L${fmt(-size * 0.5)} ${fmt(size * 0.35)}" fill="none" stroke="#c33" stroke-width="${fmt(size / 8)}"/></g>`);
    out.push(`<text x="${fmt(x0)}" y="${fmt(y0 - size * 0.4)}" font-size="${fmt(size)}" font-family="sans-serif" font-weight="bold" fill="#000" stroke="#fff" stroke-width="${fmt(size / 6)}" paint-order="stroke">${r.id}</text>`);
  }
  if (res.light.type === 'point') {
    const { x, y } = res.light;
    if (x >= -m && x <= W + m && y >= -m && y <= H + m) out.push(`<circle cx="${fmt(x)}" cy="${fmt(y)}" r="${fmt(size * 0.6)}" fill="#e39820"/>`);
  }
  out.push('</svg>');
  return out.join('\n');
}

export function guideHTML(res, s, name) {
  const L = res.light;
  const lightText = L.type === 'point'
    ? `a small, bright point light (a bare LED is best) <b>${fmt(L.z, 1)} mm above the ground sheet's top face</b>, over the point ` +
      `<b>${fmt(Math.abs(L.x), 1)} mm ${L.x < 0 ? 'left of' : 'right of'}</b> and <b>${fmt(Math.abs(L.y), 1)} mm ${L.y < 0 ? 'above' : 'below'}</b> ` +
      `the image's top-left corner (the plan's corner, inside the ${fmt(s.groundMargin, 1)} mm margin)` +
      `${L.x < -s.groundMargin || L.y < -s.groundMargin || L.x > res.plan.W + s.groundMargin || L.y > res.plan.H + s.groundMargin ? ' — off the sheet itself' : ''}`
    : `parallel light (sunlight, or a lamp far away) from bearing <b>${fmt(L.az, 1)}°</b> on the plan (0° = toward the top of the image, 90° = toward the right), <b>${fmt(L.elev, 1)}°</b> above the horizon`;
  const rows = res.runs.map((r) => {
    const tall = Math.max(...r.h);
    const joins = [r.joinStart && `start J${r.joinStart}`, r.joinEnd && `end J${r.joinEnd}`].filter(Boolean).join(', ') || '—';
    return `<tr><td>${r.id}${r.inner ? '<br><small>inner</small>' : ''}</td><td>${fmt(r.L, 1)}</td><td>${fmt(tall, 1)}</td><td>${r.tabs.length}${r.tabs.some((t) => !t.ok) ? ' ⚠' : ''}</td><td>${r.corners.length}</td><td>${joins}</td><td>${r.sheet ?? '—'}</td></tr>`;
  }).join('\n');
  const sc = res.score;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(name)} — assembly</title>
<style>
  body { font: 14px/1.5 system-ui, sans-serif; margin: 24px auto; max-width: 900px; color: #222; padding: 0 16px; }
  h1 { font-size: 22px; } h2 { font-size: 17px; margin-top: 28px; }
  table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
  td, th { border: 1px solid #ccc; padding: 3px 8px; text-align: right; } th { background: #f3f3f3; }
  td:first-child, th:first-child { text-align: center; font-weight: bold; }
  .note { color: #666; } li { margin: 4px 0; }
  @media print { h2 { break-after: avoid; } svg { break-inside: avoid; } }
</style></head><body>
<h1>${esc(name)} — assembly</h1>
<p class="note">${res.runs.length} wall strips, ${res.stats.tabs} tabs, ${res.sheets.length} sheets to cut (the ground sheet and ${res.sheets.length - 1} of strips).
Shadow check: the walls shade ${fmt(100 * (1 - sc.missed), 1)}% of the image's black (IoU ${fmt(sc.iou, 3)}).</p>

<h2>Materials</h2>
<ul>
  <li>Ground sheet: ${fmt(res.sheets[0].W, 1)} × ${fmt(res.sheets[0].H, 1)} mm, ${fmt(s.groundT, 2)} mm thick, light colored (it is the screen the shadows fall on).</li>
  <li>Wall strips: thin sheet metal, ${fmt(s.wallT, 2)} mm, on ${res.sheets.length - 1} stock sheet${res.sheets.length > 2 ? 's' : ''} of ${fmt(s.sheetW, 0)} × ${fmt(s.sheetH, 0)} mm.</li>
</ul>

<h2>Steps</h2>
<ol>
  <li><b>Cut</b> each sheet in layer order: green (engrave) first, then blue (the ground's slots), then red (outlines). The paths are already offset for a ${fmt(s.kerf, 2)} mm kerf, so turn kerf compensation off.</li>
  <li><b>Bend</b> each strip to follow its wall on the plan below: fold sharply at each pair of V notches, and curve it by hand elsewhere. Keep the strip straight across each tab.</li>
  <li><b>Place</b> each strip by its number: its tabs go through the slots of the wall with the same number. ${s.arrows ? 'The arrow engraved on the strip points the same way as the arrow on the ground sheet. ' : ''}The strip's engraved face goes toward the shadow (away from the light); the other face is the one the light hits.</li>
  <li><b>Fold the tabs</b> flat under the ground sheet (each has ${fmt(s.foldMm, 1)} mm to fold over).</li>
  ${res.runs.some((r) => r.joinStart || r.joinEnd) ? '<li><b>Joins:</b> strip ends marked with the same J number meet end to end; butt them together (or glue a small backing piece behind the joint).</li>' : ''}
  <li><b>Light it</b> with ${lightText}. Darken the room; the walls' shadows draw the image on the ground sheet.</li>
</ol>

<h2>Plan</h2>
<p class="note">Each wall in red, numbered at its start, the arrow showing which way it runs; slots in blue; the image's black in gray${L.type === 'point' ? '; the light, when it is over the sheet, in orange' : ''}.</p>
${planSVG(res, s)}

<h2>Strips</h2>
<table><tr><th>Strip</th><th>Length mm</th><th>Tallest mm</th><th>Tabs</th><th>Bends</th><th>Joins</th><th>Stock sheet</th></tr>
${rows}
</table>
${res.warnings.length ? `<h2>Warnings</h2><ul>${res.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
</body></html>`;
}
