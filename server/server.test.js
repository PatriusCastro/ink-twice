// Needs a PostgreSQL to make a database in: TEST_DATABASE_URL=postgres://... npm test
// It makes one with a name of its own and drops it again. Yours are not touched.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { createApp, expire } from './app.js';
import { Folder, presign } from './storage.js';
import { makeStroke, newId } from '../app/js/core/ink.js';
import { contentsOf, merge, newState } from '../app/js/core/sync.js';

const admin = process.env.TEST_DATABASE_URL ?? 'postgres://postgres@localhost/postgres', name = 'ink_test_' + randomBytes(5).toString('hex');
let db, server, origin, files, root, clock = Date.now(), logged = [];
const mails = [];
const run = async (sql) => { const c = new pg.Client(admin); await c.connect(); await c.query(sql).finally(() => c.end()); };
before(async () => {
  await run(`create database ${name}`);
  const url = new URL(admin); url.pathname = '/' + name;
  db = new pg.Pool({ connectionString: url.href });
  const schema = await readFile(new URL('schema.sql', import.meta.url), 'utf8');
  await db.query(schema); await db.query(schema); // twice, as at every start
  root = await mkdtemp(join(tmpdir(), 'ink-'));
  let app = () => {};
  server = createServer((q, r) => app(q, r));
  await new Promise((ok) => server.listen(0, ok));
  origin = `http://localhost:${server.address().port}`;
  files = new Folder(root, 'secret', origin);
  app = createApp({ db, files, mail: async (to, subject, text) => { mails.push({ to, text }); }, origin, appDir: fileURLToPath(new URL('../app', import.meta.url)), space: 300000, now: () => clock, log: (e) => logged.push(e) });
});
after(async () => { server?.close(); server?.closeAllConnections(); await db?.end(); await run(`drop database if exists ${name}`); if (root) await rm(root, { recursive: true }); });

class Client {
  async call(method, path, body, headers = {}) {
    const r = await fetch(origin + path, { method, headers: { origin, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(this.cookie ? { cookie: this.cookie } : {}), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    const set = r.headers.get('set-cookie');
    if (set) { this.flags = set; this.cookie = set.split(';')[0]; }
    return { status: r.status, ...(await r.json().catch(() => ({}))) };
  }
  async signIn(email, device = 'iPad') { const { ticket } = await this.call('POST', '/api/login', { email }); const r = await this.call('POST', '/api/login/finish', { ticket, code: /\d{6}/.exec(mails.at(-1).text)[0], device }); assert.equal(r.status, 200); return this; }
  sync(notebookId, ops = [], since = 0) { return this.call('POST', '/api/sync', { notebookId, since, ops }); }
}
let n = 0;
const person = () => new Client().signIn(`person${++n}@example.com`);
const ink = () => makeStroke({ tool: 'ball', color: '#15171f', size: 2 }, [1, 2, 0.5, 3, 4, 0.5], 1000);
/** Writes as one device, with a clock of its own. */
const writer = (id) => { const device = newId('d'); let c = 0; return { set: (target, field, value) => ({ device, clock: ++c, kind: 'set', target, field, value }), ink: (pageId, added, removed = []) => ({ device, clock: ++c, kind: 'ink', pageId, added, removed }), title: (v) => ({ device, clock: ++c, kind: 'set', target: id, field: 'title', value: v }) }; };
const sha = (b) => createHash('sha256').update(b).digest('hex');
const upload = async (who, bytes, type = 'image/png') => { const r = await who.call('POST', '/api/files', { sha: sha(bytes), type, bytes: bytes.length }); if (!r.url) return r; const put = await fetch(r.url, { method: 'PUT', headers: r.headers, body: bytes }); return { put: put.status, ...await who.call('POST', `/api/files/${sha(bytes)}/done`, {}) }; };
const picture = (bytes) => ({ id: newId('o'), type: 'image', layer: 0, frame: { x: 0, y: 0, w: 10, h: 10, angle: 0 }, crop: [0, 0, 1, 1], fileId: sha(bytes) });

test('signing in by email: the code works once, and guessing stops', async () => {
  const c = new Client(), { ticket } = await c.call('POST', '/api/login', { email: ' Me@Example.com ' }), code = /\d{6}/.exec(mails.at(-1).text)[0], wrong = code === '000000' ? '000001' : '000000';
  assert.ok(mails.at(-1).text.includes(`#signin=${ticket}.${code}`));
  assert.equal((await c.call('POST', '/api/login/finish', { ticket, code: wrong })).status, 400);
  assert.equal((await new Client().call('POST', '/api/login/finish', { ticket: 'x', code })).status, 400);
  assert.equal((await c.call('POST', '/api/login/finish', { ticket, code })).email, 'me@example.com');
  assert.match(c.flags, /HttpOnly; SameSite=Lax/);
  assert.equal((await new Client().call('POST', '/api/login/finish', { ticket, code })).status, 400, 'not twice');
  const { ticket: t2 } = await c.call('POST', '/api/login', { email: 'me@example.com' }), right = /\d{6}/.exec(mails.at(-1).text)[0], tries = await Promise.all(Array.from({ length: 20 }, () => c.call('POST', '/api/login/finish', { ticket: t2, code: right === '999999' ? '999998' : '999999' })));
  assert.ok(tries.every((r) => r.status === 400));
  assert.equal((await c.call('POST', '/api/login/finish', { ticket: t2, code: right })).status, 400, 'after five tries even the right one is refused');
  const { ticket: t3 } = await c.call('POST', '/api/login', { email: 'me@example.com' }), late = /\d{6}/.exec(mails.at(-1).text)[0];
  clock += 16 * 6e4;
  assert.equal((await c.call('POST', '/api/login/finish', { ticket: t3, code: late })).status, 400, 'nor an old one');
  for (const email of ['', 'x', 'a@b', 'a@b.c\nBcc: x@y.z', 'a@b.c, d@e.f', null, {}]) assert.equal((await c.call('POST', '/api/login', { email })).status, 400, String(email));
  const many = []; for (let i = 0; i < 7; i++) many.push((await c.call('POST', '/api/login', { email: 'flood@example.com' })).status);
  assert.deepEqual(many, [200, 200, 200, 200, 200, 429, 429]);
  const { rows } = await db.query('select row_to_json(l)::text as t from logins l union all select row_to_json(s)::text from sessions s');
  assert.ok(!rows.some(({ t }) => t.includes(ticket) || t.includes(c.cookie.split('=')[1])), 'the database never holds a usable ticket or session');
});

test('two devices end up with the same page, and the answer can get lost', async () => {
  const a = await person(), email = mails.at(-1).to, b = await new Client().signIn(email, 'Laptop'), id = newId('n'), p = newId('p'), x = writer(id), y = writer(id), opsA = [x.title('Cells'), x.ink(p, [[ink(), 1], [ink(), 2]])], opsB = [y.ink(p, [[ink(), 1]])];
  await a.sync(id, opsA); // pretend this answer never came
  const again = await a.sync(id, opsA), second = await b.sync(id, opsB), third = await a.sync(id, [], again.cursor);
  assert.deepEqual([again.ops.length, second.ops.length, third.ops.length], [2, 3, 1]);
  const page = (ops) => contentsOf(ops.reduce(merge, newState()).pages.get(p)).strokes.map((s) => s.id);
  assert.deepEqual(page([...again.ops, ...third.ops]), page(second.ops));
  assert.equal(page(second.ops).length, 3);
  assert.deepEqual((await b.call('GET', '/api/notebooks')).notebooks.map((k) => [k.id, k.gone]), [[id, false]]);
});

test('devices writing at the same moment lose nothing', async () => {
  const a = await person(), id = newId('n'), p = newId('p'), sent = Array.from({ length: 12 }, () => { const w = writer(id); return Array.from({ length: 5 }, (_, i) => w.ink(p, [[ink(), i + 1]])); });
  const all = await Promise.all(sent.map((ops) => a.sync(id, ops)));
  assert.ok(all.every((r) => r.status === 200));
  let got = [], since = 0; for (const r of [await a.sync(id)]) { got.push(...r.ops); since = r.cursor; }
  assert.equal(got.length, 60);
  assert.equal((await a.sync(id, [], since)).ops.length, 0);
});

test('a long notebook comes in parts, in order, with nothing missing', async () => {
  const a = await person(), id = newId('n'), w = writer(id);
  await db.query('insert into notebooks (owner, id, head) select id, $1, 4500 from users order by created desc limit 1', [id]);
  const ops = Array.from({ length: 4500 }, () => w.set(newId('p'), 'rank', 1)), { rows: [{ id: owner }] } = await db.query('select id from users order by created desc limit 1');
  await db.query('insert into ops (owner, notebook, seq, device, clock, body, bytes) select $1, $2, n, $3, n, body, 10 from unnest($4::text[]) with ordinality as t (b, n), lateral (select b::json as body) j', [owner, id, ops[0].device, ops.map((o) => JSON.stringify(o))]);
  const got = []; let since = 0, more = true, parts = 0;
  while (more) { const r = await a.sync(id, [], since); got.push(...r.ops.map((o) => o.clock)); ({ cursor: since, more } = r); parts++; }
  assert.deepEqual([got.length, parts, got.every((c, i) => c === i + 1), since], [4500, 3, true, 4500]);
});

test('nobody reads or writes what is not theirs, whatever ids they send', async () => {
  const a = await person(), b = await person(), id = newId('n'), p = newId('p'), w = writer(id), bytes = randomBytes(500);
  assert.equal((await upload(a, bytes)).status, 200);
  assert.equal((await a.sync(id, [w.title('Secret'), w.ink(p, [[picture(bytes), 1]])])).status, 200);
  const link = await a.call('POST', '/api/shares', { notebookId: id }), me = await a.call('GET', '/api/me');
  assert.equal((await b.sync(id)).status, 404);
  assert.equal((await b.call('GET', `/api/files/${sha(bytes)}`)).status, 404);
  assert.equal((await b.call('DELETE', `/api/notebooks/${id}`)).status, 404);
  assert.equal((await b.call('POST', '/api/shares', { notebookId: id })).status, 404);
  assert.equal((await b.call('DELETE', `/api/shares/${link.id}`)).status, 404);
  assert.equal((await b.call('DELETE', `/api/devices/${me.devices[0].id}`)).status, 404);
  const claim = await b.call('POST', '/api/files', { sha: sha(bytes), type: 'image/png', bytes: 500 });
  assert.ok(claim.url && !claim.have, 'it does not say that someone else has this file');
  assert.equal((await b.call('POST', `/api/files/${sha(bytes)}/done`, {})).status, 409);
  assert.equal((await b.sync(newId('n'), [writer('').ink(p, [[picture(bytes), 1]])])).status, 409, 'nor can it be used without sending it');
  const mineToo = writer(id); // the same id, in b's own account, is another notebook
  assert.equal((await b.sync(id, [mineToo.title('Mine')])).ops.length, 1);
  assert.equal((await a.sync(id)).ops.filter((o) => o.field === 'title').map((o) => o.value).join(), 'Secret');
  assert.deepEqual((await b.call('GET', '/api/me')).shares, []);
  const theirs = files.get(`x/${sha(bytes)}`, 'image/png').replace('/x/', `/${(await db.query('select owner from files where ready and sha = $1', [sha(bytes)])).rows[0].owner}/`);
  assert.equal((await fetch(theirs)).status, 403, 'a signed address is for one file');
  for (const route of ['/api/me', '/api/notebooks', `/api/files/${sha(bytes)}`]) assert.equal((await new Client().call('GET', route)).status, 401, route);
  assert.equal((await new Client().sync(id)).status, 401);
});

test('another website cannot act for someone who is signed in', async () => {
  const a = await person(), id = newId('n');
  for (const headers of [{ origin: 'https://evil.example' }, { origin: 'null' }]) assert.equal((await a.call('POST', '/api/sync', { notebookId: id, since: 0, ops: [] }, headers)).status, 403);
  assert.equal((await a.call('DELETE', '/api/me', undefined, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await a.call('POST', '/api/sync', JSON.stringify({ notebookId: id }), { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await a.call('GET', '/api/me')).status, 200);
});

test('a share link shows the pages as they are now, and nothing else', async () => {
  const a = await person(), id = newId('n'), [p1, p2] = [newId('p'), newId('p')], w = writer(id), [s1, s2, s3] = [ink(), ink(), ink()], used = randomBytes(300), dropped = randomBytes(300), sound = randomBytes(300), guest = new Client();
  for (const f of [used, dropped]) await upload(a, f);
  await upload(a, sound, 'audio/mp4');
  const secret = makeStroke({ tool: 'ball', color: '#15171f', size: 2, layer: 1 }, [1, 2, 0.5, 3, 4, 0.5], 1000);
  await a.sync(id, [w.ink(p1, [[secret, 9]]), w.title('Draft'), w.title('Final'), w.set(id, 'tags', ['private']), w.set(id, 'folder', 'Divorce'), w.set(p1, 'rank', 1), w.set(p2, 'rank', 2), w.ink(p1, [[s1, 1], [s2, 2], [picture(used), 3]]), w.ink(p2, [[s3, 1], [picture(dropped), 2]]), w.ink(p1, [], [s1.id]), w.set(p2, 'rank', null),
    w.set(newId('r'), 'recording', { started: 1, spans: [{ at: 1, offset: 0, length: 5 }], fileId: sha(sound) })]);
  const { url, id: shareId } = await a.call('POST', '/api/shares', { notebookId: id }), t = url.split('#shared=')[1], seen = await guest.call('GET', `/api/shared/${t}`), text = JSON.stringify(seen);
  assert.equal(seen.status, 200);
  assert.ok(text.includes(s2.id) && text.includes('Final'));
  for (const [what, v] of Object.entries({ 'from memory': secret.id, 'erased ink': s1.id, 'ink on a deleted page': s3.id, 'an old title': 'Draft', tags: 'private', folder: 'Divorce', recordings: sha(sound), owner: (await db.query('select owner from shares where id = $1', [shareId])).rows[0].owner })) assert.ok(!text.includes(v), what);
  const file = await guest.call('GET', `/api/shared/${t}/files/${sha(used)}`), got = await fetch(file.url);
  assert.deepEqual(Buffer.from(await got.arrayBuffer()), used);
  for (const f of [dropped, sound, randomBytes(3)]) assert.equal((await guest.call('GET', `/api/shared/${t}/files/${sha(f)}`)).status, 404);
  assert.ok(!(await db.query('select token from shares where id = $1', [shareId])).rows[0].token.includes(t));
  assert.equal((await guest.sync(id, [w.title('Hacked')])).status, 401, 'a link is for looking');
  assert.equal((await a.call('DELETE', `/api/shares/${shareId}`)).status, 200);
  assert.equal((await guest.call('GET', `/api/shared/${t}`)).status, 404, 'off means off at the next request');
  assert.equal((await guest.call('GET', `/api/shared/${t}/files/${sha(used)}`)).status, 404);
});

test('a share link ends on its date, and hides a notebook in the bin', async () => {
  const a = await person(), id = newId('n'), p = newId('p'), w = writer(id), guest = new Client(), look = (s) => guest.call('GET', `/api/shared/${s.url.split('#shared=')[1]}`).then((r) => r.status);
  await a.sync(id, [w.title('T'), w.set(p, 'rank', 1)]);
  const day = await a.call('POST', '/api/shares', { notebookId: id, ends: clock + 864e5 }), ever = await a.call('POST', '/api/shares', { notebookId: id });
  assert.equal((await a.call('POST', '/api/shares', { notebookId: id, ends: clock - 1 })).status, 400);
  assert.equal(await look(day), 200);
  clock += 864e5 + 1;
  assert.deepEqual([await look(day), await look(ever)], [404, 200]);
  await a.sync(id, [w.set(id, 'deletedAt', clock)]);
  assert.equal(await look(ever), 404);
  await a.sync(id, [w.set(id, 'deletedAt', null)]);
  assert.equal(await look(ever), 200);
});

test('deleting for good needs it to be in the bin, and other devices hear of it', async () => {
  const a = await person(), id = newId('n'), w = writer(id);
  await a.sync(id, [w.title('T'), w.set(id, 'deletedAt', 5), w.set(id, 'deletedAt', null)]);
  assert.equal((await a.call('DELETE', `/api/notebooks/${id}`)).status, 409, 'it was put back elsewhere');
  await a.sync(id, [w.set(id, 'deletedAt', 9)]);
  assert.equal((await a.call('DELETE', `/api/notebooks/${id}`)).status, 200);
  assert.equal((await a.sync(id, [w.title('U')])).status, 410);
  assert.deepEqual((await a.call('GET', '/api/notebooks')).notebooks.map((b) => b.gone), [true]);
  assert.equal((await db.query('select count(*)::int as n from ops where notebook = $1', [id])).rows[0].n, 0);
});

test('bad ops are refused whole, and nothing of them is kept', async () => {
  const a = await person(), id = newId('n'), w = writer(id), good = w.title('ok');
  for (const ops of [[good, { ...w.title('x'), clock: 2 ** 50 }], [good, w.set(newId('n'), 'title', 'x')], [good, w.ink('p"', [])], 'x', null, Array(1001).fill(good)]) assert.equal((await a.call('POST', '/api/sync', { notebookId: id, since: 0, ops })).status, 400);
  assert.equal((await a.sync(id)).status, 404);
  for (const bad of ['../../etc', "n'; drop table ops; --", 'p123', '', null]) assert.equal((await a.call('POST', '/api/sync', { notebookId: bad, since: 0, ops: [] })).status, 400);
  assert.equal((await a.sync(id, [w.title('nul \u0000 and half \ud800 a pair')])).status, 200, 'odd letters are only letters');
  assert.equal((await a.call('POST', '/api/sync', '{"a":')).status, 400);
  assert.deepEqual(logged, []);
});

test('files: sent once, whole or not at all, and only within the space', async () => {
  const a = await person(), bytes = randomBytes(1000), ask = { sha: sha(bytes), type: 'image/png', bytes: 1000 };
  const r = await a.call('POST', '/api/files', ask);
  assert.equal((await fetch(r.url, { method: 'PUT', headers: r.headers, body: randomBytes(2000) })).status, 403, 'larger than agreed');
  assert.equal((await a.call('POST', `/api/files/${ask.sha}/done`, {})).status, 409);
  assert.deepEqual(await upload(a, bytes).then((u) => [u.put, u.status]), [200, 200]);
  assert.equal((await a.call('POST', '/api/files', ask)).have, true);
  assert.deepEqual(Buffer.from(await (await fetch((await a.call('GET', `/api/files/${ask.sha}`)).url)).arrayBuffer()), bytes);
  for (const bad of [{ type: 'text/html' }, { sha: '../x' }, { bytes: 0 }, { bytes: 6e8 }, { bytes: '5' }]) assert.equal((await a.call('POST', '/api/files', { ...ask, sha: sha('other'), ...bad })).status, 400, JSON.stringify(bad));
  assert.equal((await a.call('POST', '/api/files', { ...ask, sha: sha('big'), bytes: 299500 })).status, 413);
  const expired = files.get('a/b', 'image/png').replace(/end=\d+/, 'end=1');
  assert.equal((await fetch(expired)).status, 403);
});

test('erased ink and unused files leave the server in time', async () => {
  const a = await person(), id = newId('n'), p = newId('p'), w = writer(id), gone = randomBytes(700), kept = randomBytes(700), secret = ink();
  await upload(a, gone); await upload(a, kept);
  await a.sync(id, [w.ink(p, [[secret, 1], [picture(gone), 2], [picture(kept), 3]])]);
  const pic = (await a.sync(id)).ops[0].added[1][0].id;
  clock += 2 * 864e5;
  const r = await a.sync(id, [w.ink(p, [], [secret.id, pic]), ...Array.from({ length: 501 }, (_, i) => w.title('t' + i))]);
  assert.equal(r.status, 200);
  for (let i = 0; i < 100 && (await a.call('POST', '/api/files', { sha: sha(gone), type: 'image/png', bytes: 700 })).have; i++) { clock += 2 * 864e5 / 100; await new Promise((ok) => setTimeout(ok, 30)); }
  const { rows } = await db.query('select body::text as b from ops where notebook = $1', [id]);
  assert.equal(rows.length, 3, 'one title, and two ink ops');
  assert.ok(!rows.some((x) => x.b.includes('"pts":[1,2')), 'the erased stroke is gone, not only marked');
  assert.equal((await a.call('GET', `/api/files/${sha(kept)}`)).status, 200);
  const all = await a.sync(id);
  assert.equal(contentsOf(all.ops.reduce(merge, newState()).pages.get(p)).objects.length, 1);
});

test('signing another device out, and deleting the account with everything in it', async () => {
  const a = await person(), email = mails.at(-1).to, b = await new Client().signIn(email, 'Lost iPad'), bytes = randomBytes(400), id = newId('n');
  await upload(a, bytes); await a.sync(id, [writer(id).title('T')]);
  const lost = (await a.call('GET', '/api/me')).devices.find((d) => d.name === 'Lost iPad');
  assert.equal(lost.here, false);
  await a.call('DELETE', `/api/devices/${lost.id}`);
  assert.equal((await b.call('GET', '/api/me')).status, 401);
  const old = a.cookie, { rows: [{ owner }] } = await db.query('select owner from files where sha = $1', [sha(bytes)]);
  assert.equal((await a.call('DELETE', '/api/me')).status, 200);
  a.cookie = old;
  assert.equal((await a.call('GET', '/api/me')).status, 401);
  assert.equal(await files.size(`${owner}/${sha(bytes)}`), null);
  for (const t of ['notebooks', 'ops', 'files', 'sessions']) assert.equal((await db.query(`select count(*)::int as n from ${t} where owner = $1`, [owner])).rows[0].n, 0, t);
});

test('a session ends after 90 days unused, and old rows are cleared', async () => {
  const a = await person();
  clock += 89 * 864e5; assert.equal((await a.call('GET', '/api/me')).status, 200);
  clock += 91 * 864e5; assert.equal((await a.call('GET', '/api/me')).status, 401);
  await expire(db, clock);
  assert.equal((await db.query('select count(*)::int as n from sessions')).rows[0].n, 0);
});

test('passkey questions are for one person and work once', async () => {
  const a = await person(), b = await person(), q = await a.call('POST', '/api/passkeys/options', {}), fake = { id: 'x', rawId: 'x', type: 'public-key', response: {} };
  assert.ok(q.options.challenge && q.options.authenticatorSelection.residentKey === 'required');
  assert.match((await b.call('POST', '/api/passkeys', { id: q.id, response: fake })).error, /too long/, "not with someone else's question");
  assert.match((await a.call('POST', '/api/passkeys', { id: q.id, response: fake })).error, /could not be added/);
  assert.match((await a.call('POST', '/api/passkeys', { id: q.id, response: fake })).error, /too long/, 'used up');
  const o = await new Client().call('POST', '/api/passkey/options', {});
  assert.equal((await new Client().call('POST', '/api/passkey', { id: o.id, response: fake })).status, 400);
});

test('the app is served beside it, and nothing above it', async () => {
  const r = await fetch(origin + '/');
  assert.ok((await r.text()).includes('Ink Twice') && r.headers.get('content-security-policy').includes("frame-ancestors 'none'"));
  for (const path of ['/..%2fserver%2fapp.js', '/%2e%2e/package.json', '/..%5cserver%5capp.js', '/js/../../server/app.js']) { const x = await fetch(origin + path); assert.ok([403, 404].includes(x.status), path); }
  assert.equal((await fetch(origin + '/api/nothing')).status, 404);
});

test('bucket addresses are signed as Amazon documents it', () => {
  const url = presign({ method: 'GET', url: 'https://examplebucket.s3.amazonaws.com/test.txt', region: 'us-east-1', accessKey: 'AKIAIOSFODNN7EXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', seconds: 86400, now: new Date('2013-05-24T00:00:00Z') });
  assert.match(url, /X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404$/);
});
