// Documents and undo. Plain objects that survive JSON, so storage, backup and
// a future sync server all see the same shape. See docs/DATA-MODEL.md.
import { newId } from './ink.js';

export const SCHEMA = 9; // 2 added page.background, 3 added page.objects, 4 added folders, tags, favourites, the bin and the outline, 5 added recordings, 6 added sizes of your own, 7 added templates, 8 added columns on any plain paper, page colours of your own and locked text, 9 added dashed and dotted lines and four shapes
export const BIN_DAYS = 30; // how long a deleted notebook can still come back
export const SIZES = { a4: [595, 842], letter: [612, 792], wide: [842, 595], square: [700, 700] };
export const SIDES = [198, 2835]; // the shortest and longest side of a size of your own: 70 mm to 1 m
/** A notebook's size as [w, h]. It is a name from SIZES, or [w, h] itself. */
export const sizeOf = (size) => (Array.isArray(size) ? size : SIZES[size]);
export const PLAIN = ['ruled', 'grid', 'dots', 'blank'];
export const TEMPLATES = ['split', 'boxes', 'checklist', 'week', 'music']; // papers with a layout of their own
/** The name of a plain paper cut into n columns, 1 to 3. The ruled ones came first and keep their old names. */
const inColumns = (plain, n) => (n === 1 ? plain : plain === 'ruled' ? ['columns', 'thirds'][n - 2] : `${plain}-${n}`);
export const COLUMNS = Object.fromEntries(PLAIN.flatMap((plain) => [1, 2, 3].map((n) => [inColumns(plain, n), { plain, n }]))); // the way back: paper name to { plain, n }
export const PAPERS = [...Object.keys(COLUMNS), ...TEMPLATES];
export const LINE_WIDTHS = [0.5, 6];
const LINED = /^([a-z]+(?:-\d)?)\/(#[0-9a-f]{6})?\/(\d(?:\.\d)?)$/; // column lines of your own: name/colour/width, as in 'grid-2/#d4145a/2.5'. No colour means the paper's own
/** What a paper is made of: { plain, n, color, width }. A template has no plain and no n. */
export function readPaper(paper) {
  const [, name = paper, color, width = 1] = LINED.exec(paper) ?? [];
  return { ...(Object.hasOwn(COLUMNS, name) && COLUMNS[name]), color, width: +width };
}
/** The other way round, for plain papers and columns. */
export const paperName = ({ plain, n, color, width }) => inColumns(plain, n) + (n > 1 && (color || width !== 1) ? `/${color ?? ''}/${width}` : '');
export function isPaper(v) {
  if (typeof v !== 'string' || PAPERS.includes(v)) return typeof v === 'string';
  const { n, width } = readPaper(v);
  return n > 1 && width >= LINE_WIDTHS[0] && width <= LINE_WIDTHS[1];
}
export const TONES = ['white', 'canary', 'night'];
export const isTone = (v) => typeof v === 'string' && (TONES.includes(v) || /^#[0-9a-f]{6}$/.test(v)); // or a page colour of your own
export const BINDINGS = ['carbon', 'mint', 'tomato', 'sun', 'rose', 'graphite', 'paper']; // cover colours
export const PICTURES = ['page', 'squiggle', 'drop', 'cell', 'hand', 'flask', 'sums', 'speech', 'globe', 'column', 'music', 'planet']; // cover pictures. 'page' is the notebook's own first page

export function newNotebook({ title = 'Untitled', binding = 'carbon', picture = 'page', size = 'a4', paper = 'ruled', tone = 'white', folderId, tags = [] } = {}) {
  const now = Date.now();
  const book = { id: newId('n'), schema: SCHEMA, title, binding, picture, size, paper, tone, pageIds: [], created: now, updated: now, lastPage: 0, folderId, tags, favourite: false, outline: [] };
  const page = newPage(book);
  book.pageIds.push(page.id);
  return { book, pages: [page] };
}

export function newPage(book, like = {}) {
  const [w, h] = like.background ? [like.w, like.h] : sizeOf(book.size); // a blank sheet between slides should be a slide
  return { id: newId('p'), notebookId: book.id, w, h, paper: like.paper ?? book.paper, tone: like.tone ?? book.tone, strokes: [], objects: [] };
}

/** A page that shows one page of a PDF. size is what data/pdf.js reports for it. */
export function pdfPage(notebookId, fileId, index, { w, h, rotate }) {
  return { id: newId('p'), notebookId, w, h, paper: 'blank', tone: 'white', strokes: [], objects: [], background: { kind: 'pdf', fileId, index, rotate } };
}

/** A page from any older version, as this one expects it. Its ink is not touched. */
export const upgradePage = (p) => (p.objects ? p : { ...p, objects: [] });

/** A notebook from any older version, as this one expects it. */
export const upgradeBook = (b) => (b.outline ? b : { ...b, tags: [], favourite: false, outline: [] });

/** What someone typed as tags, one by one: no # signs, no doubles, whatever their case. */
export function cleanTags(list) {
  const out = new Map();
  for (const t of Array.isArray(list) ? list : []) {
    const tag = typeof t === 'string' ? t.replace(/^[#\s]+/, '').replace(/\s+/g, ' ').trim().slice(0, 40) : '';
    if (tag && !out.has(tag.toLowerCase())) out.set(tag.toLowerCase(), tag);
  }
  return [...out.values()].slice(0, 20);
}

/**
 * An outline as every device saves it, so that they save the same: in page order. Entries of deleted pages stay, at the end.
 * Without them, undoing the deletion would look like a page whose bookmark was removed.
 */
export function savedOutline(outline, pageIds) {
  const at = new Map(pageIds.map((id, i) => [id, i])), place = (e) => at.get(e.pageId) ?? Infinity;
  return outline.map(({ title, level, pageId }) => ({ title, level, pageId })).sort((a, b) => (place(a) === place(b) ? (a.pageId < b.pageId ? -1 : a.pageId > b.pageId ? 1 : 0) : place(a) - place(b)));
}

/** The outline in page order, as [{ entry, i }]. Entries of pages that are gone are left out, not removed: undo may bring the page back. */
export function listOutline(outline, pages) {
  const at = new Map(pages.map((p, i) => [p.id, i]));
  return outline.filter((e) => at.has(e.pageId)).map((entry) => ({ entry, i: at.get(entry.pageId) })).sort((a, b) => a.i - b.i);
}

export const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/** A short code for a page's ink. It changes whenever a stroke does, so nothing is read twice. */
export function inkVersion(strokes) {
  let h = 0x811c9dc5;
  for (const { id } of strokes) for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193);
  return `${strokes.length}.${(h >>> 0).toString(36)}`;
}

/** A web address fit to open, or null. Anything that is not plain http or https is refused. */
export function webAddress(text) {
  const t = String(text ?? '').trim();
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^[\w.-]+:\d/.test(t) ? t : 'https://' + t);
    return /^https?:$/.test(url.protocol) && /\.|^localhost$|^\[/.test(url.hostname) && !url.username && url.href.length <= 2000 ? url.href : null;
  } catch { return null; }
}

/** What undo remembers of a page: its ink and its objects, always together. */
export const contents = ({ strokes, objects }) => ({ strokes, objects });

/** Undo by snapshots. Strokes are shared and immutable, so a snapshot is only an array of references. */
export class History {
  constructor(limit = 120) {
    this.limit = limit;
    this.done = [];
    this.undone = [];
  }

  push(entry) {
    this.done.push(entry);
    if (this.done.length > this.limit) this.done.shift();
    this.undone = [];
  }

  undo(apply) { return this.step(this.done, this.undone, 'before', apply); }
  redo(apply) { return this.step(this.undone, this.done, 'after', apply); }

  step(from, to, key, apply) {
    const entry = from.pop();
    if (!entry) return null;
    to.push(entry);
    apply(entry, entry[key]);
    return entry;
  }
}

/** What an ink entry changed, by id. This is the unit a sync server will receive in Phase 6. */
export function diff(entry) {
  const all = ({ strokes, objects }) => [...strokes, ...objects], before = all(entry.before), after = all(entry.after);
  const was = new Set(before.map((s) => s.id)), is = new Set(after.map((s) => s.id));
  return { added: after.filter((s) => !was.has(s.id)), removed: before.filter((s) => !is.has(s.id)).map((s) => s.id) };
}
