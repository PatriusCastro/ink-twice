import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeStroke, outline } from '../app/js/core/ink.js';
import { COLUMNS, PAPERS, SCHEMA, isPaper, isTone, newNotebook, newPage, paperName, pdfPage, readPaper } from '../app/js/core/model.js';
import { contrast, fromHsv, screenColours, toHsv } from '../app/js/core/colour.js';
import { drawPaper, toneOf } from '../app/js/core/render.js';
import { PdfPath, inkTo, pageMatrix, visibleBox } from '../app/js/core/pdf-path.js';
import { fromBackup, makeBackup, readBackup } from '../app/js/data/backup.js';
import { exportPdf } from '../app/js/data/export.js';
import { runBox } from '../app/js/data/pdf.js';
import { init, layoutOf, migrate, save } from '../app/js/data/store.js';
import { unzip, zip } from '../app/js/data/zip.js';
import { PDFArray, PDFDocument, PDFName, decodePDFRawStream, degrees } from '../app/vendor/pdf-lib/pdf-lib.esm.min.js';

await init(); // Node has no IndexedDB, so the store falls back to memory

const stroke = (pts, more = {}) => makeStroke({ tool: 'ball', color: '#ff0000', size: 2, layer: 0, ...more }, pts);

test('every paper stays on its page, at any size, and no two look the same', () => {
  for (const [w, h] of [[595, 842], [842, 595], [198, 198], [198, 2835], [2835, 198]]) {
    const seen = new Map();
    for (const paper of PAPERS) {
      const pen = new PdfPath();
      drawPaper(pen, { w, h, paper, tone: 'white' });
      const ops = pen.out.join('\n');
      for (const [, x, y] of ops.matchAll(/^(-?[\d.]+) (-?[\d.]+) [ml]$/gm)) assert.ok(+x >= 0 && +x <= w + 1 && +y >= 0 && +y <= h, `${paper} at ${w} by ${h}: ${x}, ${y}`);
      if (w === 595) { assert.ok(!seen.has(ops), `${paper} looks like ${seen.get(ops)}`); seen.set(ops, paper); }
    }
  }
});

test('columns are the plain paper with lines added, on a line of the grid where there is one', () => {
  const draw = (paper) => { const pen = new PdfPath(); drawPaper(pen, { w: 595, h: 842, paper, tone: 'white' }); return pen.out.join('\n'); };
  assert.deepEqual([COLUMNS.columns, COLUMNS.thirds, COLUMNS['dots-3']], [{ plain: 'ruled', n: 2 }, { plain: 'ruled', n: 3 }, { plain: 'dots', n: 3 }]); // the first two are in notebooks already
  for (const [paper, { plain, n }] of Object.entries(COLUMNS)) {
    assert.ok(draw(paper).startsWith(draw(plain)), paper);
    const added = [...draw(paper).slice(draw(plain).length).matchAll(/^(-?[\d.]+) (-?[\d.]+) m$/gm)].map((m) => +m[1]);
    assert.equal(added.length, n - 1, paper);
    assert.ok([...draw(paper).slice(draw(plain).length).matchAll(/^-?[\d.]+ (-?[\d.]+) [ml]$/gm)].every((m, i) => +m[1] === (i % 2 ? 842 : 0)), `${paper} runs from edge to edge`);
    if (plain === 'grid' || plain === 'dots') assert.ok(added.every((x) => x % 18 === 0), `${paper}: ${added}`);
  }
});

test('column lines may have a colour and width of their own, and nothing odd gets through', () => {
  for (const look of [{ plain: 'grid', n: 2, color: '#d4145a', width: 2.5 }, { plain: 'ruled', n: 3, color: undefined, width: 6 }, { plain: 'dots', n: 2, color: '#15171f', width: 1 }, { plain: 'blank', n: 1, color: undefined, width: 1 }]) {
    assert.deepEqual(readPaper(paperName(look)), look);
    assert.ok(isPaper(paperName(look)));
  }
  assert.equal(paperName({ plain: 'grid', n: 2, width: 1 }), 'grid-2', 'the usual look needs no more than the name');
  assert.ok(PAPERS.every(isPaper));
  for (const v of ['grid-2/red/2', 'grid-2/#d4145a/9', 'grid-2/#d4145a/0', 'grid-2/#D4145A/2x', 'grid/#d4145a/2', 'week/#d4145a/2', 'grid-4', 'toString//1', 'constructor', '', null, 5, ['grid']]) assert.ok(!isPaper(v), String(v));
  const pen = new PdfPath();
  drawPaper(pen, { w: 595, h: 842, paper: 'grid-2/#ff0000/2.5', tone: 'night' });
  assert.match(pen.out.join('\n'), /1 0 0 RG 2\.5 w\n306 0 m\n306 842 l/);
});

test('a page colour of your own keeps its lines easy to see and not too strong, light or dark', () => {
  assert.equal(Math.round(contrast('#ffffff', '#767676') * 100), 454); // a known value
  for (const sheet of ['#ffffff', '#fbf1de', '#e0f3e4', '#15171f', '#000000', '#ff0000', '#0000ff', '#808080', '#767676', '#00ff00', '#7a5230']) {
    const t = toneOf(sheet), c = contrast(t.sheet, t.line);
    assert.ok(isTone(t.line) && isTone(t.margin), sheet);
    assert.ok(c > 1.12 && c < 3, `${sheet}: ${c}`);
    assert.ok(contrast(sheet, t.dark ? '#ffffff' : '#13243f') >= 3.3, `the words on its tab, ${sheet}`);
  }
  assert.ok(toneOf('#15171f', 'memory').dark && !toneOf('#fbf1de', 'memory').dark);
  for (const v of ['red', '#fff', '#FFFFFF', '#ffffff0', 'constructor', '', null, 7]) assert.ok(!isTone(v), String(v));
});

test('the colour wheel gives back the colour it was given', () => {
  assert.deepEqual([[0, 1, 1], [60, 1, 1], [120, 1, 1], [240, 1, 0.5], [0, 0, 1], [200, 1, 0]].map((c) => fromHsv(...c)), ['#ff0000', '#ffff00', '#00ff00', '#000080', '#ffffff', '#000000']);
  for (let n = 0; n < 0xffffff; n += 4099) { const hex = '#' + n.toString(16).padStart(6, '0'); assert.equal(fromHsv(...toHsv(hex)), hex); }
});

test('words can be read on a screen of any colour, and on its buttons', () => {
  const steps = ['00', '33', '66', '77', '99', 'cc', 'ff'];
  for (const r of steps) for (const g of steps) for (const b of steps) {
    const hex = `#${r}${g}${b}`, { dark, vars: { ink, soft, card = '#ffffff', tint = '#e6eefa' } } = screenColours(hex);
    for (const [words, on] of [[ink, hex], [soft, hex], [ink, card], [soft, card], [ink, tint]]) assert.ok(contrast(words, on) >= 4.5, `${words} on ${on}, screen ${hex}, dark ${dark}: ${contrast(words, on)}`);
  }
});

// ---------- storage

/** Stands in for IndexedDB during an upgrade and writes down what was made. */
function fakeDb(existing = []) {
  const made = [], stores = Object.fromEntries(existing.map((n) => [n, n]));
  const store = (name) => ({ createIndex: (i) => (made.push(`${name}.${i}`), store(name)), openCursor: () => (made.push(`${name} read`), {}) });
  return { made, db: { createObjectStore: (n) => { assert.ok(!(n in stores), `${n} made twice`); stores[n] = n; made.push(n); return store(n); } }, t: { objectStore: (n) => { assert.ok(n in stores); return store(n); } } };
}

const V4 = ['folders', 'readings', 'pages.byWords', 'pages.byInk', 'pages.byPdfPage'], V5 = ['recordings', 'recordings.byNotebook', 'recordings.bySound', 'chunks'], V6 = ['tracks', 'tracks.byWaiting', 'marks', 'marks.byNotebook', 'links', 'outbox'];
test('a version 1 database keeps its stores and gains the new ones', () => {
  const old = fakeDb(['notebooks', 'pages', 'meta']);
  migrate(old.db, old.t, 1);
  assert.deepEqual(old.made, ['files', 'files.bySha', 'texts', 'pages.bySize', 'pages.byFile', 'pages.byPicture', ...V4, ...V5, ...V6]);
  const last = fakeDb(['notebooks', 'pages', 'meta', 'files', 'texts']);
  migrate(last.db, last.t, 2);
  assert.deepEqual(last.made, ['pages.byPicture', ...V4, ...V5, ...V6]);
  const objects = fakeDb(['notebooks', 'pages', 'meta', 'files', 'texts']);
  migrate(objects.db, objects.t, 3);
  assert.deepEqual(objects.made, [...V4, 'pages read', ...V5, ...V6], 'only version 3 can hold typed text that is not listed yet');
  const find = fakeDb(['notebooks', 'pages', 'meta', 'files', 'texts', 'folders', 'readings']);
  migrate(find.db, find.t, 4);
  assert.deepEqual(find.made, [...V5, ...V6], 'version 5 reads and rewrites nothing');
  const sound = fakeDb(['notebooks', 'pages', 'meta', 'files', 'texts', 'folders', 'readings', 'recordings', 'chunks']);
  migrate(sound.db, sound.t, 5);
  assert.deepEqual(sound.made, V6, 'nor does version 6');
  const fresh = fakeDb();
  migrate(fresh.db, fresh.t, 0);
  assert.deepEqual(fresh.made.filter((n) => !n.includes('.')), ['notebooks', 'pages', 'meta', 'files', 'texts', 'folders', 'readings', 'recordings', 'chunks', 'tracks', 'marks', 'links', 'outbox']);
});

test('a page whose ink is not loaded can never be saved over the real one', async () => {
  await assert.rejects(save({ pages: [{ id: 'p1', w: 1, h: 1, strokes: null, objects: null }] }), /not loaded/);
});

test('a notebook opens as sizes only, in reading order', async () => {
  const { book, pages: [a] } = newNotebook(), b = { ...newPage(book), w: 300, h: 200 };
  book.pageIds = [b.id, 'gone', a.id];
  await save({ notebooks: [book], pages: [a, b] });
  assert.deepEqual(await layoutOf(book), [b, a].map(({ id, w, h }) => ({ id, notebookId: book.id, w, h, strokes: null, objects: null })));
});

// Saved from Phase 1. Do not regenerate: its point is to stay old.
const V1 = '{"format":"inktwice","schema":1,"saved":"2027-01-01T00:00:00.000Z","notebooks":[{"book":{"id":"n1","schema":1,"title":"Old","binding":"mint","size":"a4","paper":"grid","tone":"canary","pageIds":["p1"],"created":5,"updated":6,"lastPage":0},"pages":[{"id":"p1","notebookId":"n1","w":595,"h":842,"paper":"grid","tone":"canary","strokes":[{"id":"s1","tool":"ball","color":"#15171f","size":1.8,"layer":1,"t":77,"d":9,"pts":[1,2,0.5,3,4,0.5],"box":[0,1,4,5]}]}]}]}';

test('a version 1 backup opens with nothing lost', async () => {
  const { sets: [{ book, pages: [page] }], files } = await readBackup(new Blob([V1]));
  assert.deepEqual([book.title, book.binding, book.schema, book.created, files.length], ['Old', 'mint', SCHEMA, 5, 0]);
  assert.deepEqual([page.w, page.paper, page.tone, page.background], [595, 'grid', 'canary', undefined]);
  const [s] = page.strokes;
  assert.deepEqual([s.pts, s.layer, s.t, s.d, s.size, s.color], [[1, 2, 0.5, 3, 4, 0.5], 1, 77, 9, 1.8, '#15171f']);
});

// ---------- backups

const withPdf = (fileId = 'f1') => {
  const { book } = newNotebook({ title: 'B' });
  const pages = [pdfPage(book.id, fileId, 0, { w: 300, h: 200, rotate: 90 }), pdfPage(book.id, fileId, 4, { w: 300, h: 200, rotate: 0 })];
  book.pageIds = pages.map((p) => p.id);
  return { book, pages };
};
const record = (bytes, id = 'f1') => ({ id, kind: 'pdf', name: 'a.pdf', type: 'application/pdf', bytes: new Blob([bytes]), sha256: '' });

test('a backup carries its PDFs, once each, and restores under new ids', async () => {
  const blob = await makeBackup([withPdf()], async () => record('pdf bytes'));
  const { sets: [{ pages }], files, lost } = await readBackup(blob);
  assert.deepEqual([files.length, lost, await files[0].bytes.text(), files[0].name], [1, 0, 'pdf bytes', 'a.pdf']);
  assert.notEqual(files[0].id, 'f1');
  assert.deepEqual(pages.map((p) => p.background), [{ kind: 'pdf', fileId: files[0].id, index: 0, rotate: 90 }, { kind: 'pdf', fileId: files[0].id, index: 4, rotate: 0 }]);
});

test('a backup missing its PDF still gives back the ink', async () => {
  const set = withPdf();
  set.pages[0].strokes = [stroke([1, 1, 0.5])];
  const { sets: [{ pages }] } = await readBackup(await makeBackup([set], async () => undefined));
  assert.equal(pages[0].background, undefined);
  assert.equal(pages[0].strokes.length, 1);
});

test('zip: round trip, missing names, damage, and files zipped by something else', async () => {
  const made = await zip([{ name: 'a.txt', blob: new Blob(['hello']) }, { name: 'files/é', blob: new Blob([]) }]);
  const read = await unzip(made);
  assert.equal(await (await read('a.txt')).text(), 'hello');
  assert.equal((await read('files/é')).size, 0);
  assert.equal(await read('../etc'), null);
  const bytes = new Uint8Array(await made.arrayBuffer());
  bytes[36] ^= 1; // one bit inside "hello"
  await assert.rejects((await unzip(new Blob([bytes])))('a.txt'), /damaged/);
  await assert.rejects(unzip(new Blob(['PK\x03\x04 nope'])), /damaged/);
});

// ---------- geometry

const apply = ([a, b, c, d, e, f], x, y) => [a * x + c * y + e, b * x + d * y + f].map((v) => Math.round(v * 1e6) / 1e6 + 0);

test('page points land on the right corner of a PDF page, however it is turned', () => {
  const box = [10, 20, 110, 220]; // 100 wide, 200 high, cropped away from the origin
  const corner = { 0: [10, 220], 90: [10, 20], 180: [110, 20], 270: [110, 220] }; // where the top left of the view is
  const right = { 0: [110, 220], 90: [10, 220], 180: [10, 20], 270: [110, 20] }; // and the top right
  for (const r of [0, 90, 180, 270]) {
    const [w, h] = r % 180 ? [200, 100] : [100, 200], m = pageMatrix(box, r, w, h);
    assert.deepEqual([apply(m, 0, 0), apply(m, w, 0)], [corner[r], right[r]], `rotated ${r}`);
    assert.ok(m[0] * m[3] - m[1] * m[2] < 0, 'a flip, never a second mirror');
  }
  assert.deepEqual(apply(pageMatrix([0, 0, 100, 200], 0, 200, 400), 200, 400), [100, 0]); // a page with its own unit
});

test('the visible box is the crop box inside the media box', () => {
  assert.deepEqual(visibleBox([0, 0, 100, 100], [-5, 10, 50, 500]), [0, 10, 50, 100]);
  assert.deepEqual(visibleBox([0, 0, 100, 100], [200, 200, 300, 300]), [0, 0, 100, 100]);
});

test('a run of turned text still gets an upright box', () => {
  assert.deepEqual(runBox({ transform: [0, 10, -10, 0, 50, 60], width: 30, height: 10 }, (x, y) => [x, 100 - y]), [40, 10, 50, 40]);
});

// ---------- the path writer

test('ink is written as lines: one for an even pen, several for a pressure pen, a filled outline when see-through', () => {
  const ops = (s, alpha) => { const pen = new PdfPath(); inkTo(pen, s, '#ff0000', alpha); return String(pen); };
  const pts = [0, 0, 0.2, 10, 0, 0.9, 20, 5, 0.4], count = (t, op) => (t.match(new RegExp(`^${op}$`, 'gm')) ?? []).length;
  const ball = ops(stroke(pts), 1), pen = ops(stroke(pts, { tool: 'fountain' }), 1), pale = ops(stroke(pts, { tool: 'fountain' }), 0.5);
  assert.deepEqual([count(ball, 'S'), count(ball, 'f')], [1, 0]);
  assert.ok(ball.includes(' 1.68 w'), 'as wide as on screen: 2 x 0.42 x 2');
  assert.ok(count(pen, 'S') > 3 && count(pen, 'f') === 0);
  assert.deepEqual([count(pale, 'S'), count(pale, 'f')], [0, 1]);
  assert.match(ops(stroke([5, 6, 0.5]), 1), /5 6 m\n5 6 l\nS$/);
  assert.deepEqual([count(ops(stroke(pts, { dash: 'dot' }), 1), 'S'), count(ops(stroke(pts, { dash: 'dot' }), 1), 'f')], [0, 1], 'a broken line is its own outline, so its gaps stay open');
});

test('a filled outline is one path, with discs and quads turning the same way', () => {
  const pen = new PdfPath();
  outline(stroke([0, 0, 0.5, 30, 0, 0.5, 2, 1, 0.5]), pen);
  const shapes = pen.path.join('\n').split(/\n(?=\S+ \S+ m$)/m).map((s) => s.trim()).filter(Boolean).map((s) => s.split('\n').map((l) => l.split(' ').slice(0, -1).map(Number).slice(-2)));
  const area = (p) => p.reduce((a, [x, y], i) => { const [u, v] = p[(i + 1) % p.length]; return a + x * v - u * y; }, 0);
  assert.ok(shapes.length > 20 && shapes.every((s) => area(s) > 0));
  pen.fillStyle = '#ff8000'; pen.globalAlpha = 0.34; pen.fill();
  const text = String(pen);
  assert.ok(text.startsWith('/InkTwice34 gs 1 0.5 0 rg'));
  assert.equal(text.match(/^f$/gm).length, 1);
  assert.ok(!/NaN|undefined|e-/.test(text));
});

test('nothing is painted for an empty path, which some readers reject', () => {
  const pen = new PdfPath();
  pen.beginPath(); pen.stroke();
  assert.equal(String(pen), '');
});

// ---------- export

async function source(rotations) {
  const doc = await PDFDocument.create();
  for (const r of rotations) { const p = doc.addPage([200, 400]); p.setRotation(degrees(r)); p.setCropBox(10, 20, 100, 300); p.drawText('hello', { x: 30, y: 40 }); }
  return doc.save();
}
const inkOf = (doc, i) => {
  const { node } = doc.getPage(i), list = node.Contents();
  const refs = list instanceof PDFArray ? list.asArray() : [list];
  return refs.map((r) => new TextDecoder('latin1').decode(decodePDFRawStream(doc.context.lookup(r)).decode())).join('');
};

test('export keeps the PDF pages, their turn and their text, and adds ink', async () => {
  const bytes = await source([0, 90]), { book } = newNotebook();
  const a = pdfPage(book.id, 'f1', 1, { w: 300, h: 100, rotate: 90 }), b = { ...a, id: 'p2' }, c = newPage(book);
  a.strokes = [stroke([5, 5, 0.5]), stroke([9, 9, 0.5], { tool: 'marker', color: '#00ff00' }), stroke([7, 7, 0.5], { layer: 1, color: '#0000ff' })];
  const run = (pass, pages = [a, b, c]) => exportPdf(book, pages, { pass, load: async (p) => p, getFile: async () => record(bytes), picture: () => assert.fail('no picture needed') });
  const { blob, pictures } = await run('notes'), doc = await PDFDocument.load(await blob.arrayBuffer());
  assert.deepEqual([doc.getPageCount(), pictures, doc.getPage(0).getRotation().angle, doc.getPage(2).getWidth()], [3, 0, 90, 595]);
  const one = inkOf(doc, 0);
  assert.ok(one.includes('Tj') && one.includes('0 1 1 0 10 20 cm'));
  assert.ok(one.includes('0 1 0 RG') && one.indexOf('0 1 0 RG') < one.indexOf('1 0 0 RG'), 'highlighter goes under ink');
  assert.ok(!one.includes('0 0 1 RG'), 'the second pass is left out');
  assert.ok(!inkOf(doc, 1).includes('1 0 0 RG'), 'a duplicate of the page does not get its ink');
  assert.ok(doc.getPage(0).node.Resources().lookup(PDFName.of('ExtGState')).has(PDFName.of('InkTwice34')));

  const memory = await PDFDocument.load(await (await run('memory', [a])).blob.arrayBuffer());
  assert.ok(inkOf(memory, 0).includes('0 0 1 RG') && !inkOf(memory, 0).includes('Tj'));
});

test('a PDF that cannot be copied goes in as a picture, and cancel stops an export', async () => {
  const { book, pages } = withPdf(), stop = new AbortController();
  let asked = 0;
  const opt = { load: async (p) => p, getFile: async () => record('not a pdf'), picture: async () => { asked++; return null; } };
  const { blob } = await exportPdf(book, pages, opt);
  assert.deepEqual([asked, (await PDFDocument.load(await blob.arrayBuffer())).getPageCount()], [2, 2]);
  stop.abort();
  await assert.rejects(exportPdf(book, pages, { ...opt, signal: stop.signal }), { name: 'AbortError' });
});

test('covers: an old notebook shows its first page, and a picture survives a backup or is refused', () => {
  assert.equal(fromBackup(V1)[0].book.picture, 'page');
  const made = (picture, binding) => { const d = JSON.parse(V1); Object.assign(d.notebooks[0].book, { picture, binding }); return fromBackup(JSON.stringify(d))[0].book; };
  assert.deepEqual([made('drop', 'sun').picture, made('drop', 'sun').binding], ['drop', 'sun']);
  assert.deepEqual([made('<img src=x>', 'javascript:').picture, made('<img src=x>', 'javascript:').binding], ['page', 'carbon']);
});
