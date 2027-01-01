# Ink engine

Files: `core/ink.js`, `core/render.js`, `core/select.js`, `ui/input.js`, and the stroke methods of `ui/editor.js`.

## From samples to a stroke

For each sample, `StrokeBuilder.add(x, y, pressure, time)`:

1. Ignores movement under 0.12 pt. That is sensor noise.
2. Moves the smoothed point 62% of the way to the raw one. Higher is more faithful, lower is calmer but lags.
3. Moves pressure 30% of the way to its target. A pen's target is its real pressure. A finger or mouse has none, so speed stands in: faster is thinner.
4. Rounds to 0.01 and stores x, y, p.

`finish()` adds the true lift point, because smoothing trails the nib.

## From a stroke to pixels

A `Ribbon` joins the midpoints of neighbouring samples with quadratic curves, samples those curves, and writes a disc at each sample and a quad between each pair.

Every disc and quad winds the same way. With a nonzero fill, overlaps add up and can never cancel, so a hairpin turn cannot leave a hole. The usual method, one polygon down the left side and back up the right, fails at exactly those turns. Keep the winding test passing.

A whole stroke is one path and one fill. That is also why the highlighter does not darken where it crosses itself.

| Tool | Radius from size s and pressure p | Opacity |
|---|---|---|
| fountain | s × (0.2 + 0.62 × p^0.85) | 1 |
| ball | s × 0.42 | 1 |
| marker | s × 0.5 | 0.34, under other ink |

Radii live in `INKS`. A new pen is one new row there, plus an entry in the editor's tool list. Paths are written to any object with `moveTo`, `lineTo`, `arc` and `closePath`, so a PDF writer can reuse them.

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
| Any pointer in Compare | Moves the page |

The stage calls `preventDefault` on touch events. Without that, iPadOS can hold back quick pen taps for Scribble and the text loupe.

## Eraser and lasso

- The eraser is a capsule swept between two samples, so a fast flick cannot jump over a line.
- Whole-stroke mode removes what it touches. Precise mode resamples the stroke every 1 pt, drops samples under the eraser and returns the remaining runs as new strokes.
- The lasso takes a stroke when at least half its samples are inside the loop.
- Both act only on the layer being shown.

## Drawing a page

`drawInk(ctx, page, { mode, hide, view })` skips strokes outside `view`, draws highlighter first, and caches each stroke's `Path2D` in a `WeakMap`.

If the last full redraw took over 13 ms, panning and zooming draw a 900 px bitmap of each page instead. The sharp version returns when the movement ends.

## Things that look like improvements and are not

- Simplifying points on save. It saves space and flattens handwriting.
- Redrawing the base canvas after every stroke. It works until the page is full.
- Drawing predicted points into the saved stroke. They are guesses.
- Reading element sizes during a stroke. Use the cached `rect`.
