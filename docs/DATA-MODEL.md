# Data model

IndexedDB database `ink-twice`, version 1. Stores: `notebooks`, `pages` (index `byNotebook`), `meta`. All keys are `id`.

## Records

```ts
type Notebook = {
  id: string;            // "n..."
  schema: 1;
  title: string;         // never empty; "Untitled" by default
  binding: 'carbon' | 'rose' | 'tomato' | 'mint' | 'graphite';
  size: 'a4' | 'letter' | 'wide' | 'square';   // default for new pages
  paper: 'ruled' | 'grid' | 'dots' | 'split' | 'blank';
  tone: 'white' | 'canary' | 'night';
  pageIds: string[];     // reading order; the only source of truth for order
  created: number; updated: number;            // ms since 1970
  lastPage: number;      // index to reopen at
};

type Page = {
  id: string;            // "p..."
  notebookId: string;
  w: number; h: number;  // points, 1/72 inch
  paper: Notebook['paper'];
  tone: Notebook['tone'];
  strokes: Stroke[];     // drawing order, oldest first
};

type Stroke = {          // frozen
  id: string;            // "s..."
  tool: 'fountain' | 'ball' | 'marker';
  color: string;         // "#rrggbb"
  size: number;          // nominal width in points
  layer: 0 | 1;          // 0 notes, 1 from memory
  t: number;             // when the pen touched, ms since 1970
  d: number;             // how long it stayed down, ms
  pts: number[];         // flat x, y, pressure, x, y, pressure... pressure 0 to 1
  box: [x0: number, y0: number, x1: number, y1: number];  // includes the nib width
};
```

`meta` holds small app records. `{ id: 'seeded' }` means the samples were created, so deleting them is final.

Tool choices and preferences live in `localStorage` under `inktwice.*`. They are conveniences. Nothing a person wrote may be kept there.

## Invariants

1. Coordinates are page points with the origin at the top left, y down. They never depend on zoom or screen.
2. `pts.length` is a multiple of 3 and at least 3. A single point is a dot.
3. `box` always contains the drawn outline. Culling and erasing rely on it.
4. A stroke never changes. Edits create new strokes with new ids and keep `t`, which Phase 5 needs for audio.
5. `page.strokes` is replaced, never pushed to. Caches compare the array by reference.
6. A page record with an id missing from `pageIds` is rubbish and may be deleted.
7. Highlighter is drawn under all other ink, whatever its place in the array.

## Undo entries

```ts
| { type: 'ink';   page: Page; before: Stroke[]; after: Stroke[] }
| { type: 'pages'; before: Page[];  after: Page[] }
| { type: 'paper'; page: Page; before: { paper, tone }; after: { paper, tone } }
```

One gesture makes one entry. History lasts while the notebook is open and is not saved.

## Backup file

`name.inktwice.json`:

```json
{ "format": "inktwice", "schema": 1, "saved": "2027-01-01T00:00:00.000Z",
  "notebooks": [ { "book": { }, "pages": [ ] } ] }
```

Restore gives everything new ids, so it can never overwrite. It drops unknown tools, broken points and bad colours, and refuses files from a newer schema.

## Changing the model

1. Raise `SCHEMA` in `model.js` and, if stores change, `VERSION` in `store.js`.
2. Add `upgrade(record)` steps, one per version, each pure and tested with a saved sample of the old shape.
3. Run the same steps on old backup files.
4. New fields need a default that makes old records look exactly as they did.
5. Never remove support for reading an old version.
