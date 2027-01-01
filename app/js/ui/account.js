// Signing in, the account page and share links. All of it stays hidden until a sync server answers.
import { api, onStatus, signOut, signedIn, status, sync } from '../data/sync.js';
import { allNotebooks } from '../data/store.js';
import { icon, label } from './icons.js';
import { $, ask, el, toast } from './kit.js';
import { copyText, deviceName, prefs } from './platform.js';

const day = (t) => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
const size = (n) => (n < 1e6 ? `${Math.ceil(n / 1e3)} KB` : n < 1e9 ? `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB` : `${(n / 1e9).toFixed(1)} GB`);
const button = (name, text, fn, cls = '') => { const b = el('button', cls); b.type = 'button'; b.innerHTML = label(name, text); b.onclick = () => busy(b, fn); return b; };
/** Runs fn once however often its button is tapped, and says what went wrong. */
async function busy(b, fn) {
  if (b.disabled) return;
  b.disabled = true;
  try { await fn(); } catch (e) { fail(e.status === 0 ? 'There is no connection. Connect to the internet and try again.' : e.status ? e.message : 'That did not work. Try again.'); if (!e.status && e.status !== 0) console.error(e); } finally { b.disabled = false; }
}
function fail(text) { const p = $('#cloud [role=alert]'); if ($('#cloud').open && p) p.textContent = text; else toast(text); }

/** Shows one dialog, or the next step in it. */
function show(title, ...body) {
  const d = $('#cloud'), form = el('form'), alert = el('p', 'alert'), close = el('div', 'go');
  alert.setAttribute('role', 'alert');
  form.onsubmit = (e) => { e.preventDefault(); form.querySelector('.main')?.click(); };
  close.append(button('close', 'Close', () => d.close()));
  const h = el('h2', '', title);
  h.id = 'cloudtitle';
  form.append(h, ...body, alert, close);
  d.replaceChildren(form);
  if (!d.open) d.showModal();
  form.querySelector('input')?.focus();
}
const field = (name, more) => { const l = el('label', '', name), i = el('input'); Object.assign(i, more); l.append(i); return [l, i]; };
const part = (title, ...rows) => { const s = el('section'); s.append(el('h3', '', title), ...rows); return s; };
const row = (name, text, note, action) => { const r = el('div', 'line'), w = el('div'); r.innerHTML = icon(name, 22); w.append(el('strong', '', text), el('small', '', note)); r.append(w); if (action) r.append(action); return r; };

// ---------- the button on the shelf

const SAYS = { off: ['cloud', 'Sign in to sync'], signin: ['alert', 'Sign in again'], busy: ['cloud', 'Syncing'], offline: ['cloudoff', 'Offline'], full: ['alert', 'Space is full'], error: ['alert', 'Not synced'], idle: ['cloudok', 'Synced'] };
const said = () => (status.account ? (status.state === 'idle' && status.waiting ? ['cloud', 'Changes to send'] : SAYS[status.state]) : SAYS.off);
function paint() {
  const b = $('#account');
  b.hidden = !status.server;
  b.innerHTML = label(...said());
  if (status.account) $('#note').textContent = 'Notebooks are kept on this device and in your account.'; else if (note) $('#note').textContent = note;
  const now = $('#syncsay');
  if (now) now.textContent = state();
}
const state = () => (status.say || (status.state === 'busy' ? 'Syncing now.' : status.waiting ? 'Some changes are still to be sent.' : status.at ? `Everything is synced. Last checked at ${new Date(status.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.` : 'Not synced yet.'));

/** onBackup saves everything to a file. onSynced runs after signing in or out. */
export function setUpAccount({ onBackup, onChange }) {
  hooks = { onBackup, onChange };
  note = $('#note').textContent;
  $('#account').onclick = () => (status.account && status.state !== 'signin' ? account() : signIn());
  onStatus(paint);
  paint();
}
let hooks = {}, note = '';

// ---------- signing in

const JOINS = 'Notebooks on this device will join the ones in your account. Nothing is replaced.';
async function enter(email) {
  prefs.set('ticket', null);
  $('#cloud').close();
  toast(`Signed in as ${email}.`);
  await signedIn(email);
  hooks.onChange();
}

function signIn() {
  const [where, email] = field('Email', { type: 'email', autocomplete: 'email', required: true, maxLength: 254, value: status.account?.email ?? '', placeholder: 'you@example.com' });
  const send = button('mail', 'Send me a code', async () => {
    if (!email.reportValidity()) return;
    const { ticket } = await api('POST', '/login', { email: email.value });
    prefs.set('ticket', ticket);
    code(email.value.trim(), ticket);
  }, 'main'), go = el('div', 'go');
  if (globalThis.PublicKeyCredential) go.append(button('key', 'Use a passkey', withPasskey));
  go.append(send);
  show('Sign in to sync', el('p', '', `Your notebooks will be the same on every device. ${JOINS}`), where, go);
}

function code(email, ticket) {
  const [where, digits] = field('Code', { inputMode: 'numeric', autocomplete: 'one-time-code', pattern: '[0-9]{6}', maxLength: 6, required: true }), go = el('div', 'go');
  go.append(button('back', 'Another email', signIn), button('check', 'Sign in', async () => {
    if (!digits.reportValidity()) return;
    const r = await api('POST', '/login/finish', { ticket, code: digits.value, device: deviceName() });
    await enter(r.email);
  }, 'main'));
  show('Check your email', el('p', '', `We sent a code of six digits to ${email}. It works for 15 minutes.`), where, go);
}

/** From the link in the email. If it was asked for somewhere else, the person sees whose account it is before anything is sent. */
export async function fromLink(hash) {
  const [ticket, digits] = hash.split('.'), ours = ticket === prefs.get('ticket', null);
  try {
    const { email } = await api('POST', '/login/finish', { ticket, code: digits, device: deviceName() });
    if (!ours && !await ask({ title: `Sign in as ${email}?`, note: `${JOINS} Carry on only if this is your own account.`, yes: ['check', 'Sign in'] })) return void await api('POST', '/signout', {});
    await enter(email);
  } catch (e) { toast(e.status ? e.message : 'There is no connection. Open the link again when there is.'); }
}

// ---------- passkeys. The browser wants bytes and the server sends base64url

const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const text = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const ids = (list = []) => list.map((c) => ({ ...c, id: bytes(c.id) }));
const plain = (c) => ({ id: c.id, rawId: text(c.rawId), type: c.type, clientExtensionResults: c.getClientExtensionResults(), response: Object.fromEntries(['clientDataJSON', 'attestationObject', 'authenticatorData', 'signature', 'userHandle'].filter((k) => c.response[k]).map((k) => [k, text(c.response[k])])) });
/** Resolves to null if the person closed the browser's own dialog. */
const choose = (work) => work.then(plain, (e) => { if (['NotAllowedError', 'AbortError'].includes(e.name)) return null; if (e.name === 'InvalidStateError') { fail('This device has a passkey for your account already.'); return null; } throw e; });

async function withPasskey() {
  const { id, options: o } = await api('POST', '/passkey/options', {});
  const response = await choose(navigator.credentials.get({ publicKey: { ...o, challenge: bytes(o.challenge), allowCredentials: ids(o.allowCredentials) } }));
  if (response) await enter((await api('POST', '/passkey', { id, response, device: deviceName() })).email);
}
async function addPasskey() {
  const { id, options: o } = await api('POST', '/passkeys/options', {});
  const response = await choose(navigator.credentials.create({ publicKey: { ...o, challenge: bytes(o.challenge), user: { ...o.user, id: bytes(o.user.id) }, excludeCredentials: ids(o.excludeCredentials) } }));
  if (!response) return;
  await api('POST', '/passkeys', { id, response, name: deviceName() });
  await account();
}

// ---------- the account page

async function account() {
  const me = await api('GET', '/me').catch((e) => e), now = el('p', '', state());
  now.id = 'syncsay';
  now.setAttribute('role', 'status');
  const top = part(status.account.email, now, button('again', 'Sync now', sync));
  const safe = el('div', 'stack');
  safe.append(button('backup', 'Export everything', () => { $('#cloud').close(); return hooks.onBackup(); }), button('out', 'Sign out', leave));
  if (me.status !== undefined) {
    if (me.status === 401) { await sync(); return signIn(); }
    return show('Your account', top, el('p', '', 'Connect to the internet to see your devices and share links.'), safe);
  }
  const books = new Map((await allNotebooks()).map((b) => [b.id, b.title])), meter = el('progress'), remove = (path, say) => async () => { await api('DELETE', path); toast(say); await account(); };
  Object.assign(meter, { max: me.space, value: me.used });
  meter.setAttribute('aria-label', 'Space used');
  safe.append(button('trash', 'Delete my account', wipe));
  show('Your account', top,
    part('Space', meter, el('p', '', `${size(me.used)} of ${size(me.space)} used.`)),
    part('Devices', ...me.devices.map((d) => row('tablet', d.name, d.here ? 'This device' : `Last used ${day(d.seen)}`, d.here ? null : button('out', 'Sign out', remove(`/devices/${d.id}`, `${d.name} is signed out. Notebooks saved on it stay there.`))))),
    part('Passkeys', ...(me.passkeys.length ? me.passkeys.map((k) => row('key', k.name, `Added ${day(k.created)}`, button('trash', 'Remove', remove(`/passkeys/${encodeURIComponent(k.id)}`, 'Passkey removed.')))) : [el('p', '', 'Sign in with your face, finger or passcode, without an email.')]), ...(globalThis.PublicKeyCredential ? [button('plus', 'Add a passkey', addPasskey)] : [])),
    part('Share links', ...(me.shares.length ? me.shares.map((s) => row('link', books.get(s.notebook) ?? 'A notebook', s.ends ? `Ends ${day(s.ends)}` : 'No end date', button('close', 'Turn off', remove(`/shares/${s.id}`, 'The link is off.')))) : [el('p', '', 'None. Share a notebook from its More menu.')])),
    part('This account', safe));
}


async function leave() {
  $('#cloud').close();
  await sync(); // one last try, so that the question below is about what really could not be sent
  const left = status.waiting, also = el('label', 'check'), tick = el('input');
  tick.type = 'checkbox';
  tick.disabled = left;
  also.append(tick, 'Remove the notebooks from this device too');
  const yes = await ask({ title: left ? 'Sign out before everything is sent?' : 'Sign out?', body: left ? [] : [also], yes: ['out', left ? 'Sign out anyway' : 'Sign out'], no: 'Stay signed in',
    note: left ? 'Some changes have not reached your other devices. They stay on this device only, until you sign in here again.' : 'Notebooks stay on this device and in your account. They stop updating each other.' });
  if (!yes) return;
  try { await signOut({ clear: tick.checked }); } catch { return toast('There is no connection. Connect to the internet to sign out.'); }
  toast('Signed out.');
  hooks.onChange();
}

async function wipe() {
  $('#cloud').close();
  const { email } = status.account, typed = await ask({ title: 'Delete your account?', note: `This deletes everything stored online for ${email}: notebooks, files and share links. Notebooks on this device stay here. It cannot be undone. Type your email to go on.`, name: 'Email', value: '', yes: ['trash', 'Delete my account'] });
  if (typed === null) return;
  if (typed.toLowerCase() !== email) return toast('That is not the email of this account. Nothing was deleted.');
  try { await api('DELETE', '/me'); await signOut({ server: false }); } catch { return toast('The account could not be deleted just now. Nothing changed. Try again in a minute.'); }
  toast('Your account is deleted. The notebooks on this device are still here.');
  hooks.onChange();
}

// ---------- sharing

/** True when a notebook can be shared from here. */
export const canShare = () => !!status.account && status.state !== 'signin';

export async function shareBook(book) {
  const [when, ends] = field('Stop the link after this day, if you like', { type: 'date', min: new Date(Date.now() + 864e5).toLocaleDateString('sv') }), go = el('div', 'go');
  go.append(button('link', 'Make a link', async () => {
    if (!ends.reportValidity()) return;
    await sync();
    const { url } = await api('POST', '/shares', { notebookId: book.id, ends: ends.value ? new Date(ends.value + 'T23:59:59').getTime() : null });
    const [line, out] = field('Link', { readOnly: true, value: url });
    out.onfocus = () => out.select();
    const copy = el('div', 'go');
    copy.append(button('copy', 'Copy link', async () => { await copyText(url); toast('Link copied.'); }, 'main'));
    show('The link is ready', el('p', '', 'Copy it now. It is not shown again. You can turn it off at any time under Your account.'), line, copy);
  }, 'main'));
  show(`Share ${book.title}`, el('p', '', 'Anyone with the link can look at this notebook as it is now and as it changes. They cannot write in it. Recordings, tags and what you wrote from memory are left out.'), when, go);
}
