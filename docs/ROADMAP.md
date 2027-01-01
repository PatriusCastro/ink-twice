# Roadmap

Nine phases. Each one ends with something usable and can be given to a coding agent by itself. Read `CLAUDE.md` first.

| Phase | Result | Depends on |
|---|---|---|
| 1. Ink | Write, erase, move, recall, save. **Built** | |
| Gate | Hand test on a real iPad. Stay on the web, or do Phase 9 next | 1 |
| 2. PDFs | Import, annotate, export. **Built** | 1 |
| 3. Objects | Text, pictures, shapes, tape. **Built** | 1 |
| 4. Find | Folders, tags, outline, search. **Built**, without handwriting | 2, 3 |
| 5. Sound | Recording tied to ink. **Built** | 1 |
| 6. Sync | Accounts, devices, share links. **Built**, not hosted yet | 2, 3, 4 |
| 7. Together | Live editing, whiteboards, typed documents | 6 |
| 8. Study | Review schedule, AI marking, summaries | 4, and 6 for AI |
| 9. Native | App Store app, full Apple Pencil support | Gate |

Phases 3 and 5 can swap. Do not start 6 before the data model has settled, since every later change to it will need a server migration too.

---

## Phase 1. Ink (built)

**What exists.** Library with covers drawn from the first page, new, quick note, duplicate, delete with undo, backup and restore. Fountain pen, ballpoint, highlighter, two erasers, lasso with move, scale, recolour, copy and paste. Undo and redo, zoom, glide, palm rejection. Five papers, three tones, four sizes. Pages panel with reorder. Notes, From memory and Compare. Autosave, offline, Home Screen install. Save a page as a picture.

**Known limits.** Not yet tested on a physical iPad. Selections stay on their page. Undo history ends when the notebook closes.

---

## Phase 2. PDFs (built)

**Known limits.** Not yet tested on a physical iPad. PDFs protected against editing export as pictures under the ink. Some Chinese, Japanese and Korean PDFs need the network the first time. Safari's private browsing cannot keep PDFs. Links inside a PDF are not used yet. The plan below is as written before building. Where the result differs, see D8 to D12 in `ARCHITECTURE.md`.

**Goal.** Open a PDF, write on it, and get back a PDF that any reader shows correctly.

**Why now.** It is the most common reason people open a notes app, and it forces lazy loading, which everything after it needs.

**Build**

1. Import from a file picker and by dropping a file on the shelf. A PDF becomes a notebook, one page per PDF page, at the PDF's own sizes. Also allow "Insert PDF pages here" in an open notebook.
2. Render backgrounds with PDF.js, vendored into `app/vendor/` and cached by the service worker. Use its worker.
3. Lazy pages. Keep page sizes in memory for layout. Load strokes and render backgrounds only for visible pages and one each side. Keep a byte budget for bitmaps, not a page count.
4. At high zoom, render only the visible part of the PDF page again when movement stops. Show the soft bitmap until it is ready.
5. Export one page, a range or the notebook. Options: notes, from memory, or both. Vector ink, not screenshots.
6. Keep each page's extracted text and positions for Phase 4.

**Data**

```ts
// IndexedDB version 2 adds store "files"
type FileRecord = { id: string; kind: 'pdf' | 'image' | 'audio'; name: string; type: string; bytes: Blob; sha256: string };
// Page gains:
background?: { kind: 'pdf'; fileId: string; index: number; rotate: 0 | 90 | 180 | 270 };
```

Several pages share one `FileRecord`. Delete it only when no page in any notebook refers to it. Backups must include files: move to a zip with `data.json` and a `files/` folder, and keep reading the old JSON backups.

**Interfaces**

```ts
// data/pdf.js
openPdf(blob): Promise<{ count: number; size(i): { w, h }; render(i, canvas, scale, clip?): Promise<void>; text(i): Promise<TextRun[]>; close(): void }>
// core/pdf-path.js: an object with moveTo, lineTo, arc and closePath that writes PDF operators
// data/export.js
exportPdf(book, pages, { range, pass: 'notes' | 'memory' | 'both' }): Promise<Blob>
```

**Traps**

- PDF y runs up and the page may have a crop box and rotation. Test pages rotated 90 and 270 degrees.
- Approximate each disc with four cubic curves. Keep the winding direction and use the nonzero fill operator.
- Highlighter needs an opacity state and must be drawn before other ink.
- iPad Safari limits total canvas memory. Set a canvas's width and height to 0 before dropping it.
- Password-protected, damaged and 500-page files need clear messages, and progress with Cancel.

**Accept when**

- [ ] A 300-page PDF shows its first page within 2 s on a recent iPad and scrolls without blank pages lasting over 1 s.
- [ ] (Chrome and WebKit done) An exported page opens in Files, Preview and Chrome with ink in the right place, including rotated pages.
- [ ] Exported ink is still sharp at 800% zoom.
- [ ] Memory stays steady while scrolling 300 pages down and up.
- [x] A version 1 database and a version 1 backup both open with nothing lost.

**Not in this phase.** Filling in PDF forms, signatures, editing PDF text, reading text from scans.

**Prompt**

> Read CLAUDE.md and every doc it lists, then docs/ROADMAP.md, Phase 2. Before coding, write a short plan covering the database migration, the lazy page loader and its byte budget, and the PDF path writer. Build in this order: migration with tests, lazy loading for existing notebooks, import and rendering, export. Run npm test after each. Finish with the acceptance list marked done, not done, or needs a real iPad.

---

## Phase 3. Objects (built)

**Known limits.** Not yet tested on a physical iPad. Shapes have no fill. The highlighter straightens lines but does not snap to shapes. Tape in an exported PDF covers what is under it but does not remove it, so do not use it to hide secrets. The plan below is as written before building. Where the result differs, see D13 to D17 in `ARCHITECTURE.md`.

**Goal.** Put things other than ink on a page, and treat them like ink.

**Build**

1. **Text boxes.** Tap with the text tool and type. Font size, colour, bold, alignment. Scribble works because it is a real text field while editing.
2. **Pictures.** From Photos, the camera through the file picker, paste or drop. Resize, rotate, crop. Shrink to 2,048 px on the long side before storing.
3. **Shapes.** Draw and hold still for half a second. Lines, arrows, rectangles, ellipses and triangles snap to a clean version, which stays adjustable until the pen lifts.
4. **Tape.** An opaque strip that hides what is under it. Tap to peek, tap to cover. Useful for self-testing with single facts.
5. **Ruler and laser pointer.** The laser's trail fades and is never saved.
6. **One selection.** The lasso picks up strokes and objects together. Add rotation.

**Data**

```ts
// Page gains objects: PageObject[], default []
type PageObject = { id: string; layer: 0 | 1; z: number; frame: { x, y, w, h, angle } } & (
  | { type: 'text'; text: string; style: { size, color, bold, align } }
  | { type: 'image'; fileId: string; crop: [x0, y0, x1, y1] }
  | { type: 'shape'; shape: 'line' | 'arrow' | 'rect' | 'ellipse' | 'triangle'; pts: number[]; color: string; size: number; fill?: string }
  | { type: 'tape'; color: string; open: boolean });
```

Order from back to front: paper or PDF, pictures, highlighter, shapes and ink, text, tape.

**Interfaces**

```ts
// core/shapes.js, pure
recognise(pts: number[]): { shape, pts, confidence: number } | null   // null when unsure
```

**Traps**

- A recogniser that guesses is worse than none. Handwriting that pauses must not turn into ellipses. Return `null` below the confidence limit, and collect real samples as tests.
- Canvas text and on-screen text break lines differently. Measure and break lines in one function and use it for the editor, the canvas and the PDF.
- Undo entries must now snapshot strokes and objects together.

**Accept when**

- [x] (On public samples, not yet your own Pencil) 20 hand-drawn samples of each shape snap correctly at least 18 times, and 50 samples of ordinary words never snap.
- [x] A lasso around a picture, a text box and ink moves, scales, rotates, copies and undoes as one.
- [x] Everything appears in PDF export and in covers.
- [x] Objects respect Notes, From memory and Compare.

**Not in this phase.** Sticker shops, connectors that follow shapes, tables.

**Prompt**

> Read CLAUDE.md and its docs, then docs/ROADMAP.md, Phase 3. Start with the object model, undo and combined selection, with tests. Then add text, pictures, shapes and tape, one at a time, each working in the editor, the cover and PDF export before the next begins.

---

## Phase 4. Find (built)

**Known limits.** Not yet tested on a physical iPad. Handwriting and scanned PDFs cannot be searched until an engine is chosen, see D21. PDFs imported before this phase have no outline unless imported again. A link stays where it is if you move only what it links, so lasso both. A word split by a hyphen at the end of a PDF line is not joined. The first search of a visit waits while the index is made. The plan below is as written before building. Where the result differs, see D18 to D23 in `ARCHITECTURE.md`.

**Goal.** Get back to any page in under ten seconds.

**Build**

1. Folders, one level deep to start, with drag to file. Tags. Favourites. Sort by name or date. A bin that empties after 30 days and replaces immediate deletion.
2. Bookmarks on pages and an outline per notebook. Import the outline of a PDF.
3. Links from a selection to another page or a web address.
4. Search across titles, typed text, PDF text and handwriting. Results show a cropped picture of the match and open the page with it marked.
5. Handwriting recognition behind one interface, so the engine can change.

**Recognition options**

| Option | For | Against |
|---|---|---|
| Vision model through your server | Reads messy writing and many languages, little code | Costs per page, sends notes off the device, needs consent |
| On-device model in the browser | Private, works offline | Large download, weaker on real handwriting, slow on older iPads |
| Apple's on-device recognition through the native shell | Private, fast, free to run | Needs Phase 9 |

Start with the interface and a no-op engine, so the rest of search ships without it. Before choosing, test each candidate on ten real pages and record the results in the decision log.

**Data and interfaces**

```ts
type Folder = { id: string; name: string; order: string };
// Notebook gains folderId?, tags: string[], favourite: boolean, deletedAt?: number
// Page gains bookmark?: string
type IndexEntry = { pageId: string; source: 'title' | 'text' | 'pdf' | 'ink'; text: string; boxes: [x0, y0, x1, y1][]; inkVersion: string };
// data/recognise.js
interface Recogniser { id: string; private: boolean; read(page: Page): Promise<{ text: string; box: number[] }[]> }
```

`inkVersion` is a hash of the page's stroke ids. Re-read a page only when it changes, when the app is idle, and never while someone is writing.

**Traps**

- People search for what they meant to write. Match loosely: ignore case and accents, and allow one wrong letter in words of five or more.
- Filipino and English mix in one sentence. Test with that.
- Anything that leaves the device needs a clear choice beforehand, off by default.

**Accept when**

- [ ] (Chrome and WebKit on a PC done, under 50 ms once the index is ready) With 200 notebooks, typing shows results within 200 ms.
- [x] Tapping a result opens the page with the match in view.
- [x] With recognition off, nothing is sent anywhere.
- [x] Deleting, restoring and emptying the bin never leaves stray pages or files.

**Not in this phase.** Turning handwriting into typed text in place, smart folders.

**Prompt**

> Read CLAUDE.md and its docs, then docs/ROADMAP.md, Phase 4. First decide whether D2 (no framework) still holds for the library screens and write the decision down. Then build folders and the bin, bookmarks and outline, and the search index with titles, text and PDFs. Add the Recogniser interface with a no-op engine. Do not connect a paid service until I choose one.

---

## Phase 5. Sound (built)

**Known limits.** Not yet tested on a physical iPad. The app must stay on the screen while it records, see D27. Leaving the notebook ends the recording and saves it. Only ink is tied to sound: typed text, shapes and pictures have no time of their own. While playing, the page does not turn by itself. The app is now about 336 KB, over its 300 KB target. The plan below is as written before building. Where the result differs, see D24 to D28 in `ARCHITECTURE.md`.

**Goal.** Record a lecture while writing. Later, tap a word and hear what was being said.

**Build**

1. Record, pause and stop from the top bar, with a clear red state and elapsed time.
2. During playback, ink written later than the current moment is pale, and darkens as the audio reaches it.
3. Tap a stroke to jump to two seconds before it was written.
4. Several recordings per notebook, each with a name, a length and a delete button. Speeds from 0.75 to 2.
5. Write audio to storage in chunks every few seconds, so a crash loses seconds, not an hour.

**Data**

```ts
type Recording = { id: string; notebookId: string; fileId: string; name: string; started: number; spans: { at: number; offset: number; length: number }[] };
```

Strokes already carry `t`. `spans` maps clock time to audio time across pauses. Moving or recolouring a stroke keeps `t`, so links survive edits.

**Traps**

- iPad Safari records AAC in MP4; other browsers use WebM. Check `MediaRecorder.isTypeSupported` and store the real type.
- iPadOS can stop recording when the app goes to the background or a call arrives. Detect it and say so. This alone may be a reason for the native shell.
- Recording other people can need their consent. In the Philippines, read up on the Anti-Wiretapping Act (RA 4200). Show a one-time reminder and take proper advice before launch.

**Accept when**

- [ ] A 60-minute recording with two pauses stays within half a second of the ink from start to end.
- [ ] Killing the app mid-recording loses at most five seconds.
- [ ] Writing feels the same while recording.

**Not in this phase.** Transcription. It comes with Phase 8.

**Prompt**

> Read CLAUDE.md and its docs, then docs/ROADMAP.md, Phase 5. Write the clock-to-audio mapping as a pure module with tests for pauses first. Then chunked recording, then playback with ink highlighting. List what has to be checked on a real iPad, especially locking the screen and incoming calls.

---

## Phase 6. Sync (built)

**Known limits.** No host is chosen, so it has only run on one computer. Not tested on a physical iPad, against a real bucket or with a real mail service. Empty folders do not travel. A notebook joined for the first time is held in memory whole, once. Changes show on other devices within 30 seconds, not live. The plan below is as written before building. Where the result differs, see D29, D30 and D34 to D41 in `ARCHITECTURE.md`.

**Goal.** The same notebooks on every device, without ever having to think about conflicts.

**Build**

1. Accounts by email link and passkey. The app keeps working with no account.
2. A sync engine with an outbox. Every change is saved locally first and sent when possible.
3. Files uploaded straight to object storage through short-lived signed addresses, once per `sha256`.
4. Share links, view only, with an off switch and an optional end date.
5. A page listing devices, storage used, export everything, and delete my account.

**Why conflicts are easy here.** Strokes never change, so a page is a set that grows and shrinks. Two people adding strokes cannot conflict. Deleting is a tombstone. Delete wins over everything except a later undo, which adds the stroke under a new id.

**Protocol**

```ts
type Op = { id: string; device: string; clock: number; notebookId: string } & (
  | { kind: 'ink'; pageId: string; added: Stroke[]; removed: string[] }     // straight from diff()
  | { kind: 'set'; target: string; field: string; value: unknown }           // last writer wins, by clock then device
  | { kind: 'page'; pageId: string; order: string | null });                 // fractional index; null deletes
POST /sync { notebookId, since: number, ops: Op[] } -> { cursor: number, ops: Op[] }
```

Ops are safe to send twice. The server gives each a rising number per notebook, and devices ask for everything after the last number they saw. Compact old ops into page snapshots. Replace `pageIds` with a fractional `order` on each page in a migration before this ships.

**Server.** Node with PostgreSQL suits this better than MongoDB: ops need strict order and transactions. If you would rather stay with MERN, MongoDB works with one counter document per notebook inside a transaction. Write the choice in the decision log.

**Traps**

- Check the owner or share on every request, not only when a notebook is opened.
- Never trust sizes, ids or colours from a client. Reuse the backup validation on the server.
- Signing in with local notebooks present must merge them, never replace them.
- Once other people's notes are on your server, data privacy law applies. In the Philippines that is RA 10173. Get proper advice before opening sign-ups.

**Accept when**

- [ ] Two devices edit the same page offline for an hour, reconnect, and end up identical.
- [ ] A test that shuffles, repeats and delays random ops always ends in the same state.
- [ ] User A cannot read or write anything of user B's by changing ids.
- [ ] Turning sharing off stops an open link at its next request.
- [ ] Signing out with unsent changes warns first.

**Not in this phase.** Live cursors, teams, payments.

**Prompt**

> Read CLAUDE.md and its docs, then docs/ROADMAP.md, Phase 6. Write the merge function as a pure module in core/ with randomised tests before any server code. Then the server with its access tests, then the client outbox, then accounts and sharing. Stop and ask me before choosing a host or any paid service.

---

## Phase 7. Together

**Goal.** Work on one page at the same time, and go beyond fixed sheets.

**Build**

1. Live sessions over WebSocket carrying the Phase 6 ops. Also send short-lived messages for cursors and strokes in progress. Those are never stored.
2. Presence: names, colours, who is on which page, and follow someone's view. Roles for owner, editor and viewer.
3. Undo affects only your own changes.
4. **Whiteboard.** A page without edges. Store strokes in square tiles and load by view.
5. **Typed documents.** Headings, lists, tables, checkboxes, and ink blocks inside text. Use an established editor library, not one of your own.

**Traps**

- In a shared session, snapshot undo would erase other people's work. Switch undo to inverse ops built with `diff()`.
- On an edgeless page, coordinates far from the origin lose precision. Keep them relative to their tile.
- Measure memory in sessions of ten people for an hour.

**Accept when**

- [ ] On ordinary Wi-Fi, a stroke appears on the other iPad within a quarter of a second.
- [ ] Losing the network for a minute loses nothing.
- [ ] A whiteboard with 50,000 strokes pans as smoothly as a page.

**Not in this phase.** Video calls, comments, organisation accounts.

**Prompt**

> Read CLAUDE.md and its docs, then docs/ROADMAP.md, Phase 7. Treat live sessions, whiteboards and typed documents as three separate pieces of work and finish each one. Begin with inverse-op undo, since live sessions are unsafe without it.

---

## Phase 8. Study

**Goal.** Turn notes into something remembered. This is where the name pays off.

**Build**

1. **Review schedule.** Mark pages to learn. The shelf shows what is due today. After Compare, choose Forgot, Shaky or Solid, and the next date follows. This part needs no AI and can ship at any time after Phase 1.
2. **Marked recall.** Send both passes of a page to a vision model and get back what was missed, what was wrong and what was different but right, each with its place on the page.
3. **Ask my notes.** Answers with links to the pages used. If the notes do not say, it says so.
4. Summaries, practice questions and recall cards made from chosen pages.
5. Transcripts for Phase 5 recordings.

**Interfaces**

```ts
type Review = { pageId: string; due: number; interval: number; ease: number; log: { at: number; grade: 0 | 1 | 2 }[] };
// Server only. The client never holds a provider key.
POST /study/mark { pageId } -> { findings: { kind: 'missed' | 'wrong' | 'fine'; text: string; box: number[] }[] }
```

**Traps**

- Models misread handwriting. Show findings as suggestions beside the ink, and let people dismiss them. Never change their notes.
- Text inside a PDF can contain instructions aimed at the model. Treat page content as data and give the model no tools that act.
- Cap use per person. Show what will be sent, and make it opt in.

**Accept when**

- [ ] The review dates are a pure function with tests, and changing the device's clock does not wreck them.
- [ ] On 30 test pages with known gaps, marked recall finds most of them. Record the real rate for missed and for false findings, and decide whether it is good enough to ship.
- [ ] Every answer in Ask my notes links to a page that supports it.
- [ ] With AI off, everything else works the same.

**Not in this phase.** Shared decks, leaderboards, streaks that punish a day off.

**Prompt**

> Read CLAUDE.md and its docs, then docs/ROADMAP.md, Phase 8. Build the review schedule first, with no AI and no server. Then stop. Before marked recall, build the test set of 30 pages and the script that scores it, and show me the results.

---

## Phase 9. Native

**Goal.** An App Store app with the best pen feel the iPad allows.

**Two routes**

| | Shell | Native canvas |
|---|---|---|
| What | The web app inside Capacitor, with small Swift plugins | A SwiftUI or UIKit canvas on the same data, other screens native or web |
| Gains | Store listing, files, safer storage, Pencil double tap and squeeze sent to the web page | Lowest latency, hover, barrel roll, Apple's ink and recognition |
| Cost | Small | Large. Two ink engines must agree |
| Choose when | The gate passed | The gate failed |

**Build, shell route**

1. A Capacitor project for iPad and a plugin that forwards `UIPencilInteraction` events. Double tap toggles the eraser. Squeeze opens the tool menu at the nib.
2. Storage in the app's own folder behind the `store.js` interface, with a one-time move from web storage.
3. Open PDFs and backups from Files and the share sheet.
4. Everything native goes through `platform.js`.

**Build, native canvas route**

1. Try PencilKit's canvas first for two days. Check that strokes convert both ways: `PKStroke` points with position, size and time to our `pts`, and back.
2. PaperKit, new in the iOS 26 generation, adds shapes, text and pictures. Check how it handles many pages before relying on it.
3. If neither fits, read coalesced and predicted touches yourself and draw with Metal, porting `ink.js`.
4. Keep the format in `DATA-MODEL.md` as the only saved truth.

**Store work.** An Apple Developer membership, a privacy label that matches what the app does, screenshots, a support page, an age rating, and a name check. Review can refuse apps that are only a website in a frame, so offline use, files and Pencil support should all work before submitting. Read Apple's current guidelines at that time.

**Accept when**

- [ ] The hand test in `IPAD-TEST.md` passes in full.
- [ ] A notebook made on the web opens in the app and back with the same look.
- [ ] Moving from web storage loses nothing, even if it is interrupted halfway.
- [ ] TestFlight runs for a week with five people and no lost ink.

**Not in this phase.** Payments, widgets, an Apple Watch app.

**Prompt**

> Read CLAUDE.md and its docs, then docs/ROADMAP.md, Phase 9. I will tell you whether the gate passed. Check the current Apple and Capacitor documentation before using any API named here, since this was written in January 2027. Show me the storage move and its failure cases before writing it.
