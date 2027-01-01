import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeStroke } from '../app/js/core/ink.js';
import { newNotebook } from '../app/js/core/model.js';
import { eachThing } from '../app/js/core/render.js';
import { Clock, Wait, cleanSpans, clockText, fit, lengthOf, soundAt } from '../app/js/core/sound.js';

test('a late start is believed only as far as the page was free to hear of it', () => {
  const free = (busy, until) => { const w = new Wait(1000); for (let t = 1000; t < 1000 + until; t += 4) if (!busy.some(([a, b]) => t >= 1000 + a && t < 1000 + b)) w.tick(t); return w.free - 1000; };
  assert.ok(Math.abs(free([], 920) - 920) < 8, 'a calm page: the event is right');
  assert.equal(free([[0, 400]], 408), 0, 'busy from the start: the event says nothing');
  assert.ok(Math.abs(free([[600, 1000]], 1004) - 600) < 8, 'busy when it came: some time after the page was last free');
  const c = new Clock();
  c.start(1000); c.began(930); assert.equal(c.spans(3000)[0].at, 1000, 'never before the call');
  c.began(1850);
  assert.deepEqual(c.spans(3000), [{ at: 1850, offset: 0, length: 1150 }]);
  c.pause(3000); c.start(4000); c.began(4500);
  assert.deepEqual(c.spans(5000), [{ at: 1850, offset: 0, length: 1150 }, { at: 4000, offset: 1150, length: 1000 }], 'a pause is not a start');
});
import { fromBackup, makeBackup, readBackup } from '../app/js/data/backup.js';
import { finish, keep, recover, soundKind } from '../app/js/data/sound.js';
import * as store from '../app/js/data/store.js';

await store.init(); // memory only in Node
const T = 1.8e12, MIN = 60000;
const mp4 = (n = 40) => { const b = new Uint8Array(n).fill(7); b.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]); return b.buffer; };

test('a 60-minute recording with two pauses ties every stroke to its moment', () => {
  const c = new Clock();
  c.start(T); c.pause(T + 20 * MIN); c.start(T + 25 * MIN); c.pause(T + 45 * MIN); c.start(T + 46 * MIN);
  const spans = c.spans(T + 66 * MIN);
  assert.equal(lengthOf(spans), 60 * MIN);
  const at = (min) => { const v = soundAt(spans, T + min * MIN); return v === null ? null : v / MIN; };
  assert.deepEqual([0, 10, 20, 22, 25, 26, 45, 45.5, 46, 66].map(at), [0, 10, 20, 20, 20, 21, 40, 40, 40, 60]);
  assert.deepEqual([at(-0.01), at(66.01)], [null, null], 'ink from before or after has no sound');
  assert.equal(soundAt([], T), null);
});

test('pausing twice or starting twice changes nothing, and a running clock can be read', () => {
  const c = new Clock();
  c.start(T); c.start(T + 500);
  assert.equal(lengthOf(c.spans(T + 1000)), 1000);
  c.pause(T + 2000); c.pause(T + 9000);
  assert.equal(c.running, false);
  assert.deepEqual(c.spans(T + 99999), [{ at: T, offset: 0, length: 2000 }]);
});

test('two clocks that drift apart are brought together, from start to end', () => {
  const spans = [{ at: T, offset: 0, length: 30 * MIN }, { at: T + 40 * MIN, offset: 30 * MIN, length: 30 * MIN }], real = 60 * MIN * 1.0005; // 1.8 s long after an hour
  const good = fit(spans, real);
  for (const min of [0, 15, 29, 41, 60, 69.9]) {
    const wall = T + min * MIN, truth = (min < 30 ? min : min - 10) * MIN * 1.0005;
    assert.ok(Math.abs(soundAt(good, wall) - truth) < 5, `${min} min`);
  }
});

test('when the sound ended early, what came before keeps its place', () => {
  const spans = [{ at: T, offset: 0, length: 10 * MIN }, { at: T + 12 * MIN, offset: 10 * MIN, length: 30 * MIN }], cut = fit(spans, 15 * MIN);
  assert.equal(soundAt(cut, T + 5 * MIN), 5 * MIN);
  assert.equal(soundAt(cut, T + 14 * MIN), 12 * MIN);
  assert.equal(soundAt(cut, T + 20 * MIN), null);
  for (const odd of [Infinity, NaN, 0, undefined]) assert.equal(fit(spans, odd), spans);
});

test('only ink the sound has not reached is pale, and never in Compare', () => {
  const { pages: [page] } = newNotebook(), ink = (t) => makeStroke({ tool: 'ball', color: '#111111', size: 2, layer: 0 }, [1, 1, 0.5], t);
  page.strokes = [ink(1), ink(2)];
  const shades = (mode) => { const out = []; eachThing(page, { mode, pale: (s) => s.t > 1 }, (s, c, a) => out.push(a)); return out; };
  assert.deepEqual(shades('notes'), [1, 0.22]);
  assert.deepEqual(shades('compare'), [0.5, 0.5]);
});

test('pieces become one file in order, and a crash loses only the last piece', async () => {
  const { book, pages } = newNotebook({ title: 'Lecture' }), rec = { id: 'rcrash', notebookId: book.id, fileId: null, type: 'audio/mp4', name: '', started: T, spans: [{ at: T, offset: 0, length: 2000 }] };
  await store.save({ notebooks: [book], pages });
  await keep(rec, 0, mp4());
  await keep({ ...rec, spans: [{ at: T, offset: 0, length: 4000 }] }, 1, new Uint8Array([1, 2, 3]).buffer);
  assert.equal(await recover(), 1); // the app starts again
  const [done] = await store.recordingsOf(book.id), file = await store.getFile(done.fileId);
  assert.deepEqual([lengthOf(done.spans), file.kind, file.type, file.bytes.size, 'type' in done], [4000, 'audio', 'audio/mp4', 43, false]);
  assert.deepEqual([...new Uint8Array(await file.bytes.slice(40).arrayBuffer())], [1, 2, 3]);
  assert.equal((await store.chunksOf('rcrash')).length, 0);
  assert.equal(await recover(), 0);
});

test('a recording with no sound leaves nothing, and a deleted notebook takes its recordings', async () => {
  const { book, pages } = newNotebook(), rec = (id) => ({ id, notebookId: book.id, fileId: null, type: 'audio/mp4', name: '', started: T, spans: [] });
  await store.save({ notebooks: [book], pages, recordings: [rec('rnone')] });
  assert.equal(await finish(rec('rnone')), null);
  assert.equal((await store.recordingsOf(book.id)).length, 0);
  await keep(rec('rleft'), 0, mp4());
  await store.removeNotebook(book);
  assert.deepEqual([(await store.recordingsOf(book.id)).length, (await store.chunksOf('rleft')).length], [0, 0]);
});

test('a backup carries recordings, and ink still finds its moment', async () => {
  const { book, pages } = newNotebook({ title: 'Kept' });
  pages[0].strokes = [makeStroke({ tool: 'ball', color: '#111111', size: 2, layer: 0 }, [1, 1, 0.5], T + 1500)];
  await store.save({ notebooks: [book], pages });
  const rec = { id: 'rkeep', notebookId: book.id, fileId: null, type: 'audio/mp4', name: 'Week 3', started: T, spans: [{ at: T, offset: 0, length: 4000 }] };
  await keep(rec, 0, mp4(64));
  await finish(rec);
  const { sets: [set], files, lost } = await readBackup(await makeBackup([{ book, pages, recordings: await store.recordingsOf(book.id) }], store.getFile));
  assert.deepEqual([lost, files.length, files[0].kind, set.recordings.length, set.recordings[0].name, set.recordings[0].notebookId], [0, 1, 'audio', 1, 'Week 3', set.book.id]);
  assert.notEqual(set.recordings[0].id, 'rkeep');
  assert.equal(soundAt(set.recordings[0].spans, set.pages[0].strokes[0].t), 1500);
});

test('recordings in a hostile backup are dropped, never the notebook', () => {
  const good = { fileId: 'f1', name: 'ok', started: T, spans: [{ at: T, offset: 0, length: 5 }] }, page = { w: 595, h: 842, strokes: [] };
  const bad = [null, 7, { ...good, fileId: 'f2' }, { ...good, spans: [] }, { ...good, spans: [{ at: 'x', length: 5 }] }, { ...good, spans: [{ at: 5, length: 1e20 }] }, { ...good, spans: [{ at: 10, length: 5 }, { at: 11, length: 5 }] }];
  const [set] = fromBackup(JSON.stringify({ format: 'inktwice', schema: 5, notebooks: [{ book: {}, pages: [page], recordings: [...bad, good] }] }), (id, kind) => (id === 'f1' && kind === 'audio' ? 'fnew' : null));
  assert.deepEqual(set.recordings.map((r) => [r.fileId, r.name]), [['fnew', 'ok']]);
  const [old] = fromBackup(JSON.stringify({ format: 'inktwice', schema: 4, notebooks: [{ book: {}, pages: [page] }] }));
  assert.deepEqual(old.recordings, []);
  assert.deepEqual(cleanSpans([{ at: 1, offset: 999, length: 5 }, { at: 9, offset: -3, length: 2 }]), [{ at: 1, offset: 0, length: 5 }, { at: 9, offset: 5, length: 2 }], 'offsets are worked out, not believed');
});

test('sound is known by its bytes, and time is told plainly', () => {
  assert.deepEqual([soundKind(new Uint8Array(mp4())), soundKind(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0])), soundKind(new TextEncoder().encode('<html>hello</html>')), soundKind(new Uint8Array())], ['audio/mp4', 'audio/webm', null, null]);
  assert.deepEqual([0, 65000, 3599999, 3845000].map(clockText), ['0:00', '1:05', '59:59', '1:04:05']);
});
