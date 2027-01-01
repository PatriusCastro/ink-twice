# Architecture

## Shape

    index.html, styles.css
      js/main.js            starts storage, library and editor; remembers the open notebook
      js/ui/                may import core and data
        input.js            pointer events in, intentions out
        editor.js           the open notebook: tools, camera, undo, autosave, chrome
        library.js          the shelf, folders, tags, the bin, import, backup and restore
        find.js             search results, and the marks on what was found
        backdrop.js         PDF pages as bitmaps, within a byte budget
        pictures.js         takes pictures in, and keeps them as bitmaps within a byte budget
        sound.js            recording, the player, and which ink the sound has reached
        ruler.js            the ruler on screen, and the edge ink follows
        files.js            the progress dialog, and handing over finished files
        art.js              cover pictures and the pens in the tray, as SVG
        kit.js, icons.js    small shared pieces
        platform.js         the only file that knows where the app runs
      js/data/              may import core
        store.js            IndexedDB, with a memory fallback
        backup.js           the .inktwice.zip format and its validation
        zip.js              a small zip writer and reader
        files.js            file records for PDFs and pictures, PDF to pages, text for search
        pdf.js              reads PDFs, through PDF.js
        export.js           writes PDFs, through pdf-lib
        search.js           gathers every readable word into the search index
        sound.js            recordings in pieces, joined when they end or after a crash
        recognise.js        where a handwriting engine will plug in. None does yet
        seed.js             sample notebooks drawn as real strokes
      js/core/              imports only core
        ink.js              samples to strokes, strokes to outlines
        render.js           pages to a 2D context
        select.js           eraser and lasso tests
        objects.js          text boxes, pictures, shapes, tape and links: making, moving, hit tests
        shapes.js           turns a rough stroke into a clean shape, or declines
        text.js             where lines break
        sound.js            ties clock time to time in a recording, across pauses
        search.js           loose matching, ranking, and finding the words on a page
        camera.js           page layout, pan, zoom
        model.js            records, undo history, diff
        geometry.js         maths
        pdf-path.js         a stand-in for a 2D context that writes PDF operators
      vendor/               PDF.js 6.5.438 (legacy build) and pdf-lib 1.17.1, unchanged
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

**D8. Pages load lazily. Replaces D7.** A notebook opens as sizes only, read from the `bySize` index without touching ink. Ink loads for visible pages and one each side, and is let go three pages away, unless it is unsaved, selected or held by undo.

**D9. PDF.js, vendored.** It is the one PDF renderer that runs in every browser. The legacy build, because older iPads lack what the modern one needs. It loads only when a PDF is opened, and draws in its own worker, so it does not compete with the pen. It adds about 3.5 MB to the offline cache.

**D10. pdf-lib, vendored, for export.** Writing into someone else's PDF means reading its structure and copying fonts and pictures. That is a library's job. It has had no release since 2021, so if it cannot open a file, as with one protected against editing, the PDF page goes in as a 200 dpi picture and the ink stays vector.

**D11. The PDF is hidden in From memory.** Its text is what you are trying to recall. Exports of that pass leave it out too.

**D12. Exported ink is lines, not discs.** The plan was four curves per disc. A full page came to 4 MB. Lines through the same points come to under 0.4 MB and match the screen at 400%. See `INK-ENGINE.md`.

**D13. Objects have no `z`.** The plan gave each object a number for its depth. The kind decides the layer and the array decides the rest, as with strokes. One rule, and nothing to keep in step.

**D14. Shapes are stored as corners, not a frame.** A line has no useful height, and a turned rectangle is just four points. Moving, scaling and turning a shape is the same sum as for ink.

**D15. Text is Arial or Helvetica, with no font file.** The two have the same widths, and Helvetica is built into every PDF reader. So lines break alike on screen and on paper, text in an exported PDF can be searched, and nothing is added to the app. Letters Helvetica lacks, such as Greek, Chinese or emoji, go into the PDF as a picture of that text box.

**D16. Opening tape is an edit.** A peek is saved and can be undone. It costs one undo step, and the tape is as you left it when you come back.

**D17. Pictures are made smaller on the way in.** They are redrawn at no more than 2,048 px, as JPEG, or PNG if see-through. That also removes the place and camera details a photo carries.

**D18. D2 still holds after folders and search.** Checked at Phase 4, as D2 asked. The library is one file that redraws the shelf from what is stored, and nothing on it has state that must survive a redraw. A framework would add a build step and a second way to do things, and would solve nothing we have. Look again at Phase 7, when other people's changes arrive while you look.

**D19. Bookmarks and the outline are one list on the notebook.** The plan put a bookmark on the page. A list on the notebook opens without loading pages, holds PDF headings too, and survives reordering because it names pages by id. Level 0 is a bookmark. Levels 1 to 4 are headings.

**D20. The search index is made in memory, not stored.** The plan had a table of index entries. What is stored instead is each page's typed words, beside the page. The index is built from those, the PDF texts and the titles, so it can never disagree with the notes and needs no repair. 200 notebooks with 4,720 pages take about 0.6 s in Chrome on a PC, and each search about 10 ms. Walking an IndexedDB index is slow in WebKit, so that happens once a visit, when the app is idle, and `save()` keeps the answer current.

**D21. No handwriting engine is connected.** `recognise.js` has the interface, a `none` engine, and the rule that an engine which is not private never runs without consent. Before one is chosen, test each candidate on ten real pages and write the results here. The choice is the owner's.

**D22. A link is an object.** It is a frame with an arrow, lying over what it links. So it moves, copies, undoes and exports like everything else. Only the arrow opens it, so writing over linked ink is safe. It opens web addresses only if they are http or https, checked when typed and again when restored from a backup.

**D23. Folders have no order of their own.** They sort by name. The plan's `order` field would need a way to drag folders about, which nobody has asked for.

**D24. Sound is saved in pieces, then joined.** A piece goes to storage every two seconds, with the recording's times as they are then. At the end the pieces become one file. If the app dies, the next start joins what is there. A browser lock keeps a second tab from joining a recording that still runs.

**D25. MP4 first, WebM second.** Every iPad plays AAC in MP4, whoever recorded it. Chrome's MP4 also says how long it is and plays when cut short, which its WebM does not.

**D26. The sound decides how long it is.** Two clocks drift, and a pause takes a moment to bite. So when a recording is opened, its times are stretched to fit the real length of the sound. A large difference means the end is missing, and then only the end is cut. Nothing corrected is saved. The clock starts when the app calls `start()` or `resume()`, not at the browser's event. Measured in Chrome: the sound begins within 15 ms of the call, while the event waits for a busy page, and each late event would add up.

**D27. Losing the microphone ends the recording, out loud.** In a Home Screen app, WebKit has stopped the microphone when the app leaves the screen. ([WebKit bug 236509](https://bugs.webkit.org/show_bug.cgi?id=236509)) The app cannot prevent that. It keeps the screen awake, notices when sound stops coming for ten seconds, saves, and asks whether to record again. A call that only borrows the microphone pauses instead.

**D28. A stored file is always its own copy.** Found in Phase 5: WebKit on Windows, given a slice of a picked file to store, kept the whole file. A PDF restored from a backup became the entire backup. `fileRecord()` now copies the bytes first. Never store a slice.

## Budgets

| What | Target |
|---|---|
| Work per pen event | under 2 ms |
| Frame while writing | under 8 ms, whatever is already on the page |
| Full redraw, 1,500 strokes | under 16 ms on a recent iPad. Above 13 ms, panning switches to page bitmaps |
| Cold start to first tap | under 1 s from the Home Screen |
| App size | under 300 KB, not counting `vendor/` |
| PDF bitmaps | 96 MB in all, 20 MB for one whole page |
| Picture bitmaps | 64 MB in all |
| Sound | about 30 to 45 MB an hour |
| Search results after a key | under 200 ms with 200 notebooks |
| Covers on the shelf | only those near the screen. 13 MB for 200 notebooks |

These are targets, not measurements. Only a real iPad can confirm them.

## Platform facts to respect

Check these again before relying on them; Safari changes yearly.

- Safari added `getCoalescedEvents` in 18.2, and that version reported a wrong `pointerId` inside it. Never filter coalesced events by id. ([Flutter's fix](https://dart.googlesource.com/external/github.com/flutter/engine/+/23447c4674b0837ada66d29099147e05a695cec4))
- Developers report that pen contact blocks touch in WebKit, and touch blocks the pen. Do not design gestures that need both at once. ([Apple forum](https://developer.apple.com/forums/thread/773213))
- Barrel roll is not exposed to web pages; a request is open. ([WebKit bug 296943](https://bugs.webkit.org/show_bug.cgi?id=296943))
- Safari can clear script storage after seven days of use without a visit. Home Screen apps are exempt and have separate storage. ([web.dev](https://web.dev/articles/storage-for-the-web))
- Service workers need https, except on localhost.
