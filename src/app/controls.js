// The sidebar's settings: every input whose id is a setting, and the Filters
// cards. A change saves the settings and schedules a run.

import { filterById } from '../core/filters.js';
import { state, $, saveSettings, NUM_KEYS, BOOL_KEYS, STR_KEYS } from './state.js';
import { scheduleRun } from './compute.js';

export function writeControls() {
  const s = state.settings;
  for (const k of NUM_KEYS) if ($(k)) $(k).value = s[k];
  for (const k of BOOL_KEYS) if ($(k)) $(k).checked = s[k];
  for (const k of STR_KEYS) if ($(k)) $(k).value = s[k];
  showLightRows();
}
function showLightRows() {
  for (const el of document.querySelectorAll('[data-light]')) el.hidden = el.dataset.light !== state.settings.lightType;
  for (const el of document.querySelectorAll('[data-inner]')) el.hidden = !el.dataset.inner.split(' ').includes(state.settings.innerStyle);
  for (const el of document.querySelectorAll('[data-tone]')) el.hidden = el.dataset.tone !== state.settings.toneMode;
}
// ------------------------------------------------------------------ filters
/** The Filters section: one card per filter, in chain order, built from the registry. */
export function buildFilters() {
  const F = state.settings.filters;
  const host = $('filters');
  host.innerHTML = F.order.map((id, i) => {
    const f = filterById(id), on = !!F.on[id], p = F.params[id] || {};
    const rows = f.params.map((q) => `<div class="row"><label for="f-${id}-${q.key}">${q.label}</label>` +
      `<input id="f-${id}-${q.key}" data-f="${id}" data-k="${q.key}" type="number" min="${q.min}" max="${q.max}" step="${q.step}" value="${p[q.key] ?? q.def}">` +
      `<span class="unit">${q.unit}</span></div>`).join('');
    return `<div class="fcard${on ? ' on' : ''}"><div class="fhead">` +
      `<label class="check"><input type="checkbox" data-on="${id}"${on ? ' checked' : ''}> ${f.label}</label>` +
      `<button data-up="${i}"${i === 0 ? ' disabled' : ''} title="earlier">↑</button>` +
      `<button data-down="${i}"${i === F.order.length - 1 ? ' disabled' : ''} title="later">↓</button></div>` +
      `<div class="fbody"${on ? '' : ' hidden'}><p class="fblurb">${f.blurb}</p>${rows}</div></div>`;
  }).join('');
}
$('filters').addEventListener('change', (e) => {
  const F = state.settings.filters, t = e.target;
  if (t.dataset.on) { F.on[t.dataset.on] = t.checked; buildFilters(); }
  else if (t.dataset.f) {
    const v = parseFloat(t.value);
    if (!isFinite(v)) return;
    F.params[t.dataset.f] = { ...F.params[t.dataset.f], [t.dataset.k]: v };
  } else return;
  saveSettings(); scheduleRun();
});
$('filters').addEventListener('click', (e) => {
  const t = e.target.closest('button');
  if (!t) return;
  const o = state.settings.filters.order, i = parseInt(t.dataset.up ?? t.dataset.down, 10), j = t.dataset.up != null ? i - 1 : i + 1;
  if (!(j >= 0 && j < o.length)) return;
  [o[i], o[j]] = [o[j], o[i]];
  buildFilters(); saveSettings(); scheduleRun();
});

function onControl(ev) {
  const el = ev.target, k = el.id;
  if (STR_KEYS.includes(k)) { state.settings[k] = el.value; showLightRows(); }
  else if (NUM_KEYS.includes(k)) {
    const v = parseFloat(el.value);
    if (!isFinite(v)) return;
    state.settings[k] = v;
  } else if (BOOL_KEYS.includes(k)) state.settings[k] = el.checked;
  else return;
  saveSettings();
  scheduleRun();
}
for (const el of document.querySelectorAll('aside input, aside select')) {
  if (el.id === 'file' || el.closest('#filters')) continue;
  el.addEventListener('change', onControl);
}

