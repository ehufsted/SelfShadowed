# SelfShadowed architecture

Read this before changing `src/core/`. Each section states an invariant that the harness
(`tests/`) checks.

## Coordinates

- **Plan:** mm, origin at the image's top-left, x right, y **down** (as the image and SVG
  run). Raster pixel (i, j) covers [i, i+1) × [j, j+1) px, with its sample at the center.
  mm = px · dpx.
- **Heights:** z, in mm up from the ground sheet's top face. A point light is
  (lightX, lightY, lightZ) in plan coordinates. A directional light's azimuth is the
  bearing toward the light (0 = toward the top of the image, 90 = toward the right).
- **Strip:** x = u, the arc length along the wall, and y = −height. The floor line is
  y = 0, and tabs hang below it to y = groundT + foldMm.
- **Sheets:** mm, shifted so every cut path starts at 0 or more.
- **3D view:** right-handed, X = x, Y = −y, Z = z.

## Pipeline

`computeGeometry` is the slow stage. The worker caches it, keyed on `GEOMETRY_KEYS`, so
editing tabs re-runs only `buildKit`.

| Stage | Module | Invariant |
|---|---|---|
| mask | `core/mask.js`, `core/filters.js` | Gray → working raster → the filter chain (blur, CLAHE, Kuwahara; sizes in mm) → threshold → despeckle black, then white → FIELD (1 = white), Gaussian-blurred. |
| boundaries | `core/boundaries.js` | The field's 0.5 contour, simplified, smoothed over about a pixel, and resampled to `step`. Points on the raster edge are flagged `border`. |
| heights | `core/shadowHeight.js` | Ray-march from each point away from the light to where the field climbs back through **0.5** (bisected). |
| strips | `core/segments.js` | Walls are the stretches with h ≥ minH: short gaps are bridged, short walls dropped, long ones split with joins. **White is on the left** of every wall. |
| bends | `core/corners.js` | Total heading change over a window of 8 px (at least 2 mm); a bend is declared where it peaks over cornerDeg, at the turn-weighted centroid. |
| tabs | `core/tabs.js` | A tab never sits where the turn across it exceeds maxTabTurnDeg, nor on a bend. User edits replace the auto layout and are validated. |
| flat strip | `core/strip.js` | The outline's area equals L·h + tabs − chamfers − notches, exactly. The cut path is grown by kerf/2. |
| ground | `core/groundSheet.js` | One slot per tab, centered on the boundary, along the chord, (tabW + clear) × (wallT + clear), cut inside by kerf/2. |
| packing | `core/packing.js` | Shelf packing, deterministic. |
| check | `core/shadowRender.js` | Each wall segment's floor shadow is a convex quad. The union of all of them is the real floor shadow. |

### One level for everything

Three things are all defined by the same 0.5 level of the same field:

- the boundaries (the contour),
- the shadow tips (the ray's crossing),
- the target the check scores against (`field < 0.5`).

This is what makes "a wall's shadow ends exactly on the far boundary" checkable. The
MATLAB prototype used a 0.9 cutoff for the tips. Changing any one of the three breaks the
other two.

### Heights

- Point light: h = Lz · t / (rB + t) = Lz(1 − rB/rS), where rB = |P − L|xy and t is the
  shadow length.
- Directional light: h = t · tan(elev).

If the ray from P goes into white, the black is on the light's side of P, and h = 0. Points
are treated one at a time, so a wall's shadow that falls on another wall is ignored. The
shadow check still measures the true result, because the floor shadow of a set of opaque
walls is the union of their individual floor shadows.

### Height steps

The shadow a boundary point needs can jump. At the ray that just grazes a white hole
beyond it:

- rays on one side stop at the hole, so their shadows are short;
- rays on the other side run on past it, so their shadows are long.

A wall interpolated between two samples that straddle that ray casts a straight far edge
from one shadow tip to the other. That cuts a wedge off the shadow, which shows up as a line
of missed black running away from the light (the rings sample with a light above it).

So `refineSteps` checks neighbouring shadow lengths. Where they differ by more than
max(1 mm, 4 px), it bisects the switch along the segment and inserts two points there, a
hair apart, one with each shadow. The wall gets a vertical step at exactly the grazing ray.
`smoothHeights` stops at these breaks and does not smooth across them. Because points are
no longer evenly spaced, strip lengths come from true arc length, not point count.

### Grazing rays

Which side of a boundary point is lit is decided by the boundary's normal toward the black.
The ray is then marched until it actually enters the black before its exit is looked for.

A single fixed step along the ray used to decide this, which failed at grazing angles. A
traced point sits up to about 0.2 px off the true 0.5 line, and at 14° a step barely
crosses it. Lit edges read as facing away and lost their walls.

The same 0.2 px offset leaves a few missed pixels right at tangent points. A grazing ray can
cross the traced wall line just past where the wall ends. Snapping the line onto the edge
(Newton steps on the field) removes those, but it was tried and reverted:

- Snapped line used for the walls: the line follows the bilinear field's pixel-scale kinks.
  Strips trace 5% long again on a binary disc, and the extra curvature noise costs tabs.
- Snapped points used only to compute heights: the wall stands on one line while its
  height is measured from another, which adds slivers everywhere. IoU went down overall.

### Step overlap

At a step, the long side is placed on the exact grazing ray, measured on the field. The wall
beyond the grazed hole ends at a traced point a fraction of a pixel off that edge. Between
those two rays is a hairline strip that neither wall shades. With a directional light the
strip has constant width and runs as far as the long shadow, so it shows up as dotted lines.

`stepOverlapMm` (default 0.5) carries the long side past the step, over the short side. It
applies only where both sides cast a shadow. A step down to zero is where a wall really
ends, and extending that wall would throw its shadow across white.

Measured on a stormtrooper image (not bundled) and the rings fixture, 0.5 mm roughly halves the missed black for
a similar amount of extra shade. At 1 mm and above, the extra shade outgrows the gain.
Extending wall ends instead was also tried: it changed nothing on the stormtrooper, because
the hairline is not on the side the wall end extends toward.

### Diagnosing misses

`core/diagnose.js` walks from each missed pixel back toward the light. It finds the point E
where the ray last enters the black, which is where a wall would have to stand to shade the
pixel. It then names the cause by what stands at E: nothing (and why not), a wall too low,
or a wall tall enough, which leaves a hairline between two walls. The pipeline returns these
causes per pixel and in groups, and the app colors and lists them.

### Inner walls

A wall capped at maxH casts a short shadow, which ends at a tip line inside the black.
`core/innerWalls.js` stands a second wall just behind that line, inside the first shadow.
That wall is fully lit, because the first shadow reaches the floor exactly at the tip, and
its height is measured from where it stands, like any wall's. If it is capped too, the same
step repeats, up to 4 layers.

The path is free. It only has to meet every ray of the capped stretch farther along than
the boundary but no farther than the tip (or a gap opens), and stay in the black. So the tip
line is pulled back by `innerOverlapMm` (default 0.5, `core/innerWalls.js`'s `innerOverlap`;
separate from `stepOverlapMm` above) and simplified. The simplified path is then moved back
toward the light by its worst overshoot past the tip. It is accepted only if every ray
meets it in range and every point of it is black; otherwise the tolerance is halved and it
is tried again.

Inner walls are ordinary runs (`run.inner` = layer): tabs, slots, strips, clash checks and
the shadow check all treat them like any other wall. When the diagnosis walks back from a
miss and meets an inner wall before reaching the boundary, it blames that inner wall.

The caveat: inner walls stand in the black, so their thin top edges can be seen from some
viewing angles.

### Grid inner walls

`core/gridWalls.js` is the alternative to tracing. It uses one global grid across the light,
spaced by how far a max-height wall's shadow reaches, less the overlap:

- directional: lines p = k·S, with S = maxH / tan e − overlap;
- point: circles r_k+1 = r_k · Lz / (Lz − maxH) − overlap.

The grid is global, but coverage still holds: a capped boundary wall's shadow is exactly one
spacing long, so whatever grid line comes next behind it lies inside that shadow.

Grid walls go only into the **deficit**: what the boundary walls would shade at their
needed, uncapped heights (`run.need`, carried from `segments.js`) but don't at their capped
ones. A grid point gets a wall when all of these hold:

- it is black;
- it is clear of every boundary wall, by wallT + slotClear;
- deficit lies along its ray before the next grid line, and before the ray leaves the black.

Skipping a point because it is too close to a boundary wall leaves at most a sliver of
(clear − overlap) unshaded. The marked stretches become walls through `innerWalls.wallAlong`,
the same as traced paths.

### Re-casting the built walls

Two checks take the walls as built (a fixed cut shape) and re-cast them from other lights.
Both run in the worker on the last run's walls (`{type: 'sweep'}`), and the app keeps the
answer on that result.

- **Light tolerance** (`core/lightTolerance.js`): the real light is only ever near the
  design light. A 3 × 3 × 3 grid of point lights (±mm in x, y, z) or 3 × 3 aims (±degrees in
  azimuth, elevation) gives the average shading per pixel and the worst score.
- **Penumbra** (`core/penumbra.js`): a real light has a size. An area light is the mean of
  point lights over it, so the soft shadow is the mean of `renderShadow` over 16 sunflower
  samples of the emitter: a disk of the lamp's diameter, facing the plan's center, or a
  cone of the sun's angular size. `tipBlur` gives the same blur from geometry. A wall's
  base is sharp, and at its shadow's tip the blur across the ray is
  D · d / (Lz − h) for a lamp (d from the wall's top to the tip) and θ · h / sin² e for the
  sun. The harness checks the measured blur against it.

Both judge a shadow with `shadowRender.judgeShadow`: IoU against the black in threshold
mode, and the tone error (blurred to the screen's scale) for a line screen, which has no
black to match.

### Which face is which

Walls run with white (the lit side) on their left. The flat strip is drawn with u
increasing to the right and its top up, which is what you see standing on the wall's right,
in its shadow. So:

- The face up in the cut file is the **shadow face**. Engraving goes there.
- Tabs at the bottom plus the direction of travel fix the orientation, so a strip cannot be
  fitted mirrored. The arrows on the strip and the ground just make this visible.
- Ground labels go on the dark side, `(−ty, tx)`. That is also "down" for text running
  along `(tx, ty)`, so the labels are never mirrored.

### Lengths

A strip is cut as long as its traced boundary, and its tabs must reach slots placed along
the same polyline. If the trace kept the raster's half-pixel staircase, every strip would
come out several percent too long. Smoothing the resampled loop over about a pixel
(`smoothClosed`) removes the staircase: the binary-disc test went from 5% long to 1.2%.

### Bends

Blur and smoothing round every corner over a few pixels. Two chords over a short window
read a 72° corner as 43°. That is why bends are measured as the total turn over a window
wider than the rounding.

## Testing

The tests use DOM-free fixtures (`tests/runner.js`). `maskOf` builds unblurred masks, so a
straight edge lies exactly on a pixel boundary and shadow lengths come out exact. The
acceptance check is `pipeline`: on the samples, the walls' cast shadow matches the black
with IoU above 0.9.

The harness runs on the main thread and cannot wait for the worker, so `tests/ui.js`
(run by `run-ui-tests.ps1`) drives the app itself over the DevTools protocol: the views,
the sweeps, project files and export.

## Deferred and future

The README's *Future features* is the list. In short:

- iterative correction for shadows falling on walls;
- wall thickness on the shadow side;
- tighter nesting than shelf packing;
- join flaps;
- a light holder or alignment jig.
