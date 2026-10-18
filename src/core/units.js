// Settings, in millimeters and degrees. Every core module takes the merged
// settings object; nothing reads a default of its own.
//
// COORDINATES. The plan (and the ground sheet) is in mm with the origin at the
// image's top-left corner, x to the right and y DOWN, the same way the image and
// an SVG run. Heights (z) are up from the top face of the ground sheet. A point
// light's (x, y) is in plan coordinates, so it can sit outside the image.
//
// A directional light's azimuth is the compass bearing TOWARD the light, on the
// plan as seen from above: 0 = toward the top of the image, 90 = toward the right.

import { defaultFilters, normalizeFilters } from './filters.js';

export const DEFAULTS = {
  // ---- image -> plan
  widthMm: 200,        // plan (ground) width; height follows the image's aspect
  maxDim: 400,         // working raster, px on the long side
  threshold: 0.5,      // gray below this is a shadow (black)
  invert: false,
  despeckleMm2: 4,     // black or white islands smaller than this are dropped
  blurPx: 0.8,         // edge smoothing before contours, sigma in working px
  filters: defaultFilters(),   // blur / CLAHE / Kuwahara chain on the gray image (filters.js)

  // ---- light
  lightType: 'point',  // 'point' | 'dir'
  lightX: -100, lightY: -100, lightZ: 130,
  lightAz: 315, lightElev: 35,

  // ---- tone: how the image becomes shade
  toneMode: 'threshold',  // 'threshold': black/white walls; 'lines': a line screen (screen.js)
  screenMm: 6,         // line screen pitch: the gap between walls
  screenMinMm: 0.5,    // thinnest shadow line worth a wall
  toneGamma: 1,        // darkness = (1 - gray)^gamma
  perforate: 'off',    // slots in the walls for tone in their shadows: 'off' | 'slots'
  perfPitchMm: 2.5,    // slots: the column pitch
  perfWebMm: 0.6,      // metal kept between holes
  perfMinHoleMm: 0.6,  // smallest hole worth cutting
  perfBandMm: 1.5,     // solid metal along the floor line and the top edge
  slotLenMm: 4,        // slots: segment length (on the floor) between bridges

  // ---- walls
  minH: 2,             // lower walls are left out
  maxH: 80,            // taller walls are capped (their shadows fall short)
  smoothMm: 1,         // height smoothing along the boundary, sigma
  innerStyle: 'traced', // behind walls capped at maxH, more walls carry the shade on:
                       //   'traced' follow each short shadow's tip, 'grid' perpendicular
                       //   to the light at no-shading spacing, 'off'
  innerSimplifyMm: 2,  // how far a traced inner wall may stray from the tip line, to run straighter
  stepOverlapMm: 0.5,  // at a height step, the taller side carries on until its extra shade is this wide (refineSteps)
  innerOverlapMm: 0.5, // how far an inner/grid wall overlaps the one in front of it (innerWalls, gridWalls)
  minRunMm: 8,         // shorter walls are left out (8 fits one tab)
  bridgeGapMm: 2,      // gaps in a wall shorter than this are filled at minH
  frameWalls: false,   // walls along the image edge, where black touches it

  // ---- material & machine
  wallT: 0.5,          // wall sheet thickness
  groundT: 1.0,        // ground sheet thickness
  groundMargin: 5,     // plain border around the plan on the ground sheet
  kerf: 0.15,          // beam width; exported paths are already offset by it
  slotClear: 0.15,     // slot is this much bigger than the tab, each way
  sheetW: 300, sheetH: 200,   // stock for the wall strips
  sheetMargin: 5, partGap: 3,
  maxStripMm: 280,     // longer walls are split, with numbered joins

  // ---- tabs (fold-over: through the slot, bent flat under the ground)
  tabW: 5,
  tabSpacing: 30,
  foldMm: 3,           // tab length below the ground sheet, to fold over
  minTabs: 2,          // per strip
  maxTabTurnDeg: 15,   // most the wall may turn across a tab
  tabEndMargin: 1.5,   // from a strip's end to its nearest tab

  // ---- corners
  cornerDeg: 45,       // turns sharper than this get bend notches
  notchMm: 0.5,

  // ---- assembly aids (engrave layer)
  partNumbers: true,
  arrows: true,
  bendLines: false,
  labelMm: 3,

  // ---- per-strip tab overrides: {[stripId]: {L, s:[...]}}
  tabEdits: {},
};

/** Merged settings, with the few cross-setting limits applied. */
export function withDefaults(settings = {}) {
  const s = { ...DEFAULTS, ...settings };
  s.tabEdits = settings.tabEdits || {};
  s.filters = normalizeFilters(settings.filters);
  // innerWalls: false (as older settings and the tests say it) means off
  if (settings.innerWalls === false) s.innerStyle = 'off';
  if (!['off', 'traced', 'grid'].includes(s.innerStyle)) s.innerStyle = 'traced';
  if (!['threshold', 'lines'].includes(s.toneMode)) s.toneMode = 'threshold';
  if (!['off', 'slots'].includes(s.perforate)) s.perforate = 'off';
  if (!(s.widthMm > 0)) throw new Error('the plan width must be positive');
  if (s.lightType === 'point' && !(s.lightZ > 0)) throw new Error('the light must be above the ground');
  if (s.lightType === 'dir' && !(s.lightElev > 0 && s.lightElev < 90)) throw new Error('the light elevation must be between 0 and 90 degrees');
  if (!(s.tabW > 0)) throw new Error('the tab width must be positive');
  return s;
}

/** Tab length on the strip: through the ground sheet, plus what folds under. */
export const tabLength = (s) => s.groundT + s.foldMm;

/** The longest strip that fits the stock (and the user's limit). */
export function maxStripLength(s) {
  return Math.max(s.tabW * 3, Math.min(s.maxStripMm, s.sheetW - 2 * s.sheetMargin - s.kerf));
}
