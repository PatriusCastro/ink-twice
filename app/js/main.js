import { readTexts } from './data/files.js';
import { readInk } from './data/recognise.js';
import { recover } from './data/sound.js';
import { samples } from './data/seed.js';
import * as store from './data/store.js';
import { BIN_DAYS } from './core/model.js';
import { Editor } from './ui/editor.js';
import { label } from './ui/icons.js';
import { $, loading, menu, paintScreen, toast } from './ui/kit.js';
import { Library } from './ui/library.js';
import { Tabs } from './ui/tabs.js';
import { canSync, registerWorker, useUpdate } from './ui/platform.js';
import { fromLink, setUpAccount } from './ui/account.js';
import { start as startSync } from './data/sync.js';
import { view } from './ui/viewer.js';

paintScreen();
async function start() {
  for (const b of document.querySelectorAll('[data-icon]')) b.innerHTML = label(b.dataset.icon, b.textContent);
  for (const b of document.querySelectorAll('button[aria-label]')) b.title = b.ariaLabel; // icons explain themselves on hover
  const fonts = Promise.all([400, 700].map((w) => document.fonts.load(`${w} 16px "Ink Twice Hand"`))).catch(() => {}); // before any text is measured
  const [, what, secret] = /^#(shared|signin)=([\w.-]+)$/.exec(location.hash) ?? [];
  if (secret) history.replaceState(null, '', what === 'signin' ? './' : location.href); // a code must not stay in the address bar
  if (what === 'shared') { registerWorker(); $('#library').hidden = true; document.body.dataset.ready = ''; await fonts; return view(secret); }
  await store.init({ onBlocked: () => toast('Ink Twice was updated. Close its other tabs to carry on here.') });
  if (!(await store.getMeta('seeded'))) {
    const sets = samples();
    await store.save({ notebooks: sets.map((s) => s.book), pages: sets.flatMap((s) => s.pages), meta: [{ id: 'seeded', at: Date.now() }] });
  }
  await fonts;
  const open = async (book, at) => {
    const done = loading(`Opening ${book.title}`);
    try {
      $('#library').hidden = true;
      history.replaceState(null, '', '#' + book.id);
      await editor.open(book, at);
      await tabs.show();
    } finally { done(); }
  };
  // From one notebook to another. The browser keeps the old picture up until the new one is there, so nothing flashes.
  let going = false;
  const swap = async (book, at) => {
    if (going) return false;
    going = true;
    let done = false;
    const go = async () => { done = await editor.close(false); if (done) await open(book, at); };
    try {
      if (!document.startViewTransition) await go();
      else {
        const t = document.startViewTransition(go);
        for (const p of [t.ready, t.finished]) p.catch(() => {}); // a skipped transition still makes the change
        await t.updateCallbackDone;
      }
    } finally { going = false; }
    return done;
  };
  // Work for quiet moments. No engine reads handwriting yet, so readInk returns at once.
  const onImport = () => readTexts(() => editor.quiet).then(() => readInk(() => editor.quiet));
  const sweep = () => store.sweepFiles(new Set(editor.clip?.map((o) => o.fileId))); // a copied picture can still be pasted
  const library = new Library({ onOpen: open, onImport, onBinned: sweep });
  const editor = new Editor({ onImport, onClose: () => { history.replaceState(null, '', '#library'); return library.show(); }, onJump: swap });
  const tabs = new Tabs({ now: () => editor.book, pick: swap, leave: () => editor.close() });
  editor.onBackup = (book) => library.backup([book], book.title);
  await store.emptyBin(Date.now() - BIN_DAYS * 864e5);
  // A reload, or iPadOS dropping the app from memory, returns to the same notebook.
  const last = (await store.allNotebooks()).find((b) => '#' + b.id === location.hash && !b.deletedAt);
  if (last) await open(last); else await library.show();
  $('#loading').hidden = true;
  setTimeout(() => $('#loading').classList.remove('start'), 700); // once it has faded
  document.body.dataset.ready = '';
  // Saves, lets the new version take over, and reloads, which returns to the same page.
  const update = async () => {
    if (editor.sound.tape) return toast('Stop the recording first, then update.');
    const done = loading('Updating Ink Twice'); // it covers the page, so nothing can be written from here on
    if (editor.book && !await editor.saved()) { done(); return toast('Your last changes are not saved, so the update has to wait. Make some room on this device, then try again.'); }
    const how = await useUpdate();
    if (how === 'done') return location.reload();
    done();
    toast(how === 'others' ? 'Ink Twice is open in another tab or window. Close it there, then update.' : 'The update did not start. Close Ink Twice and open it again.');
  };
  $('#update').onclick = update;
  registerWorker(async () => {
    $('#fresh').hidden = false;
    if (editor.onUpdate) return; // said once is enough
    editor.onUpdate = update;
    while (!editor.quiet) await new Promise((ok) => setTimeout(ok, 400));
    if (editor.book) toast('A new version of Ink Twice is ready.', 'Update', update);
  });
  await sweep();
  if (await recover()) { await editor.sound.reload(); toast('A recording was cut short last time. What was recorded is saved in its notebook.'); }
  if (canSync && store.status.durable) {
    setUpAccount({ onBackup: () => $('#backupall').click(), onChange: () => library.show() });
    let stale = false;
    const calm = () => !menu.at && !document.querySelector('dialog[open]') && !library.dragged;
    const refresh = async () => { if (stale) return; stale = true; while (!calm()) await new Promise((ok) => setTimeout(ok, 400)); stale = false; if (!library.root.hidden) await library.show(); };
    await startSync({
      quiet: () => editor.quiet, inUse: (id) => editor.book?.id === id, keep: (book) => library.copy(book, `${book.title}, kept from this device`),
      tell: async ({ book, pages, file }) => {
        if (file) { editor.backdrop.arrived(file); editor.pics.broken.delete(file); if (editor.book) editor.redraw(); onImport(); } else if (editor.book?.id === book) await editor.takeIn(pages);
        if (book) tabs.show(); // a name may have changed
        refresh();
      },
    });
    if (what === 'signin') await fromLink(secret);
  }
  onImport().then(() => editor.quiet && library.find.warm()); // finishes any reading the last visit left undone, then gets search ready
}

start().catch((e) => {
  console.error(e);
  toast('Ink Twice could not start: ' + e.message);
  if (!$('#loading').hidden) { loading('Ink Twice could not start. Close it and open it again.'); $('#loading').classList.add('stuck'); }
});
