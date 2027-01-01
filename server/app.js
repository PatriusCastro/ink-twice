// The sync server: accounts, ops, files and share links. It also serves the app, so that the
// two share one address and the session can be a cookie that no script can read.
// Every route that touches someone's data takes the owner from the session, never from the request.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import { cleanOp, filesOf } from '../app/js/core/check.js';
import { compact, merge, newState, valueOf } from '../app/js/core/sync.js';

const hash = (s) => createHash('sha256').update(String(s)).digest('hex'), token = () => randomBytes(32).toString('base64url');
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const words = (v, most, d = '') => (typeof v === 'string' ? v.trim().slice(0, most) : '') || d;
const TYPES = { pdf: 'application/pdf', jpeg: 'image/jpeg', png: 'image/png', mp4: 'audio/mp4', webm: 'audio/webm' };
const STATIC = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const SHA = /^[0-9a-f]{64}$/, NOTEBOOK = /^n[a-z0-9-]{1,60}$/i, UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, EMAIL = /^[^\s@<>"',;:\\]+@[^\s@<>"',;:\\]+\.[^\s@<>"',;:\\]+$/;
const DAYS = 90; // a device unused for this long has to sign in again

/** An answer that is not a success. say is shown to the person, so it tells them what to do. */
class Refusal extends Error { constructor(status, say, more = {}) { super(say); Object.assign(this, { status, more }); } }
const need = (ok, status, say) => { if (!ok) throw new Refusal(status, say); };
const LOST = 'That is not here. It may have been deleted.'; // the same words for "not yours" and "does not exist", so that ids cannot be tried out

/** What someone with a share link may see: the pages as they are now. No erased ink, no deleted pages, nothing written from memory, no recordings, and nothing about how the owner files things. */
export function visible(ops) {
  const state = ops.reduce(merge, newState()), here = (id) => typeof valueOf(state, id, 'rank') === 'number';
  const book = ['title', 'binding', 'picture', 'size', 'paper', 'tone', 'created', 'updated'];
  return compact(ops).flatMap((op) => {
    if (op.kind === 'ink') { const added = here(op.pageId) ? op.added.filter(([thing]) => !thing.layer) : []; return added.length ? [{ ...op, added, removed: [] }] : []; }
    return (op.target[0] === 'n' ? book.includes(op.field) : op.target[0] === 'p' && here(op.target)) ? [op] : [];
  });
}

/**
 * db is a pg Pool, files a Bucket or Folder, mail(to, subject, text) sends. origin is the address people open.
 * space is how many bytes one person may keep. proxy is true only behind one that adds x-forwarded-for; otherwise anyone could write their own.
 */
export function createApp({ db, files, mail, origin, appDir, space = 2e9, proxy = false, now = Date.now, log = console.error }) {
  const site = new URL(origin), secure = site.protocol === 'https:', COOKIE = secure ? '__Host-ink' : 'ink';
  const one = async (sql, args, on = db) => (await on.query(sql, args)).rows[0], many = async (sql, args, on = db) => (await on.query(sql, args)).rows;
  async function tx(fn) {
    const c = await db.connect();
    try { await c.query('begin'); const out = await fn(c); await c.query('commit'); return out; } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); }
  }
  const time = (ms) => new Date(ms);

  // ---------- who is asking

  async function session(req) {
    const t = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]{43})(?:;|$)`).exec(req.headers.cookie ?? '')?.[1];
    return t && one('update sessions set seen = $2 where token = $1 and seen > $3 returning id, owner, token', [hash(t), time(now()), time(now() - DAYS * 864e5)]);
  }
  const cookie = (value, age) => `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`;
  async function signIn(owner, name, res) {
    const t = token();
    await db.query('insert into sessions (token, owner, name, created, seen) values ($1, $2, $3, $4, $4)', [hash(t), owner, words(name, 60, 'A device'), time(now())]);
    res.setHeader('set-cookie', cookie(t, DAYS * 86400));
  }
  /** A one-time question for a passkey. Answering uses it up. */
  async function challenge(text, owner = null) { const id = token(); await db.query('insert into challenges (id, challenge, owner, made) values ($1, $2, $3, $4)', [hash(id), text, owner, time(now())]); return id; }
  async function answer(id, owner = null) {
    const c = await one('delete from challenges where id = $1 and made > $2 and owner is not distinct from $3 returning challenge', [hash(id), time(now() - 3e5), owner]);
    need(c, 400, 'That took too long. Try again.');
    return c.challenge;
  }

  // ---------- shared work

  const bodies = async (owner, id, on) => many('select seq, device, clock, body, files from ops where owner = $1 and notebook = $2 order by seq', [owner, id], on);
  /** Drops what later ops replaced, erased ink among it. */
  const tidy = (owner, id) => tx(async (c) => {
    const book = await one('select head, tidied from notebooks where owner = $1 and id = $2 and gone is null for update', [owner, id], c);
    if (!book || book.head === book.tidied) return;
    const rows = await bodies(owner, id, c), kept = new Map(compact(rows.map((r) => r.body)).map((op) => [op.device + ' ' + op.clock, op]));
    await c.query('delete from ops where owner = $1 and notebook = $2 and seq = any($3::bigint[])', [owner, id, rows.filter((r) => !kept.has(r.device + ' ' + r.clock)).map((r) => r.seq)]);
    for (const r of rows) {
      const op = kept.get(r.device + ' ' + r.clock), text = op && JSON.stringify(op);
      if (op && text !== JSON.stringify(r.body)) await c.query('update ops set body = $4, files = $5, bytes = $6 where owner = $1 and notebook = $2 and seq = $3', [owner, id, r.seq, text, filesOf(op), Buffer.byteLength(text)]);
    }
    await c.query('update notebooks set tidied = head, bytes = (select coalesce(sum(bytes), 0) from ops where owner = $1 and notebook = $2) where owner = $1 and id = $2', [owner, id]);
  });
  /** Deletes files that no op names any more and nobody asked about for a day. */
  async function sweep(owner) {
    const old = await many('delete from files f where owner = $1 and wanted < $2 and not exists (select 1 from ops o where o.owner = f.owner and o.files @> array[f.sha]) returning sha', [owner, time(now() - 864e5)]);
    for (const { sha } of old) await files.remove(`${owner}/${sha}`);
  }
  const used = async (owner, on) => Number((await one('select (select coalesce(sum(bytes), 0) from files where owner = $1) + (select coalesce(sum(bytes), 0) from notebooks where owner = $1) as n', [owner], on)).n);

  async function share(t) {
    const s = await one('select owner, notebook from shares where token = $1 and (ends is null or ends > $2)', [hash(t), time(now())]);
    need(s, 404, 'This link does not work any more. Ask for a new one.');
    const ops = visibleNow((await bodies(s.owner, s.notebook)).map((r) => r.body));
    need(ops, 404, 'This link does not work any more. Ask for a new one.');
    return { ...s, ops };
  }
  /** Null for a notebook in the bin. */
  const visibleNow = (all) => { const id = all.find((op) => op.kind === 'set' && op.target[0] === 'n')?.target; return id && valueOf(all.reduce(merge, newState()), id, 'deletedAt') ? null : visible(all); };

  // ---------- routes. 'open' ones need no account.

  const open = {
    'POST /api/login': async ({ body, req }) => {
      const email = words(body.email, 254).toLowerCase(), ip = (proxy && req.headers['x-forwarded-for']?.split(',').at(-1).trim()) || req.socket.remoteAddress || '';
      need(EMAIL.test(email), 400, 'That does not look like an email address. Check it and try again.');
      const n = await one('select count(*) filter (where email = $1 and made > $3)::int as mine, count(*) filter (where email = $1)::int as today, count(*) filter (where ip = $2 and made > $4)::int as here from logins where made > $5', [email, ip, time(now() - 9e5), time(now() - 36e5), time(now() - 864e5)]);
      need(n.mine < 5 && n.here < 30, 429, 'Too many codes were asked for. Wait 15 minutes, then try again.');
      need(n.today < 20, 429, 'Too many codes were asked for today. Try again tomorrow, or use a passkey.'); // five tries each, so a day of guessing is 100 in a million
      const ticket = token(), code = String(randomInt(1e6)).padStart(6, '0');
      await db.query('insert into logins (ticket, code, email, ip, made) values ($1, $2, $3, $4, $5)', [hash(ticket), hash(ticket + code), email, ip, time(now())]);
      await mail(email, `${code} is your Ink Twice code`, `Type this code in Ink Twice: ${code}\n\nOr open this link in the browser you want to sign in:\n${site.origin}/#signin=${ticket}.${code}\n\nBoth work once, for 15 minutes. If you did not ask for this, ignore it. Nobody can sign in without it.`);
      return { ticket };
    },
    'POST /api/login/finish': async ({ body, res }) => {
      // Counts the try before looking at the code, so that guessing in parallel gains nothing.
      const l = await one('update logins set tries = tries + 1 where ticket = $1 and not used and tries < 5 and made > $2 returning code, email', [hash(body.ticket), time(now() - 9e5)]);
      need(l, 400, 'This code is used up or too old. Ask for a new one.');
      need(same(l.code, hash(String(body.ticket) + words(body.code, 10))), 400, 'That is not the code. Check the email and try again.');
      need((await db.query('update logins set used = true where ticket = $1 and not used', [hash(body.ticket)])).rowCount, 400, 'This code is used up or too old. Ask for a new one.');
      const user = await one('insert into users (email) values ($1) on conflict (email) do update set email = excluded.email returning id', [l.email]);
      await signIn(user.id, body.device, res);
      return { email: l.email };
    },
    'POST /api/passkey/options': async () => { const o = await generateAuthenticationOptions({ rpID: site.hostname, userVerification: 'required' }); return { id: await challenge(o.challenge), options: o }; },
    'POST /api/passkey': async ({ body, res }) => {
      const expectedChallenge = await answer(body.id), k = await one('select p.*, u.email from passkeys p join users u on u.id = p.owner where p.id = $1', [words(body.response?.id, 1000)]);
      need(k, 400, 'That passkey is not known here. Sign in by email, then add it again.');
      const v = await verifyAuthenticationResponse({ response: body.response, expectedChallenge, expectedOrigin: site.origin, expectedRPID: site.hostname, credential: { id: k.id, publicKey: new Uint8Array(k.key), counter: Number(k.counter) } }).catch(() => null);
      need(v?.verified, 400, 'That passkey did not work. Try again, or sign in by email.');
      await db.query('update passkeys set counter = $2 where id = $1', [k.id, v.authenticationInfo.newCounter]);
      await signIn(k.owner, body.device, res);
      return { email: k.email };
    },
    'GET /api/shared/:token': async ({ args: [t] }) => { const { notebook, ops } = await share(t); return { notebook, ops }; },
    'GET /api/shared/:token/files/:sha': async ({ args: [t, sha] }) => {
      const s = await share(t), f = s.ops.some((op) => filesOf(op).includes(sha)) && await one('select type from files where owner = $1 and sha = $2 and ready', [s.owner, sha]);
      need(f, 404, LOST);
      return { url: files.get(`${s.owner}/${sha}`, f.type) };
    },
  };

  const mine = {
    'GET /api/me': async ({ me }) => {
      const [user, devices, keys, links, n] = await Promise.all([one('select email from users where id = $1', [me.owner]), many('select id, name, created, seen, id = $2 as here from sessions where owner = $1 order by seen desc', [me.owner, me.id]),
        many('select id, name, created from passkeys where owner = $1 order by created', [me.owner]), many('select id, notebook, made, ends from shares where owner = $1 order by made', [me.owner]), used(me.owner)]);
      return { email: user.email, devices, passkeys: keys, shares: links, used: n, space };
    },
    'POST /api/signout': async ({ me, res }) => { await db.query('delete from sessions where token = $1', [me.token]); res.setHeader('set-cookie', cookie('', 0)); return {}; },
    'DELETE /api/devices/:id': async ({ me, args: [id] }) => { need(UUID.test(id) && (await db.query('delete from sessions where owner = $1 and id = $2', [me.owner, id])).rowCount, 404, LOST); return {}; },
    'DELETE /api/me': async ({ me, res }) => {
      const all = await many('select sha from files where owner = $1', [me.owner]);
      for (const { sha } of all) await files.remove(`${me.owner}/${sha}`); // first, so that a failure leaves an account to try again with
      await db.query('delete from users where id = $1', [me.owner]);
      res.setHeader('set-cookie', cookie('', 0));
      return {};
    },
    'POST /api/passkeys/options': async ({ me }) => {
      const [u, had] = [await one('select email from users where id = $1', [me.owner]), await many('select id from passkeys where owner = $1', [me.owner])];
      const o = await generateRegistrationOptions({ rpName: 'Ink Twice', rpID: site.hostname, userName: u.email, userID: new TextEncoder().encode(me.owner), excludeCredentials: had.map(({ id }) => ({ id })), authenticatorSelection: { residentKey: 'required', userVerification: 'required' } });
      return { id: await challenge(o.challenge, me.owner), options: o };
    },
    'POST /api/passkeys': async ({ me, body }) => {
      const expectedChallenge = await answer(body.id, me.owner), v = await verifyRegistrationResponse({ response: body.response, expectedChallenge, expectedOrigin: site.origin, expectedRPID: site.hostname }).catch(() => null);
      need(v?.verified, 400, 'That passkey could not be added. Try again.');
      const { id, publicKey, counter } = v.registrationInfo.credential;
      need((await db.query('insert into passkeys (id, owner, key, counter, name) values ($1, $2, $3, $4, $5) on conflict do nothing', [id, me.owner, Buffer.from(publicKey), counter, words(body.name, 60, 'Passkey')])).rowCount, 400, 'That passkey is here already.');
      return {};
    },
    'DELETE /api/passkeys/:id': async ({ me, args: [id] }) => { need((await db.query('delete from passkeys where owner = $1 and id = $2', [me.owner, id])).rowCount, 404, LOST); return {}; },

    'GET /api/notebooks': async ({ me }) => ({ notebooks: (await many('select id, head, gone is not null as gone from notebooks where owner = $1', [me.owner])).map((b) => ({ id: b.id, head: Number(b.head), gone: b.gone })) }),
    'POST /api/sync': async ({ me, body }) => {
      const { notebookId: id } = body, since = Number.isSafeInteger(body.since) && body.since >= 0 ? body.since : 0;
      need(typeof id === 'string' && NOTEBOOK.test(id) && Array.isArray(body.ops) && body.ops.length <= 1000, 400, 'This device sent something that could not be read. Update Ink Twice and try again.');
      const ops = body.ops.map((op) => cleanOp(op, id));
      need(ops.every(Boolean), 400, 'This device sent something that could not be read. Update Ink Twice and try again.');
      const texts = ops.map((op) => JSON.stringify(op)), bytes = texts.map((t) => Buffer.byteLength(t)), wants = [...new Set(ops.flatMap(filesOf))];
      const out = await tx(async (c) => {
        if (ops.length) await c.query('insert into notebooks (owner, id) values ($1, $2) on conflict do nothing', [me.owner, id]);
        const book = await one('select head, tidied, gone from notebooks where owner = $1 and id = $2 for update', [me.owner, id], c);
        need(book, 404, LOST);
        need(!book.gone, 410, 'This notebook was deleted for good on another device.');
        if (ops.length) {
          need(await used(me.owner, c) + bytes.reduce((a, b) => a + b, 0) <= space, 413, 'Your space is full. Delete something, or keep this on your device only.');
          if (wants.length) { // also marks them as wanted, so that sweep() leaves them alone
            const here = (await many('update files set wanted = $3 where owner = $1 and sha = any($2) and ready returning sha', [me.owner, wants, time(now())], c)).map((f) => f.sha);
            if (here.length < wants.length) throw new Refusal(409, 'A file has to be sent first.', { files: wants.filter((s) => !here.includes(s)) });
          }
          const head = Number(book.head), put = await c.query(`insert into ops (owner, notebook, seq, device, clock, body, files, bytes)
            select $1, $2, $3::bigint + n, device, clock, body::json, array(select json_array_elements_text(files::json)), bytes from unnest($4::text[], $5::bigint[], $6::text[], $7::text[], $8::int[]) with ordinality as t (device, clock, body, files, bytes, n)
            on conflict (owner, notebook, device, clock) do nothing returning bytes`, [me.owner, id, head, ops.map((o) => o.device), ops.map((o) => o.clock), texts, ops.map((o) => JSON.stringify(filesOf(o))), bytes]);
          if (put.rowCount) await c.query('update notebooks set head = head + $3, bytes = bytes + $4 where owner = $1 and id = $2', [me.owner, id, ops.length, put.rows.reduce((n, r) => n + r.bytes, 0)]);
        }
        const rows = await many('select seq, body from (select seq, body, sum(bytes) over (order by seq) - bytes as before from (select seq, body, bytes from ops where owner = $1 and notebook = $2 and seq > $3 order by seq limit 2000) a) b where before < 4000000 order by seq', [me.owner, id, since], c);
        const head = Number((await one('select head from notebooks where owner = $1 and id = $2', [me.owner, id], c)).head), last = rows.length ? Number(rows.at(-1).seq) : head;
        const more = rows.length > 0 && !!(await one('select 1 as yes from ops where owner = $1 and notebook = $2 and seq > $3 limit 1', [me.owner, id, last], c));
        return { cursor: more ? last : head, more, ops: rows.map((r) => r.body), due: head - Number(book.tidied) > 500 };
      });
      if (out.due) tidy(me.owner, id).then(() => sweep(me.owner)).catch(log);
      return { cursor: out.cursor, more: out.more, ops: out.ops };
    },
    'DELETE /api/notebooks/:id': async ({ me, args: [id] }) => {
      await tx(async (c) => {
        need(await one('select 1 as yes from notebooks where owner = $1 and id = $2 and gone is null for update', [me.owner, id], c), 404, LOST);
        const state = (await bodies(me.owner, id, c)).map((r) => r.body).reduce(merge, newState());
        need(valueOf(state, id, 'deletedAt'), 409, 'This notebook was put back on another device, so it was not deleted.'); // a device that was away may still think it is in the bin
        await c.query('delete from ops where owner = $1 and notebook = $2', [me.owner, id]);
        await c.query('delete from shares where owner = $1 and notebook = $2', [me.owner, id]);
        await c.query('update notebooks set gone = $3, bytes = 0 where owner = $1 and id = $2', [me.owner, id, time(now())]);
      });
      sweep(me.owner).catch(log);
      return {};
    },

    'POST /api/files': async ({ me, body }) => {
      const { sha, type, bytes } = body;
      need(typeof sha === 'string' && SHA.test(sha) && Object.values(TYPES).includes(type) && Number.isSafeInteger(bytes) && bytes > 0 && bytes <= 5e8, 400, 'This file cannot be synced. It may be too large: the limit is 500 MB.');
      const had = await one('update files set wanted = $3 where owner = $1 and sha = $2 and ready returning sha', [me.owner, sha, time(now())]);
      if (had) return { have: true };
      const other = await one('select coalesce(sum(bytes), 0) as n from files where owner = $1 and sha = $2', [me.owner, sha]);
      need(await used(me.owner) - Number(other.n) + bytes <= space, 413, 'Your space is full. Delete something, or keep this on your device only.');
      await db.query('insert into files (owner, sha, type, bytes, wanted) values ($1, $2, $3, $4, $5) on conflict (owner, sha) do update set type = excluded.type, bytes = excluded.bytes, wanted = excluded.wanted where not files.ready', [me.owner, sha, type, bytes, time(now())]);
      return files.put(`${me.owner}/${sha}`, { bytes, type });
    },
    'POST /api/files/:sha/done': async ({ me, args: [sha] }) => {
      const f = await one('select bytes from files where owner = $1 and sha = $2', [me.owner, sha]);
      need(f && await files.size(`${me.owner}/${sha}`) === Number(f.bytes), 409, 'The file did not arrive whole. It will be sent again.');
      await db.query('update files set ready = true where owner = $1 and sha = $2', [me.owner, sha]);
      return {};
    },
    'GET /api/files/:sha': async ({ me, args: [sha] }) => {
      const f = await one('select type from files where owner = $1 and sha = $2 and ready', [me.owner, sha]);
      need(f, 404, LOST);
      return { url: files.get(`${me.owner}/${sha}`, f.type) };
    },

    'POST /api/shares': async ({ me, body }) => {
      const ends = body.ends === undefined || body.ends === null ? null : time(body.ends);
      need(!ends || (Number.isFinite(+ends) && +ends > now()), 400, 'Pick an end date that is still to come.');
      need(typeof body.notebookId === 'string' && await one('select 1 as yes from notebooks where owner = $1 and id = $2 and gone is null', [me.owner, body.notebookId]), 404, LOST);
      const t = token(), { id } = await one('insert into shares (token, owner, notebook, ends) values ($1, $2, $3, $4) returning id', [hash(t), me.owner, body.notebookId, ends]);
      return { id, url: `${site.origin}/#shared=${t}` }; // after the #, so that it never reaches a log
    },
    'DELETE /api/shares/:id': async ({ me, args: [id] }) => { need(UUID.test(id) && (await db.query('delete from shares where owner = $1 and id = $2', [me.owner, id])).rowCount, 404, LOST); return {}; },
  };

  const table = [[open, false], [mine, true]].flatMap(([routes, known]) => Object.entries(routes).map(([name, run]) => { const [method, path] = name.split(' '); return { method, known, run, at: new RegExp('^' + path.replace(/:\w+/g, '([\\w.~-]+)') + '$') }; }));

  // ---------- http

  async function bodyOf(req) {
    need(/^application\/json\b/.test(req.headers['content-type'] ?? ''), 415, 'This request could not be read.');
    const parts = [];
    let n = 0;
    for await (const part of req) { n += part.length; need(n <= 8e6, 413, 'That is too much at once.'); parts.push(part); }
    try { const v = JSON.parse(Buffer.concat(parts)); need(v && typeof v === 'object' && !Array.isArray(v), 400, 'This request could not be read.'); return v; } catch { throw new Refusal(400, 'This request could not be read.'); }
  }

  async function api(req, res, url) {
    const found = table.filter((r) => r.at.test(url.pathname)), r = found.find((x) => x.method === req.method);
    need(found.length, 404, LOST);
    need(r, 405, 'This request could not be read.');
    if (req.method !== 'GET') need(req.headers.origin === site.origin, 403, 'This request came from another site.'); // with SameSite, keeps other sites from acting for someone
    const me = r.known ? await session(req) : null;
    need(!r.known || me, 401, 'Sign in to sync.');
    return r.run({ req, res, me, args: r.at.exec(url.pathname).slice(1), body: req.method === 'POST' ? await bodyOf(req) : null });
  }

  const csp = `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' blob: data:; media-src blob:; connect-src 'self' blob: https://fonts.googleapis.com https://fonts.gstatic.com ${files.origin ?? ''}; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;
  async function page(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
    let path;
    try { path = normalize(join(appDir, decodeURIComponent(url.pathname))); } catch { return res.writeHead(400).end(); }
    if (path !== normalize(appDir) && !path.startsWith(normalize(appDir).replace(/[\\/]$/, '') + sep)) return res.writeHead(403).end();
    if (path.endsWith(sep) || path === normalize(appDir)) path = join(path, 'index.html');
    const bytes = await readFile(path).catch(() => null);
    if (!bytes) return res.writeHead(404).end('Not found');
    res.writeHead(200, { 'content-type': STATIC[extname(path)] ?? 'application/octet-stream', 'cache-control': 'no-cache', 'content-security-policy': csp }).end(req.method === 'HEAD' ? undefined : bytes);
  }

  return async (req, res) => {
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    if (secure) res.setHeader('strict-transport-security', 'max-age=31536000');
    try {
      const url = new URL(req.url, 'http://x');
      if (files.serve && url.pathname.startsWith('/files/')) return await files.serve(req, res, url);
      if (!url.pathname.startsWith('/api/')) return await page(req, res, url);
      const out = await api(req, res, url);
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(out));
    } catch (e) {
      if (!(e instanceof Refusal)) log(e);
      if (res.headersSent) return res.destroy();
      res.writeHead(e.status ?? 500, { 'content-type': 'application/json', 'cache-control': 'no-store', connection: 'close' }).end(JSON.stringify({ error: e instanceof Refusal ? e.message : 'Something went wrong on our side. Your notes are safe on this device. Try again in a minute.', ...e.more }));
    }
  };
}

/** Clears what has run out. Run it once an hour. */
export const expire = async (db, now = Date.now()) => {
  await db.query('delete from logins where made < $1', [new Date(now - 864e5)]);
  await db.query('delete from challenges where made < $1', [new Date(now - 36e5)]);
  await db.query('delete from sessions where seen < $1', [new Date(now - DAYS * 864e5)]);
  await db.query('delete from shares where ends < $1', [new Date(now)]);
};
