import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeStroke, transformStroke } from '../app/js/core/ink.js';
import { History, SCHEMA, contents, diff, newNotebook, newPage, upgradePage } from '../app/js/core/model.js';
import { caughtObject, corners, cropTo, hits, makeObject, shapeInk, shapePath, sized, tapeFrame, tapePath, touchesShape, transformObject } from '../app/js/core/objects.js';
import { PdfPath } from '../app/js/core/pdf-path.js';
import { eachThing, lineStart, textLines } from '../app/js/core/render.js';
import { breakLines } from '../app/js/core/text.js';
import { fromBackup, makeBackup, readBackup, toBackup } from '../app/js/data/backup.js';
import { exportPdf } from '../app/js/data/export.js';
import { pictureInfo } from '../app/js/data/files.js';
import { getPage, init, pagesOf, save } from '../app/js/data/store.js';
import { PDFArray, PDFDocument, PDFName, decodePDFRawStream } from '../app/vendor/pdf-lib/pdf-lib.esm.min.js';

await init(); // memory only in Node
// Stands in for the canvas that measures text: every letter is half its size wide.
globalThis.document = { createElement: () => ({ getContext: () => ({ font: '', measureText(s) { return { width: s.length * parseFloat(this.font.split(' ')[1]) * 0.5 }; } }) }) };

const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
const near = (a, b, eps = 0.02) => a.flat().forEach((v, i) => assert.ok(Math.abs(v - b.flat()[i]) < eps, `${a} is not ${b}`));
const ink = (pts, more = {}) => makeStroke({ tool: 'ball', color: '#ff0000', size: 2, layer: 0, ...more }, pts);
const frame = (x, y, w, h, angle = 0) => ({ x, y, w, h, angle });
const text = (more = {}) => makeObject({ type: 'text', layer: 0, text: 'hello there', frame: frame(50, 60, 100, 20), style: { size: 16, color: '#00ff00', bold: false, align: 'left' }, ...more });
const image = (more = {}) => makeObject({ type: 'image', layer: 0, fileId: 'f1', crop: [0, 0, 1, 1], frame: frame(100, 100, 80, 40), ...more });
const tape = (more = {}) => makeObject({ type: 'tape', layer: 0, color: '#ffce3a', open: false, frame: frame(20, 20, 60, 16), ...more });
const shape = (kind, pts, more = {}) => makeObject({ type: 'shape', layer: 0, shape: kind, pts, color: '#0000ff', size: 2, ...more });

test('strokes and objects turn, grow and move by the same rule', () => {
  const t = { a: 90, k: 2, ox: 10, oy: 10, dx: 5, dy: 0 };
  const s = transformStroke(ink([20, 10, 0.5]), t), l = transformObject(shape('line', [10, 10, 20, 10]), t), i = transformObject(image({ frame: frame(10, 10, 20, 10) }), t);
  near([s.pts[0], s.pts[1]], [15, 30]);
  near(l.pts, [15, 10, 15, 30]);
  near(corners(i.frame), [[15, 10], [15, 50], [-5, 50], [-5, 10]]);
  assert.deepEqual([l.size, i.frame.angle, s.size], [4, 90, 4]);
});

test('a change makes a new frozen object with a new id, and turning back returns it', () => {
  const a = text({ frame: frame(50, 60, 100, 20, 30) }), b = transformObject(a, { a: 25, ox: 7, oy: 9 }), c = transformObject(b, { a: -25, ox: 7, oy: 9 });
  assert.notEqual(a.id, b.id);
  assert.ok(Object.isFrozen(a) && Object.isFrozen(a.frame) && Object.isFrozen(a.style));
  near(corners(c.frame), corners(a.frame));
});

test('its box holds every kind of object, however it is turned', () => {
  for (const o of [image({ frame: frame(0, 0, 100, 10, 45) }), tape({ frame: frame(0, 0, 100, 10, 200) }), shape('arrow', [0, 0, 60, 30]), shape('ellipse', [0, 0, 50, 20, 30, 70, -20, 50])]) {
    const pen = new PdfPath();
    if (o.type === 'shape') shapePath(o, pen); else if (o.type === 'tape') tapePath(o, pen); else corners(o.frame).forEach((p) => pen.lineTo(...p));
    for (const op of pen.path) { const v = op.split(' ').slice(-3, -1).map(Number); if (v.length === 2 && v.every(Number.isFinite)) assert.ok(v[0] >= o.box[0] - 0.02 && v[0] <= o.box[2] + 0.02 && v[1] >= o.box[1] - 0.02 && v[1] <= o.box[3] + 0.02, `${o.type} ${v} ${o.box}`); }
  }
});

test('the lasso catches half of anything, and a tap finds what is under it', () => {
  const loop = [0, 0, 160, 0, 160, 300, 0, 300];
  assert.ok(caughtObject(image({ frame: frame(100, 100, 80, 40) }), loop));
  assert.ok(!caughtObject(image({ frame: frame(140, 100, 80, 40) }), loop));
  assert.ok(caughtObject(shape('rect', [10, 10, 90, 10, 90, 90, 10, 90]), loop));
  assert.ok(caughtObject(shape('line', [10, 10, 200, 10]), loop) && !caughtObject(shape('line', [120, 10, 400, 10]), loop));
  const turned = image({ frame: frame(0, 0, 100, 10, 90) }); // stands upright about (50, 5)
  assert.ok(hits(turned, 50, 50) && !hits(turned, 90, 5));
  const box = shape('rect', [0, 0, 100, 0, 100, 100, 0, 100]);
  assert.ok(hits(box, 1, 50, 4) && !hits(box, 50, 50, 4), 'what is inside a shape stays reachable');
});

test('the eraser meets a shape at its line, and a shape can become ink', () => {
  const e = shape('ellipse', [0, 0, 100, 0, 100, 100, 0, 100]);
  assert.ok(touchesShape(e, -20, 50, 20, 50, 1) && !touchesShape(e, 40, 50, 60, 50, 5));
  const strokes = shapeInk(shape('arrow', [0, 0, 100, 0], { layer: 1 }));
  assert.deepEqual([strokes.length, strokes[0].layer, strokes[0].color, strokes[0].pts.slice(0, 2)], [2, 1, '#0000ff', [0, 0]]);
});

test('cropping leaves what is left exactly where it was, even when turned', () => {
  const o = image({ frame: frame(0, 0, 100, 50, 90) }), c = cropTo(o, [0.5, 0, 1, 1]), q = corners(o.frame), r = corners(c.frame);
  near([r[1], r[2]], [q[1], q[2]]);
  near(r[0], [(q[0][0] + q[1][0]) / 2, (q[0][1] + q[1][1]) / 2]);
  near(corners(cropTo(c, [0, 0, 1, 1]).frame), q); // and all of it can come back
});

test('a text box keeps its top left corner as it grows', () => near(corners(sized(frame(10, 10, 50, 20, 40), 90, 70))[0], corners(frame(10, 10, 50, 20, 40))[0]));

test('tape runs from where it began to where it ended', () => {
  const [a, b, c, d] = corners(tapeFrame(10, 10, 10, 110, 20));
  near([(a[0] + d[0]) / 2, (a[1] + d[1]) / 2, (b[0] + c[0]) / 2, (b[1] + c[1]) / 2], [10, 10, 10, 110]);
});

test('lines break after spaces and hyphens, and a long word is cut', () => {
  const br = (s, w) => breakLines(s, w, (x) => x.length);
  assert.deepEqual(br('one two three', 7), ['one two', 'three']);
  assert.deepEqual(br('one two   three', 7), ['one two', 'three']);
  assert.deepEqual(br('well-known fact', 6), ['well-', 'known', 'fact']);
  assert.deepEqual(br('abcdefghij kl', 4), ['abcd', 'efgh', 'ij', 'kl']);
  assert.deepEqual(br('a\n\nb\n', 9), ['a', '', 'b', '']);
  assert.deepEqual(br('xy', 0.5), ['x', 'y']);
  assert.deepEqual(br('', 9), ['']);
});

test('scaling a text box never moves a line break', () => {
  const words = 'The heart pumps blood round the body twice on every trip';
  for (let w = 60; w < 260; w += 7) for (const k of [0.37, 1.13, 2.71]) {
    const o = text({ text: words, frame: frame(10, 10, w, 20) }), big = transformObject(o, { k });
    assert.deepEqual(textLines(big).map((l) => l.text), textLines(o).map((l) => l.text));
  }
  assert.equal(lineStart(text({ style: { size: 10, color: '#000000', bold: false, align: 'centre' } }), 40), 30);
});

test('each view shows its own pass, back to front, and Compare covers nothing', () => {
  const page = { tone: 'white', strokes: [ink([1, 1, 0.5]), ink([1, 1, 0.5], { tool: 'marker' }), ink([1, 1, 0.5], { layer: 1 })], objects: [tape(), text(), shape('line', [0, 0, 9, 9]), image(), text({ layer: 1, text: 'second' })] };
  const see = (mode) => { const l = []; eachThing(page, { mode }, (s, c, a) => l.push([s.type ?? s.tool, s.layer, a])); return l; };
  assert.deepEqual(see('notes').map((x) => x[0]), ['image', 'marker', 'shape', 'ball', 'text', 'tape']);
  assert.deepEqual(see('memory').map((x) => x[0]), ['ball', 'text']);
  assert.ok(see('memory').every((x) => x[1] === 1));
  assert.deepEqual([see('compare').length, see('compare').at(-1)[2], see('notes').at(-1)[2]], [8, 0.25, 1]);
});

test('undo brings back ink and objects together', () => {
  const h = new History(), page = { strokes: [ink([1, 1, 0.5])], objects: [image()] }, before = contents(page);
  page.strokes = page.strokes.map((s) => transformStroke(s, { dx: 5 }));
  page.objects = page.objects.map((o) => transformObject(o, { dx: 5 }));
  h.push({ type: 'ink', page, before, after: contents(page) });
  const d = diff(h.done[0]);
  assert.deepEqual([d.added.length, d.removed], [2, [before.strokes[0].id, before.objects[0].id]]);
  h.undo((e, state) => Object.assign(e.page, state));
  assert.deepEqual(contents(page), before);
});

// ---------- storage and backup

const OLD = { id: 'p9', notebookId: 'n9', w: 595, h: 842, paper: 'ruled', tone: 'white', strokes: [ink([5, 5, 0.5])] }; // as versions 1 and 2 saved it

test('a page from before objects opens with its ink untouched and an empty list', () => {
  const up = upgradePage(OLD);
  assert.deepEqual([up.objects, up.strokes === OLD.strokes, 'objects' in OLD], [[], true, false]);
  assert.equal(upgradePage(up), up);
});

test('saving lists a page\'s pictures, and a page half loaded is refused', async () => {
  const { book, pages: [p] } = newNotebook();
  p.objects = [image(), image(), text()];
  await save({ notebooks: [book], pages: [p] });
  assert.deepEqual((await getPage(p.id)).fileIds, ['f1']);
  assert.equal((await pagesOf(book))[0].objects.length, 3);
  await assert.rejects(save({ pages: [{ ...p, objects: null }] }), /not loaded/);
});

test('a backup carries pictures and every object, under new ids', async () => {
  const { book, pages: [p] } = newNotebook();
  p.objects = [image({ crop: [0.1, 0, 1, 0.5] }), text(), tape({ open: true }), shape('triangle', [0, 0, 9, 0, 5, 9])];
  const { sets, files, lost } = await readBackup(await makeBackup([{ book, pages: [p] }], async (id) => ({ id, kind: 'image', name: 'a.png', type: 'image/png', bytes: new Blob([PNG]) })));
  const back = sets[0].pages[0].objects, strip = ({ id, fileId, ...o }) => o;
  assert.deepEqual([lost, files.length, files[0].kind, files[0].type, back[0].fileId], [0, 1, 'image', 'image/png', files[0].id]);
  assert.deepEqual(back.map(strip), p.objects.map(strip));
  assert.ok(back.every((o, i) => o.id !== p.objects[i].id));
  const gone = await readBackup(await makeBackup([{ book, pages: [p] }], async (id) => ({ id, kind: 'image', name: 'x', bytes: new Blob(['<svg onload=alert(1)>']) })));
  assert.deepEqual([gone.lost, gone.sets[0].pages[0].objects.map((o) => o.type)], [1, ['text', 'tape', 'shape']]);
});

test('a dashed shape closes without a seam, keeps its corners and a solid arrow head, and is the same size as a solid one', () => {
  const pieces = (o) => { const out = []; shapePath(o, { moveTo: (x, y) => out.push([[x, y]]), lineTo: (x, y) => out.at(-1).push([x, y]), bezierCurveTo() {}, closePath() {} }); return out; };
  const starts = pieces(shape('rect', [0, 0, 100, 0, 100, 60, 0, 60], { dash: 'dot' })).map(([p]) => p), gaps = starts.map((p, i) => { const q = starts[(i + 1) % starts.length]; return Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]); });
  assert.ok(Math.max(...gaps) - Math.min(...gaps) < 0.05, 'the last dot is as far from the first as from the one before');
  const line = pieces(shape('line', [0, 0, 97, 0], { dash: 'dash' }));
  assert.ok(line.length > 5 && Math.abs(line.at(-1).at(-1)[0] - 97) < 0.01, 'a line ends on a dash');
  assert.equal(pieces(shape('arrow', [0, 0, 97, 0], { dash: 'dash' })).at(-1).length, 3, 'the head is one piece');
  assert.equal(pieces(shape('line', [0, 0, 0, 0], { dash: 'dash' })).flat(2).some(Number.isNaN), false);
  const d = shape('star', Array.from({ length: 20 }, (_, i) => (i * 37) % 50), { dash: 'dash' });
  assert.deepEqual(d.box, shape('star', d.pts).box);
  assert.equal(transformObject(d, { k: 2 }).dash, 'dash');
  assert.deepEqual(shapeInk(shape('arrow', [0, 0, 97, 0], { dash: 'dot' })).map((s) => s.dash), ['dot', undefined]);
});

test('broken lines and new shapes survive a backup, unknown ones are made solid, and older ink stays as it was', () => {
  const { book, pages: [p] } = newNotebook(), line = (dash) => makeStroke({ tool: 'ball', color: '#111111', size: 2, layer: 0, dash }, [0, 0, 0.5, 90, 0, 0.5]);
  const send = (strokes, objects, schema = SCHEMA) => fromBackup(JSON.stringify({ format: 'inktwice', schema, notebooks: [{ book, pages: [{ ...p, strokes, objects }] }] }))[0].pages[0];
  const back = send([line('dash'), { ...line(), dash: '<b>' }, line()], [shape('diamond', [5, 0, 9, 5, 5, 9, 0, 5], { dash: 'dot' }), shape('line', [0, 0, 9, 9], { dash: 7 })]);
  assert.deepEqual(back.strokes.map((s) => s.dash), ['dash', undefined, undefined]);
  assert.deepEqual(back.objects.map((o) => [o.shape, o.dash]), [['diamond', 'dot'], ['line', undefined]]);
  const { id, ...old } = line(), { id: _, ...kept } = send([line()], [], 8).strokes[0];
  assert.deepEqual({ ...kept, t: 0 }, { ...old, t: 0 });
});

test('an old backup gains an empty list, and hostile objects are dropped or cleaned', () => {
  const { book, pages: [p] } = newNotebook(), give = (objects) => fromBackup(toBackup([{ book, pages: [{ ...p, objects }] }]), (id) => id)[0].pages[0].objects;
  assert.deepEqual(fromBackup(JSON.stringify({ format: 'inktwice', schema: 2, notebooks: [{ book, pages: [OLD] }] }))[0].pages[0].objects, []);
  assert.equal(SCHEMA, 9);
  assert.deepEqual(give([null, 7, {}, { type: 'script' }, { type: 'shape', shape: 'constructor', pts: [] }, { type: 'shape', shape: 'line', pts: [0, 0, null, 1] }, { ...text(), text: { a: 1 } }, { ...text(), frame: frame(0, 0, -5, 5) }, { ...image(), crop: [0, 0, 3, 1] }, { ...tape(), frame: null }]), []);
  const [t] = give([{ ...text(), layer: 'x', style: { size: 1e9, color: 'url(x)', bold: 'yes', align: '<b>' }, extra: '<img>' }]);
  assert.deepEqual([t.layer, t.style, 'extra' in t], [1, { size: 1000, color: '#1d2b6b', bold: false, align: 'left' }, false]);
  assert.deepEqual(give('nope'), []);
});

test('a picture file is known by its bytes', () => {
  assert.deepEqual(pictureInfo(PNG), { type: 'image/png', w: 1, h: 1 });
  assert.deepEqual(pictureInfo(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, 0xff, 0xc2, 0, 11, 8, 1, 44, 2, 88, 3, 0, 0])), { type: 'image/jpeg', w: 600, h: 300 });
  for (const b of [[], [0xff, 0xd8], [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0], [60, 115, 118, 103]]) assert.equal(pictureInfo(new Uint8Array(b)), null);
});

// ---------- export

test('everything reaches the PDF: text as text, a cropped picture, a shape, and tape on top', async () => {
  const { book } = newNotebook(), a = newPage(book), b = newPage(book);
  a.objects = [tape(), text({ text: 'hi (you)', frame: frame(50, 60, 100, 20, 90) }), image({ crop: [0.5, 0, 1, 1] }), shape('rect', [0, 0, 9, 0, 9, 9, 0, 9]), text({ text: 'λ' }), text({ text: 'typed', style: { size: 12, color: '#15171f', bold: true, align: 'left', font: 'mono' } }), text({ text: 'by hand', style: { size: 12, color: '#15171f', bold: false, align: 'left', font: 'hand' } })];
  a.strokes = [ink([5, 5, 0.5])];
  b.objects = [image({ fileId: 'missing' }), image(), text({ layer: 1, text: 'second' })];
  const drawn = [], run = (pass) => exportPdf(book, [a, b], { pass, load: async (p) => p, getFile: async (id) => (id === 'missing' ? undefined : { type: 'image/png', bytes: new Blob([PNG]) }), drawn: async (o) => { drawn.push(o.text); return PNG; } });
  const doc = await PDFDocument.load(await (await run('notes')).blob.arrayBuffer());
  const ops = (i) => { const { node } = doc.getPage(i), l = node.Contents(); return (l instanceof PDFArray ? l.asArray() : [l]).map((r) => new TextDecoder('latin1').decode(decodePDFRawStream(doc.context.lookup(r)).decode())).join(''); };
  const one = ops(0), hex = [...'hi (you)'].map((c) => c.charCodeAt(0).toString(16)).join('').toUpperCase();
  assert.ok(one.includes(`<${hex}> Tj`), 'text is text');
  assert.ok(/ 0 1 1 (-?0) [\d.]+ [\d.]+ Tm/.test(one), 'and turned with its box');
  assert.ok(one.includes('160 0 0 40 20 140 cm') || one.includes('160 0 0 -40 20 140 cm'), 'a crop shows part of a larger picture');
  assert.deepEqual(drawn, ['λ', 'by hand']); // what PDF readers have no letters for goes in as a picture
  const at = ['Picture', '0 0 1 RG', '1 0 0 RG', 'Tj', '1 0.81 0.23 rg'].map((s) => one.indexOf(s));
  assert.deepEqual(at, [...at].sort((x, y) => x - y));
  assert.ok(!at.includes(-1));
  assert.ok(doc.getPage(0).node.Resources().lookup(PDFName.of('Font')).has(PDFName.of('InkTwiceHelvetica')));
  assert.ok(doc.getPage(0).node.Resources().lookup(PDFName.of('Font')).has(PDFName.of('InkTwiceCourierBold')));
  assert.ok(!ops(1).includes('Tj') && ops(1).includes('InkTwicePicture'), 'the second pass stays out, and a lost picture stops nothing');
});
