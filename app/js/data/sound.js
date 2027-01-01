// Recordings on disk. While one runs, its sound is saved in pieces every few seconds.
// When it ends, or the next time the app starts, the pieces become one file.
import { fileRecord } from './files.js';
import * as store from './store.js';

const LOCK = 'ink-twice-recording';
/** Tells other tabs that a recording is running until done resolves, so that they leave its pieces alone. */
export const hold = (done) => { navigator.locks?.request(LOCK, () => done).catch(() => {}); };

/** Saves one more piece, with the recording as it is now. bytes is an ArrayBuffer. */
export const keep = (rec, n, bytes) => store.save({ recordings: [rec], chunks: [{ id: `${rec.id}.${String(n).padStart(6, '0')}`, bytes }] });

/** Joins the pieces into a file. Resolves to the finished recording, or to null if there was no sound. */
export async function finish({ type, ...rec }) {
  const parts = await store.chunksOf(rec.id);
  if (!parts.length) { await store.save({ dropRecordings: [rec.id] }); return null; }
  const file = await fileRecord(new Blob(parts.map((p) => p.bytes)), 'Recording', 'audio', type), done = { ...rec, fileId: file.id };
  await store.save({ files: [file], recordings: [done], dropChunks: parts.map((p) => p.id) });
  return done;
}

/** Finishes recordings that a crash cut short. Resolves to how many had sound in them. */
export async function recover() {
  const work = async (lock) => {
    let n = 0;
    if (lock) for (const r of await store.allRecordings()) if (!r.fileId && await finish(r).catch(() => null)) n++; // one that fails is tried again next time
    return n;
  };
  return globalThis.navigator?.locks ? navigator.locks.request(LOCK, { ifAvailable: true }, work) : work(true);
}

/** What kind of sound this is, from its first bytes. Null for anything the app does not record. */
export const soundKind = (b) => (b.length > 11 && String.fromCharCode(...b.subarray(4, 8)) === 'ftyp' ? 'audio/mp4' : b.length > 3 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3 ? 'audio/webm' : null);
