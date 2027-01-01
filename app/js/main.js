import { samples } from './data/seed.js';
import * as store from './data/store.js';
import { Editor } from './ui/editor.js';
import { $, toast } from './ui/kit.js';
import { Library } from './ui/library.js';
import { registerWorker } from './ui/platform.js';

async function start() {
  await store.init();
  if (!(await store.getMeta('seeded'))) {
    const sets = samples();
    await store.save({ notebooks: sets.map((s) => s.book), pages: sets.flatMap((s) => s.pages), meta: [{ id: 'seeded', at: Date.now() }] });
  }
  const open = async (book) => {
    $('#library').hidden = true;
    history.replaceState(null, '', '#' + book.id);
    await editor.open(book);
  };
  const library = new Library({ onOpen: open });
  const editor = new Editor({ onClose: () => { history.replaceState(null, '', '#library'); library.show(); } });
  editor.onBackup = (book) => library.backup([book], book.title);
  // A reload, or iPadOS dropping the app from memory, returns to the same notebook.
  const last = (await store.allNotebooks()).find((b) => '#' + b.id === location.hash);
  if (last) await open(last); else await library.show();
  document.body.dataset.ready = '';
  registerWorker();
}

start().catch((e) => { console.error(e); toast('Ink Twice could not start: ' + e.message); });
