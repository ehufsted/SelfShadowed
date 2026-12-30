// The UI test: drives the running app (index.html, with its worker) the way a
// user would -- views, sweeps, project save and open, export -- and checks what
// it shows. run-ui-tests.ps1 imports this in the page over the DevTools
// protocol; it can also be pasted into a browser's console as
//   import('./tests/ui.js').then((m) => m.run()).then(console.log)
// Downloads are caught (not saved): every anchor click is recorded instead.

export async function run() {
  const out = [], S = () => window.selfShadowed, $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, what, ms = 60000) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timed out waiting for ' + what); await sleep(100); } };
  let pass = 0, fail = 0;
  const ok = (label, cond, detail = '') => { if (cond) pass++; else fail++; out.push(`${cond ? 'PASS' : 'FAIL'} ${label}${detail ? ' -- ' + detail : ''}`); };
  const idle = () => S() && S().result && !S().pending && $('status').textContent === 'ready';
  const downloads = [];
  const click = HTMLAnchorElement.prototype.click, revoke = URL.revokeObjectURL, confirm = window.confirm;
  HTMLAnchorElement.prototype.click = function () { downloads.push({ href: this.href, name: this.download }); };
  URL.revokeObjectURL = () => {};
  window.confirm = () => true;
  const view = (v) => document.querySelector(`[data-view=${v}]`).click();
  const setCtl = (id, v) => { const e = $(id); if (e.type === 'checkbox') e.checked = v; else e.value = v; e.dispatchEvent(new Event('change')); };
  try {
    await until(idle, 'first result');
    ok('app boots on the star', S().result.runs.length > 0, `${S().result.runs.length} strips`);
  
    view('soft');
    await until(() => /penumbra|half shade/.test($('viewHint').textContent), 'soft view hint');
    ok('soft shadow view (lamp)', true, $('viewHint').textContent);
    ok('emitter box shown, sens box hidden', !$('emitterBox').hidden && $('sensTolBox').hidden);
    setCtl('emitterMm', 40);
    await until(() => /Lamp 40 mm/.test($('viewHint').textContent), 'bigger lamp');
    ok('a bigger lamp re-sweeps', true, $('viewHint').textContent);
  
    view('sensitivity');
    await until(() => /Worst in the sweep/.test($('viewHint').textContent), 'sensitivity hint');
    ok('sensitivity view, from the worker', true, $('viewHint').textContent);
  
    // a rebuild while a sweep is in flight must not wedge anything
    setCtl('emitterMm', 25); view('soft'); setCtl('maxH', 60);
    await until(() => idle() && /Lamp 25 mm/.test($('viewHint').textContent), 'soft after rebuild');
    ok('a rebuild during a sweep: the sweep comes back for the new result', true);

    // a rejected setting: the run fails and the last result stands. Its views
    // must keep working (the worker may have been restarted with nothing built),
    // and the status must keep the real error. Asked mid-sweep and after.
    setCtl('emitterMm', 18);
    setCtl('lightZ', 0);
    await until(() => /error: the light must be above/.test($('status').textContent), 'rejected light');
    await until(() => /Lamp 18 mm/.test($('viewHint').textContent), 'soft view after a failed run');
    setCtl('emitterMm', 22);
    await until(() => /Lamp 22 mm/.test($('viewHint').textContent), 'new size after a failed run');
    ok("after a failed run, the last result's soft shadow still updates, and the error stays",
      /error: the light must be above/.test($('status').textContent), $('status').textContent);
    setCtl('lightZ', 130);
    await until(idle, 'light back');
  
    setCtl('lightType', 'dir');
    await until(() => idle() && /Sun 0.53/.test($('viewHint').textContent), 'sun soft');
    ok('soft shadow view (sun)', true, $('viewHint').textContent);
  
    setCtl('toneMode', 'lines');
    await until(() => idle() && S().result.toneMode === 'lines', 'lines run');
    view('sensitivity');
    await until(() => /tone error/.test($('viewHint').textContent), 'lines sensitivity');
    ok('line-screen sensitivity is judged by tone', true, $('viewHint').textContent);
    setCtl('toneMode', 'threshold');
    await until(() => idle() && S().result.toneMode === 'threshold', 'threshold again');
  
    // tab edit, then save the project
    view('plan');
    setCtl('lightAz', 300);
    await until(idle, 'new light');
    // a tab edit on the walls as they now stand (any setting change re-runs)
    const r = S().result.runs[0];
    S().settings.tabEdits = { [r.id]: { L: r.L, s: [r.L * 0.3, r.L * 0.6] } };
    setCtl('lightAz', 300);
    await until(() => idle() && S().result.runs[0].tabs.every((t) => t.manual), 'edited run');
    const tabsBefore = JSON.stringify(S().result.runs[0].tabs.map((t) => +t.u.toFixed(3)));
    downloads.length = 0;
    $('saveProject').click();
    await until(() => downloads.length, 'project download');
    const pd = downloads[0];
    const projText = await (await fetch(pd.href)).text();
    ok('save project downloads a .selfshadowed.json', /\.selfshadowed\.json$/.test(pd.name), `${pd.name}, ${(projText.length / 1024).toFixed(0)} kB`);
  
    // change things, then open the project
    setCtl('lightAz', 10); setCtl('maxH', 33); S().settings.tabEdits = {};
    await until(idle, 'changed');
    const input = $('projectFile'), dt = new DataTransfer();
    dt.items.add(new File([projText], pd.name, { type: 'application/json' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change'));
    await until(() => idle() && S().settings.lightAz === 300, 'project loaded', 30000);
    const tabsAfter = JSON.stringify(S().result.runs[0].tabs.map((t) => +t.u.toFixed(3)));
    ok('open project restores settings and controls', S().settings.maxH === 60 && $('lightAz').value === '300' && $('maxH').value === '60');
    ok('...and the tab edits', tabsAfter === tabsBefore && S().result.runs[0].tabs.every((t) => t.manual), tabsAfter);
  
    // a dropped project file opens too
    setCtl('maxH', 45); await until(idle, 'changed again');
    const drop = new DataTransfer(); drop.items.add(new File([projText], 'x.selfshadowed.json', { type: 'application/json' }));
    $('drop').dispatchEvent(new DragEvent('drop', { dataTransfer: drop, bubbles: true, cancelable: true }));
    await until(() => idle() && S().settings.maxH === 60, 'dropped project');
    ok('dropping a project on the image box opens it', true);
  
    // a broken project is refused, and nothing changes
    const bad = new DataTransfer(); bad.items.add(new File(['{"app":"Other"}'], 'bad.json', { type: 'application/json' }));
    input.files = bad.files; input.dispatchEvent(new Event('change'));
    await until(() => /could not open/.test($('status').textContent), 'bad project refused');
    ok('a bad project is refused with a message', S().settings.maxH === 60, $('status').textContent);
  
    // exports
    for (const [btn, ext] of [['exportSVG', 'svg'], ['exportDXF', 'dxf']]) {
      downloads.length = 0;
      $(btn).click();
      await until(() => downloads.length, ext + ' zip');
      const bytes = new Uint8Array(await (await fetch(downloads[0].href)).arrayBuffer());
      const n = new DataView(bytes.buffer).getUint16(bytes.length - 12, true);
      ok(`${ext.toUpperCase()} export is one zip`, downloads.length === 1 && bytes[0] === 0x50 && bytes[1] === 0x4b,
        `${downloads[0].name}: ${n} files (${S().result.sheets.length} sheets + guide), ${(bytes.length / 1024).toFixed(0)} kB`);
    }
    view('soft');
    await until(() => /half shade/.test($('viewHint').textContent), 'final soft');
    await sleep(300);
  } catch (err) {
    ok('the UI test ran to the end', false, String(err && err.message || err));
  } finally {
    HTMLAnchorElement.prototype.click = click;
    URL.revokeObjectURL = revoke;
    window.confirm = confirm;
  }
  out.push(`${pass} passed, ${fail} failed`);
  return out.join('\n');
}
