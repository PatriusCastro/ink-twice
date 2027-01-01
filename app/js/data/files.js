// Files that pages and recordings point to, and turning a PDF into pages.
import { newId } from '../core/ink.js';
import { pdfPage } from '../core/model.js';
import { openPdf } from './pdf.js';
import * as store from './store.js';

/** The sha256 of an ArrayBuffer, or '' on plain http, where browsers offer no hashing. Sync names those files before it sends them. */
export const sha256 = async (buffer) => (globalThis.crypto?.subtle ? [...new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))].map((b) => b.toString(16).padStart(2, '0')).join('') : '');

/** A record for these bytes, reusing the stored one if this file was added before. kind is 'pdf', 'image' or 'audio'. */
export async function fileRecord(blob, name, kind, type) {
  // Its own copy, never a slice: WebKit can store the whole file a slice was cut from, and a restored PDF would become the entire backup.
  const buffer = await blob.arrayBuffer(), bytes = new Blob([buffer], { type }), sha = await sha256(buffer);
  return (sha && await store.fileBySha(sha)) || { id: newId('f'), kind, name: String(name).slice(0, 200), type, bytes, sha256: sha };
}
export const pdfFile = (blob, name) => fileRecord(blob, name, 'pdf', 'application/pdf');

/** Reads { type, w, h } from the start of a PNG or JPEG. Null for anything else, so a file is never taken at its word. */
export function pictureInfo(b) {
  const at = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length > 24 && at.getUint32(0) === 0x89504e47) return { type: 'image/png', w: at.getUint32(16), h: at.getUint32(20) };
  if (b.length < 4 || at.getUint16(0) !== 0xffd8) return null;
  for (let i = 2; i + 9 < b.length && b[i] === 0xff; i += 2 + at.getUint16(i + 2)) {
    if (b[i + 1] >= 0xc0 && b[i + 1] <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(b[i + 1])) return { type: 'image/jpeg', w: at.getUint16(i + 7), h: at.getUint16(i + 5) };
  }
  return null;
}

/** Reads a PDF into one page per PDF page. Nothing is saved yet. */
export async function pdfPages(blob, name, notebookId, { step = () => {}, signal } = {}) {
  const pdf = await openPdf(blob);
  try {
    const sizes = [];
    while (sizes.length < pdf.count) {
      signal?.throwIfAborted();
      const from = sizes.length, n = Math.min(20, pdf.count - from);
      sizes.push(...await Promise.all(Array.from({ length: n }, (_, k) => pdf.size(from + k))));
      step(sizes.length, pdf.count);
    }
    const file = await pdfFile(blob, name);
    signal?.throwIfAborted();
    const pages = sizes.map((s, i) => pdfPage(notebookId, file.id, i, s));
    return { file, pages, outline: (await pdf.outline()).map(({ title, index, level }) => ({ title, pageId: pages[index].id, level })) };
  } finally { pdf.close(); }
}

let reading = null, again = false;
/**
 * Keeps the text of every stored PDF for search. Works through one page at a time
 * and waits for quiet() first. A file cut short starts again next time.
 */
export function readTexts(quiet) {
  again = true; // a file imported meanwhile gets its turn too
  return (reading ??= (async () => {
    while (again) for (const id of (again = false, await store.fileIds())) {
      if (await store.getText(id)) continue;
      const file = await store.getFile(id);
      if (file?.kind !== 'pdf') continue;
      let pdf = null;
      const pages = [];
      try {
        pdf = await openPdf(file.bytes);
        for (let i = 0; i < pdf.count; i++) {
          while (!quiet()) await new Promise((ok) => setTimeout(ok, 400));
          pages.push(await pdf.text(i).catch(() => [])); // one bad page must not lose the rest
        }
        await store.save({ texts: [{ id, pages }] });
      } catch { /* unreadable now; tried again at the next start */ } finally { pdf?.close(); }
    }
  })().finally(() => { reading = null; }));
}
