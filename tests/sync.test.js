import { test } from 'node:test';
import assert from 'node:assert/strict';
import { savedOutline } from '../app/js/core/model.js';
import { bookFacts, bookOf, catchBook, catchPage, compact, contentsOf, factChange, inkChange, listChange, merge, newState, pageFacts, ranks, replay, valueOf } from '../app/js/core/sync.js';

// A small seeded generator, so that a failure can be repeated. Set SEED to run one seed again.
const random = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const SEEDS = process.env.SEED ? [+process.env.SEED] : Array.from({ length: 150 }, (_, i) => i + 1);
const shuffle = (list, r) => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
/** A state as text, whatever order its maps were filled in. */
const flat = (s) => JSON.stringify([[...s.fields].sort(), [...s.pages].map(([id, p]) => [id, [...p].sort(([a], [b]) => (a < b ? -1 : 1))]).sort(([a], [b]) => (a < b ? -1 : 1))]);
const ids = (c) => [...c.strokes, ...c.objects].map((s) => s.id).join();

const PAGES = ['p1', 'p2'];
/** A device as the app will have it: pages in memory, what it last saw, and an outbox. */
class Device {
  constructor(name, r) { Object.assign(this, { name, r, clock: 0, n: 0, state: newState(), out: [], cursor: 0, page: {}, base: {}, past: [] }); for (const p of PAGES) this.page[p] = this.base[p] = { strokes: [], objects: [] }; }
  make(op) { const made = { device: this.name, clock: ++this.clock, ...op }; merge(this.state, made); this.out.push(made); return made; }
  /** One thing a person does. */
  act() {
    const { r } = this, id = PAGES[Math.floor(r() * PAGES.length)], now = this.page[id], kind = r() < 0.7 ? 'strokes' : 'objects', list = now[kind], at = Math.floor(r() * (list.length + 1)), roll = r();
    const thing = () => Object.freeze({ id: `${kind === 'strokes' ? 's' : 'o'}${this.name}${++this.n}`, ...(kind === 'strokes' ? { tool: 'ball' } : { type: 'tape' }) });
    if (roll < 0.1) return this.make({ kind: 'set', target: 'n1', field: 'title', value: `${this.name}${++this.n}` });
    if (roll < 0.15) return this.make({ kind: 'set', target: id, field: 'rank', value: r() < 0.3 ? null : r() });
    let next;
    if (roll < 0.3 && this.past.length) { const e = this.past.pop(); this.page[e.id] = e.was; return; } // undo, which may bring back what was erased
    if (roll < 0.6) next = [...list, thing()];
    else if (roll < 0.7) next = [...list.slice(0, at), thing(), thing(), ...list.slice(at)]; // an eraser cuts one into two
    else next = list.filter((_, i) => i !== at);
    this.past.push({ id, was: now });
    this.page[id] = { ...now, [kind]: next };
  }
  save() {
    for (const id of PAGES) {
      const change = inkChange(this.state.pages.get(id), this.base[id], this.page[id]);
      if (change) this.make({ kind: 'ink', pageId: id, ...change });
      this.see(id);
    }
  }
  see(id) { this.page[id] = this.base[id] = contentsOf(this.state.pages.get(id)); this.past = []; }
  receive(ops) { this.save(); for (const op of ops) { merge(this.state, op); this.clock = Math.max(this.clock, op.clock); } for (const id of PAGES) this.see(id); }
}

test('ops in any order, late and repeated, always end the same', () => {
  for (const seed of SEEDS) {
    const r = random(seed), devices = ['a', 'b', 'c'].map((n) => new Device(n, r)), all = [];
    for (let k = 0; k < 120; k++) {
      const d = devices[Math.floor(r() * 3)];
      d.act();
      if (r() < 0.4) d.save();
      if (r() < 0.15) d.receive(shuffle(devices.flatMap((x) => x.out), r).slice(0, 5)); // hears a few, in no order
    }
    for (const d of devices) { d.save(); all.push(...d.out); }
    const end = flat(all.reduce(merge, newState()));
    for (let k = 0; k < 4; k++) assert.equal(flat(shuffle([...all, ...shuffle(all, r).slice(0, 40)], r).reduce(merge, newState())), end, `SEED=${seed}`);
  }
});

test('two devices write the same page offline, reconnect, and are identical', () => {
  for (const seed of SEEDS) {
    const r = random(seed), devices = ['a', 'b'].map((n) => new Device(n, r)), log = [];
    /** What the server does: keeps each op once, in the order it came, and answers with what is new. */
    const sync = (d, lost = false) => {
      d.save();
      for (const op of d.out) if (!log.some((x) => x.device === op.device && x.clock === op.clock)) log.push(op);
      if (lost) return; // the answer never arrived, so it all goes again next time
      d.out = [];
      d.receive(log.slice(d.cursor));
      d.cursor = log.length;
    };
    for (let k = 0; k < 200; k++) { const d = devices[k % 2]; d.act(); if (r() < 0.2) d.save(); if (r() < 0.03) sync(d, r() < 0.5); }
    for (const d of [...devices, ...devices]) sync(d);
    for (const id of PAGES) assert.deepEqual(devices[0].page[id], devices[1].page[id], `SEED=${seed}`);
    assert.equal(flat(devices[0].state), flat(devices[1].state), `SEED=${seed}`);
  }
});

test('ink that nobody erased is always there', () => {
  const a = new Device('a', random(1)), b = new Device('b', random(2)), pen = (d, n) => { for (let i = 0; i < n; i++) d.page.p1 = { ...d.page.p1, strokes: [...d.page.p1.strokes, { id: `s${d.name}${++d.n}`, tool: 'ball' }] }; };
  pen(a, 300); pen(b, 300);
  a.save(); b.save();
  pen(a, 5); // written after the save and before the answer: in memory only
  a.receive(b.out);
  b.receive(a.out);
  assert.equal(a.page.p1.strokes.length, 605);
  assert.equal(ids(a.page.p1), ids(b.page.p1));
});

test('a stale window does not delete what arrived behind its back', () => {
  const a = new Device('a', random(1)), stale = { strokes: [{ id: 's1', tool: 'ball' }], objects: [] };
  merge(a.state, { device: 'a', clock: 1, kind: 'ink', pageId: 'p1', added: [[stale.strokes[0], 1]], removed: [] });
  merge(a.state, { device: 'b', clock: 2, kind: 'ink', pageId: 'p1', added: [[{ id: 's2', tool: 'ball' }, 2]], removed: [] });
  const now = { strokes: [...stale.strokes, { id: 's3', tool: 'ball' }], objects: [] }, change = inkChange(a.state.pages.get('p1'), stale, now);
  assert.deepEqual([change.added.map(([s]) => s.id), change.removed], [['s3'], []]);
});

test('a stale window does not bring back what was deleted elsewhere', () => {
  const [s1, s2, s3] = ['s1', 's2', 's3'].map((id) => ({ id, tool: 'ball' })), state = newState();
  merge(state, { device: 'a', clock: 1, kind: 'ink', pageId: 'p1', added: [[s1, 1], [s2, 2]], removed: [] });
  merge(state, { device: 'b', clock: 2, kind: 'ink', pageId: 'p1', added: [], removed: ['s1'] });
  const change = inkChange(state.pages.get('p1'), { strokes: [s1, s2], objects: [] }, { strokes: [s1, s2, s3], objects: [] });
  assert.deepEqual([change.added, change.removed], [[[s3, 3]], []]);
});

test('undo takes back its own change, and leaves ink from elsewhere', () => {
  const s = (...l) => l.map((id) => ({ id })), run = (from, to, onto) => replay(s(...from), s(...to), s(...onto)).map((x) => x.id).join('');
  assert.equal(run('ab', 'a', 'aXb'), 'aX'); // undoing b
  assert.equal(run('ac', 'abc', 'aXcY'), 'abXcY'); // undoing that b was erased
  assert.equal(run('b', 'ab', 'bX'), 'abX');
  assert.equal(run('', 'abc', 'X'), 'abcX');
  assert.equal(run('abc', 'bc', 'Xc'), 'Xc'); // erased elsewhere too
  const same = s('a', 'b'), to = s('a');
  assert.equal(replay(same, to, same), to); // nothing came, so it is the very same snapshot
  for (const seed of SEEDS.slice(0, 40)) {
    const r = random(seed), all = s(...'abcdefghij'), pick = (l) => l.filter(() => r() < 0.6), from = pick(all), to2 = shuffle(pick(all), r), onto = [...pick(from), { id: 'X' }], out = replay(from, to2, onto).map((x) => x.id), had = new Set(from.map((x) => x.id)), has = new Set(to2.map((x) => x.id));
    assert.ok(out.includes('X') && new Set(out).size === out.length);
    for (const { id } of to2) if (!had.has(id)) assert.ok(out.includes(id));
    for (const { id } of from) if (!has.has(id)) assert.ok(!out.includes(id));
  }
});

test('a window with an old copy keeps its own changes and takes in the rest', () => {
  const s = (...l) => l.map((id) => ({ id })), base = { w: 1, h: 1, paper: 'ruled', tone: 'white', strokes: s('a', 'b'), objects: [] };
  const open = [...base.strokes, ...s('mine')], page = catchPage(base, { ...base, tone: 'night', strokes: open }, { ...base, w: 9, strokes: s('a', 'theirs'), objects: s('o') });
  assert.ok(page.strokes[0] === open[0], 'ink in memory is not swapped for a copy');
  assert.deepEqual([page.w, page.tone, page.strokes.map((x) => x.id), page.objects.length], [9, 'night', ['a', 'mine', 'theirs'], 1]);
  const book = { id: 'n', title: 'A', size: 'a4', paper: 'ruled', tone: 'white', lastPage: 0, updated: 5, folderId: 'd1', pageIds: ['p1', 'p2', 'p3'], outline: [{ pageId: 'p1', title: 'x', level: 0 }, { pageId: 'p2', title: 'y', level: 0 }] };
  const got = catchBook(book, { ...book, title: 'B', updated: 7, pageIds: ['p3', 'p1', 'p2', 'p4'], outline: [book.outline[0]] }, { ...book, folderId: 'd2', updated: 6, favourite: true, pageIds: ['p1', 'new', 'p2', 'p3'], outline: [...book.outline, { pageId: 'p3', title: 'z', level: 1 }] });
  assert.deepEqual([got.title, got.folderId, got.favourite, got.updated, got.pageIds, got.outline.map((e) => e.title)], ['B', 'd2', true, 7, ['p3', 'p1', 'new', 'p2', 'p4'], ['x', 'z']]);
  assert.deepEqual(catchBook(book, { ...book, pageIds: ['p1', 'p3'] }, { ...book, pageIds: ['p1', 'p2', 'p3', 'p5'] }).pageIds, ['p1', 'p3', 'p5']);
});

test('signing in again does not bring back what was deleted elsewhere', () => {
  const page = new Map([['s1', [1, 'a', 1, { id: 's1', tool: 'ball' }]], ['s2', [5, 'b', 0, null]]]), now = { strokes: ['s1', 's2', 's3'].map((id) => ({ id, tool: 'ball' })), objects: [] }, change = inkChange(page, null, now);
  assert.deepEqual([change.added.map(([x]) => x.id), change.removed], [['s3'], []]);
  const ranks2 = { p1: 1, p2: null };
  assert.deepEqual(listChange((id) => ranks2[id], null, ['p1', 'p2', 'p3']), { ranked: [['p3', 2]], gone: [] });
  assert.deepEqual(listChange((id) => ranks2[id], ['p1'], ['p1', 'p2']), { ranked: [['p2', 2]], gone: [] }); // but undo may
});

test('two devices save the same outline, and a deleted page keeps its bookmark for when it comes back', () => {
  const e = (pageId, title, level = 0) => ({ title, level, pageId }), state = newState(); let clock = 0;
  const set = (target, field, value) => merge(state, { device: 'd', clock: ++clock, kind: 'set', target, field, value });
  for (const [id, n] of [['p2', 1], ['p1', 2], ['p3', 3], ['p9', 4]]) set(id, 'rank', n);
  set('p3', 'outline', [{ title: 'C', level: 1 }, { title: 'a', level: 0 }]); set('p9', 'outline', [{ title: 'Z', level: 0 }]); set('p1', 'outline', [{ title: 'A', level: 0 }]); set('p2', 'outline', [{ title: 'B', level: 0 }]);
  const written = [{ pageId: 'p3', title: 'C', level: 1 }, e('p9', 'Z'), e('p1', 'A'), { level: 0, pageId: 'p3', title: 'a' }, e('p2', 'B')]; // in the order they were made here
  for (const gone of [[], ['p1', 'p2']]) {
    for (const p of gone) set(p, 'rank', null);
    const book = bookOf(state, 'n1');
    assert.equal(JSON.stringify(savedOutline(written, book.pageIds)), JSON.stringify(book.outline));
    assert.equal(book.outline.length, 5);
  }
  set('p2', 'rank', 1);
  const back = bookOf(state, 'n1');
  assert.deepEqual(back.outline.map((x) => x.title), ['B', 'C', 'a', 'Z', 'A']);
  assert.deepEqual(factChange(bookFacts(back).filter(([, f]) => f === 'outline'), bookFacts({ ...back, outline: savedOutline(written, back.pageIds) }).filter(([, f]) => f === 'outline')), [], 'so nobody is told that a bookmark went');
});

test('a notebook survives the trip through ops', () => {
  const book = { id: 'n1', title: 'Cells', binding: 'mint', picture: 'cell', size: [360, 216], paper: 'grid', tone: 'white', tags: ['bio'], favourite: true, created: 7, updated: 9, lastPage: 1, pageIds: ['p1', 'p2', 'p3'], deletedAt: 5, outline: [{ title: 'A', pageId: 'p2', level: 1 }, { title: '', pageId: 'p2', level: 0 }, { title: 'B', pageId: 'p3', level: 2 }] };
  const state = newState(); let clock = 0;
  const set = ([target, field, value]) => merge(state, { device: 'd', clock: ++clock, kind: 'set', target, field, value });
  bookFacts(book, 'Medicine').forEach(set);
  listChange(() => undefined, [], book.pageIds).ranked.forEach(([id, n]) => set([id, 'rank', n]));
  const { updated, lastPage, ...rest } = book;
  assert.deepEqual(bookOf(state, 'n1'), rest);
  assert.equal(valueOf(state, 'n1', 'folder'), 'Medicine');
  const next = { ...book, title: 'Cell', outline: book.outline.slice(0, 2), deletedAt: undefined };
  assert.deepEqual(factChange(bookFacts(book), bookFacts(next)), [['n1', 'title', 'Cell'], ['n1', 'deletedAt', null], ['p3', 'outline', []]]);
  assert.deepEqual(factChange(bookFacts(book), bookFacts(structuredClone(book))), []);
  assert.deepEqual(pageFacts({ id: 'p1', w: 5, h: 6, paper: 'blank', tone: 'white', background: { kind: 'pdf', fileId: 'f1', index: 0, rotate: 0 } }, () => 'SHA')[0][2], { w: 5, h: 6, background: { kind: 'pdf', fileId: 'SHA', index: 0, rotate: 0 } });
});

test('delete wins over an older change, and a later undo wins over the delete', () => {
  const s = { id: 's1', tool: 'ball' }, ink = (device, clock, added, removed) => ({ device, clock, kind: 'ink', pageId: 'p1', added, removed }), run = (...ops) => ids(contentsOf(ops.reduce(merge, newState()).pages.get('p1')));
  const add = ink('a', 1, [[s, 1]], []), gone = ink('b', 2, [], ['s1']), back = ink('b', 3, [[s, 1]], []);
  assert.equal(run(add, gone), '');
  assert.equal(run(gone, add), '');
  assert.equal(run(back, gone, add), 's1');
});

test('saving and hearing it back never changes the drawing order', () => {
  for (const seed of SEEDS.slice(0, 40)) {
    const d = new Device('a', random(seed));
    for (let k = 0; k < 150; k++) {
      d.act();
      if (k % 3) continue;
      const was = PAGES.map((id) => ids(d.page[id]));
      d.save();
      assert.deepEqual(PAGES.map((id) => ids(d.page[id])), was, `SEED=${seed}`);
    }
  }
});

test('there is always room for one more between two', () => {
  const at = new Map(), list = ['a', 'z'], number = () => { for (const [id, n] of ranks(list, (x) => at.get(x))) at.set(id, n); };
  number();
  for (let i = 0; i < 400; i++) { list.splice(1 + (i % 2 ? i : 0), 0, `m${i}`); number(); const got = [...list].sort((x, y) => at.get(x) - at.get(y) || (x < y ? -1 : 1)); assert.deepEqual(got, list, `after ${i}`); }
  assert.deepEqual(ranks(['a', 'b', 'c'], (x) => ({ a: 1, b: 2 })[x]), [['c', 3]]); // adding at the end touches nothing else
});

test('compacting drops what was replaced and changes nothing', () => {
  for (const seed of SEEDS.slice(0, 60)) {
    const r = random(seed), a = new Device('a', r), b = new Device('b', r);
    for (let k = 0; k < 150; k++) { a.act(); b.act(); if (r() < 0.3) { a.save(); b.save(); } if (r() < 0.1) b.receive(a.out); }
    a.save(); b.save();
    const all = shuffle([...a.out, ...b.out], r), less = compact(all), some = Math.floor(r() * all.length);
    assert.equal(flat(less.reduce(merge, newState())), flat(all.reduce(merge, newState())), `SEED=${seed}`);
    assert.equal(flat([...compact(all.slice(0, some)), ...all.slice(some)].reduce(merge, newState())), flat(all.reduce(merge, newState())), `SEED=${seed}`); // and with more to come
    assert.ok(JSON.stringify(less).length < JSON.stringify(all).length);
  }
});

test('the newest title wins, and equal clocks are settled the same way everywhere', () => {
  const set = (device, clock, value) => ({ device, clock, kind: 'set', target: 'n1', field: 'title', value }), x = set('a', 4, 'A'), y = set('b', 4, 'B');
  assert.equal(valueOf([x, y].reduce(merge, newState()), 'n1', 'title'), 'B');
  assert.equal(valueOf([y, x].reduce(merge, newState()), 'n1', 'title'), 'B');
});
