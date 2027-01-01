// The search index. It lives in memory and is made from what is stored, so it can
// never be out of step for long and there is nothing to repair.
import { Index, wordsIn, wordsOf } from '../core/search.js';
import * as store from './store.js';

const pdfWords = new Map(); // fileId -> the words of each page. A stored PDF never changes
let made = null;

/** The index as of now. Cheap to ask for: it is only made again after something was saved. */
export function index() {
  const rev = store.revision();
  if (made?.rev !== rev) { made = { rev, ready: build() }; made.ready.catch(() => { made = null; }); }
  return made.ready;
}

async function build() {
  let since = performance.now();
  const breathe = async () => { if (performance.now() - since > 12) { await new Promise((ok) => setTimeout(ok)); since = performance.now(); } };
  const [all, folders, typed, sheets, readings] = await Promise.all([store.allNotebooks(), store.allFolders(), store.typedWords(), store.pdfPages(), store.allReadings()]);
  const out = new Index(), at = new Map(), names = new Map(folders.map((f) => [f.id, f.name]));
  for (const book of all) {
    if (book.deletedAt) continue;
    out.put(out.add({ book }), wordsIn([book.title, ...book.tags, names.get(book.folderId) ?? ''].join(' ')));
    book.pageIds.forEach((pageId, i) => at.set(pageId, out.add({ book, pageId, i })));
    for (const { pageId, title } of book.outline) if (at.has(pageId)) out.put(at.get(pageId), wordsIn(title));
    await breathe();
  }
  for (const [id, words] of typed) if (at.has(id)) { out.put(at.get(id), wordsIn(words)); await breathe(); }
  for (const { id, lines } of readings) if (at.has(id)) { out.put(at.get(id), wordsOf(lines)); await breathe(); }
  out.unread = 0;
  for (const fileId of new Set(sheets.filter((s) => at.has(s.id)).map((s) => s.fileId))) {
    if (!pdfWords.has(fileId)) {
      const text = await store.getText(fileId), pages = [];
      if (!text) { out.unread++; continue; } // still being read, see readTexts in files.js
      for (const runs of text.pages) { pages.push([...new Set(wordsOf(runs))]); await breathe(); }
      pdfWords.set(fileId, pages);
    }
  }
  for (const s of sheets) if (at.has(s.id)) { out.put(at.get(s.id), pdfWords.get(s.fileId)?.[s.index] ?? []); await breathe(); }
  return out;
}
