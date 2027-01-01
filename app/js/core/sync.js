// How two devices agree. Every change is an op. Ops may arrive late, twice or in any
// order, and everyone who has seen the same ops holds the same notebook.
//
//   { device, clock, kind: 'ink', pageId, added: [[stroke or object, rank]], removed: [id] }
//   { device, clock, kind: 'set', target, field, value }
//
// A clock is one higher than any its device has seen, so a change made after seeing
// another always wins over it. Equal clocks are settled by device id. Undoing a deletion
// is a later change like any other, so it wins, and ink keeps its id.

import { savedOutline } from './model.js';

/** What a notebook's ops add up to. fields: 'target field' to [clock, device, value]. pages: page id to a map of id to [clock, device, rank, thing], where a null thing was deleted. */
export const newState = () => ({ fields: new Map(), pages: new Map() });

const beats = (clock, device, old) => !old || clock > old[0] || (clock === old[0] && device > old[1]);
const put = (map, key, entry) => { if (beats(entry[0], entry[1], map.get(key))) map.set(key, entry); };
const pageIn = (state, id) => state.pages.get(id) ?? state.pages.set(id, new Map()).get(id);

/** Takes in one op. The order, and how often, makes no difference. */
export function merge(state, op) {
  const { clock, device } = op;
  if (op.kind === 'set') put(state.fields, `${op.target} ${op.field}`, [clock, device, op.value]);
  else {
    const page = pageIn(state, op.pageId);
    for (const [thing, rank] of op.added) put(page, thing.id, [clock, device, rank, thing]);
    for (const id of op.removed) put(page, id, [clock, device, 0, null]);
  }
  return state;
}

/** True if an op would change anything. */
export const news = (state, { clock, device, ...op }) => (op.kind === 'set' ? beats(clock, device, state.fields.get(`${op.target} ${op.field}`))
  : [...op.added.map(([s]) => s.id), ...op.removed].some((id) => beats(clock, device, state.pages.get(op.pageId)?.get(id))));

/** The newest value of a field, or undefined. */
export const valueOf = (state, target, field) => state.fields.get(`${target} ${field}`)?.[2];

const before = (r1, id1, r2, id2) => r1 < r2 || (r1 === r2 && id1 < id2);

/** A page's ink and objects in drawing order, the same on every device. */
export function contentsOf(page) {
  const live = [...(page ?? [])].filter(([, e]) => e[3]).sort(([a, x], [b, y]) => (before(x[2], a, y[2], b) ? -1 : 1)).map(([, e]) => e[3]);
  return { strokes: live.filter((s) => s.tool), objects: live.filter((s) => s.type) };
}

/**
 * Numbers that rise along a list, so that a place in it can be sent without the rest.
 * known(id) is the number an id has, if any. Returns [[id, number]] for those that need a new one.
 */
export function ranks(ids, known) {
  const out = [], fits = (id, last, lastId) => { const r = known(id); return r !== undefined && before(last, lastId, r, id); };
  let last = 0, lastId = '';
  for (let i = 0; i < ids.length;) {
    if (fits(ids[i], last, lastId)) { last = known(lastId = ids[i++]); continue; }
    let j = i + 1;
    while (j < ids.length && !fits(ids[j], last, lastId)) j++;
    let step = j < ids.length ? (known(ids[j]) - last) / (j - i + 1) : 1;
    if (last + step === last) step = 1; // no room left between two numbers: go past, and what follows is numbered again
    for (; i < j; i++) out.push([lastId = ids[i], last += step]);
  }
  return out;
}

/**
 * What changed in a list of ids since was, as [id, number] for what is new or moved, and the ids that went.
 * was is what this window last saw, not what is stored: what came from elsewhere since then is in
 * neither list, so it can never look deleted. was is null for a list that was never in step, such as
 * after signing in again. Then whatever was deleted elsewhere stays deleted.
 * rank(id) is a number for what is there, null for what was deleted, undefined for what is unknown.
 */
export function listChange(rank, was, now) {
  const seen = new Set(was), is = new Set(now), live = (id) => typeof rank(id) === 'number';
  const keep = now.filter((id) => live(id) || (was ? !seen.has(id) : rank(id) === undefined));
  return { ranked: ranks(keep, (id) => (live(id) ? rank(id) : undefined)), gone: [...seen].filter((id) => !is.has(id) && live(id)) };
}

/** What changed on a page, as the added and removed of an ink op, or null for nothing. base is as was in listChange. */
export function inkChange(page = new Map(), base, now) {
  const added = [], removed = [], rank = (id) => { const e = page.get(id); return e && (e[3] ? e[2] : null); };
  for (const kind of ['strokes', 'objects']) {
    const things = new Map(now[kind].map((s) => [s.id, s])), { ranked, gone } = listChange(rank, base && base[kind].map((s) => s.id), [...things.keys()]);
    added.push(...ranked.map(([id, n]) => [things.get(id), n]));
    removed.push(...gone);
  }
  return added.length || removed.length ? { added, removed } : null;
}

/**
 * Makes the same change to another list: what went from one list to the next goes from onto, and what came,
 * comes after the same neighbour. So undo takes back only its own change, and ink from elsewhere stays.
 */
export function replay(from, to, onto) {
  if (onto === from) return to;
  const had = new Set(from.map((s) => s.id)), has = new Set(to.map((s) => s.id)), there = new Set(onto.map((s) => s.id)), after = new Map();
  let last = null;
  for (const s of to) {
    if (!had.has(s.id) && !there.has(s.id)) after.set(last, [...(after.get(last) ?? []), s]);
    else if (there.has(s.id)) last = s.id;
  }
  return [...(after.get(null) ?? []), ...onto.flatMap((s) => [...(had.has(s.id) && !has.has(s.id) ? [] : [s]), ...(after.get(s.id) ?? [])])];
}

// ---------- a window catching up with a newer record. base is the record as the window last read or wrote it.

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fields = (base, now, stored, names) => Object.fromEntries(names.map((f) => [f, same(base[f], now[f]) ? stored[f] : now[f]]));

/** What a page in memory becomes: its own changes since base stay, all else is as stored. Ink in memory stays the very same, with the outlines that were worked out for it. */
export function catchPage(base, now, stored) {
  const list = (key) => { const mine = new Map(now[key].map((s) => [s.id, s])); return replay(base[key], now[key], stored[key]).map((s) => mine.get(s.id) ?? s); };
  return { ...fields(base, now, stored, ['w', 'h', 'paper', 'tone', 'background']), strokes: list('strokes'), objects: list('objects') };
}

/** The same for a notebook. */
export function catchBook(base, now, stored) {
  const ids = (list) => list.map((id) => ({ id })), on = (book, id) => book.outline.filter((e) => e.pageId === id);
  const pageIds = replay(ids(base.pageIds), ids(now.pageIds), ids(stored.pageIds)).map((p) => p.id), moved = now.pageIds.filter((id) => base.pageIds.includes(id)).join() !== base.pageIds.filter((id) => now.pageIds.includes(id)).join();
  if (moved) { const at = new Map(now.pageIds.map((id, i) => [id, i])); let last = -1; const place = new Map(pageIds.map((id) => [id, (last = at.get(id) ?? last + 1e-6)])); pageIds.sort((a, b) => place.get(a) - place.get(b)); } // pages this window does not know stay after the same neighbour
  return { ...stored, ...fields(base, now, stored, ['title', 'size', 'paper', 'tone', 'lastPage']), updated: Math.max(now.updated, stored.updated), pageIds, outline: [...new Set([...now.outline, ...stored.outline].map((e) => e.pageId))].flatMap((id) => on(same(on(base, id), on(now, id)) ? stored : now, id)) };
}

// ---------- notebooks as fields. A fact is [target, field, value].

const BOOK = ['title', 'binding', 'picture', 'size', 'paper', 'tone', 'tags', 'favourite', 'created'];

/** Everything about a notebook but its pages' places and ink. folder is its folder's name, '' for none. */
export const bookFacts = (b, folder = '') => [...BOOK.map((f) => [b.id, f, b[f]]), [b.id, 'deletedAt', b.deletedAt ?? null], [b.id, 'folder', folder],
  ...[...new Set(b.outline.map((e) => e.pageId))].map((id) => [id, 'outline', b.outline.filter((e) => e.pageId === id).map(({ title, level }) => ({ title, level }))])].filter(([, , v]) => v !== undefined);

/** A page's look. sha(fileId) gives the name a file has everywhere. */
export const pageFacts = (p, sha) => [[p.id, 'sheet', { w: p.w, h: p.h, ...(p.background ? { background: { ...p.background, fileId: sha(p.background.fileId) } } : {}) }], [p.id, 'paper', p.paper], [p.id, 'tone', p.tone]];

/** The facts that are not as they were. One that is gone from the list was an outline, and is now empty. */
export function factChange(was, now) {
  const key = ([t, f]) => `${t} ${f}`, text = JSON.stringify, old = new Map(was.map((x) => [key(x), x])), is = new Set(now.map(key));
  return [...now.filter((x) => !old.has(key(x)) || text(old.get(key(x))[2]) !== text(x[2])), ...was.filter((x) => !is.has(key(x))).map(([t, f]) => [t, f, []])];
}

/** The pages a notebook has, in order. */
export function pageIdsOf(state) {
  const out = [];
  for (const [key, [, , rank]] of state.fields) if (key.endsWith(' rank') && typeof rank === 'number') out.push([key.slice(0, -5), rank]);
  return out.sort(([a, x], [b, y]) => (before(x, a, y, b) ? -1 : 1)).map(([id]) => id);
}

/** The fields of a notebook record that ops decide. Anything not yet known has a plain value. */
export function bookOf(state, id) {
  const v = (f, d) => valueOf(state, id, f) ?? d, pageIds = pageIdsOf(state), at = v('deletedAt');
  return {
    id, title: v('title', 'Untitled'), binding: v('binding', 'carbon'), picture: v('picture', 'page'), size: v('size', 'a4'), paper: v('paper', 'ruled'), tone: v('tone', 'white'), tags: v('tags', []), favourite: v('favourite', false), created: v('created', 0),
    pageIds, deletedAt: at ?? undefined, outline: savedOutline([...state.fields].flatMap(([key, [, , list]]) => (key.endsWith(' outline') ? list.map((e) => ({ ...e, pageId: key.slice(0, -8) })) : [])), pageIds),
  };
}

/** The same ops without what later ones replaced. They still add up to the same notebook. */
export function compact(ops) {
  const state = ops.reduce(merge, newState()), mine = (e, op) => e && e[0] === op.clock && e[1] === op.device;
  return ops.flatMap((op) => {
    if (op.kind === 'set') return mine(state.fields.get(`${op.target} ${op.field}`), op) ? [op] : [];
    const page = state.pages.get(op.pageId), added = op.added.filter(([s]) => mine(page.get(s.id), op)), removed = op.removed.filter((id) => mine(page.get(id), op));
    return added.length || removed.length ? [{ ...op, added, removed }] : [];
  });
}
