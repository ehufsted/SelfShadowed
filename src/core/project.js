// A project file: everything needed to pick a piece up again -- the image, the
// settings and the tab edits -- as one JSON file. DOM-free: the app turns the
// image into a PNG data URL and back.
//
//   {app: 'SelfShadowed', version: 1, imageName, image: 'data:image/png;base64,...',
//    settings: {...DEFAULTS' keys, tabEdits}, view: {...the app's view preferences}}
//
// Settings load over DEFAULTS, so a setting added after the file was saved
// takes its default, and one since removed is dropped.

import { DEFAULTS } from './units.js';
import { normalizeFilters } from './filters.js';

export const PROJECT_APP = 'SelfShadowed';
export const PROJECT_VERSION = 1;
export const PROJECT_EXT = '.selfshadowed.json';

/**
 * Saved settings over the defaults: the one way settings come back, from
 * localStorage or from a project file.
 * @param {object} saved
 * @param {boolean} keepEdits  a project's tab edits belong to its image and come
 *        back with it; the browser's saved settings belong to no image
 */
export function mergeSettings(saved = {}, keepEdits = false) {
  saved = { ...saved };
  // an older version saved an innerWalls checkbox; it is innerStyle now
  if (saved.innerWalls === false) saved.innerStyle = 'off';
  delete saved.innerWalls;
  const s = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS)) {
    if (k in saved && typeof saved[k] === typeof DEFAULTS[k]) s[k] = saved[k];
  }
  s.filters = normalizeFilters(saved.filters);   // a newly added filter appears, off
  s.tabEdits = keepEdits && saved.tabEdits && typeof saved.tabEdits === 'object' ? saved.tabEdits : {};
  return s;
}

/** The project file's text. */
export function projectJSON({ imageName, image, settings, view = {} }) {
  return JSON.stringify({ app: PROJECT_APP, version: PROJECT_VERSION, imageName, image, settings, view }, null, 1);
}

/**
 * A project file's contents, checked.
 * @returns {{imageName: string, image: string, settings: object, view: object}}
 *   settings merged over the defaults, tab edits included
 * @throws when it is not a SelfShadowed project, or is from a newer version
 */
export function parseProject(text) {
  let p;
  try { p = JSON.parse(text); } catch { throw new Error('not a project file (not JSON)'); }
  if (!p || p.app !== PROJECT_APP) throw new Error('not a SelfShadowed project file');
  if (!(p.version <= PROJECT_VERSION)) throw new Error(`the project is from a newer version (${p.version})`);
  if (typeof p.image !== 'string' || !p.image.startsWith('data:image/')) throw new Error('the project has no image');
  return {
    imageName: typeof p.imageName === 'string' && p.imageName ? p.imageName : 'piece',
    image: p.image,
    settings: mergeSettings(p.settings || {}, true),
    view: p.view && typeof p.view === 'object' ? p.view : {},
  };
}
