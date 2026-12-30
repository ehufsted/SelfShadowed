// core/zip.js and core/project.js: what goes out as a file has to come back
// the same. The zip is stored (no compression), so it is checked by reading
// it back; the project by a round trip through its JSON.

import { check, section } from './runner.js';
import { crc32, makeZip, readZip } from '../src/core/zip.js';
import { projectJSON, parseProject, mergeSettings } from '../src/core/project.js';
import { DEFAULTS } from '../src/core/units.js';

export function run() {
  section('core.files', 'The export zip and the project file: what is written reads back the same.');

  const enc = new TextEncoder();
  check('CRC-32 of the standard check string', crc32(enc.encode('123456789')) === 0xcbf43926,
    `0x${crc32(enc.encode('123456789')).toString(16)}`);

  const files = [
    { name: 'piece-ground.svg', data: '<svg/>' },
    { name: 'piece-strips-1.dxf', data: '0\nEOF\n' },
    { name: 'piece-guide.html', data: '<p>Größe ±0.5 mm</p>' },   // UTF-8 survives
    { name: 'empty.txt', data: '' },
  ];
  const zip = makeZip(files, new Date(2026, 11, 30, 12, 0, 0));
  const back = readZip(zip);
  const dec = new TextDecoder();
  check('a zip reads back: the same names, contents and CRCs, in order',
    back.length === files.length && back.every((e, i) => e.name === files[i].name && dec.decode(e.data) === files[i].data && e.crcOk),
    `${back.length} entries, ${zip.length} bytes`);
  check('...and it starts with a local file header', zip[0] === 0x50 && zip[1] === 0x4b && zip[2] === 3 && zip[3] === 4);

  const settings = { ...mergeSettings({}), lightX: 42, toneMode: 'lines', tabEdits: { 3: { L: 50, s: [10, 40] } } };
  const text = projectJSON({ imageName: 'rhino', image: 'data:image/png;base64,AAAA', settings, view: { rulers: true } });
  const p = parseProject(text);
  check('a project round-trips: image, name, settings, tab edits and view',
    p.imageName === 'rhino' && p.image === 'data:image/png;base64,AAAA' && p.settings.lightX === 42 &&
    p.settings.toneMode === 'lines' && JSON.stringify(p.settings.tabEdits) === JSON.stringify(settings.tabEdits) && p.view.rulers === true);

  // a project saved before a setting existed loads it at its default, and one
  // since removed (or of the wrong type) is dropped
  const old = JSON.parse(text);
  delete old.settings.maxH;
  old.settings.retired = 7;
  old.settings.kerf = 'wide';
  const q = parseProject(JSON.stringify(old));
  check('missing settings take their defaults; unknown or mistyped ones are dropped',
    q.settings.maxH === DEFAULTS.maxH && !('retired' in q.settings) && q.settings.kerf === DEFAULTS.kerf);

  const refuse = (t) => { try { parseProject(t); return false; } catch { return true; } };
  check('not-a-project files are refused: not JSON, another app, a newer version, no image',
    refuse('{') && refuse('{"app":"Other"}') &&
    refuse(JSON.stringify({ ...JSON.parse(text), version: 99 })) &&
    refuse(JSON.stringify({ ...JSON.parse(text), image: 'nope' })));

  check("the browser's saved settings never bring tab edits back; a project's do",
    Object.keys(mergeSettings({ tabEdits: { 1: { L: 1, s: [] } } })).length && !Object.keys(mergeSettings({ tabEdits: { 1: { L: 1, s: [] } } }).tabEdits).length &&
    Object.keys(mergeSettings({ tabEdits: { 1: { L: 1, s: [] } } }, true).tabEdits).length === 1);
}
