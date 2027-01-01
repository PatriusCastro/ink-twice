// Sync: the same notebooks on every device of one account. Everything is saved here first. A few
// seconds later the changes go out and what others did comes in. See core/sync.js for how they agree.
//
// links   one a notebook: the last number seen from the server, the clock, and every field with its stamp
// marks   one a page: the stamp and place of each stroke and object, those deleted too
// outbox  ops that the server has not confirmed
import { cleanOp, filesOf } from '../core/check.js';
import { newId } from '../core/ink.js';
import { SCHEMA, upgradeBook, upgradePage } from '../core/model.js';
import { bookFacts, bookOf, compact, contentsOf, factChange, inkChange, listChange, merge, newState, news, pageFacts, pageIdsOf, valueOf } from '../core/sync.js';
import { sha256 } from './files.js';
import * as store from './store.js';

const { rq } = store, NAMED = /^f[0-9a-f]{64}$/; // a file that came from elsewhere is called f and its sha256
const LATER = 2500, POLL = 30000, PART = 5e5, LOAD = 3e6; // ms, ms, and the most bytes in one op and in one request
const ALIVE = (thing) => thing || { lost: true };

/** What the person may need to know. state is off, signin, idle, busy, offline, full or error. */
export const status = { account: null, state: 'off', waiting: false, at: 0, say: '', server: false };

// ---------- the transaction at the heart of it

/**
 * Brings one notebook up to date in one transaction. First this device's own changes since last time get
 * their stamps and go into the outbox, then ops from elsewhere are merged, and then the records are written.
 * A notebook seen for the first time must get all its ops at once: that is how one is joined that is on both sides.
 * Resolves to { book, ids, pages } for what came from elsewhere, and again when everything must be fetched once more.
 */
export const settle = (id, device, { ops = [], cursor, sent = [] } = {}) => store.inAll(async (t) => {
  const s = (name) => t.objectStore(name), had = await rq(s('links').get(id)), fresh = !had;
  if (had?.gone) return { pages: [] };
  const link = had ?? { id, cursor: 0, seen: 0, clock: 0, fields: [] }, state = newState(), local = new Map(), wrote = new Set(), out = [];
  state.fields = new Map(link.fields);
  const shas = new Map(), ids = new Map(); // local file id to sha256, and back
  await new Promise((ok, no) => {
    const all = s('files').index('bySha').openKeyCursor();
    all.onsuccess = () => { const c = all.result; if (!c) return ok(); if (c.key) { shas.set(c.primaryKey, c.key); ids.set(c.key, c.primaryKey); } c.continue(); };
    all.onerror = () => no(all.error);
  });
  const shaOf = (file) => shas.get(file) ?? (NAMED.test(file) ? file.slice(1) : ''), fileOf = (sha) => ids.get(sha) ?? 'f' + sha;
  let book = await rq(s('notebooks').get(id)), clock = link.clock;
  book &&= upgradeBook(book);
  const folders = await rq(s('folders').getAll()), takes = await rq(s('recordings').index('byNotebook').getAll(id));
  const track = { pages: {}, todo: [], ...await rq(s('tracks').get(id)), id }, todo = fresh ? await rq(s('pages').index('byNotebook').getAllKeys(id)) : track.todo;

  /** Puts a page's stamps beside what is on it here. Ink with a stamp that is not here was deleted here. */
  async function pick(pageId) {
    if (local.has(pageId)) return local.get(pageId);
    const [rec, mark] = [await rq(s('pages').get(pageId)), await rq(s('marks').get(pageId))], page = rec && upgradePage(rec), here = new Map(page ? [...page.strokes, ...page.objects].map((x) => [x.id, x]) : []);
    const it = { page, here, dropped: !!mark?.dropped };
    state.pages.set(pageId, new Map((mark?.marks ?? []).map(([thing, clock, device, rank, live]) => [thing, [clock, device, rank, live ? ALIVE(here.get(thing)) : null]])));
    local.set(pageId, it);
    return it;
  }
  /** Stamps a change made here. What the rules of check.js would refuse stays on this device and harms nothing. */
  function say(op) {
    const clean = cleanOp({ device, clock: clock + 1, ...op }, id);
    if (!clean) return;
    clock++;
    merge(state, clean);
    out.push(clean);
  }

  async function mine() {
    if (!book) return;
    const rank = (p) => valueOf(state, p, 'rank'), listed = new Set(book.pageIds), kept = new Set(takes.map((r) => r.id));
    const facts = [...bookFacts(book, folders.find((f) => f.id === book.folderId)?.name ?? ''), ...takes.filter((r) => shaOf(r.fileId)).flatMap((r) => [[r.id, 'recording', { started: r.started, spans: r.spans, fileId: shaOf(r.fileId) }], [r.id, 'name', r.name]])];
    for (const p of todo) {
      const { page } = await pick(p);
      if (page && listed.has(p)) facts.push(...pageFacts({ ...page, background: page.background && shaOf(page.background.fileId) ? page.background : undefined }, shaOf));
    }
    const keys = new Set(facts.map(([a, f]) => a + ' ' + f)), was = [];
    for (const [key, [, , value]] of state.fields) {
      const [target, field] = key.split(' ');
      if (keys.has(key) || (field === 'outline' && value.length && listed.has(target))) was.push([target, field, value]);
      if (!fresh && field === 'recording' && value && !kept.has(target)) say({ kind: 'set', target, field, value: null });
    }
    const newer = !fresh || !(book.updated <= (valueOf(state, id, 'updated') ?? 0)), known = new Set(was.map(([a, f]) => a + ' ' + f)); // joining: the side that was changed last is right about the name and the cover
    const order = listChange(rank, fresh ? null : pageIdsOf(state), book.pageIds);
    for (const [target, field, value] of factChange(was, facts)) if (newer || !known.has(target + ' ' + field)) say({ kind: 'set', target, field, value });
    for (const [target, value] of order.ranked) say({ kind: 'set', target, field: 'rank', value });
    for (const target of order.gone) say({ kind: 'set', target, field: 'rank', value: null });
    for (const p of todo) {
      const { page } = await pick(p);
      if (!page) continue;
      const wire = (o) => (o.type === 'image' ? { ...o, fileId: shaOf(o.fileId) } : o), marks = state.pages.get(p), live = [...marks].filter(([, e]) => e[3]).map(([thing]) => ({ id: thing }));
      const ink = inkChange(marks, fresh ? null : { strokes: live.filter((x) => x.id[0] === 's'), objects: live.filter((x) => x.id[0] === 'o') }, { strokes: page.strokes, objects: page.objects.map(wire) });
      if (!ink) continue;
      let part = [], size = 0;
      const send = () => { if (part.length) say({ kind: 'ink', pageId: p, added: part, removed: [] }); part = []; size = 0; };
      for (const row of ink.added) {
        if (!cleanOp({ device, clock: 1, kind: 'ink', pageId: p, added: [row], removed: [] }, id)) continue;
        const n = JSON.stringify(row).length;
        if (size + n > PART || part.length >= 2000) send();
        part.push(row); size += n;
      }
      send();
      for (let i = 0; i < ink.removed.length; i += 5000) say({ kind: 'ink', pageId: p, added: [], removed: ink.removed.slice(i, i + 5000) });
    }
    if (out.length) say({ kind: 'set', target: id, field: 'updated', value: book.updated });
  }

  // ops from elsewhere. One that cannot be read is passed over: the server has already refused anything that is not well made
  const came = ops.map((op) => cleanOp(op, id)).filter(Boolean), looked = new Set(), before = new Map(), returned = new Set();
  async function theirs() {
    for (const op of came) {
      const ink = op.kind === 'ink', page = ink ? op.pageId : op.target[0] === 'p' ? op.target : null;
      if (page) await pick(page);
      clock = Math.max(clock, op.clock);
      if (!news(state, op)) continue;
      if (op.field === 'rank' && op.value === null && !before.has(page)) before.set(page, valueOf(state, page, 'rank'));
      if (page) wrote.add(page);
      if (!ink) looked.add(op.target + ' ' + op.field);
      merge(state, op);
      if (ink && op.added.length && op.device !== device && link.cursor >= link.seen) returned.add(page);
    }
    // Ink is never lost to a deleted page. A page comes back if this device deleted it before seeing ink that arrives
    // now, or if it was deleted elsewhere while ink from here had not got there yet.
    const unsent = before.size && !fresh ? new Set([...out, ...(await rq(s('outbox').getAll(mail(id)))).map((m) => m.op)].filter((op) => op.kind === 'ink' && op.added.length).map((op) => op.pageId)) : new Set();
    for (const p of new Set([...returned, ...unsent])) {
      const e = state.fields.get(p + ' rank');
      if (!e || e[2] !== null || !(returned.has(p) ? e[1] === device : before.has(p))) continue;
      const last = pageIdsOf(state).at(-1);
      say({ kind: 'set', target: p, field: 'rank', value: before.get(p) ?? (last ? valueOf(state, last, 'rank') : 0) + 1 });
      wrote.add(p);
      looked.add(p + ' rank');
    }
  }

  if (fresh) { await theirs(); await mine(); } else { await mine(); await theirs(); }

  // ---------- writing it down
  let again = false;
  const dirty = new Set(todo), listed = pageIdsOf(state);
  for (const key of looked) if (key.endsWith(' rank')) { const p = key.slice(0, -5); if (listed.includes(p)) { const { page } = await pick(p); if (!page) wrote.add(p); } }
  for (const p of wrote) {
    const it = await pick(p), marks = state.pages.get(p), look = valueOf(state, p, 'sheet') ?? { w: 595, h: 842 };
    if (it.dropped && !it.page) { // its ink was let go of here. Everything comes again
      if (listed.includes(p)) { again = true; s('marks').delete(p); state.pages.delete(p); local.delete(p); }
      continue;
    }
    const all = contentsOf(marks), home = (o) => it.here.get(o.id) ?? (o.type === 'image' ? Object.freeze({ ...o, fileId: fileOf(o.fileId) }) : o), extra = (list) => list.filter((x) => !marks.has(x.id)); // what could not be sent stays
    const { background, ...old } = it.page ?? { id: p, notebookId: id, strokes: [], objects: [] }, lost = background && !shaOf(background.fileId);
    const page = { ...old, w: look.w, h: look.h, ...(look.background ? { background: { ...look.background, fileId: fileOf(look.background.fileId) } } : lost ? { background } : {}), paper: valueOf(state, p, 'paper') ?? 'ruled', tone: valueOf(state, p, 'tone') ?? 'white',
      strokes: [...all.strokes.map(home), ...extra(old.strokes)], objects: [...all.objects.map(home), ...extra(old.objects)] };
    it.page = store.indexed({ ...page, rev: (track.pages[p] = (track.pages[p] ?? page.rev ?? 0) + 1) });
    s('pages').put(it.page);
  }
  for (const p of new Set([...wrote, ...dirty])) if (state.pages.has(p) && !local.get(p)?.dropped) s('marks').put({ id: p, notebookId: id, marks: [...state.pages.get(p)].map(([thing, [clock, device, rank, x]]) => [thing, clock, device, rank, x ? 1 : 0]) });

  for (const key of looked) {
    const [target, field] = key.split(' ');
    if (target[0] !== 'r') continue;
    const made = valueOf(state, target, 'recording');
    if (!made) s('recordings').delete(target);
    else if (field === 'recording' || takes.some((r) => r.id === target)) s('recordings').put({ id: target, notebookId: id, name: valueOf(state, target, 'name') ?? '', started: made.started, spans: made.spans, fileId: fileOf(made.fileId) });
  }
  const shown = looked.size > 0 || (fresh && came.length > 0) || [...wrote].some((p) => !book?.pageIds.includes(p));
  if (shown) {
    const name = valueOf(state, id, 'folder') ?? '';
    let folder = name && folders.find((f) => f.name === name);
    if (name && !folder) s('folders').put((folder = { id: newId('d'), name }));
    const { folderId, deletedAt, ...old } = book ?? { schema: SCHEMA, lastPage: 0 }, now = { ...old, ...bookOf(state, id), updated: valueOf(state, id, 'updated') ?? old.updated ?? Date.now(), ...(folder ? { folderId: folder.id } : {}), rev: (track.rev = (track.rev ?? old.rev ?? 0) + 1) };
    if (now.deletedAt === undefined) delete now.deletedAt;
    s('notebooks').put(now);
  }
  delete track.waiting;
  s('tracks').put({ ...track, todo: [] });
  for (const op of out) s('outbox').put({ id: `${id} ${String(op.clock).padStart(15, '0')}`, op });
  for (const key of sent) s('outbox').delete(key);
  const at = again ? 0 : cursor ?? link.cursor;
  s('links').put({ ...link, cursor: at, seen: Math.max(link.seen, cursor ?? 0), clock, fields: [...state.fields] });
  return { book: shown, pages: [...wrote].map((p) => local.get(p)?.page).filter(Boolean), again, ids: [...wrote] };
});
const mail = (id) => IDBKeyRange.bound(id + ' ', id + ' ~');

// ---------- talking to the server

class Refused extends Error { constructor(status, body) { super(body?.error ?? 'The server could not be reached.'); Object.assign(this, { status, body }); } }
/** A request to our own server. Resolves to its answer. Throws Refused, with status 0 when there was no answer. */
export async function api(method, path, body) {
  let r;
  try { r = await fetch('/api' + path, { method, cache: 'no-store', headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) }); } catch { throw new Refused(0); }
  const answer = await r.json().catch(() => null);
  if (!r.ok || !answer) throw new Refused(r.ok ? 404 : r.status, answer);
  return answer;
}

async function upload(sha) {
  const file = await store.fileBySha(sha);
  if (!file) return false;
  const r = await api('POST', '/files', { sha, type: file.type, bytes: file.bytes.size });
  if (r.have) return true;
  const put = await fetch(r.url, { method: 'PUT', headers: r.headers, body: file.bytes }).catch(() => null);
  if (!put?.ok) throw new Refused(put ? 500 : 0, { error: 'A file could not be sent. Trying again soon.' });
  await api('POST', `/files/${sha}/done`, {});
  return true;
}

/** The sha256 of every file that pages and recordings here need and do not have. */
const missing = () => store.look(['files', 'pages', 'recordings'], async (t) => {
  const have = new Set(await rq(t.objectStore('files').getAllKeys())), want = new Set();
  await Promise.all([['pages', 'byFile'], ['pages', 'byPicture'], ['recordings', 'bySound']].map(([name, index]) => new Promise((ok, no) => {
    const all = t.objectStore(name).index(index).openKeyCursor(null, 'nextunique');
    all.onerror = () => no(all.error);
    all.onsuccess = () => { const c = all.result; if (!c) return ok(); if (NAMED.test(c.key) && !have.has(c.key)) want.add(c.key.slice(1)); c.continue(); };
  })));
  return [...want];
});

/** Fetches a file and keeps it only if it is what it says. address(sha) resolves to where it is. */
export async function download(sha, address) {
  const got = await fetch(await address(sha), { credentials: 'omit' }).catch(() => null);
  if (!got?.ok) throw new Refused(got ? 500 : 0);
  const type = got.headers.get('content-type')?.split(';')[0], buffer = await got.arrayBuffer(), kind = type === 'application/pdf' ? 'pdf' : type?.split('/')[0];
  if (!['pdf', 'image', 'audio'].includes(kind) || await sha256(buffer) !== sha) return null;
  return { id: 'f' + sha, kind, name: '', type, bytes: new Blob([buffer], { type }), sha256: sha };
}

// ---------- the engine

let quiet = () => true, tell = () => {}, timer = null, running = null, rerun = false, channel = null;
const calm = async () => { while (!quiet()) await new Promise((ok) => setTimeout(ok, 300)); }; // the pen comes first
const listeners = new Set();
/** fn runs whenever status changes. */
export const onStatus = (fn) => { listeners.add(fn); };
function set(change) { Object.assign(status, change); listeners.forEach((fn) => fn(status)); }
/** True if something here has not reached the server. */
export const unsent = () => store.look(['outbox', 'tracks', 'links'], async (t) => await rq(t.objectStore('outbox').count()) + await rq(t.objectStore('tracks').index('byWaiting').count()) > 0 || (await rq(t.objectStore('links').getAll())).some((l) => l.gone && !l.told));

const news2 = async (id, got) => {
  if (!got.book && !got.ids?.length) return;
  store.changed(got.pages);
  await tell({ book: id, pages: got.ids });
  channel?.postMessage({ book: id, pages: got.ids });
};

/** One notebook, until both sides have everything. there is true if the server knows it. */
async function one(id, device, there) {
  const link = await store.look('links', (t) => t.objectStore('links').get(id));
  if (link?.gone) return farewell(link, there);
  const ask = (since, ops) => api('POST', '/sync', { notebookId: id, since, ops });
  if (!link) {
    const ops = [];
    let cursor = 0;
    // shortcut: a notebook joined for the first time is held in memory whole, once. Join page by page if notebooks reach hundreds of MB of ink.
    for (let more = there; more;) { const r = await ask(cursor, []); ops.push(...r.ops); ({ cursor, more } = r); }
    await calm();
    await news2(id, await settle(id, device, { ops, cursor }));
  } else { await calm(); await news2(id, await settle(id, device)); }
  for (;;) {
    const { since, box } = await store.look(['links', 'outbox'], async (t) => ({ since: (await rq(t.objectStore('links').get(id))).cursor, box: await rq(t.objectStore('outbox').getAll(mail(id))) }));
    const sent = [], ops = [], left = new Map(compact(box.map((m) => m.op)).map((op) => [op.clock, op]));
    let size = 0;
    for (const m of box) {
      const op = left.get(m.op.clock), n = op ? JSON.stringify(op).length : 0;
      if (ops.length && (size + n > LOAD || ops.length >= 500)) break;
      sent.push(m.id);
      if (op) { ops.push(op); size += n; }
    }
    if (!ops.length && !there) { if (sent.length) await settle(id, device, { sent }); return; }
    let r;
    try { r = await ask(since, ops); } catch (e) {
      if (e.status !== 409 || !e.body?.files) throw e;
      const gone = new Set();
      for (const sha of e.body.files) if (!await upload(sha)) gone.add(sha);
      // a file this device no longer has belongs to something deleted since, and that deletion is further on in the outbox
      r = await ask(since, gone.size ? ops.flatMap((op) => (!filesOf(op).some((f) => gone.has(f)) ? [op] : op.kind === 'ink' ? [{ ...op, added: op.added.filter(([x]) => !gone.has(x.fileId)) }] : [])) : ops);
    }
    there = true;
    await calm();
    const got = await settle(id, device, { ops: r.ops, cursor: r.cursor, sent });
    await news2(id, got);
    if (!r.more && !got.again && sent.length === box.length && !await store.look('outbox', (t) => t.objectStore('outbox').count(mail(id)))) return;
  }
}

/** A notebook that was deleted for good here. */
async function farewell(link, there) {
  if (link.told) return;
  const { id } = link, box = await store.look('outbox', (t) => t.objectStore('outbox').getAll(mail(id))), [clock, at] = link.unsaid ?? [];
  let back = false;
  if (there) {
    const ops = compact(box.map((m) => m.op)).filter((op) => op.field === 'deletedAt');
    if (clock) ops.push({ device: status.account.device, clock, kind: 'set', target: id, field: 'deletedAt', value: at });
    try { if (ops.length) await api('POST', '/sync', { notebookId: id, since: Number.MAX_SAFE_INTEGER, ops }); await api('DELETE', `/notebooks/${id}`); } catch (e) {
      if (e.status === 409) back = true; else if (![404, 410].includes(e.status)) throw e;
    }
  }
  await store.inAll((t) => { if (back) t.objectStore('links').delete(id); else t.objectStore('links').put({ ...link, told: true }); t.objectStore('outbox').delete(mail(id)); });
  if (back) rerun = true; // it was put back on another device, so it returns here too
}

/** A notebook that was deleted for good elsewhere. If something here never got out, that is kept as a notebook of its own. */
async function lost(id, keep) {
  const book = await store.getBook(id), busy = await store.look(['outbox', 'tracks'], async (t) => await rq(t.objectStore('outbox').count(mail(id))) + await rq(t.objectStore('tracks').index('byWaiting').count(id)) > 0);
  if (book && busy && !id.startsWith('n-sample-')) await keep(book);
  if (book) await store.removeNotebook(book);
  await store.inAll((t) => { t.objectStore('links').put({ id, cursor: 0, gone: Date.now(), told: true }); t.objectStore('outbox').delete(mail(id)); });
  await tell({ book: id, pages: [], gone: true });
}

async function round({ keep, inUse }) {
  const { device } = status.account, heads = new Map((await api('GET', '/notebooks')).notebooks.map((b) => [b.id, b]));
  for (const id of await store.fileIds()) { // files added over plain http have no name yet
    const f = await store.getFile(id);
    if (!f.sha256) await store.save({ files: [{ ...f, sha256: await sha256(await f.bytes.arrayBuffer()) }] });
  }
  const here = await store.look(['notebooks', 'links', 'tracks', 'outbox'], async (t) => ({
    books: await rq(t.objectStore('notebooks').getAllKeys()), links: new Map((await rq(t.objectStore('links').getAll())).map((l) => [l.id, l])),
    waiting: new Set([...(await rq(t.objectStore('tracks').index('byWaiting').getAll())).map((k) => k.waiting), ...(await rq(t.objectStore('outbox').getAllKeys())).map((k) => k.split(' ')[0])]),
  }));
  let full = null;
  for (const id of new Set([...here.books, ...heads.keys(), ...here.links.keys()])) {
    const link = here.links.get(id), head = heads.get(id);
    if (head?.gone) { if (!link?.told && !inUse(id)) await lost(id, keep); continue; }
    if (!link && !head && !here.books.includes(id)) continue;
    if (link && !link.gone && link.cursor === (head?.head ?? 0) && !here.waiting.has(id)) continue;
    try { await one(id, device, !!head); } catch (e) { if (e.status === 413) full = e; else if (e.status !== 410) throw e; }
  }
  for (const sha of await missing()) {
    const file = await download(sha, async (s) => (await api('GET', `/files/${s}`)).url).catch((e) => { if (e.status === 404) return null; throw e; });
    if (file) { await calm(); await store.save({ files: [file] }); await tell({ file: file.id }); channel?.postMessage({ file: file.id }); }
  }
  if (full) throw full;
}

let hooks = null;
/** Syncs now, or right after the sync that is running. Never throws: how it went is in status. */
export function sync() {
  clearTimeout(timer);
  if (!status.account || status.state === 'signin') return Promise.resolve();
  if (running) { rerun = true; return running; }
  return (running = navigator.locks.request('ink-twice-sync', async () => { // one window at a time
    set({ state: 'busy' });
    try {
      do { rerun = false; await round(hooks); } while (rerun);
      set({ state: 'idle', at: Date.now(), say: '' });
    } catch (e) {
      const state = { 0: 'offline', 401: 'signin', 413: 'full' }[e.status] ?? 'error';
      if (state === 'error' && !(e instanceof Refused)) console.error(e);
      set({ state, say: e instanceof Refused ? e.message : 'Sync stopped for a moment. It tries again by itself.' });
    }
    set({ waiting: await unsent().catch(() => false) });
  }).finally(() => { running = null; if (rerun) soon(); }));
}
const soon = (ms = LATER) => { clearTimeout(timer); timer = setTimeout(sync, ms); };

/**
 * Starts syncing if there is a server and an account. hooks: quiet() is false while the pen is busy,
 * tell(what) hears what came in, keep(book) saves a copy of a notebook, inUse(id) is true for the open one.
 */
export async function start(on) {
  hooks = on;
  ({ quiet, tell } = on);
  channel = new BroadcastChannel('ink-twice-sync');
  channel.onmessage = ({ data }) => { if (data.account !== undefined) { location.reload(); } else { store.changed([]); tell(data); } };
  set({ account: (await store.getMeta('account')) ?? null });
  store.onSave(() => { if (status.account) { if (!status.waiting) set({ waiting: true }); if (!running) soon(); else rerun = true; } });
  addEventListener('online', () => sync());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  setInterval(() => { if (!document.hidden && !running) sync(); }, POLL);
  const me = await api('GET', '/me').catch((e) => e);
  set({ server: me.email !== undefined || me.status === 401 || (me.status === 0 && !!status.account) });
  if (status.account && me.status === 401) set({ state: 'signin', say: 'Sign in again to go on syncing.', waiting: await unsent() });
  else if (status.account) sync();
}

const forget = (t) => { for (const name of ['links', 'marks', 'outbox', 'tracks']) t.objectStore(name).clear(); t.objectStore('meta').delete('account'); };
/** After the server has let this device in. What is on the device joins what is in the account. */
export async function signedIn(email) {
  const had = await store.getMeta('account');
  if (had?.email !== email) await store.inAll((t) => { forget(t); t.objectStore('meta').put({ id: 'account', email, device: newId('d') }); });
  set({ account: await store.getMeta('account'), state: 'busy', say: '' });
  channel?.postMessage({ account: true });
  return sync();
}

/** Stops syncing here. clear also removes the notebooks from this device. */
export async function signOut({ clear = false, server = true } = {}) {
  const account = status.account;
  set({ account: null, state: 'off', waiting: false });
  await running;
  if (server) await api('POST', '/signout', {}).catch((e) => { if (e.status !== 401) { set({ account, state: 'idle' }); throw e; } });
  const books = clear ? await store.allNotebooks() : [];
  await store.inAll(forget);
  for (const b of books) await store.removeNotebook(b);
  channel?.postMessage({ account: null });
}
