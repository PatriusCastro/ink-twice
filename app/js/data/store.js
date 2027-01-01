// Local-first storage. IndexedDB when the browser allows it, memory otherwise.
import { inkVersion, upgradeBook, upgradePage } from '../core/model.js';

const NAME = 'ink-twice', VERSION = 5;
let dbp = null;
const mem = { notebooks: new Map(), pages: new Map(), meta: new Map(), files: new Map(), texts: new Map(), folders: new Map(), readings: new Map(), recordings: new Map(), chunks: new Map() };
const STORES = Object.keys(mem);
export const status = { durable: true };

/**
 * One step per version. Steps add stores and indexes. The only records written here are
 * pages with typed text from version 3, which gain a list of their words to be found by.
 * Anything else an old record lacks is added as it is read, in upgradePage and upgradeBook.
 */
export function migrate(db, t, from) {
  if (from < 1) {
    db.createObjectStore('notebooks', { keyPath: 'id' });
    db.createObjectStore('pages', { keyPath: 'id' }).createIndex('byNotebook', 'notebookId');
    db.createObjectStore('meta', { keyPath: 'id' });
  }
  if (from < 2) {
    db.createObjectStore('files', { keyPath: 'id' }).createIndex('bySha', 'sha256');
    db.createObjectStore('texts', { keyPath: 'id' });
    const pages = t.objectStore('pages');
    pages.createIndex('bySize', ['notebookId', 'w', 'h']); // sizes can be read from the index alone, without any ink
    pages.createIndex('byFile', 'background.fileId'); // pages with no PDF are simply not in it
  }
  if (from < 3) t.objectStore('pages').createIndex('byPicture', 'fileIds', { multiEntry: true });
  if (from < 4) {
    db.createObjectStore('folders', { keyPath: 'id' });
    db.createObjectStore('readings', { keyPath: 'id' }); // what was read in a page's handwriting
    const pages = t.objectStore('pages');
    pages.createIndex('byWords', 'words'); // typed text, read from the index alone. Pages with none are not in it
    pages.createIndex('byInk', 'inkVersion');
    pages.createIndex('byPdfPage', ['background.fileId', 'background.index']);
    if (from === 3) {
      pages.openCursor().onsuccess = (e) => {
        const c = e.target.result;
        if (!c) return;
        if (c.value.objects?.some((o) => o.type === 'text')) c.update(indexed(c.value));
        c.continue();
      };
    }
  }
  if (from < 5) {
    const recordings = db.createObjectStore('recordings', { keyPath: 'id' });
    recordings.createIndex('byNotebook', 'notebookId');
    recordings.createIndex('bySound', 'fileId'); // one still being made has no file, and is not in it
    db.createObjectStore('chunks', { keyPath: 'id' }); // the sound of a recording that is not finished, in pieces
  }
}

function open(on = {}) {
  dbp ??= new Promise((ok, no) => {
    const rq = indexedDB.open(NAME, VERSION);
    rq.onupgradeneeded = (e) => { on.busy?.(); migrate(rq.result, rq.transaction, e.oldVersion); };
    rq.onsuccess = () => ok(rq.result);
    rq.onerror = () => no(rq.error);
    rq.onblocked = () => { on.busy?.(); on.blocked?.(); }; // carries on by itself once the other tab closes
  });
  return dbp;
}

/** onBlocked is told when another tab still holds the old version open. */
export async function init({ onBlocked } = {}) {
  let timer;
  try {
    await new Promise((ok, no) => {
      timer = setTimeout(() => no(new Error('timeout')), 4000);
      open({ busy: () => clearTimeout(timer), blocked: onBlocked }).then(ok, no); // an upgrade may take as long as it needs
    });
  } catch {
    status.durable = false;
  }
  clearTimeout(timer);
  try { await navigator.storage?.persist?.(); } catch { /* a request, not a promise */ }
}

/** Runs fn inside one transaction and resolves once it has committed. */
async function tx(stores, mode, fn) {
  const db = await open();
  return new Promise((ok, no) => {
    const t = db.transaction(stores, mode);
    let out;
    t.oncomplete = () => ok(out instanceof IDBRequest ? out.result : out); // a missing record is undefined, not the request
    t.onerror = t.onabort = () => no(t.error);
    out = fn(t);
  });
}

const get = (store) => async (id) => (status.durable ? tx(store, 'readonly', (t) => t.objectStore(store).get(id)) : mem[store].get(id));
const read = get('pages');
export const getPage = async (id) => { const p = await read(id); return p && upgradePage(p); };
export const getMeta = get('meta');
export const getFile = get('files');
export const getText = get('texts');
export const getReading = get('readings');
const all = (store) => async () => (status.durable ? tx(store, 'readonly', (t) => t.objectStore(store).getAll()) : [...mem[store].values()]);
const books = all('notebooks');
/** Every notebook, those in the bin too. They have deletedAt. */
export const allNotebooks = async () => (await books()).map(upgradeBook);
export const allFolders = all('folders');
export const allReadings = all('readings');
export const allRecordings = all('recordings');
/** A notebook's recordings, oldest first. */
export const recordingsOf = async (bookId) => (status.durable ? await tx('recordings', 'readonly', (t) => t.objectStore('recordings').index('byNotebook').getAll(bookId)) : [...mem.recordings.values()].filter((r) => r.notebookId === bookId)).sort((a, b) => a.started - b.started);
const piecesOf = (id) => IDBKeyRange.bound(id + '.', id + '.~');
/** The pieces of a recording, in order. */
export const chunksOf = async (id) => (status.durable ? tx('chunks', 'readonly', (t) => t.objectStore('chunks').getAll(piecesOf(id))) : [...mem.chunks.values()].filter((c) => c.id.startsWith(id + '.')));
export const fileIds = async () => (status.durable ? tx('files', 'readonly', (t) => t.objectStore('files').getAllKeys()) : [...mem.files.keys()]);
export const fileBySha = async (sha) => (status.durable ? tx('files', 'readonly', (t) => t.objectStore('files').index('bySha').get(sha)) : [...mem.files.values()].find((f) => f.sha256 === sha));

/** Pages in reading order, skipping any the notebook no longer lists. */
export async function pagesOf(book) {
  const rows = status.durable
    ? await tx('pages', 'readonly', (t) => t.objectStore('pages').index('byNotebook').getAll(book.id))
    : [...mem.pages.values()].filter((p) => p.notebookId === book.id);
  const byId = new Map(rows.map((p) => [p.id, upgradePage(p)]));
  return book.pageIds.map((id) => byId.get(id)).filter(Boolean);
}

/** The same pages as stubs: id and size, with strokes null until the page is loaded. */
export async function layoutOf(book) {
  const size = new Map();
  if (status.durable) {
    await tx('pages', 'readonly', (t) => {
      t.objectStore('pages').index('bySize').openKeyCursor(IDBKeyRange.bound([book.id], [book.id, []])).onsuccess = (e) => {
        const c = e.target.result;
        if (c) { size.set(c.primaryKey, c.key); c.continue(); }
      };
    });
  } else for (const p of mem.pages.values()) if (p.notebookId === book.id) size.set(p.id, [book.id, p.w, p.h]);
  return book.pageIds.filter((id) => size.has(id)).map((id) => ({ id, notebookId: book.id, w: size.get(id)[1], h: size.get(id)[2], strokes: null, objects: null }));
}

/** Every [key, page id] of an index on pages, without loading any ink. */
async function keysOf(index, inMemory) {
  if (!status.durable) return [...mem.pages.values()].map((p) => [inMemory(p), p.id]).filter(([k]) => k !== undefined);
  const out = [];
  await tx('pages', 'readonly', (t) => {
    t.objectStore('pages').index(index).openKeyCursor().onsuccess = (e) => {
      const c = e.target.result;
      if (c) { out.push([c.key, c.primaryKey]); c.continue(); }
    };
  });
  return out;
}

// Walking an index costs one step a page, which Safari is slow at. So it happens once, and save() keeps the answer true.
// Pages deleted since may linger in it: whoever reads it goes by the pages that notebooks list.
const KEPT = { byWords: (p) => p.words, byPdfPage: (p) => p.background && [p.background.fileId, p.background.index] }, kept = {};
function keep(index) {
  kept[index] ??= keysOf(index, KEPT[index]).then((rows) => new Map(rows.map(([key, id]) => [id, key])));
  kept[index].catch(() => { delete kept[index]; });
  return kept[index];
}
/** After pages were saved. */
function changed(pages) {
  for (const index in kept) kept[index] = kept[index].then((map) => { for (const p of pages) { const key = KEPT[index](p); if (key === undefined) map.delete(p.id); else map.set(p.id, key); } return map; });
  changes++;
}

/** [[page id, what is typed on it]] for the pages that have any. */
export const typedWords = async () => [...await keep('byWords')];
/** [{ id, fileId, index }] for every page that shows a PDF. */
export const pdfPages = async () => [...await keep('byPdfPage')].map(([id, [fileId, index]]) => ({ id, fileId, index }));
/** Page id to ink version, for every page. Undefined for a page not saved since version 4. */
export async function inkVersions() {
  const ids = status.durable ? await tx('pages', 'readonly', (t) => t.objectStore('pages').getAllKeys()) : [...mem.pages.keys()], known = new Map((await keysOf('byInk', (p) => p.inkVersion)).map(([v, id]) => [id, v]));
  return new Map(ids.map((id) => [id, known.get(id)]));
}

let changes = 0;
/** Goes up with every change, so that the search index knows when it is old. */
export const revision = () => changes;

/** What the indexes need, kept beside a page's objects and ink: its pictures, its typed words, and a code for its ink. */
function indexed(p) {
  return {
    ...p, fileIds: [...new Set(p.objects.filter((o) => o.type === 'image').map((o) => o.fileId))],
    words: p.objects.filter((o) => o.type === 'text').map((o) => o.text).join('\n') || undefined, inkVersion: inkVersion(p.strokes),
  };
}

/** Saves any mix of records in one transaction: all of it lands or none of it does. */
export async function save({ notebooks = [], pages = [], meta = [], files = [], texts = [], folders = [], readings = [], recordings = [], chunks = [], dropPages = [], dropFolders = [], dropRecordings = [], dropChunks = [] }) {
  if (pages.some((p) => !Array.isArray(p.strokes) || !Array.isArray(p.objects))) throw new Error('refused to save a page whose ink is not loaded');
  pages = pages.map(indexed);
  if (!status.durable) {
    notebooks.forEach((r) => mem.notebooks.set(r.id, structuredClone(r)));
    pages.forEach((r) => mem.pages.set(r.id, structuredClone(r)));
    for (const [name, rows] of Object.entries({ meta, files, texts, folders, readings, recordings, chunks })) rows.forEach((r) => mem[name].set(r.id, r));
    dropPages.forEach((id) => { mem.pages.delete(id); mem.readings.delete(id); });
    for (const [name, ids] of Object.entries({ folders: dropFolders, recordings: dropRecordings, chunks: dropChunks })) ids.forEach((id) => mem[name].delete(id));
    return changed(pages);
  }
  await tx(STORES, 'readwrite', (t) => {
    for (const [name, rows] of Object.entries({ notebooks, pages, meta, files, texts, folders, readings, recordings, chunks })) rows.forEach((r) => t.objectStore(name).put(r));
    dropPages.forEach((id) => { t.objectStore('pages').delete(id); t.objectStore('readings').delete(id); });
    for (const [name, ids] of Object.entries({ folders: dropFolders, recordings: dropRecordings, chunks: dropChunks })) ids.forEach((id) => t.objectStore(name).delete(id));
  });
  changed(pages);
}

/** Removes a notebook for good, with its recordings and every page that belongs to it, listed or not. */
export async function removeNotebook(book) {
  if (!status.durable) {
    mem.notebooks.delete(book.id);
    for (const p of mem.pages.values()) if (p.notebookId === book.id) { mem.pages.delete(p.id); mem.readings.delete(p.id); }
    for (const r of mem.recordings.values()) if (r.notebookId === book.id) { mem.recordings.delete(r.id); for (const id of mem.chunks.keys()) if (id.startsWith(r.id + '.')) mem.chunks.delete(id); }
    return changed([]);
  }
  await tx(['notebooks', 'pages', 'readings', 'recordings', 'chunks'], 'readwrite', (t) => {
    t.objectStore('notebooks').delete(book.id);
    const pages = t.objectStore('pages'), recordings = t.objectStore('recordings');
    recordings.index('byNotebook').getAllKeys(book.id).onsuccess = (e) => e.target.result.forEach((id) => { recordings.delete(id); t.objectStore('chunks').delete(piecesOf(id)); });
    pages.index('byNotebook').getAllKeys(book.id).onsuccess = (e) => e.target.result.forEach((id) => { pages.delete(id); t.objectStore('readings').delete(id); });
  });
  changed([]);
}

/** Empties the bin of everything deleted before a time. Returns how many notebooks went. */
export async function emptyBin(before = Infinity) {
  const old = (await allNotebooks()).filter((b) => b.deletedAt < before);
  for (const b of old) await removeNotebook(b);
  return old.length;
}

/**
 * Deletes files that no page and no recording refers to. Runs at start and when the bin is emptied, never
 * with a notebook open, so undo always finds its PDF still there. keep is a set of ids
 * to leave alone: pictures copied but not pasted yet.
 */
export async function sweepFiles(keep = new Set()) {
  if (!status.durable) return;
  await tx(['files', 'pages', 'texts', 'recordings'], 'readwrite', (t) => {
    const files = t.objectStore('files'), pages = t.objectStore('pages');
    files.getAllKeys().onsuccess = (e) => e.target.result.filter((id) => !keep.has(id)).forEach((id) => {
      pages.index('byFile').count(id).onsuccess = (a) => a.target.result || (pages.index('byPicture').count(id).onsuccess = (b) => b.target.result || (t.objectStore('recordings').index('bySound').count(id).onsuccess = (c) => {
        if (!c.target.result) { files.delete(id); t.objectStore('texts').delete(id); }
      }));
    });
  });
}
