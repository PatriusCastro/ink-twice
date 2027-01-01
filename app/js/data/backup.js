// Backups: a zip with every notebook in data.json and the PDFs, pictures and recordings they use in files/.
// Phase 1 made a bare .inktwice.json, which is the same JSON and still opens.
import { BINDINGS, PICTURES, SCHEMA, cleanTags, isPaper, isTone } from '../core/model.js';
import { clamp } from '../core/geometry.js';
import { background, num, object, pick, sheetSize, side, stroke } from '../core/check.js';
import { newId } from '../core/ink.js';
import { cleanSpans } from '../core/sound.js';
import { fileRecord, pdfFile, pictureInfo } from './files.js';
import { soundKind } from './sound.js';
import { unzip, zip } from './zip.js';

export const toBackup = (sets, files = []) => JSON.stringify({ format: 'inktwice', schema: SCHEMA, saved: new Date().toISOString(), notebooks: sets, files });

/** sets is [{ book, pages, folder, recordings }], folder being a name. getFile(id) resolves to a FileRecord. */
export async function makeBackup(sets, getFile) {
  const ids = new Set([...sets.flatMap((s) => s.pages).flatMap((p) => [p.background?.fileId, ...p.objects.map((o) => o.fileId)]), ...sets.flatMap((s) => s.recordings ?? []).map((r) => r.fileId)].filter(Boolean));
  const files = (await Promise.all([...ids].map(getFile))).filter(Boolean);
  const data = toBackup(sets, files.map(({ id, kind, name }) => ({ id, kind, name })));
  return zip([{ name: 'data.json', blob: new Blob([data]) }, ...files.map((f) => ({ name: 'files/' + f.id, blob: f.bytes }))]);
}

/** Reads either kind of backup. lost counts files that were missing or damaged: a page without its PDF comes back with its ink on blank paper. */
export async function readBackup(blob) {
  const magic = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
  if (String.fromCharCode(...magic) !== 'PK\x03\x04') return { sets: fromBackup(await blob.text()), files: [], lost: 0 };
  const read = await unzip(blob), text = await (await read('data.json'))?.text();
  if (!text) throw new Error('This is not an Ink Twice backup.');
  const files = new Map();
  let lost = 0;
  const list = JSON.parse(text)?.files;
  for (const f of Array.isArray(list) ? list : []) {
    const bytes = ['pdf', 'image', 'audio'].includes(f?.kind) && await read('files/' + f.id);
    const info = bytes && f.kind === 'image' ? pictureInfo(new Uint8Array(await bytes.arrayBuffer())) : null;
    const sound = bytes && f.kind === 'audio' ? soundKind(new Uint8Array(await bytes.slice(0, 16).arrayBuffer())) : null;
    if (sound) files.set(f.id, await fileRecord(bytes, f.name, 'audio', sound));
    else if (bytes && f.kind === 'pdf') files.set(f.id, await pdfFile(bytes, f.name));
    else if (info && Math.max(info.w, info.h) <= 4096) files.set(f.id, await fileRecord(bytes, f.name, 'image', info.type)); // the app never stores more than 2,048 px
    else lost++;
  }
  return { sets: fromBackup(text, (id, kind) => (files.get(id)?.kind === kind ? files.get(id).id : null)), files: [...files.values()], lost };
}

/** Reads a backup as untrusted input. Everything gets a new id, so a restore never overwrites. */
export function fromBackup(text, newFile = () => null) {
  const data = JSON.parse(text);
  if (data?.format !== 'inktwice' || !Array.isArray(data.notebooks)) throw new Error('This is not an Ink Twice backup.');
  if (data.schema > SCHEMA) throw new Error('This backup was made by a newer version of Ink Twice.');
  const ids = new Map(), list = (v) => (Array.isArray(v) ? v : []);
  for (const { pages } of data.notebooks) for (const p of list(pages)) if (typeof p?.id === 'string') ids.set(p.id, newId('p'));
  const newPage = (id) => ids.get(id) ?? (typeof id === 'string' && /^p[\w-]{1,60}$/.test(id) ? id : null); // a page outside this backup may still be on the device
  return data.notebooks.map(({ book, pages, folder, recordings }) => {
    const id = newId('n'), now = Date.now();
    const clean = list(pages).map((p) => ({
      id: ids.get(p.id) ?? newId('p'), notebookId: id, w: side(p.w, 595), h: side(p.h, 842),
      paper: isPaper(p.paper) ? p.paper : 'blank', tone: isTone(p.tone) ? p.tone : 'white',
      strokes: list(p.strokes).map((s) => stroke(s, now)).filter(Boolean),
      objects: list(p.objects).map((o) => object(o, newFile, newPage)).filter(Boolean),
      ...background(p.background, newFile),
    }));
    if (!clean.length) throw new Error('This backup has a notebook with no pages.');
    const own = new Set(clean.map((p) => p.id));
    return {
      recordings: list(recordings).map((r) => ({ id: newId('r'), notebookId: id, fileId: newFile(r?.fileId, 'audio'), name: String(r?.name ?? '').slice(0, 120), started: num(r?.started, now), spans: cleanSpans(r?.spans) })).filter((r) => r.fileId && r.spans),
      folder: typeof folder === 'string' ? folder.trim().slice(0, 120) : '',
      book: {
        id, schema: SCHEMA, title: String(book?.title ?? 'Untitled').slice(0, 120), binding: pick(book?.binding, BINDINGS, 'carbon'), picture: pick(book?.picture, PICTURES, 'page'),
        size: sheetSize(book?.size) ?? 'a4', paper: isPaper(book?.paper) ? book.paper : 'ruled', tone: isTone(book?.tone) ? book.tone : 'white',
        pageIds: clean.map((p) => p.id), created: num(book?.created, now), updated: now, lastPage: 0,
        tags: cleanTags(book?.tags), favourite: book?.favourite === true,
        outline: list(book?.outline).slice(0, 5000).map((e) => ({ title: String(e?.title ?? '').slice(0, 200), pageId: ids.get(e?.pageId), level: clamp(Math.round(num(e?.level, 0)), 0, 4) })).filter((e) => own.has(e.pageId)),
      },
      pages: clean,
    };
  });
}
