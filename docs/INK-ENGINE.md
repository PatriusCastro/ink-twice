# Ink engine

Files: `core/ink.js`, `core/render.js`, `core/select.js`, `core/shapes.js`, `ui/input.js`, and the stroke methods of `ui/editor.js`.

## From samples to a stroke

For each sample, `StrokeBuilder.add(x, y, pressure, time)`:

1. Ignores movement under 0.12 pt. That is sensor noise.
2. Moves the smoothed point 62% of the way to the raw one. Higher is more faithful, lower is calmer but lags.
3. Moves pressure 30% of the way to its target. A pen's target is its real pressure. A finger or mouse has none, so speed stands in: faster is thinner.
4. Rounds to 0.01 and stores x, y, p.

`finish()` adds the true lift point, because smoothing trails the nib.

A fountain pen has three settings, in `FEEL`. Steadying changes the 62% in step 2, from 85% to 25%. Pressure stretches or flattens the stored pressure about 0.5. Pointed ends fades it in over the first points and, once the pen lifts, out over the last. At its normal settings the pen writes exactly as it did before it had any. See D32.

## From a stroke to pixels

A `Ribbon` joins the midpoints of neighbouring samples with quadratic curves, samples those curves, and writes a disc at each sample and a quad between each pair.

Every disc and quad winds the same way. With a nonzero fill, overlaps add up and can never cancel, so a hairpin turn cannot leave a hole. The usual method, one polygon down the left side and back up the right, fails at exactly those turns. Keep the winding test passing.

**Dashes and dots.** A `Ribbon` may have a dash pattern, from `dashOf()`. It counts how far along the line it is and writes only the pieces that are inked, so the pattern does not depend on speed or on where samples fell, and the live end carries on where the settled part stopped. The stored points are the same as for a solid line: the eraser, the lasso and hold to straighten treat it as one. Erasing part of it starts the pattern afresh on what is left. Shapes write their own pieces, stretched a little so that a closed one shows no seam.

A whole stroke is one path and one fill. That is also why the highlighter does not darken where it crosses itself.

| Tool | Radius from size s and pressure p | Opacity |
|---|---|---|
| fountain | s × (0.2 + 0.62 × p^0.85) | 1 |
| ball | s × 0.42 | 1 |
| marker | s × 0.5 | 0.34, under other ink |

Radii live in `INKS`. A new pen is one new row there, plus an entry in the editor's tool list. Paths are written to any object with `moveTo`, `lineTo` and `arc`, so the PDF writer in `core/pdf-path.js` reuses them.

In a PDF, ink is round-ended lines through the same discs, which fills the same shape in about a tenth of the bytes. A pressure pen becomes a run of lines of slightly different widths. Where such ink is see-through, as in Compare, overlaps would show, so it is written as one filled outline.

## The live tip

`ribbon` grows one `Path2D` that is never rebuilt. Each frame copies it and adds a tip: from the last settled midpoint to the raw nib, then through up to three predicted points. Predictions are never stored.

## Who gets to draw

| Event | Result |
|---|---|
| Pen down | Always the current tool. Cancels any touch in progress, because a palm often lands first |
| Pen's eraser button held | Eraser |
| Touch while the pen is down, or within 450 ms of its lift | Ignored until that finger lifts |
| One finger | Moves the page once a pen has been seen. Before that, it writes. The More menu can force either |
| Second finger during a finger stroke | Discards the stroke and zooms |
| Two-finger tap, under 280 ms and 12 px | Undo |
| Three-finger tap | Redo |
| Mouse | Left draws, middle or Space moves, wheel scrolls, Ctrl or Cmd with wheel zooms |
| System cancels a pen stroke | Keep the ink |
| System cancels a finger stroke | Drop it |
| Tap on a link's arrow, with the pen or a finger | Opens it. Not with the lasso or the erasers, and not within 1.5 s of other ink, when it is the dot of an i |
| Tap on ink while the player is open | Plays from two seconds before it was written. Same limits as a link's arrow. Ink with no sound takes the tap as usual |
| One-finger tap while fingers move the page | Peeks under tape. With the text tool, places or ends text |
| Drag on text with the text tool | Moves it. A tap edits it. Locked text stays, and a tap offers to unlock it |
| Any pointer in Compare | Moves the page |

The stage calls `preventDefault` on touch events. Without that, iPadOS can hold back quick pen taps for Scribble and the text loupe.

## Eraser and lasso

- The eraser is a capsule swept between two samples, so a fast flick cannot jump over a line.
- Whole-stroke mode removes what it touches. Precise mode resamples the stroke every 1 pt, drops samples under the eraser and returns the remaining runs as new strokes.
- On a shape, the precise eraser turns what is left into ballpoint ink. Pictures, text, links and tape are not erased. Pick them up and delete them.
- The lasso passes over locked text. Only a tap picks it up.
- The lasso takes a stroke when at least half its samples are inside the loop, and an object by the same idea.
- A tap is short and never strays 6 px from its start. Comparing only the two ends is wrong: a quick loop ends where it began.
- Both act only on the layer being shown.

## Hold for a clean shape

Rest the pen for half a second at the end of a pen or ballpoint stroke and `recognise(pts)` in `core/shapes.js` looks at it. If it is sure, the stroke becomes a line, arrow, triangle, rectangle or ellipse, which follows the nib until the pen lifts. If not, the ink stays as written. The highlighter does not snap to shapes, see below.

It runs once, after the pen stops, and never while it moves. Every test in it leans towards "not sure", because a wrong guess ruins handwriting. Anything under 42 pt across is left alone: most handwriting is smaller, and an O must stay an O.

Measured on writers kept out of the tuning: 90% or more of each shape snaps, and none of 1,290 words did at any of three sizes. `tests/strokes.json` holds a random draw from those writers. The words are real single letters by one writer, joined into one stroke, because no open set of whole words had pen paths. Sources:

- [$1 Unistroke Recognizer](https://depts.washington.edu/acelab/proj/dollar/index.html) gesture logs, University of Washington.
- [Quick, Draw!](https://github.com/googlecreativelab/quickdraw-dataset), Google, CC BY 4.0. Scaled and thinned here.
- UJI Pen Characters, version 2, from the UCI Machine Learning Repository.

## Straight highlighting

Hold the highlighter still for half a second and, if the stroke was meant to be straight, a straight one takes its place. Its end then follows the pen. Set to Always, the same happens each time the pen lifts. `lineOf(pts)` in `core/shapes.js` decides, for the highlighter and for lines drawn with a pen. A hand shakes, bows from the wrist, and hooks as it lands. So it steps along the stroke 4 pt at a time, in which a shake adds no length, fits a line through all of it, and judges only what is between the ends: hardly longer than the line, and never further from it than 7% of its length, or 18 pt. The line is level if it is within 4 degrees. Curves, waves, loops and dots stay as drawn. Ruler lines are left alone. Test any change with strokes that shake: clean ones hid that slow lines never straightened.

## The ruler

Ink that starts close beside the ruler runs straight along its edge. The ruler is an element above the canvas, and its edge is two numbers worked out when it is moved, so following it costs the pen a few sums and no layout reads.

## Drawing a page

`eachThing` decides what a view shows, in what order and colour. The screen and the PDF export both use it. `drawInk(ctx, page, { mode, hide, view })` skips what is outside `view`, draws from back to front as in `DATA-MODEL.md`, and caches each stroke's `Path2D` in a `WeakMap`.

A PDF background is drawn between paper and ink from `ui/backdrop.js`. It is never drawn in From memory. Each page near the screen has one whole bitmap. Past that sharpness, the visible part gets a patch when movement stops. Bitmaps are made in PDF.js's own worker, and no new one starts while the pen is down.

If the last full redraw took over 13 ms, panning and zooming draw a 900 px bitmap of each page instead. The sharp version returns when the movement ends.

## Things that look like improvements and are not

- Simplifying points on save. It saves space and flattens handwriting.
- Redrawing the base canvas after every stroke. It works until the page is full.
- Drawing predicted points into the saved stroke. They are guesses.
- Reading element sizes during a stroke. Use the cached `rect`.
