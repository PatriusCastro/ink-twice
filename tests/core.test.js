import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Camera, Pace } from '../app/js/core/camera.js';
import { inPolygon, segmentSegment } from '../app/js/core/geometry.js';
import { FEEL, Ribbon, StrokeBuilder, dashOf, makeStroke, outline, transformStroke } from '../app/js/core/ink.js';
import { History, diff, newNotebook } from '../app/js/core/model.js';
import { caught, kindOf, rubOut, touches } from '../app/js/core/select.js';
import { fromBackup, toBackup } from '../app/js/data/backup.js';
import { samples } from '../app/js/data/seed.js';

const pen = { tool: 'ball', color: '#000000', size: 2, layer: 0 };
const line = (x0, x1, y = 0, step = 5) => { const p = []; for (let x = x0; x <= x1; x += step) p.push(x, y, 0.5); return makeStroke(pen, p); };

/** Records the polygons an outline draws, to check winding without a canvas. */
class Recorder {
  polys = []; arcs = 0;
  moveTo(x, y) { if (this.cur?.length > 2) this.polys.push(this.cur); this.cur = [x, y]; } lineTo(x, y) { this.cur.push(x, y); } // a fill closes each piece
  arc() { this.arcs++; this.cur = null; }
}
const area = (p) => { let a = 0; for (let i = 0; i < p.length; i += 2) { const j = (i + 2) % p.length; a += p[i] * p[j + 1] - p[j] * p[i + 1]; } return a; };

test('every piece of an outline winds the same way, even through a hairpin', () => {
  const r = new Recorder();
  outline(makeStroke({ ...pen, tool: 'fountain', size: 8 }, [0, 0, .2, 30, 0, .9, 2, 1, .9, 28, 3, .3, 15, 40, .8]), r);
  assert.ok(r.polys.length > 20);
  assert.ok(r.polys.every((p) => area(p) > 0));
});

test('a tap makes a dot', () => {
  const b = new StrokeBuilder(pen, true);
  b.add(10, 10, 0.4, 0);
  const s = b.finish(), r = new Recorder();
  assert.deepEqual(s.pts.slice(0, 2), [10, 10]);
  outline(s, r);
  assert.equal(r.arcs, 1);
});

test('a stroke ends where the nib lifted, despite smoothing', () => {
  const b = new StrokeBuilder(pen, true);
  for (let i = 0; i <= 20; i++) b.add(i * 8, 0, 0.5, i * 8);
  assert.equal(b.finish().pts.at(-3), 160);
});

test('without pressure, faster is thinner', () => {
  const run = (dt) => { const b = new StrokeBuilder({ ...pen, tool: 'fountain' }, false); for (let i = 0; i < 30; i++) b.add(i * 6, 0, 0.5, i * dt); return b.finish().pts.at(-1); };
  assert.ok(run(4) < run(30));
});

test('dashes and dots fall evenly, however the samples were spaced, and a solid stroke has no dash field', () => {
  const discs = (s) => { const out = []; outline(s, { moveTo() {}, lineTo() {}, arc: (x) => out.push(x) }); return out; };
  const line = (step, dash) => { const pts = []; for (let x = 0; x <= 200; x += step) pts.push(x, 50, 0.5); return makeStroke({ ...pen, size: 4, dash }, pts); };
  const { period } = dashOf('dot', 4 * 0.84), dots = Math.floor(200 / period) + 1;
  for (const step of [1, 8, 50]) {
    const at = [...new Set(discs(line(step, 'dot')).map((x) => x.toFixed(2)))].map(Number);
    assert.equal(at.length, dots, `samples ${step} apart`);
    assert.ok(at.every((x, i) => Math.abs(x - i * period) < 0.02));
  }
  const dash = dashOf('dash', 4 * 0.84), xs = discs(line(3, 'dash'));
  assert.ok(xs.every((x) => (x + 1e-6) % dash.period <= dash.on + 0.02), 'nothing in the gaps');
  assert.ok(!('dash' in line(3)) && line(3, 'dot').dash === 'dot');
  assert.equal(transformStroke(line(3, 'dash'), { dx: 5 }).dash, 'dash');
  assert.ok(rubOut(line(3, 'dot'), 100, 0, 100, 99, 5).every((s) => s.dash === 'dot'), 'what the eraser leaves is still dotted');
  const t = Date.now();
  discs(makeStroke({ ...pen, size: -9, dash: 'dash' }, [0, 0, 0.5, 1e300, 0, 0.5]));
  assert.ok(Date.now() - t < 500, 'a broken file cannot ask for endless dashes');
});

test('the live end of a dashed line goes on where the settled part stopped', () => {
  const b = new StrokeBuilder({ ...pen, size: 4, dash: 'dot' }, true, { moveTo() {}, lineTo() {}, arc() {} }), { period } = dashOf('dot', 4 * 0.84), seen = [];
  for (let i = 0; i < 30; i++) b.add(i * 3, 0, 0.5, i * 8);
  const way = b.ribbon.way;
  b.tip({ moveTo() {}, lineTo() {}, arc: (x) => seen.push(x) }, [{ x: 130, y: 0 }]);
  assert.equal(b.ribbon.way, way);
  assert.ok(seen.length > 3 && seen.every((x) => Math.abs(x / period - Math.round(x / period)) < 0.02));
});

test('tip does not disturb the settled ribbon', () => {
  const path = new Recorder(), b = new StrokeBuilder(pen, true, path);
  for (let i = 0; i < 5; i++) b.add(i * 5, 0, 0.5, i);
  const n = path.polys.length, mid = b.ribbon.mid;
  b.tip(new Recorder(), [{ x: 40, y: 3 }]);
  assert.equal(path.polys.length, n);
  assert.equal(b.ribbon.mid, mid);
  assert.ok(b.ribbon instanceof Ribbon);
});

test('three late frames in a row show how much ink is too much, and one is an accident', () => {
  const p = new Pace(), run = (from, gaps, strokes) => gaps.reduce((t, g) => { p.frame(t + g, strokes); return t + g; }, from);
  let t = run(5000, [16, 90, 16, 16, 80, 80, 16, 2000, 40, 16], 800);
  assert.ok(!p.tooMuch(800), 'hiccups and a resting finger');
  t = run(t, [16, 60, 60, 60], 20);
  assert.ok(!p.tooMuch(20), 'so little ink cannot be the reason');
  t = run(t, [16, 60, 60, 60], 800);
  assert.ok(p.tooMuch(800) && p.tooMuch(900) && !p.tooMuch(700));
  run(t, [16, 60, 60, 60], 400);
  assert.ok(p.tooMuch(400) && p.tooMuch(800) && !p.tooMuch(300), 'it learns downwards only');
});

test('crossing segments touch', () => assert.equal(segmentSegment(0, 0, 10, 10, 0, 10, 10, 0), 0));

test('eraser: whole stroke hit, precise split, near miss', () => {
  const s = line(0, 100);
  assert.ok(touches(s, 50, -20, 50, 20, 3));
  assert.ok(!touches(s, 50, 10, 60, 10, 3));
  const parts = rubOut(s, 50, -20, 50, 20, 5);
  assert.equal(parts.length, 2);
  assert.ok(parts[0].box[2] < 47 && parts[1].box[0] > 53);
  assert.deepEqual(rubOut(line(48, 52, 0, 1), 50, 0, 50, 0, 20), []);
});

test('lasso needs half the stroke', () => {
  const loop = [-5, -5, 60, -5, 60, 5, -5, 5];
  assert.ok(inPolygon(10, 0, loop));
  assert.ok(caught(line(0, 100), loop));
  assert.ok(!caught(line(40, 140), loop));
});

test('scaling keeps the anchor and widens the line', () => {
  const s = transformStroke(line(10, 20), { k: 2, ox: 10, oy: 0 });
  assert.deepEqual([s.pts[0], s.pts.at(-3), s.size], [10, 30, 4]);
});

test('undo, redo, and a new edit clears redo', () => {
  const h = new History(2), page = { strokes: [] };
  const put = (v) => { h.push({ before: page.strokes, after: v }); page.strokes = v; };
  const set = (_, v) => (page.strokes = v);
  const a = line(0, 5), b = line(5, 10);
  put([a]); put([a, b]);
  h.undo(set); assert.deepEqual(page.strokes, [a]);
  h.redo(set); assert.deepEqual(page.strokes, [a, b]);
  h.undo(set); put([]); assert.equal(h.redo(set), null);
  assert.deepEqual(diff({ before: { strokes: [a], objects: [] }, after: { strokes: [b], objects: [] } }), { added: [b], removed: [a.id] });
});

test('the lasso knows a pen from a highlighter from an object', () => {
  assert.deepEqual([{ tool: 'ball' }, { tool: 'fountain' }, { tool: 'marker' }, { type: 'text' }, { type: 'image' }].map(kindOf), ['pen', 'pen', 'marker', 'text', 'image']);
});

test('zoom holds the point under the fingers', () => {
  const c = new Camera();
  c.layout([{ w: 595, h: 842 }]); c.resize(1000, 700);
  const was = c.toWorld(300, 200);
  c.zoomAt(300, 200, 3);
  const is = c.toWorld(300, 200);
  assert.ok(Math.abs(was.x - is.x) < 1e-9 && Math.abs(was.y - is.y) < 1e-9);
});

test('the paper cannot be lost off screen', () => {
  const c = new Camera();
  c.layout([{ w: 595, h: 842 }, { w: 595, h: 842 }]); c.resize(800, 600);
  c.pan(99999, -99999); c.settle();
  assert.deepEqual(c.visible(), [1]);
});

test('the space between pages changes round the page you are on, and leaves room at the end', () => {
  const c = new Camera(), pages = Array.from({ length: 5 }, () => ({ w: 595, h: 842 })), top = (i) => c.toScreen(0, c.frames[i].y).y;
  c.layout(pages); c.resize(800, 600); c.showPage(3);
  const was = top(3);
  c.space(120, pages);
  assert.equal(c.frames[1].y, 842 + 120);
  assert.ok(Math.abs(top(3) - was) < 1e-9);
  c.space(0, pages);
  assert.equal(c.height, 5 * 842);
  assert.ok(Math.abs(top(3) - was) < 1e-9);
  c.foot = 64; c.pan(0, -99999); c.settle();
  assert.ok(600 - c.toScreen(0, c.height).y >= 64, 'the last button can be reached');
});

test('backup round trip gives new ids and the same ink', () => {
  const sets = samples(), back = fromBackup(toBackup(sets));
  assert.equal(back.length, 2);
  assert.notEqual(back[0].book.id, sets[0].book.id);
  assert.deepEqual(back[0].pages[0].strokes.map((s) => s.pts), sets[0].pages[0].strokes.map((s) => s.pts));
  assert.ok(back[0].pages.every((p) => p.notebookId === back[0].book.id));
});

test('restore refuses strangers and cleans hostile values', () => {
  assert.throws(() => fromBackup('{"a":1}'), /not an Ink Twice/);
  assert.throws(() => fromBackup('{"format":"inktwice","schema":99,"notebooks":[]}'), /newer/);
  const { book, pages } = newNotebook();
  pages[0].strokes = [{ tool: 'ball', color: '"><script>', size: 'x', pts: [1, 2, 3] }, { tool: 'nope', pts: [1, 2, 3] }, { tool: 'ball', pts: [1, null, 3] }];
  const [r] = fromBackup(toBackup([{ book, pages }]));
  assert.equal(r.pages[0].strokes.length, 1);
  assert.equal(r.pages[0].strokes[0].color, '#1d2b6b');
});

test('a fountain pen set to normal writes exactly as it always has', () => {
  const write = (style) => { const b = new StrokeBuilder(style, true); for (let i = 0; i < 40; i++) b.add(i * 3, Math.sin(i / 3) * 8, 0.2 + (i % 10) / 14, i * 8); return b.finish().pts; };
  const style = { ...pen, tool: 'fountain' };
  assert.deepEqual(write({ ...style, feel: FEEL }), write(style));
  assert.deepEqual(write(style).slice(0, 9), [0, 0, 0.2, 1.86, 1.62, 0.22, 4.43, 3.68, 0.26]); // from before there were settings
});

test('the pen settings do what they say', () => {
  const write = (feel, n = 60) => { const b = new StrokeBuilder({ ...pen, tool: 'fountain', feel }, true); for (let i = 0; i < n; i++) b.add(i * 3, i % 2, 0.2 + 0.6 * (i / n), i * 8); return b.finish().pts; };
  const p = (pts) => pts.filter((_, i) => i % 3 === 2), spread = (l) => Math.max(...l) - Math.min(...l), wobble = (pts) => spread(pts.filter((_, i) => i % 3 === 1).slice(10, 50));
  assert.equal(spread(p(write({ press: 0 }))), 0);
  assert.ok(spread(p(write({ press: 1 }))) > spread(p(write({ press: 0.5 }))) * 1.4);
  const sharp = p(write({ press: 0, point: 1 }));
  assert.deepEqual([sharp[0], sharp.at(-1), sharp[30]], [0, 0, 0.5]);
  assert.ok(wobble(write({ steady: 1 })) < wobble(write({ steady: 0.5 })) && wobble(write({ steady: 0.5 })) < wobble(write({ steady: 0 })));
  assert.ok(p(write({ press: 0, point: 1 }, 1))[0] === 0.5, 'a dot stays round');
  for (const pts of [write({ press: 1, point: 1, steady: 1 }), write({ press: 0, point: 0, steady: 0 })]) assert.ok(pts.every(Number.isFinite) && p(pts).every((v) => v >= 0 && v <= 1));
});
