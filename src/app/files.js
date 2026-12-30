// Everything that comes in or goes out as a file: images (dropped, chosen or a
// sample), project files, and the cut files and guide.

import { sheetSVG } from '../core/svg.js';
import { sheetDXF } from '../core/dxf.js';
import { guideHTML } from '../core/guide.js';
import { makeZip } from '../core/zip.js';
import { projectJSON, parseProject, PROJECT_EXT } from '../core/project.js';
import { generateSample } from './samples.js';
import { state, $, setStatus, saveSettings, saveUi, viewPrefs, applyViewPrefs } from './state.js';
import { postImage, run } from './compute.js';
import { writeControls, buildFilters } from './controls.js';
import { writeViewControls } from './paint.js';

/** Download bytes or text as a file. */
function download(data, filename, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// -------------------------------------------------------------------- image
/** Start on a new image. A project's tab edits come with it; any other image starts fresh. */
export function setImage(rgba, name, keepEdits = false) {
  state.imageName = name;
  state.hasImage = true;
  if (!keepEdits) state.settings.tabEdits = {};
  state.sel = null;
  state.image = rgba;
  postImage(rgba);
  run();
}

/** Any image the browser can decode, as rgba on white, at most 1600 px on its long side. */
async function decodeImage(blob) {
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k));
  c.height = Math.max(1, Math.round(bmp.height * k));
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0, c.width, c.height);
  const id = g.getImageData(0, 0, c.width, c.height);
  return { width: id.width, height: id.height, data: id.data };
}

/** A dropped or chosen file: a project, or an image. */
async function loadFile(file) {
  if (/\.json$/i.test(file.name) || file.type === 'application/json') { openProject(file); return; }
  try {
    setImage(await decodeImage(file), file.name.replace(/\.[^.]+$/, '') || 'piece');
  } catch (err) {
    setStatus(`could not read that image: ${err.message}`, 'bad');
  }
}

function textSample() {
  const c = document.createElement('canvas');
  c.width = 900; c.height = 360;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#000';
  g.font = 'bold 230px Georgia, serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('Hi!', c.width / 2, c.height / 2 + 10);
  const id = g.getImageData(0, 0, c.width, c.height);
  return { width: id.width, height: id.height, data: id.data };
}

/** A sample by name (the Image section's buttons; 'star' at start). */
export function loadSample(k) {
  if (k === 'rhino') {
    // a photo (HalftoneCuttable's sample)
    fetch('assets/rhino.jpg').then((r) => { if (!r.ok) throw new Error(`${r.status} ${r.statusText}`); return r.blob(); })
      .then((blob) => loadFile(new File([blob], 'rhino.jpg')))
      .catch((err) => setStatus(`could not load the sample: ${err.message}`, 'bad'));
    return;
  }
  setImage(k === 'text' ? textSample() : generateSample(k), k);
}

// ------------------------------------------------------------------ project
/** The image as a PNG data URL (lossless, so the project rebuilds exactly). */
function imageDataURL(rgba) {
  const c = document.createElement('canvas');
  c.width = rgba.width; c.height = rgba.height;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba.data), rgba.width, rgba.height), 0, 0);
  return c.toDataURL('image/png');
}

function saveProject() {
  if (!state.image) return;
  const text = projectJSON({
    imageName: state.imageName, image: imageDataURL(state.image),
    settings: state.settings, view: viewPrefs(),
  });
  download(text, `${state.imageName}${PROJECT_EXT}`, 'application/json');
}

async function openProject(file) {
  try {
    const p = parseProject(await file.text());
    const rgba = await decodeImage(await (await fetch(p.image)).blob());
    state.settings = p.settings;
    applyViewPrefs(p.view);
    writeControls(); buildFilters(); writeViewControls();
    saveSettings(); saveUi();
    setImage(rgba, p.imageName, true);
  } catch (err) {
    setStatus(`could not open that project: ${err.message}`, 'bad');
  }
}

// ------------------------------------------------------------------- export
/** Cutting metal is the expensive step: say what is wrong first, and let the user back out. */
function okToCut() {
  const res = state.result, bad = res.stats.badTabs, cl = res.clashes.length;
  if (!bad && !cl) return true;
  const what = [
    bad && `${bad} tab${bad > 1 ? 's are' : ' is'} on a bad spot (red in the Plan and Strips views)`,
    cl && `walls collide in ${cl} place${cl > 1 ? 's' : ''} (red X in the Plan view)`,
  ].filter(Boolean).join(', and ');
  return window.confirm(`Before cutting: ${what}. Export anyway?`);
}

/** One zip: every sheet in this format, plus the assembly guide. */
function exportZip(ext, write) {
  if (!okToCut()) return;
  const res = state.result, name = state.imageName;
  const files = res.sheets.map((sh) => ({ name: `${name}-${sh.name}.${ext}`, data: write(sh) }));
  files.push({ name: `${name}-guide.html`, data: guideHTML(res, state.resultSettings, name) });
  download(makeZip(files), `${name}-${ext}.zip`, 'application/zip');
}

// ------------------------------------------------------------------- wiring
export function initFiles() {
  const drop = $('drop');
  drop.addEventListener('click', () => $('file').click());
  $('file').addEventListener('change', (e) => { if (e.target.files[0]) loadFile(e.target.files[0]); e.target.value = ''; });
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault(); drop.classList.remove('over');
    if (e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0]);
  });
  for (const b of document.querySelectorAll('[data-sample]')) b.addEventListener('click', () => loadSample(b.dataset.sample));

  $('saveProject').addEventListener('click', saveProject);
  $('openProject').addEventListener('click', () => $('projectFile').click());
  $('projectFile').addEventListener('change', (e) => { if (e.target.files[0]) openProject(e.target.files[0]); e.target.value = ''; });

  $('exportSVG').addEventListener('click', () => exportZip('svg', sheetSVG));
  $('exportDXF').addEventListener('click', () => exportZip('dxf', sheetDXF));
  $('guide').addEventListener('click', () => {
    const html = guideHTML(state.result, state.resultSettings, state.imageName);
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    window.open(url, '_blank');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  });
}
