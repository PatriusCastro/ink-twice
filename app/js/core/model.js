// Documents and undo. Plain objects that survive JSON, so storage, backup and
// a future sync server all see the same shape. See docs/DATA-MODEL.md.
import { newId } from './ink.js';

export const SCHEMA = 1;
export const SIZES = { a4: [595, 842], letter: [612, 792], wide: [842, 595], square: [700, 700] };
export const PAPERS = ['ruled', 'grid', 'dots', 'split', 'blank'];
export const TONES = ['white', 'canary', 'night'];
export const BINDINGS = ['carbon', 'rose', 'tomato', 'mint', 'graphite'];

export function newNotebook({ title = 'Untitled', binding = 'carbon', size = 'a4', paper = 'ruled', tone = 'white' } = {}) {
  const now = Date.now();
  const book = { id: newId('n'), schema: SCHEMA, title, binding, size, paper, tone, pageIds: [], created: now, updated: now, lastPage: 0 };
  const page = newPage(book);
  book.pageIds.push(page.id);
  return { book, pages: [page] };
}

export function newPage(book, like = {}) {
  const [w, h] = SIZES[book.size];
  return { id: newId('p'), notebookId: book.id, w, h, paper: like.paper ?? book.paper, tone: like.tone ?? book.tone, strokes: [] };
}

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

/** What a stroke entry changed, by id. This is the unit a sync server will receive in Phase 6. */
export function diff(entry) {
  const was = new Set(entry.before.map((s) => s.id)), is = new Set(entry.after.map((s) => s.id));
  return { added: entry.after.filter((s) => !was.has(s.id)), removed: entry.before.filter((s) => !is.has(s.id)).map((s) => s.id) };
}
