# Data model

IndexedDB database `ink-twice`, version 6. Stores: `notebooks`, `pages` (indexes `byNotebook`, `bySize`, `byFile`, `byPicture`, `byWords`, `byInk`, `byPdfPage`), `meta`, `files` (index `bySha`), `texts`, `folders`, `readings`, `recordings` (indexes `byNotebook`, `bySound`), `chunks`, and four for sync: `tracks` (index `byWaiting`), `marks` (index `byNotebook`), `links`, `outbox`. All keys are `id`.

Versions 2 and 3 only added stores and indexes, so no old record is rewritten. A page from before version 3 has no `objects`. `upgradePage` in `model.js` gives it an empty list when it is read, and its ink is not touched.

Version 4 adds stores and indexes, and writes one field, `words`, on pages that have typed text, so that old text can be found. It touches nothing else. `upgradeBook` gives older notebooks no tags, no star and an empty outline when they are read.

Version 5 only adds the two stores for sound.

Version 6 only adds the four stores for sync. Notebooks and pages gain a `rev` at their next save. One without it is fine.

Schema 6 changes no store. It lets a notebook have a size of its own and text a font, so an older app refuses such a backup instead of misreading it. Schema 7 adds templates and schema 8 adds columns on any plain paper, page colours of your own and locked text, for the same reason. Schema 9 adds `dash` on strokes and shapes, and four shapes. Without `dash` a line is solid, so older ink looks as it did.

## Records

```ts
type Notebook = {
  id: string;            // "n..."
  schema: number;        // 1 to 9, the version that made it
  title: string;         // never empty; "Untitled" by default
  binding: 'carbon' | 'mint' | 'tomato' | 'sun' | 'rose' | 'graphite' | 'paper';   // cover colour
  picture?: 'page' | 'squiggle' | 'drop' | ...;   // cover picture, listed in core/model.js. Missing means 'page', the notebook's own first page
  size: 'a4' | 'letter' | 'wide' | 'square' | [w: number, h: number];   // default for new pages. Your own size is in points, 198 to 2,835 a side
  paper: 'ruled' | 'grid' | 'dots' | 'blank'   // the plain ones
    | 'columns' | 'grid-2' | 'dots-2' | 'blank-2' | 'thirds' | 'grid-3' | 'dots-3' | 'blank-3'   // the same in two or three columns. 'columns' and 'thirds' are ruled
    | 'split' | 'boxes' | 'checklist' | 'week' | 'music';
                         // columns may carry a line of their own, name/colour/width: 'grid-2/#d4145a/2.5'. 'grid-2//3' keeps the paper's own colour. Read it with readPaper()
  tone: 'white' | 'canary' | 'night' | string;   // or a page colour of your own, '#dfeefb'. toneOf() in render.js works out its lines
  pageIds: string[];     // reading order; the only source of truth for order
  created: number; updated: number;            // ms since 1970
  rev?: number;          // goes up at every save. save() refuses a copy that is not the newest, see D37. Pages have one too
  lastPage: number;      // index to reopen at
  folderId?: string;     // missing, or a folder that is gone, means the shelf
  tags: string[];        // at most 20, 40 letters each, unique whatever their case
  favourite: boolean;
  deletedAt?: number;    // in the bin since then. Deleted for good 30 days later, when the app starts
  outline: { title: string; pageId: string; level: 0 | 1 | 2 | 3 | 4 }[]; // 0 is a bookmark, 1 to 4 are headings. A blank title shows as "Page N". Saved in page order by savedOutline(), those of deleted pages last
};

type Folder = { id: string /* "d..." */; name: string };

type Page = {
  id: string;            // "p..."
  notebookId: string;
  w: number; h: number;  // points, 1/72 inch
  paper: Notebook['paper'];
  tone: Notebook['tone'];
  strokes: Stroke[];     // drawing order, oldest first. null in memory only, see invariant 8
  objects: PageObject[]; // drawing order within each kind, oldest first. null in memory only, like strokes
  fileIds?: string[];    // the pictures in objects. This and the next two are written by save() for the indexes, never by hand
  words?: string;        // everything typed on the page
  inkVersion?: string;   // a code for the ids of its strokes. It changes when the ink does
  background?: { kind: 'pdf'; fileId: string; index: number; rotate: 0 | 90 | 180 | 270 }; // the PDF page's own turn
};

type PageObject = {      // frozen, made only by makeObject() in core/objects.js
  id: string;            // "o..."
  layer: 0 | 1;
  box: [x0, y0, x1, y1]; // contains everything drawn
} & (
  | { type: 'text'; locked?: true; frame: Frame; text: string; style: { size: number; color: string; bold: boolean; align: 'left' | 'centre' | 'right'; font?: 'sans' | 'serif' | 'mono' | 'hand' /* missing means sans */ } }
  | { type: 'image'; frame: Frame; fileId: string; crop: [x0, y0, x1, y1] }   // crop is in parts of the picture, 0 to 1
  | { type: 'tape'; frame: Frame; color: string; open: boolean }
  | { type: 'link'; frame: Frame; color: string; to: { page: string } | { url: string } }   // a page may be in another notebook, or gone
  | { type: 'shape'; shape: 'line' | 'arrow' | 'triangle' | 'rect' | 'ellipse' | 'diamond' | 'pentagon' | 'hexagon' | 'star'; pts: number[]; color: string; size: number; dash?: 'dash' | 'dot' });
  // pts is flat x, y: 2 points for a line or arrow, the 4 corners for a rectangle or ellipse, every corner for the rest. SHAPES says how many

type Frame = { x: number; y: number; w: number; h: number; angle: number }; // degrees clockwise about the centre

type FileRecord = {
  id: string;            // "f..."
  kind: 'pdf' | 'image' | 'audio'; name: string; type: 'application/pdf' | 'image/jpeg' | 'image/png' | 'audio/mp4' | 'audio/webm';
  bytes: Blob;           // its own copy, never a slice of another file, see D28
  sha256: string;        // '' when made over plain http, where browsers offer no hashing
};

type Recording = {
  id: string;            // "r..."
  notebookId: string;
  fileId: string | null; // null while it is being made. Then its sound is in chunks, and type says what kind
  name: string;          // '' shows as its date and time
  started: number;       // ms since 1970
  spans: { at: number; offset: number; length: number }[]; // in ms. at is clock time, offset is time in the sound. A gap between spans is a pause
};

type Chunk = { id: string /* recording id, a dot, six digits */; bytes: ArrayBuffer }; // a few seconds of sound. Gone once the recording is finished

type FileText = { id: string /* the file's id */; pages: { text: string; box: [x0, y0, x1, y1] }[][] }; // for search

type Reading = { id: string /* the page's id */; engine: string; inkVersion: string; lines: { text: string; box: [x0, y0, x1, y1]; layer: 0 | 1 }[] }; // what a handwriting engine read. None exist yet

type Stroke = {          // frozen
  id: string;            // "s..."
  tool: 'fountain' | 'ball' | 'marker';
  color: string;         // "#rrggbb"
  size: number;          // nominal width in points
  dash?: 'dash' | 'dot'; // missing means solid
  layer: 0 | 1;          // 0 notes, 1 from memory
  t: number;             // when the pen touched, ms since 1970
  d: number;             // how long it stayed down, ms
  pts: number[];         // flat x, y, pressure, x, y, pressure... pressure 0 to 1
  box: [x0: number, y0: number, x1: number, y1: number];  // includes the nib width
};
```

```ts
// Sync. Nobody needs to read these but data/store.js and data/sync.js
type Track = { id: string /* the notebook's */; rev: number; pages: { [pageId]: number }; todo: string[] /* pages to sync */; waiting?: string /* the id again, while there is something to sync */ };
type Mark = { id: string /* the page's */; notebookId: string; marks: [thing: string, clock: number, device: string, rank: number, live: 0 | 1][]; dropped?: true /* its ink was let go of here */ };
type Link = { id: string /* the notebook's */; cursor: number; seen: number; clock: number; fields: [key: string, [clock, device, value]][]; gone?: number; told?: true };
type Mail = { id: string /* notebook id, a space, the clock */; op: Op };
```

`meta` holds small app records. `{ id: 'account', email, device }` is there while signed in. `{ id: 'seeded' }` means the samples were created, so deleting them is final.

Tool choices and preferences live in `localStorage` under `inktwice.*`. They are conveniences. Nothing a person wrote may be kept there.

## Invariants

1. Coordinates are page points with the origin at the top left, y down. They never depend on zoom or screen.
2. `pts.length` is a multiple of 3 and at least 3. A single point is a dot.
3. `box` always contains the drawn outline. Culling and erasing rely on it.
4. A stroke or an object never changes. Edits create new ones with new ids, and strokes keep `t`, which ties them to recordings.
5. `page.strokes` and `page.objects` are replaced, never pushed to. Caches compare the arrays by reference.
6. A page record with an id missing from `pageIds` is rubbish and may be deleted.
7. Back to front: paper or PDF, pictures, highlighter, shapes, ink, text, links, tape. Within one kind, the order of the array.
8. In the editor a page may be a stub: its size is known, and `strokes` and `objects` are null until it is loaded. `save()` refuses stubs, so one can never overwrite real ink.
9. Many pages and recordings, in many notebooks, may share one file. `sweepFiles()` deletes files that no page and no recording refers to, and runs only when the app starts or a notebook is deleted for good, never with a notebook open. So undoing a deletion always finds its PDF, picture or sound. A notebook in the bin keeps all its pages and files.

## Ops

What devices send each other. `core/sync.js` says how they add up, and `core/check.js` what may be in them.

```ts
type Op = { device: string; clock: number } & (                // the two together name an op
  | { kind: 'ink'; pageId: string; added: [Stroke | PageObject, rank: number][]; removed: string[] }
  | { kind: 'set'; target: string; field: string; value: unknown });
```

The target of a `set` is a notebook, a page or a recording. Pages have `rank` (their place, null for deleted), `sheet` (size and PDF), `paper`, `tone` and `outline`. Recordings have `name` and `recording`. Files go by their sha256, and a file that came from elsewhere has the id `f` and its sha256. Folders go by name, so an empty one does not travel. `lastPage` stays on the device.

On the server each op has a number that rises within its notebook. A device asks for everything after the last one it saw.

## Undo entries

```ts
| { type: 'ink';   page: Page; before: { strokes, objects }; after: { strokes, objects } }
| { type: 'pages'; before: Page[];  after: Page[] }
| { type: 'paper'; page: Page; before: { paper?, tone?, w?, h? }; after: the same fields }
```

The outline is not in undo. Its own message offers Undo. Entries for deleted pages are hidden, and come back with the page. They stay in the record, since another device may still bring that page back.

One gesture makes one entry. History lasts while the notebook is open and is not saved.

## Backup file

`name.inktwice.zip` holds `data.json` and each PDF, picture and recording once, as `files/<id>`:

```json
{ "format": "inktwice", "schema": 6, "saved": "2027-01-01T00:00:00.000Z",
  "notebooks": [ { "book": { }, "pages": [ ], "folder": "Medicine", "recordings": [ ] } ],
  "files": [ { "id": "f...", "kind": "pdf", "name": "Lecture.pdf" } ] }
```

Restore gives everything new ids, so it can never overwrite. It drops unknown tools and objects, broken points and bad colours, checks that each picture really is a JPEG or PNG and each sound an MP4 or WebM, and refuses files from a newer schema. A page whose PDF is missing comes back with its ink on blank paper. A picture whose file is missing is left out. Tags, stars, outlines and links come back too, and links lead to the new copies. Folders travel by name and join a folder that has the same one. "Back up everything" leaves out the bin. Phase 1 made a bare `name.inktwice.json` with the same JSON inside. Those still open.

## Changing the model

1. Raise `SCHEMA` in `model.js` and, if stores change, `VERSION` in `store.js`.
2. Add `upgrade(record)` steps, one per version, each pure and tested with a saved sample of the old shape.
3. Run the same steps on old backup files.
4. New fields need a default that makes old records look exactly as they did.
5. Never remove support for reading an old version.
