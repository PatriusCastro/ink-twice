// Local-first storage. IndexedDB when the browser allows it, memory otherwise.
const NAME = 'ink-twice', VERSION = 1;
let dbp = null;
const mem = { notebooks: new Map(), pages: new Map(), meta: new Map() };
export const status = { durable: true };

function open() {
  dbp ??= new Promise((ok, no) => {
    const rq = indexedDB.open(NAME, VERSION);
    rq.onupgradeneeded = () => {
      const db = rq.result;
      db.createObjectStore('notebooks', { keyPath: 'id' });
      db.createObjectStore('pages', { keyPath: 'id' }).createIndex('byNotebook', 'notebookId');
      db.createObjectStore('meta', { keyPath: 'id' });
    };
    rq.onsuccess = () => ok(rq.result);
    rq.onerror = () => no(rq.error);
    rq.onblocked = () => no(new Error('blocked'));
  });
  return dbp;
}

export async function init() {
  try {
    await Promise.race([open(), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 4000))]);
  } catch {
    status.durable = false;
  }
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

export const allNotebooks = async () => (status.durable ? tx('notebooks', 'readonly', (t) => t.objectStore('notebooks').getAll()) : [...mem.notebooks.values()]);
export const getPage = async (id) => (status.durable ? tx('pages', 'readonly', (t) => t.objectStore('pages').get(id)) : mem.pages.get(id));
export const getMeta = async (id) => (status.durable ? tx('meta', 'readonly', (t) => t.objectStore('meta').get(id)) : mem.meta.get(id));

/** Pages in reading order, skipping any the notebook no longer lists. */
export async function pagesOf(book) {
  const rows = status.durable
    ? await tx('pages', 'readonly', (t) => t.objectStore('pages').index('byNotebook').getAll(book.id))
    : [...mem.pages.values()].filter((p) => p.notebookId === book.id);
  const byId = new Map(rows.map((p) => [p.id, p]));
  return book.pageIds.map((id) => byId.get(id)).filter(Boolean);
}

/** Saves any mix of records in one transaction: all of it lands or none of it does. */
export async function save({ notebooks = [], pages = [], meta = [], dropPages = [] }) {
  if (!status.durable) {
    notebooks.forEach((r) => mem.notebooks.set(r.id, structuredClone(r)));
    pages.forEach((r) => mem.pages.set(r.id, structuredClone(r)));
    meta.forEach((r) => mem.meta.set(r.id, r));
    dropPages.forEach((id) => mem.pages.delete(id));
    return;
  }
  await tx(['notebooks', 'pages', 'meta'], 'readwrite', (t) => {
    notebooks.forEach((r) => t.objectStore('notebooks').put(r));
    pages.forEach((r) => t.objectStore('pages').put(r));
    meta.forEach((r) => t.objectStore('meta').put(r));
    dropPages.forEach((id) => t.objectStore('pages').delete(id));
  });
}

export async function removeNotebook(book, pageIds) {
  if (!status.durable) {
    mem.notebooks.delete(book.id);
    pageIds.forEach((id) => mem.pages.delete(id));
    return;
  }
  await tx(['notebooks', 'pages'], 'readwrite', (t) => {
    t.objectStore('notebooks').delete(book.id);
    pageIds.forEach((id) => t.objectStore('pages').delete(id));
  });
}
