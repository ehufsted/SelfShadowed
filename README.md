# SelfShadowed

An HTML5 app that turns a black-and-white image into a laser-cut kit of thin metal walls.
Stood on a ground sheet and lit by one light, the walls' shadows fill in the image's black.

- A **wall** stands on each edge of the black that faces the light.
- Each wall's **height** is set so its shadow reaches exactly to the far side of the black,
  along the ray from the light. It uses similar triangles, ported from
  `reference scripts/shadow2Height.m`.
- The walls are cut flat as **strips** of thin sheet metal. You bend each strip by hand to
  follow its edge, push its **tabs** through **slots** in the ground sheet, and fold the
  tabs flat underneath.

## Running it

Browsers block ES module imports from `file://`, so the app has to be served. No installs
are needed:

```powershell
powershell -ExecutionPolicy Bypass -File serve.ps1
```

then open:

- <http://localhost:8080/> for the app
- <http://localhost:8080/verify.html> for the verification harness

## Projects

*Save project* writes one `.selfshadowed.json` file with the image (as a lossless PNG),
every setting, your tab edits and the view settings (rulers, sensitivity tolerance, light
size). *Open project*, or dropping a project file on the image box, brings it all back.
A setting added since the file was saved takes its default.

The browser also remembers your settings between visits, but not your tab edits, which
belong to one image. Only a project file keeps those.

## Filters

The **Filters** section works on the grayscale image before the threshold. Tick a filter to
use it. Filters run top to bottom, and ↑ ↓ change the order. Sizes are in mm on the plan.
The **Image** view shows the filtered gray image with the traced boundary over it, to tune
the threshold against.

- **Blur (Gaussian):** softens grain and noise into an even gradient, so the threshold
  traces smooth boundaries.
- **Local contrast (CLAHE):** equalizes contrast tile by tile, so an unevenly lit photo splits
  into black and white by its detail, not by where the light fell. *Contrast limit* keeps a
  flat tile from being stretched into noise.
- **Painterly (Kuwahara):** flattens the image into even patches with crisp edges, stretched
  along the form, which the threshold turns into clean shapes.

## Tone

**Shade as** picks how the image becomes shade:

- **Black & white (threshold):** the walls described above. Black regions are shaded,
  white ones lit.
- **Line screen (halftone):** walls across the light, one every *Screen pitch*: straight
  lines for a directional light, circles round a point light's foot. Each wall shades the band
  behind it in proportion to the image's gray there, giving thick shadow lines where it is
  dark, thin ones where it is light, and none where it is white.
  - A wall's height is whatever casts that line, so its top edge follows the image's tone
    along it. The tallest wall is only pitch × tan(elevation) for a directional light, so
    walls are low: raise the pitch or the light for taller ones.
  - *Thinnest line* is the narrowest shadow worth a wall.
  - *Tone gamma* reshapes the gray before it becomes darkness.
  - The footer then shows a **tone error**: the cast lines and the image's darkness, both
    blurred to the screen's scale (as the eye averages lines into gray), and their mean
    difference. *Tone bias* is whether the screen comes out darker (+) or lighter (−) overall.

## The light

- **Point** (a lamp): its position in mm from the image's top-left corner, plus its height
  above the ground sheet's top face. It can sit outside the image. Shift-click the plan to
  move it.
- **Directional** (the sun): an azimuth, the bearing toward the light on the plan (0° = toward
  the top of the image, 90° = toward the right), and an elevation.

The walls only cast the right shadow from this light, so a point light has to be placed
where the guide says.

## Views

- **Image:** the gray image after the filters, as the threshold reads it, with the traced
  black/white boundary in red.
- **Plan:** the image's black in gray, with every wall colored by height. The other coloring
  is tab-ability: green where the wall is straight enough for a tab, red where it is not. It
  also shows the tabs, the bends (circles) and each strip's number at its start.
- **Shadow check:** the shadow the finished walls really cast, compared with the image.
  - Gray is shaded as wanted, red is black the walls miss, and blue is shade where the
    image is white.
  - The footer's IoU scores the match (1 = perfect).
  - The check is exact for the floor: a floor point is dark when anything blocks its view
    of the light, so the floor shadow is the union of every wall's own shadow.
- **Shadow misses** (side panel): every missed black pixel is traced back toward the light,
  to the spot where a wall would have to stand to shade it. The pixel is then colored by why
  it is missed, and the misses are listed in groups. Click a group to ring it on the Shadow
  check view. Each cause comes with a suggested fix:

  | Cause | Fix |
  |---|---|
  | Hairline between walls | Raise *Step overlap* |
  | Wall too low | Lower *Height smoothing* |
  | Capped at max height | Raise *Max height* |
  | Below min height | Lower *Min height* |
  | Wall left out | Lower *Min strip length*, or raise *Bridge gaps* |
  | Black at the image edge | Turn on *Frame walls* |
  | Edge sliver | None: raster noise |

- **3D:** the walls on the ground with their shadows. Drag to orbit, wheel to zoom.
- **Strips:** every strip flat, as it will be cut.
  - It shows the strip's tabs, its bend notches and its engraving.
  - A red band below the floor line marks where no tab can go.
- **Sheets:** the ground sheet and the stock sheets, with the strips packed onto them.
- **Soft shadow:** the shadow from a light that has a size, as real ones do. The size is in
  the view bar: a lamp's emitting part across, in mm, or a directional light's angular size,
  in degrees (the sun is 0.53°).
  - Near its edges, a floor point sees part of the light, so the edge blurs into a
    penumbra. The base of a wall is always sharp, and the blur grows toward the shadow's
    tip, so tall walls under a low or close light blur most.
  - The hint gives the IoU where at least half the light is hidden, next to the point
    light's, and how much of the black ends up under less than half shade.
  - It also gives the widest blur at any shadow's tip, from geometry, and rings that spot.
    For a lamp of size D, that is D · d / (Lz − h), where d runs from the wall's top to its
    shadow's tip. For the sun it is θ · h / sin²(elevation).
- **Light sensitivity:** how much the shadow changes if the real light ends up a little off
  from where it was designed for: ± mm in x, y and z for a lamp, ± degrees in azimuth and
  elevation for the sun (the tolerance is in the view bar).
  - The walls are re-cast from a 3 × 3 (× 3) grid of nearby lights. Gray is shaded by
    every light in the sweep (or by none), and orange depends on where the light really is.
  - The hint gives the worst score in the sweep against the nominal one, and how much of
    the black is not reliably shaded.
  - A line screen is judged by its tone error instead of IoU.

The soft shadow and the sweep run in the worker. They take a moment on a big image, and are
kept until the next rebuild.

**Rulers** (a checkbox in the view bar) mark millimetres along the top and left edges of the
Image, Plan, Shadow check and Sheets views:

- in the plan views, from the image's top-left corner, the same coordinates the light's
  position uses;
- in the Sheets view, from the sheet's own corner, as the laser sees it.

Samples: a star, blobs, rings, text, and a rhino photo.

## Tabs

Tabs are rigid and straight, and the wall cannot curve across one. So tabs are never
placed:

- where the wall turns more than *Max turn under a tab* across a tab's width, or
- on a bend.

The automatic layout spaces them evenly. Each tab moves to the nearest acceptable spot, and
any tab that has no acceptable spot is skipped with a warning.

You can edit the tabs in the Plan or Strips view:

- **Move:** drag a tab along its wall.
- **Add:** double-click a wall.
- **Remove:** right-click a tab, or select it and press Delete.

Edited tabs are outlined. They are kept even on a bad spot, but flagged in red. *Reset this
strip's tabs* and *Reset all tabs* restore the automatic layout.

## Making it

| Setting | Meaning |
|---|---|
| Min height | Walls lower than this are left out. Their shadow is lost, and the shadow check shows where. |
| Max height | Taller walls are capped, so their shadows fall short, unless inner walls are on. |
| Inner walls | Fill in where capped walls' shadows fall short. Inner walls are dashed in the Plan view. **Traced:** a wall stands inside the black at the tip of each short shadow; if it is capped too, another stands behind it, up to 4 layers. **Grid:** walls stand across the light on one grid, spaced so each max-height wall's shadow just reaches the next. They are straight lines for a directional light (every maxH / tan(elevation), less the inner overlap), or circles round a point light's foot, each radius Lz / (Lz − maxH) times the last, less the inner overlap. Grid walls appear only where the boundary walls' shade falls short, and keep clear of the boundary walls. **Off.** |
| Inner wall straightening | How far an inner wall's path may stray from the tip line it follows. An inner wall only has to cross every ray of the short shadow, within that shadow and in the black, so its path is free. A larger value gives straighter walls with a few clean folds, which are easier to bend and seat. Each path is checked and tightened until it covers. |
| Inner overlap | How far an inner or grid wall's shade carries past the one in front of it, so they never leave a gap. Also how far a traced inner wall's path is pulled back from the tip line it follows. Separate from Step overlap, below, which is only about the boundary walls' own height steps. |
| Min strip length | Shorter walls are left out. The default fits one tab. |
| Step overlap | At the ray that grazes a white hole, the shadow a wall needs jumps from short to long, and the wall gets a vertical step there. The taller side carries on this far past the step, to close the hairline left between its shadow and the next wall's. |
| Bridge gaps under | A dip in a wall shorter than this is filled at the min height, so the wall is not cut in two. |
| Max strip length | Longer walls are split. Both ends of a split get the same join number (J1, J2, ...), and so do the two ends of a wall that closes on itself. |
| Frame walls | Walls along the image's edge, where the black touches it. Without them, black touching the edge can only be shaded from inside. |
| Bend at turns over | Turns sharper than this get a V notch top and bottom, so the fold lands in the right place. Optional engraved bend lines join each pair. |
| Fold-over length | How much of each tab sticks out under the ground sheet, to fold flat. |
| Kerf | Beam width. Exported paths are already offset by it: outlines grow by half a kerf and slots shrink by half a kerf. Turn kerf compensation off in your laser software. |
| Slot clearance | How much bigger than the tab each slot is, in each direction. |

The walls stand centered on the boundary. The strip's engraved face (the face up in the cut
file) faces the shadow. So the numbers are hidden from the light, and the arrow points the
way the wall runs on the ground sheet.

## Export

Export first asks for confirmation when anything would be cut wrong:

- a tab on a bad spot (shown red), or
- walls that collide. Walls collide where two of them come closer than wall thickness plus
  slot clearance, usually across a white gap thinner than the metal. Each such place is
  marked with a red X in the Plan view.

When most of the shadow check's miss is black against the image edge, the Shadow misses
panel offers a one-click *Turn on frame walls*.

- **SVG or DXF:** one zip, holding a file per sheet (the ground sheet and every stock sheet
  of strips) and the assembly guide. The sheets are in true millimeters, with three layers,
  which should be cut in this order:
  1. engrave (green; DXF layer `ENGRAVE`): part numbers, arrows, bend lines
  2. inner (blue; `INNER`): the ground sheet's slots
  3. outline (red; `OUTLINE`): last, so no part drops out before its holes are cut

  DXF is AutoCAD R12 with a millimeter hint.
- **Assembly guide:** a printable page with the steps, where to put the light, a numbered
  plan and a table of strips.

## Running the tests

```powershell
powershell -ExecutionPolicy Bypass -File run-tests.ps1
```

This serves the repo, loads the harness in headless Chrome or Edge, and prints every check.
After the harness it also boots the app itself and checks that it gets past start-up. The harness tests the modules, so a syntax error in the UI code would otherwise go unnoticed. It exits 0 if all pass, 1 if any fail, and 2 if it cannot run. To run some sections only,
name them (the names are in `tests/index.js`):

```powershell
powershell -ExecutionPolicy Bypass -File run-tests.ps1 -Only core.tabs,pipeline
```

With Node or Deno installed, `node run-tests.mjs` runs the same checks.

The harness cannot wait for the app's worker, so the app itself has a UI test of its own:

```powershell
powershell -ExecutionPolicy Bypass -File run-ui-tests.ps1
```

This opens the app in headless Chrome or Edge and drives it over the DevTools protocol
(`tests/ui.js`). It covers the views, the soft shadow and light sweeps, project save and
open, and export. Downloads are caught rather than saved. `-Screenshot out.png` saves the
page as the test leaves it.

## Layout

```
index.html      app shell
verify.html     harness shell
run-tests.ps1   headless runner, no installs (Chrome or Edge)
run-tests.mjs   headless runner (node/deno)
run-ui-tests.ps1  drives the app itself headless (tests/ui.js)
serve.ps1       zero-install static server
src/
  app.js        entry: wires the app/ modules together
  app/          the UI, the only code that touches the DOM: state, compute (the
                worker), controls, paint (the views), interaction, panels, files
                (images, projects, export), samples, 3D preview
  worker.js     runs pipeline.js off the main thread, caching the geometry stage;
                also the soft shadow and light sweeps
  pipeline.js   image -> mask -> boundaries -> heights | strips -> tabs -> sheets -> check
  shim/         image resize and blur (from HalftoneCuttable)
  core/         one module per stage, plus SVG, DXF, labels, guide, zip, project
                files, light tolerance and penumbra
tests/          one module per area; runner.js has no DOM, report.js paints; ui.js
                drives the app
docs/architecture.md   the geometry and invariants; read before changing core/
reference scripts/     the MATLAB prototype
```

## Future features

- Correcting heights for walls that shade other walls.
- Putting the wall thickness on the shadow side rather than centering it.
- Nesting strips more tightly than shelf packing does.
- **Join flaps.** Split strips and closed loops butt together at their join numbers today.
  A short overlap flap on one end, with a matching slot or glue area on the other, would make
  joins stronger and self-aligning.
- **An alignment jig or light holder:** an engraved mark or cut-out that fixes the light's
  position relative to the ground sheet.
