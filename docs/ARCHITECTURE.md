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
        account.js          signing in, the account page, making share links
        viewer.js           a notebook someone shared, to look at
        tabs.js             the open notebooks, and going from one to another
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
        sync.js             sends changes out and takes in those from other devices
        seed.js             sample notebooks drawn as real strokes
      js/core/              imports only core
        ink.js              samples to strokes, strokes to outlines
        render.js           pages to a 2D context
        colour.js           contrast, page lines and the screen colour
        select.js           eraser and lasso tests
        objects.js          text boxes, pictures, shapes, tape and links: making, moving, hit tests
        shapes.js           turns a rough stroke into a clean shape, or declines
        text.js             where lines break
        sync.js             how devices agree: ops, merging, and what changed on a page
        check.js            rebuilds everything that comes from outside: backups, and ops from other devices
        sound.js            ties clock time to time in a recording, across pauses
        search.js           loose matching, ranking, and finding the words on a page
        camera.js           page layout, pan, zoom
        model.js            records, undo history, diff
        geometry.js         maths
        pdf-path.js         a stand-in for a 2D context that writes PDF operators
      vendor/               PDF.js 6.5.438 (legacy build) and pdf-lib 1.17.1, and the Gabarito and Kalam fonts, unchanged
      sw.js                 offline cache
    server/                 may import app/js/core. Needs npm install, see its README
      app.js                every route: accounts, sync, files, share links, and the app itself
      storage.js            signed addresses for a bucket, or a folder while developing
      main.js, schema.sql   settings and start, and the tables

## The path of a stroke

1. `input.js` gets a pointer event, decides whether it is pen, palm, finger or mouse, and calls `start`, `move` or `end`.
2. `editor.js` turns screen points into page points through `camera.js`.
3. `StrokeBuilder` smooths each sample and extends one growing `Path2D`.
4. Once per frame the editor fills that path, plus a throwaway tip with predicted points, on the **live** canvas.
5. On lift the builder returns a frozen stroke. The editor appends it to a new `strokes` array, records undo, and paints only that stroke onto the **base** canvas.
6. 500 ms after the last change the page is written to IndexedDB. Hiding the app writes at once.

## The path of a change to another device

1. `save()` writes the page and lists it as waiting, in one transaction. Nothing else happens while the pen is in use.
2. About 2.5 seconds later, with the pen up, `settle()` in `data/sync.js` compares the page with its marks. New ink becomes ops with a clock, and they go into the outbox.
3. The ops go to `POST /api/sync`. The answer holds what other devices did since last time. Files go straight to storage, and only before the first op that needs them.
4. `settle()` runs again. It stamps anything new here first, merges what came, writes the pages and empties the outbox of what was confirmed.
5. If the notebook is open, the editor takes the change in when the pen is up. Its own unsaved ink stays.

If anything fails in between, the outbox still has the ops. Sending one twice does nothing.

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

**D15. Text is Arial or Helvetica, with no font file.** (D31 adds more fonts.) The two have the same widths, and Helvetica is built into every PDF reader. So lines break alike on screen and on paper, text in an exported PDF can be searched, and nothing is added to the app. Letters Helvetica lacks, such as Greek, Chinese or emoji, go into the PDF as a picture of that text box.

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

**D29. The newest change wins, for ink too.** Each op has a clock one higher than any its device has seen. Undoing a deletion is just a newer op, so ink keeps its id. The plan had undo give ink a new id, which would have broken undo history. An op is known by its device and clock, so it needs no id of its own, and page order is a field like any other.

**D30. Changes are measured against what the window last saw.** Comparing an open page with the stored one would make ink that had just arrived from another device look deleted. See `inkChange()` in `core/sync.js`.

**D31. Four fonts to type in.** Sans, serif and typewriter are families that every system has with the same letter widths (Arial, Times, Courier and their look-alikes). So D15 still holds for them: lines break alike everywhere, and a PDF has real text. Handwritten is Kalam (SIL Open Font License), 45 KB in `vendor/kalam`, Latin letters only. PDF readers do not have it, so it is exported as a picture.

**D32. Pen settings shape the pressure that is stored.** A stroke has no record of how the pen was set. So it draws the same on every device and version, and changing the pen never changes old ink.

**D33. A page's size is its own, and never smaller than what is on it.** So changing it cannot put ink out of sight.

**D34. The server is Node with PostgreSQL, and two packages.** Ops need strict order and transactions, which PostgreSQL gives. `pg` talks to it, and `@simplewebauthn/server` checks passkeys, which nobody should write by hand. Everything else is Node itself. The app still has no dependencies. No host is chosen: any machine with Node, PostgreSQL and a bucket that speaks S3 will do.

**D35. The server serves the app, and the session is a cookie.** With one address, the session can be a cookie that no script can read, and no other site can use. Requests that change something must also come from our own origin. Session, code and share tokens are stored only as hashes.

**D36. A code in the email, beside the link.** On an iPad a link in an email opens Safari, never the Home Screen app, and the two share nothing. So the email has six digits to type in the app. They work once, for 15 minutes, with five tries. A link opened where it was not asked for shows whose account it is before anything is sent, since it might be someone else's.

**D37. Every record has a revision, and an old copy is refused.** Before, the last window to save a page won, and sync would have sent that loss to every device. Now `save()` throws `Stale`, the editor takes in the newer page and repeats its own changes on top. Undo also repeats only its own change, so it never takes back ink from another device. Revisions sit in one record for each notebook, since one for each page made a 60-page import three times slower in WebKit.

**D38. `pageIds` stays.** The roadmap would have replaced it with an `order` on each page. Places do travel as a number for each page, `rank`, but on the device the list is worked out from them. So no old notebook had to be rewritten, and everything that reads `pageIds` still works.

**D39. Writing beats deleting a page.** If a page is deleted on one device while another writes on it, without having seen each other, the page comes back with everything on it. Deleting again is easy. Lost ink is not.

**D40. Files are kept once for each person, never across people.** Sharing one copy between accounts would save space, but it would also tell anyone who asks whether somebody else has a certain file.

**D41. A share shows less than the owner sees.** The server leaves out erased ink, deleted pages, recordings, tags, folder names and everything written from memory. The viewer keeps nothing on the device it runs on. It asks again every 20 seconds, so a link that is turned off goes blank by then.

**D42. The first recording of a visit starts late, and the clock knows.** Adds to D26. In Chrome the first `start()` after the app opens takes 0.8 to 0.9 seconds to begin, and later ones about 20 ms. Nothing said in that gap is recorded. Ink used to be that far off, because a missing start looked like a missing end. Now the clock moves to the start event, but only as far as the page was free to hear it, see `Wait` in `core/sound.js`. Measured after: within 0.1 seconds, on a busy page too. Safari may send its event at another moment, so check 45 in `IPAD-TEST.md` matters.

**D43. D42 was wrong about the cause.** The late start came from the simulated microphone in the tests, which is made with Web Audio and takes up to a second to wake. With Chrome's own test microphone every recording begins at once, also the first one and after a rest, and about 50 ms is missing in all. So no words are lost at the start, and nothing needs warming up. The clock still follows the start event, as a guard for a microphone that delivers late, such as a Bluetooth one may. That case is not tested. When testing with a Web Audio microphone, let it run for two seconds first.

**D44. The app's own font comes with it.** Gabarito used to load from Google at every start, and nothing was drawn until that answered. The offline cache never kept it. With a server that hung for 6 seconds, the first paint took 6.1 seconds. Now it takes 0.1. The app asks nothing of any other site.

**D45. Late frames decide when paper is too full to redraw while it moves.** Timing the drawing calls missed it, because the work happens later, on the graphics side. So full pages were redrawn on every frame of a pan or zoom. `Pace` in `core/camera.js` watches the frames, and after three late ones in a row such pages move as bitmaps. It learns for each visit, on each device. Drawing bends as wedges instead of discs was tried too. It saved 12 to 20%, which is not worth a change to how ink looks.

**D46. No `closePath()` in outlines.** A fill closes its pieces anyway, and Chrome measures the whole path at every call, so a long stroke cost far more than it should. Every pixel stays the same. WebKit gains little.

**D47. WebKit on Windows is no guide to storage speed.** There every record written takes one clock tick of 15.6 ms, in an empty database too. So 60 pages take a second there, and 4 ms in Chrome. Judge that on an iPad.

**D48. Column lines are part of the paper's name.** A paper is one word, such as `grid-2`, or `grid-2/#d4145a/2.5` when its lines have a colour and width of their own. A field beside it would need care in some fifteen places: storage, sync, merging, backup, undo, new pages and the viewer. Forgetting one would lose the choice. `readPaper()` and `isPaper()` in `core/model.js` are the only code that knows the form.

**D49. One notebook is in memory, however many tabs are open.** Going to another tab saves and closes the one you leave, then opens the next from storage. Memory stays small on an iPad. The cost: undo starts afresh after a switch. If saving fails, the switch does not happen, so the ink stays on screen. Which notebooks are open, the screen colour and the space between pages belong to the device and do not sync.

**D50. The app is hosted on Vercel, by itself.** `app/` goes up as plain files to ink-twice.vercel.app, with no build. `app/vercel.json` sends the same safety headers as `server/app.js`: change both together. There is no sync there, because `server/` is not hosted yet. Notebooks belong to the address they were made at, so the address should not change.

**D51. A new version waits until the app is closed.** `sw.js` does not call `skipWaiting`. It used to, and then deleted the old files while an open page could still be loading them, so the page could mix two versions. Now the new files download beside the old ones and take over when every page of the app is closed. A reload alone does not update it.

**D52. A broken line is a solid one drawn with gaps.** A stroke keeps every point and a `dash` field, and only the outline leaves gaps. Storing each dash as a stroke would have been less code to draw, but one line would then be forty things to pick up, undo and sync.

**D53. The app reads the clipboard only when Paste is tapped.** So it cannot know beforehand whether there is a picture, and Paste is always shown. A picture there wins over what was copied in the app, because copying in the app puts words on the clipboard.

**D54. Update now saves, hands over and reloads.** Adds to D51. The page covers itself, saves, and asks the waiting worker to take over, then reloads at once, so it never runs on mixed files. The worker refuses while the app is open in a second tab, because that one could mix. Nothing updates while recording, or if the last changes cannot be saved. The app looks for a new version when it opens and each time it comes back to the front.

## Budgets

| What | Target |
|---|---|
| Work per pen event | under 2 ms |
| Frame while writing | under 8 ms, whatever is already on the page |
| Full redraw, 1,500 strokes | under 16 ms on a recent iPad. Above 13 ms, or after late frames, panning switches to page bitmaps, see D45 |
| Cold start to first tap | under 1 s from the Home Screen |
| App size | under 300 KB, not counting `vendor/`. **Missed: 442 KB, 140 KB as sent when compressed** |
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
