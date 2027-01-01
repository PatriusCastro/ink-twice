# Architecture

## Shape

    index.html, styles.css
      js/main.js            starts storage, library and editor; remembers the open notebook
      js/ui/                may import core and data
        input.js            pointer events in, intentions out
        editor.js           the open notebook: tools, camera, undo, autosave, chrome
        library.js          the shelf, new notebook, backup and restore
        kit.js, icons.js    small shared pieces
        platform.js         the only file that knows where the app runs
      js/data/              may import core
        store.js            IndexedDB, with a memory fallback
        backup.js           the .inktwice.json format and its validation
        seed.js             sample notebooks drawn as real strokes
      js/core/              imports only core
        ink.js              samples to strokes, strokes to outlines
        render.js           pages to a 2D context
        select.js           eraser and lasso tests
        camera.js           page layout, pan, zoom
        model.js            records, undo history, diff
        geometry.js         maths
      sw.js                 offline cache

## The path of a stroke

1. `input.js` gets a pointer event, decides whether it is pen, palm, finger or mouse, and calls `start`, `move` or `end`.
2. `editor.js` turns screen points into page points through `camera.js`.
3. `StrokeBuilder` smooths each sample and extends one growing `Path2D`.
4. Once per frame the editor fills that path, plus a throwaway tip with predicted points, on the **live** canvas.
5. On lift the builder returns a frozen stroke. The editor appends it to a new `strokes` array, records undo, and paints only that stroke onto the **base** canvas.
6. 500 ms after the last change the page is written to IndexedDB. Hiding the app writes at once.

Two canvases are the key to speed. The base canvas holds everything finished and is rarely redrawn. The live canvas holds only the current gesture.

## Decision log

Add to this list; do not rewrite history.

**D1. Web app first, native later.** The app runs on an iPad from a link today, needs no store review, and suits a JavaScript developer. The cost is real: Safari does not give web pages Pencil double tap, squeeze or barrel roll, and it blocks touch while the pen is down. Phase 9 can replace the canvas with a native one. That is why `core/` never touches the DOM and strokes are stored as plain points.

**D2. Plain JavaScript modules, no framework, no build.** The hard part of this app is a canvas, which a framework does not help with. What you read is what runs on the iPad. Revisit at Phase 4, when folders and search add ordinary screens. If you adopt React and TypeScript then, port `ui/` only and leave `core/` as it is.

**D3. Strokes as filled outlines.** Canvas lines have one width. Pressure needs width to vary along the stroke. See `INK-ENGINE.md`.

**D4. Undo by snapshot.** Strokes are immutable, so "before" and "after" are arrays of shared references and cost almost nothing. `diff()` turns an entry into added and removed ids, which is the message Phase 6 will sync.

**D5. Recall is a layer number, not a second page.** Both passes share coordinates, so Compare is only a drawing mode.

**D6. Whole-page records.** A page and its strokes are one IndexedDB record. Simple, and one page is small. If a page passes about 2 MB, split strokes into chunks.

**D7. All pages of a notebook load when it opens.** Fine for hand-written notebooks. Phase 2 must load lazily, because a PDF can have 500 pages.

## Budgets

| What | Target |
|---|---|
| Work per pen event | under 2 ms |
| Frame while writing | under 8 ms, whatever is already on the page |
| Full redraw, 1,500 strokes | under 16 ms on a recent iPad. Above 13 ms, panning switches to page bitmaps |
| Cold start to first tap | under 1 s from the Home Screen |
| App size | under 300 KB before PDF support |

These are targets, not measurements. Only a real iPad can confirm them.

## Platform facts to respect

Check these again before relying on them; Safari changes yearly.

- Safari added `getCoalescedEvents` in 18.2, and that version reported a wrong `pointerId` inside it. Never filter coalesced events by id. ([Flutter's fix](https://dart.googlesource.com/external/github.com/flutter/engine/+/23447c4674b0837ada66d29099147e05a695cec4))
- Developers report that pen contact blocks touch in WebKit, and touch blocks the pen. Do not design gestures that need both at once. ([Apple forum](https://developer.apple.com/forums/thread/773213))
- Barrel roll is not exposed to web pages; a request is open. ([WebKit bug 296943](https://bugs.webkit.org/show_bug.cgi?id=296943))
- Safari can clear script storage after seven days of use without a visit. Home Screen apps are exempt and have separate storage. ([web.dev](https://web.dev/articles/storage-for-the-web))
- Service workers need https, except on localhost.
