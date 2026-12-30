// The footer's numbers, the Warnings list and the Shadow misses panel, from
// the current result.

import { KINDS, describeGroup } from '../core/diagnose.js';
import { state, $, saveSettings, enableExport } from './state.js';
import { scheduleRun } from './compute.js';
import { paint, MISS_COLORS, rgb } from './paint.js';
import { writeControls } from './controls.js';

export function updateStats() {
  const res = state.result, st = res.stats, sc = res.score;
  const pct = (v) => `${(100 * v).toFixed(1)}%`;
  const screen = res.toneMode === 'lines';
  // a screen is scored by tone (averaged at its own scale), not black-for-black
  $('sScoreLabel').textContent = screen ? 'tone error' : 'IoU';
  $('sMissedLabel').textContent = screen ? 'tone bias' : 'missed';
  $('sExtraBox').hidden = screen;
  if (screen) {
    $('sIoU').textContent = sc.toneErr.toFixed(3);
    $('sIoU').className = sc.toneErr > 0.1 ? 'warn' : '';
    $('sMissed').textContent = `${sc.toneBias >= 0 ? '+' : ''}${(100 * sc.toneBias).toFixed(1)}%`;
  } else {
    $('sIoU').textContent = sc.iou.toFixed(3);
    $('sIoU').className = sc.iou < 0.85 ? 'warn' : '';
    $('sMissed').textContent = pct(sc.missed);
    $('sExtra').textContent = pct(sc.extra);
  }
  $('sStrips').textContent = String(st.strips);
  $('sLength').textContent = `${(st.lengthMm / 1000).toFixed(2)} m`;
  $('sMaxH').textContent = `${st.maxWallMm.toFixed(1)} mm`;
  $('sTabs').textContent = st.badTabs ? `${st.tabs} (${st.badTabs} flagged)` : String(st.tabs);
  $('sTabs').className = st.badTabs ? 'warn' : '';
  $('sSheets').textContent = String(st.sheets);
  $('warnings').innerHTML = res.warnings.map((w) => `<li>${w.replace(/</g, '&lt;')}</li>`).join('');
  buildMissList();
  enableExport(res.runs.length > 0);
}

$('frameOn').addEventListener('click', () => {
  state.settings.frameWalls = true;
  writeControls(); saveSettings(); scheduleRun(0);
});

function buildMissList() {
  const d = state.result.diag;
  const parts = Object.entries(d.counts).filter(([, n]) => n).map(([k, n]) => `${n} ${KINDS[k].label}`);
  $('missCounts').textContent = parts.length ? `Missed px: ${parts.join(', ')}.` : 'Every black pixel is shaded.';
  // black at the image edge is the commonest big miss, and frame walls are one click away
  const real = Object.entries(d.counts).reduce((a, [k, n]) => a + (k === 'sliver' ? 0 : n), 0);
  $('frameHint').hidden = state.settings.frameWalls || !(d.counts.edge > 0.3 * real && d.counts.edge > 20);
  const ul = $('misses');
  ul.innerHTML = d.groups.slice(0, 20).map((g, i) =>
    `<li data-i="${i}"${i === state.missSel ? ' class="on"' : ''}><span class="sw" style="background:${rgb(MISS_COLORS[g.kind])}"></span><span>${describeGroup(g, state.settings).replace(/</g, '&lt;')}</span></li>`).join('');
}
$('misses').addEventListener('click', (e) => {
  const li = e.target.closest('li[data-i]');
  if (!li) return;
  const i = parseInt(li.dataset.i, 10);
  state.missSel = state.missSel === i ? null : i;
  const g = state.result.diag.groups[i];
  if (g && g.strip != null) { state.selStrip = g.strip; $('resetStripTabs').disabled = false; }
  if (state.view !== 'shadow') document.querySelector('[data-view=shadow]').click();
  buildMissList();
  paint();
});

