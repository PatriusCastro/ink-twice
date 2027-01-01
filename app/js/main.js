import { readTexts } from './data/files.js';
import { readInk } from './data/recognise.js';
import { recover } from './data/sound.js';
import { samples } from './data/seed.js';
import * as store from './data/store.js';
import { BIN_DAYS } from './core/model.js';
import { Editor } from './ui/editor.js';
import { label } from './ui/icons.js';
import { $, toast } from './ui/kit.js';
import { Library } from './ui/library.js';
import { registerWorker } from './ui/platform.js';

async function start() {
  for (const b of document.querySelectorAll('[data-icon]')) b.innerHTML = label(b.dataset.icon, b.textContent);
  for (const b of document.querySelectorAll('button[aria-label]')) b.title = b.ariaLabel; // icons explain themselves on hover
  await store.init({ onBlocked: () => toast('Ink Twice was updated. Close its other tabs to carry on here.') });
  if (!(await store.getMeta('seeded'))) {
    const sets = samples();
    await store.save({ notebooks: sets.map((s) => s.book), pages: sets.flatMap((s) => s.pages), meta: [{ id: 'seeded', at: Date.now() }] });
  }
  const open = async (book, at) => {
    $('#library').hidden = true;
    history.replaceState(null, '', '#' + book.id);
    await editor.open(book, at);
  };
  // Work for quiet moments. No engine reads handwriting yet, so readInk returns at once.
  const onImport = () => readTexts(() => editor.quiet).then(() => readInk(() => editor.quiet));
  const sweep = () => store.sweepFiles(new Set(editor.clip?.map((o) => o.fileId))); // a copied picture can still be pasted
  const library = new Library({ onOpen: open, onImport, onBinned: sweep });
  const editor = new Editor({ onImport, onClose: () => { history.replaceState(null, '', '#library'); return library.show(); }, onJump: async (book, at) => { await editor.close(); await open(book, at); } });
  editor.onBackup = (book) => library.backup([book], book.title);
  await store.emptyBin(Date.now() - BIN_DAYS * 864e5);
  // A reload, or iPadOS dropping the app from memory, returns to the same notebook.
  const last = (await store.allNotebooks()).find((b) => '#' + b.id === location.hash && !b.deletedAt);
  if (last) await open(last); else await library.show();
  document.body.dataset.ready = '';
  registerWorker();
  await sweep();
  if (await recover()) { await editor.sound.reload(); toast('A recording was cut short last time. What was recorded is saved in its notebook.'); }
  onImport().then(() => editor.quiet && library.find.warm()); // finishes any reading the last visit left undone, then gets search ready
}

start().catch((e) => { console.error(e); toast('Ink Twice could not start: ' + e.message); });
