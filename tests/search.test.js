import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeStroke } from '../app/js/core/ink.js';
import { cleanTags, inkVersion, listOutline, newNotebook, newPage, pdfPage, upgradeBook, webAddress } from '../app/js/core/model.js';
import { badgeOf, hits, makeObject, transformObject } from '../app/js/core/objects.js';
import { Index, fold, locate, score, wordsIn } from '../app/js/core/search.js';
import { fromBackup, toBackup } from '../app/js/data/backup.js';
import { exportPdf } from '../app/js/data/export.js';
import { none, readInk } from '../app/js/data/recognise.js';
import { index } from '../app/js/data/search.js';
import * as store from '../app/js/data/store.js';
import { PDFDocument, PDFName } from '../app/vendor/pdf-lib/pdf-lib.esm.min.js';

await store.init(); // memory only in Node
globalThis.document ??= { createElement: () => ({ getContext: () => ({ font: '', measureText(s) { return { width: s.length * parseFloat(this.font.split(' ')[1]) * 0.5 }; } }) }) };

const ink = (pts = [1, 1, 0.5]) => makeStroke({ tool: 'ball', color: '#ff0000', size: 2, layer: 0 }, pts);
const text = (words, more = {}) => makeObject({ type: 'text', layer: 0, text: words, frame: { x: 50, y: 60, w: 300, h: 20, angle: 0 }, style: { size: 16, color: '#00ff00', bold: false, align: 'left' }, ...more });
const link = (to, more = {}) => makeObject({ type: 'link', layer: 0, color: '#2f63d9', to, frame: { x: 50, y: 60, w: 100, h: 20, angle: 0 }, ...more });
const run = (words, x0 = 0, y0 = 0, x1 = x0 + words.length * 6) => ({ text: words, box: [x0, y0, x1, y0 + 12] });

// ---------- matching

test('case, accents and joined letters never matter', () => {
  assert.deepEqual(wordsIn('Piña, ÉCOLE: ﬁbre "don\'t"'), ['pina', 'ecole', 'fibre', 'don', 't']);
  assert.equal(fold('Señor'), 'senor');
});

test('one letter may be wrong in a word of five or more, and never in a number', () => {
  for (const [q, w] of [['hearr', 'heart'], ['haert', 'heart'], ['hert1', 'hert1'], ['mitocondria', 'mitochondria'], ['photosynthesiss', 'photosynthesis'], ['eart0', 'eart0'], ['xeart', 'heart'], ['hheart', 'heart'], ['eartj', 'earth']]) assert.ok(score(q, w) > 0, `${q} should find ${w}`);
  for (const [q, w] of [['haet', 'heat'], ['hxxrt', 'heart'], ['heart', 'hearing'], ['12345', '12346'], ['a', 'banana'], ['an', 'banana'], ['cell', 'hell']]) assert.equal(score(q, w), 0, `${q} should not find ${w}`);
  assert.ok(score('heart', 'heart') > score('hear', 'heart') && score('hear', 'heart') > score('art', 'heart') && score('art', 'heart') > score('hearr', 'heart'));
  assert.ok(score('水', '地下水') > 0, 'writing without spaces is found anywhere in a run');
});

test('Filipino and English in one sentence, with affixes and a slip of the pen', () => {
  const runs = [run('Ang puso ay nagpapa-pump ng dugo papunta sa lungs, tapos babalik sa left atrium. Mag-aral mamayang gabí!')];
  for (const q of ['puso', 'PUSO', 'dugo lungs', 'aral', 'papunta', 'papumta', 'gabi', 'left atriun', 'balik']) assert.ok(locate([{ runs, layer: 0 }], q).boxes.length, q);
  const at = new Index(), book = { updated: 1 };
  at.add({ book });
  at.put(at.add({ book, pageId: 'p', i: 0 }), wordsIn(runs[0].text));
  for (const q of ['puso atrium', 'nagpapa pump', 'mamayang gabi']) assert.equal(at.find(q).pages.length, 1, q);
  for (const q of ['puso kidney', 'baga']) assert.equal(at.find(q).pages.length, 0, q);
});

test('a page may leave words to its notebook, and the best answer comes first', () => {
  const at = new Index(), bio = { title: 'Biology', updated: 1 }, law = { title: 'Law', updated: 9 };
  at.put(at.add({ book: bio }), ['biology']);
  at.put(at.add({ book: bio, pageId: 'b0', i: 0 }), ['hearts']);
  at.put(at.add({ book: bio, pageId: 'b1', i: 1 }), ['heart']);
  at.put(at.add({ book: law }), ['law']);
  at.put(at.add({ book: law, pageId: 'l0', i: 0 }), ['heart']);
  const ids = (q) => at.find(q).pages.map((p) => p.pageId);
  assert.deepEqual([ids('biology heart'), ids('heart'), ids('biology'), at.find('biology').books.length, ids(''), ids('!?')], [['b1', 'b0'], ['l0', 'b1', 'b0'], [], 1, [], []]);
});

test('the mark sits on the word, across pieces a PDF cut up, and not on turned text by halves', () => {
  const one = locate([{ runs: [run('aaaaa heaps bbbbb', 100, 50, 261)], layer: 0 }], 'heaps');
  assert.deepEqual(one.boxes.flat().map(Math.round), [156, 50, 206, 62]);
  assert.deepEqual(one.snippet, ['aaaaa ', 'heaps', ' bbbbb']);
  const cut = locate([{ runs: [run('hy', 0, 0, 12), run('dration', 12.3, 0, 60)], layer: 0 }], 'hydration');
  assert.equal(cut.boxes.length, 2);
  assert.equal(locate([{ runs: [run('hy', 0, 0, 12), run('dration', 30, 0, 80)], layer: 0 }], 'hydration').boxes.length, 0);
  assert.deepEqual(locate([{ runs: [{ text: 'up heart', box: [5, 0, 17, 90] }], layer: 0 }], 'heart').boxes, [[5, 0, 17, 90]]);
  const two = locate([{ runs: [{ text: 'Heart chapter', box: null }], layer: 0 }, { runs: [run('heart')], layer: 1 }], 'heart');
  assert.deepEqual([two.layer, two.boxes.length], [1, 1], 'somewhere to point at beats a name');
  assert.deepEqual(locate([{ runs: [run('nothing')], layer: 0 }], 'heart').boxes, []);
});

// ---------- the index over storage

const shelf = async (words, more = {}) => {
  const { book, pages } = newNotebook({ title: 'T', ...more });
  pages[0].objects = [text(words)];
  await store.save({ notebooks: [book], pages });
  return { book, page: pages[0] };
};

test('typed text is found as soon as it is saved, and gone when it goes', async () => {
  const { book, page } = await shelf('zebra crossing'), count = async (q) => (await index()).find(q).pages.length;
  assert.equal(await count('zebra'), 1);
  assert.equal(await index(), await index(), 'nothing changed, so nothing is made again');
  await store.save({ pages: [{ ...page, objects: [] }] });
  assert.equal(await count('zebra'), 0);
  await store.save({ pages: [page], notebooks: [{ ...book, tags: ['striped'], outline: [{ title: 'Savannah', pageId: page.id, level: 0 }] }] });
  assert.deepEqual([await count('savannah'), (await index()).find('striped').books.length], [1, 1]);
  await store.save({ notebooks: [{ ...book, deletedAt: 5 }] });
  assert.equal(await count('zebra'), 0, 'the bin is not searched');
  await store.removeNotebook(book);
});

test('words in a PDF are found on the right page of every notebook that holds it', async () => {
  const { book } = newNotebook({ title: 'P' }), pages = [3, 0].map((i) => pdfPage(book.id, 'fx', i, { w: 9, h: 9, rotate: 0 }));
  book.pageIds = pages.map((p) => p.id);
  await store.save({ notebooks: [book], pages });
  assert.equal((await index()).unread, 1);
  await store.save({ texts: [{ id: 'fx', pages: [[run('zero')], [], [], [run('tundra')]] }] });
  const got = (await index()).find('tundra').pages;
  assert.deepEqual([got.length, got[0].i, (await index()).unread], [1, 0, 0]);
  await store.removeNotebook(book);
});

test('200 notebooks and 6,000 PDF pages answer well inside 200 ms', async () => {
  let seed = 7;
  const rand = (n) => (seed = (seed * 16807) % 2147483647) % n, word = () => Array.from({ length: 3 + rand(8) }, () => 'aeioubcdfghklmnprst'[rand(19)]).join(''), vocab = Array.from({ length: 30000 }, word);
  const at = new Index();
  for (let b = 0; b < 200; b++) {
    const book = { title: 'B' + b, updated: b };
    at.put(at.add({ book }), [vocab[rand(30000)]]);
    for (let i = 0; i < 30; i++) at.put(at.add({ book, pageId: `${b}.${i}`, i }), Array.from({ length: 220 }, () => vocab[Math.floor((rand(1000) / 1000) ** 2 * 30000)]));
  }
  const times = ['a', 'pr', 'photo', 'mitochondria', 'left ventricle of the heart'].map((q) => { const t = performance.now(); at.find(q); return performance.now() - t; });
  assert.ok(Math.max(...times) < 150, `took ${times.map(Math.round)} ms`);
});

// ---------- notebooks, tags, outline, bin

test('a notebook from before Phase 4 gains empty lists and keeps the rest', () => {
  const old = { id: 'n1', schema: 3, title: 'Old', pageIds: ['p1'] }, up = upgradeBook(old);
  assert.deepEqual([up.tags, up.favourite, up.outline, up.title, 'tags' in old], [[], false, [], 'Old', false]);
  assert.equal(upgradeBook(up), up);
});

test('tags lose their signs, spaces and doubles', () => assert.deepEqual(cleanTags([' #Biology ', 'biology', '', 7, null, 'two  words', '#']), ['Biology', 'two words']));

test('the outline follows the pages, and waits for one that undo may bring back', () => {
  const outline = [{ title: 'B', pageId: 'b' }, { title: 'A', pageId: 'a' }, { title: 'Gone', pageId: 'x' }], list = (...ids) => listOutline(outline, ids.map((id) => ({ id }))).map(({ entry, i }) => entry.title + i);
  assert.deepEqual([list('a', 'b'), list('b', 'a'), list('x', 'a')], [['A0', 'B1'], ['B0', 'A1'], ['Gone0', 'A1']]);
});

test('the bin empties only what is old enough, and leaves no page or reading behind', async () => {
  const old = await shelf('ancient'), fresh = await shelf('recent'), live = await shelf('living');
  await store.save({ notebooks: [{ ...old.book, deletedAt: 1000 }, { ...fresh.book, deletedAt: 9000 }], readings: [{ id: old.page.id, engine: 'x', inkVersion: '', lines: [] }] });
  assert.equal(await store.emptyBin(5000), 1);
  assert.deepEqual([await store.getPage(old.page.id), (await store.allReadings()).length], [undefined, 0]);
  assert.ok(await store.getPage(fresh.page.id) && await store.getPage(live.page.id));
  const { deletedAt, ...back } = (await store.allNotebooks()).find((b) => b.id === fresh.book.id);
  await store.save({ notebooks: [back] });
  assert.equal(await store.emptyBin(), 0, 'a notebook taken out of the bin is safe');
  assert.equal((await store.pagesOf(back))[0].objects[0].text, 'recent');
  for (const { book } of [fresh, live]) await store.removeNotebook(book);
});

// ---------- handwriting

test('with no engine, or one that was not allowed, no page is ever handed over', async () => {
  const { book, page } = await shelf('x');
  await store.save({ pages: [{ ...page, strokes: [ink()] }] });
  let asked = 0;
  const cloud = { id: 'cloud', private: false, read: async () => { asked++; return [run('tagalog')]; } }, local = { ...cloud, id: 'local', private: true };
  assert.deepEqual([await readInk(() => true), await readInk(() => true, none, true), await readInk(() => true, cloud), asked], [0, 0, 0, 0]);
  assert.deepEqual([await readInk(() => true, local), asked], [1, 1]);
  assert.equal((await index()).find('tagalog').pages.length, 1);
  assert.deepEqual([await readInk(() => true, local), asked], [0, 1], 'a page is not read twice');
  await store.save({ pages: [{ ...page, strokes: [ink(), ink()] }] });
  assert.deepEqual([await readInk(() => true, local), asked], [1, 2], 'until its ink changes');
  assert.notEqual(inkVersion([ink()]), inkVersion([ink()]));
  await store.removeNotebook(book);
});

// ---------- links

test('only plain web addresses are links', () => {
  assert.deepEqual(['example.com', ' https://a.ph/x?y=1#z ', 'localhost:8080/a', 'http://10.0.0.1'].map(webAddress), ['https://example.com/', 'https://a.ph/x?y=1#z', 'https://localhost:8080/a', 'http://10.0.0.1/']);
  for (const bad of ['', 'heart', 'javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,x', 'file:///etc', 'https://user:pass@bank.com', 'ftp://a.com', null, {}, 'https://']) assert.equal(webAddress(bad), null, String(bad));
});

test('a link answers only at its arrow, and keeps it there when turned', () => {
  const a = link({ page: 'p1' }), b = transformObject(a, { a: 90, k: 2, ox: 0, oy: 0 });
  for (const o of [a, b]) { const [x, y] = badgeOf(o.frame); assert.ok(hits(o, x, y) && !hits(o, o.frame.x + o.frame.w / 2, o.frame.y + o.frame.h / 2) && x < o.box[2] && x > o.box[0] && y < o.box[3] && y > o.box[1]); }
});

test('a backup keeps folder, tags, star, outline and links, and points them at the new pages', () => {
  const { book, pages: [a] } = newNotebook({ title: 'L', tags: ['one'] }), b = newPage(book);
  a.objects = [link({ page: b.id }), link({ url: 'https://a.ph/' }), link({ page: 'p-elsewhere' }), link({ url: 'javascript:alert(1)' }), link({ page: '<img>' }), link(null)];
  Object.assign(book, { pageIds: [a.id, b.id], favourite: true, outline: [{ title: 'Two', pageId: b.id, level: 2 }, { title: 'No page', pageId: 'zz', level: 1 }, null] });
  const [set] = fromBackup(toBackup([{ book, pages: [a, b], folder: ' School ' }]));
  assert.deepEqual([set.folder, set.book.tags, set.book.favourite], ['School', ['one'], true]);
  assert.deepEqual(set.book.outline, [{ title: 'Two', pageId: set.pages[1].id, level: 2 }]);
  assert.deepEqual(set.pages[0].objects.map((o) => o.to), [{ page: set.pages[1].id }, { url: 'https://a.ph/' }, { page: 'p-elsewhere' }]);
  const [plain] = fromBackup(JSON.stringify({ format: 'inktwice', schema: 3, notebooks: [{ book: { title: 'Old', tags: 'x', outline: 7 }, pages: [a] }] }));
  assert.deepEqual([plain.folder, plain.book.tags, plain.book.favourite, plain.book.outline], ['', [], false, []]);
});

test('links work in an exported PDF', async () => {
  const { book, pages: [a] } = newNotebook(), b = newPage(book);
  a.objects = [link({ page: b.id }), link({ url: 'https://a.ph/(x)' }), link({ page: 'pgone' }), link({ page: b.id }, { layer: 1 })];
  const { blob } = await exportPdf(book, [a, b], { load: async (p) => p, getFile: async () => null });
  const doc = await PDFDocument.load(await blob.arrayBuffer()), notes = doc.getPage(0).node.Annots().asArray().map((r) => doc.context.lookup(r));
  assert.equal(notes.length, 2, 'not the one that leads nowhere, nor the other pass');
  assert.equal(notes[0].lookup(PDFName.of('Dest')).get(0), doc.getPage(1).ref);
  assert.equal(notes[1].lookup(PDFName.of('A')).lookup(PDFName.of('URI')).decodeText(), 'https://a.ph/(x)');
  assert.deepEqual(notes[0].lookup(PDFName.of('Rect')).asArray().map((n) => Math.round(n.asNumber())), [49, 759, 170, 783]);
});

test('the index follows every save, without walking all pages again', async () => {
  const { book, pages } = newNotebook({ title: 'Follow' }), said = (text) => ({ ...pages[0], objects: [makeObject({ type: 'text', layer: 0, text, frame: { x: 50, y: 50, w: 200, h: 20, angle: 0 }, style: { size: 16, color: '#1d2b6b', bold: false, align: 'left' } })] });
  const hits = async (q) => (await index()).find(q).pages.filter((h) => h.pageId === pages[0].id).length;
  await store.save({ notebooks: [book], pages: [said('okapi')] });
  assert.equal(await hits('okapi'), 1);
  const saving = store.save({ pages: [said('narwhal')] });
  await index(); // asked for in the middle of a save, it must not stay old
  await saving;
  assert.deepEqual([await hits('okapi'), await hits('narwhal')], [0, 1]);
  await store.save({ pages: [pages[0]] });
  assert.equal(await hits('narwhal'), 0);
});
