// The .inktwice file: everything about one or more notebooks as JSON.
import { BINDINGS, PAPERS, SCHEMA, SIZES, TONES } from '../core/model.js';
import { INKS, makeStroke, newId } from '../core/ink.js';

export const toBackup = (sets) => JSON.stringify({ format: 'inktwice', schema: SCHEMA, saved: new Date().toISOString(), notebooks: sets });

const num = (v, d) => (Number.isFinite(v) ? v : d);
const pick = (v, list, d) => (list.includes(v) ? v : d);

/** Reads a backup as untrusted input. Everything gets a new id, so a restore never overwrites. */
export function fromBackup(text) {
  const data = JSON.parse(text);
  if (data?.format !== 'inktwice' || !Array.isArray(data.notebooks)) throw new Error('This is not an Ink Twice backup.');
  if (data.schema > SCHEMA) throw new Error('This backup was made by a newer version of Ink Twice.');
  return data.notebooks.map(({ book, pages }) => {
    const id = newId('n'), now = Date.now();
    const clean = (Array.isArray(pages) ? pages : []).map((p) => ({
      id: newId('p'), notebookId: id, w: num(p.w, 595), h: num(p.h, 842),
      paper: pick(p.paper, PAPERS, 'blank'), tone: pick(p.tone, TONES, 'white'),
      strokes: (p.strokes ?? []).filter((s) => s.tool in INKS && Array.isArray(s.pts) && s.pts.length >= 3 && s.pts.length % 3 === 0 && s.pts.every(Number.isFinite))
        .map((s) => makeStroke({ tool: s.tool, color: /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : '#1d2b6b', size: num(s.size, 2), layer: s.layer ? 1 : 0 }, s.pts, num(s.t, now), num(s.d, 0))),
    }));
    if (!clean.length) throw new Error('This backup has a notebook with no pages.');
    return {
      book: {
        id, schema: SCHEMA, title: String(book?.title ?? 'Untitled').slice(0, 120), binding: pick(book?.binding, BINDINGS, 'carbon'),
        size: pick(book?.size, Object.keys(SIZES), 'a4'), paper: pick(book?.paper, PAPERS, 'ruled'), tone: pick(book?.tone, TONES, 'white'),
        pageIds: clean.map((p) => p.id), created: num(book?.created, now), updated: now, lastPage: 0,
      },
      pages: clean,
    };
  });
}
