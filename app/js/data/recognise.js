// Reading handwriting, behind one door so that the engine can change.
//
// An engine is { id, private, read(page) } where read resolves to [{ text, box, layer }],
// one for each line it found, with boxes in page points. private means that nothing
// leaves the device. None is connected yet: see D21 in docs/ARCHITECTURE.md.
import { inkVersion } from '../core/model.js';
import * as store from './store.js';

export const none = { id: 'none', private: true, read: async () => [] };

/**
 * Reads the ink of every page that changed since it was last read, one page at a time,
 * and only when quiet() says so. An engine that sends pages away also needs allowed,
 * which must come from a choice the person made.
 */
export async function readInk(quiet, engine = none, allowed = false) {
  if (engine === none || (!engine.private && !allowed)) return 0;
  let done = 0;
  const now = await store.inkVersions(), had = new Map((await store.allReadings()).map((r) => [r.id, `${r.engine} ${r.inkVersion}`]));
  for (const [id, version] of now) {
    if (version && had.get(id) === `${engine.id} ${version}`) continue;
    while (!quiet()) await new Promise((ok) => setTimeout(ok, 400));
    const page = await store.getPage(id), v = page && inkVersion(page.strokes); // pages from before version 4 have none saved
    if (!page || had.get(id) === `${engine.id} ${v}`) continue;
    const lines = page.strokes.length ? await engine.read(page) : [];
    await store.save({ readings: [{ id, engine: engine.id, inkVersion: v, lines }] });
    done++;
  }
  return done;
}
