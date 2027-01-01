import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanOp, filesOf, sheetSize } from '../app/js/core/check.js';
import { makeStroke, newId } from '../app/js/core/ink.js';
import { SIDES, newPage } from '../app/js/core/model.js';
import { makeObject } from '../app/js/core/objects.js';

const SHA = 'ab'.repeat(32), book = newId('n'), device = newId('d'), page = newId('p');
const ink = makeStroke({ tool: 'ball', color: '#15171f', size: 2, layer: 1 }, [1, 2, 0.5, 3, 4, 0.5], 1000, 20), frame = { x: 1, y: 2, w: 30, h: 40, angle: 0 };
const picture = { ...makeObject({ type: 'image', layer: 0, frame, fileId: 'f1', crop: [0, 0, 1, 1] }), fileId: SHA };
const op = (o) => ({ device, clock: 3, kind: 'ink', pageId: page, added: [], removed: [], ...o }), set = (target, field, value) => ({ device, clock: 3, kind: 'set', target, field, value });
const same = (o) => assert.deepEqual(JSON.parse(JSON.stringify(cleanOp(JSON.parse(JSON.stringify(o)), book))), JSON.parse(JSON.stringify(o)));

test('every kind of op the app makes passes unchanged', () => {
  const things = [ink, picture, makeObject({ type: 'text', locked: true, layer: 0, frame, text: 'Hi', style: { size: 12, color: '#15171f', bold: true, align: 'left', font: 'serif' } }), makeObject({ type: 'tape', layer: 0, frame, color: '#ffce3a', open: true }),
    makeObject({ type: 'link', layer: 0, frame, color: '#2f63d9', to: { page } }), makeObject({ type: 'link', layer: 0, frame, color: '#2f63d9', to: { url: 'https://example.com/' } }), makeObject({ type: 'shape', layer: 0, shape: 'line', pts: [0, 0, 5, 5], color: '#15171f', size: 2 })];
  same(op({ added: things.map((s, i) => [s, i + 1]), removed: [newId('s'), newId('o')] }));
  for (const [f, v] of Object.entries({ title: 'Cells', binding: 'mint', picture: 'cell', size: 'a4', paper: 'grid-2/#d4145a/2.5', tone: '#dfeefb', tags: ['a'], favourite: true, folder: '', deletedAt: null, created: 5, updated: 6 })) same(set(book, f, v));
  for (const [f, v] of Object.entries({ rank: 1.5, paper: 'dots', tone: 'white', sheet: { w: 10, h: 20, background: { kind: 'pdf', fileId: SHA, index: 2, rotate: 90 } }, outline: [{ title: 'x', level: 1 }] })) same(set(page, f, v));
  same(set(page, 'rank', null));
  for (const [f, v] of Object.entries({ name: 'Week 3', recording: { started: 9, spans: [{ at: 9, offset: 0, length: 4 }], fileId: SHA } })) same(set(newId('r'), f, v));
});

test('anything else is refused whole', () => {
  const bad = { null: null, text: 'x', 'no device': { ...op(), device: undefined }, 'a clock that would win for ever': { ...op(), clock: Number.MAX_SAFE_INTEGER }, 'half a clock': { ...op(), clock: 1.5 }, 'an unknown kind': op({ kind: 'sudo' }), 'an unknown field': set(book, 'owner', 'x'), 'an inherited field': set(book, 'constructor', 'x'), 'an inherited target': set('__proto__', 'title', 'x'),
    "another notebook's title": set(newId('n'), 'title', 'x'), 'a colour for a binding': set(book, 'binding', 'url(x)'), 'a page id as a stroke': op({ added: [[{ ...ink, id: page }, 1]] }), 'markup as an id': op({ removed: ['s"><script>'] }), 'broken points': op({ added: [[{ ...ink, pts: [1, 2] }, 1]] }), 'points that are not numbers': op({ added: [[{ ...ink, pts: [1, 2, 'x'] }, 1]] }), 'an unknown tool': op({ added: [[{ ...ink, tool: 'constructor' }, 1]] }),
    'no place': op({ added: [[ink, null]] }), 'a local file id': op({ added: [[{ ...picture, fileId: 'f123' }, 1]] }), 'a script link': op({ added: [[{ ...makeObject({ type: 'link', layer: 0, frame, color: '#2f63d9', to: { url: 'x' } }), to: { url: 'javascript:alert(1)' } }, 1]] }), 'one bad among good': op({ added: [[ink, 1], [{}, 2]] }), 'too much at once': op({ removed: Array(5001).fill('s1') }) };
  for (const [name, o] of Object.entries(bad)) assert.equal(cleanOp(o, book), null, name);
});

test('what it lets through is rebuilt, not copied', () => {
  const got = cleanOp(op({ added: [[{ ...ink, box: [0, 0, 0, 0], evil: 1, color: 'red' }, 1]], extra: 1 }), book), [s] = got.added[0];
  assert.deepEqual([s.box, 'evil' in s, s.color, 'extra' in got, s.id], [ink.box, false, '#1d2b6b', false, ink.id]);
});

test('a page size is a name or two sides within reason', () => {
  for (const [v, want] of [['a4', 'a4'], [[360, 216], [360, 216]], [[1, 99999], SIDES], ['constructor', undefined], [[1], undefined], [['a', 2], undefined], [[NaN, 5], undefined], [null, undefined]]) assert.deepEqual(sheetSize(v), want, String(v));
  assert.deepEqual([newPage({ id: 'n1', size: [360, 216], paper: 'ruled', tone: 'white' }), newPage({ id: 'n1', size: 'a4', paper: 'ruled', tone: 'white' })].map((p) => [p.w, p.h]), [[360, 216], [595, 842]]);
});

test('an unknown font is left out, and the text stays', () => {
  const t = makeObject({ type: 'text', layer: 0, frame, text: 'Hi', style: { size: 12, color: '#15171f', bold: false, align: 'left', font: 'constructor' } }), got = cleanOp(op({ added: [[t, 1]] }), book).added[0][0];
  assert.deepEqual([got.text, 'font' in got.style], ['Hi', false]);
});

test('an op names the files it needs', () => {
  assert.deepEqual(filesOf(op({ added: [[ink, 1], [picture, 2], [picture, 3]] })), [SHA]);
  assert.deepEqual(filesOf(set(page, 'sheet', { w: 1, h: 1, background: { fileId: SHA } })), [SHA]);
  assert.deepEqual(filesOf(set(newId('r'), 'recording', null)), []);
});
