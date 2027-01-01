// The shelf: every notebook, shown by its own first page.
import { BINDINGS, PAPERS, TONES, newNotebook } from '../core/model.js';
import { pageToCanvas } from '../core/render.js';
import { fromBackup, toBackup } from '../data/backup.js';
import * as store from '../data/store.js';
import { icon } from './icons.js';
import { $, el, menu, paperPicker, toast } from './kit.js';
import { framed, prefs, saveFile } from './platform.js';

const day = (t) => {
  const d = new Date(t), now = new Date(), days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
};

export class Library {
  constructor({ onOpen }) {
    this.onOpen = onOpen;
    this.root = $('#library');
    $('#new').onclick = () => this.create();
    $('#quick').onclick = async () => {
      const title = 'Quick note, ' + new Date().toLocaleDateString([], { day: 'numeric', month: 'short' });
      const made = newNotebook({ title, paper: 'dots', binding: 'mint' });
      await store.save({ notebooks: [made.book], pages: made.pages });
      onOpen(made.book);
    };
    $('#restore').onclick = () => $('#file').click();
    $('#file').onchange = (e) => this.restore(e.target);
    $('#backupall').onclick = async () => this.backup(await store.allNotebooks(), 'Ink Twice, everything');
    const note = $('#note');
    const ipad = /iPad|iPhone|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
    const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    if (!store.status.durable) note.textContent = 'This browser is blocking storage, so notebooks will be gone when you leave. Back up before you go.';
    else if (framed) note.textContent = 'Preview: notebooks stay in this browser only, and it may clear them. Back up anything you want to keep.';
    else if (ipad && !standalone) note.textContent = 'To keep notebooks safe and write offline, tap Share, then Add to Home Screen.';
    else note.textContent = 'Notebooks live on this device. Back up now and then.';
  }

  async show() {
    this.root.hidden = false;
    const books = (await store.allNotebooks()).sort((a, b) => b.updated - a.updated);
    const cards = await Promise.all(books.map(async (book) => {
      const page = (await store.pagesOf(book))[0];
      const card = el('article', 'pad'), open = el('button', 'cover'), line = el('div', 'label'), words = el('div'), more = el('button', 'dots');
      open.dataset.binding = book.binding;
      open.ariaLabel = `Open ${book.title}`;
      if (page) open.append(pageToCanvas(page, 480));
      open.onclick = () => this.onOpen(book);
      const n = book.pageIds.length;
      words.append(el('h2', '', book.title), el('p', '', `${n} ${n === 1 ? 'page' : 'pages'}, ${day(book.updated)}`));
      more.innerHTML = icon('more');
      more.ariaLabel = `More for ${book.title}`;
      more.onclick = () => this.cardMenu(more, book);
      line.append(words, more);
      card.append(open, line);
      return card;
    }));
    $('#shelf').replaceChildren(...cards);
    $('#empty').hidden = cards.length > 0;
  }

  cardMenu(at, book) {
    const box = el('div', 'more');
    const item = (t, fn) => { const b = el('button', 'item', t); b.onclick = () => { menu.close(); fn(); }; box.append(b); };
    item('Edit cover and name', () => this.create(book));
    item('Duplicate', async () => {
      const [copy] = fromBackup(toBackup([{ book, pages: await store.pagesOf(book) }]));
      copy.book.title = book.title + ' copy';
      await store.save({ notebooks: [copy.book], pages: copy.pages });
      this.show();
    });
    item('Back up', () => this.backup([book], book.title));
    item('Delete', async () => {
      const pages = await store.pagesOf(book);
      await store.removeNotebook(book, book.pageIds);
      this.show();
      toast(`${book.title} deleted.`, 'Undo', async () => { await store.save({ notebooks: [book], pages }); this.show(); });
    });
    menu.open(at, box);
  }

  async backup(books, name) {
    const sets = await Promise.all(books.map(async (book) => ({ book, pages: await store.pagesOf(book) })));
    try {
      await saveFile(`${name.replace(/[\\/:*?"<>|]/g, ' ')}.inktwice.json`, toBackup(sets), 'application/json');
      toast('Backup made.');
    } catch (e) { if (e?.name !== 'AbortError') toast('The backup was not saved.'); }
  }

  async restore(input) {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    try {
      const sets = fromBackup(await file.text());
      await store.save({ notebooks: sets.map((s) => s.book), pages: sets.flatMap((s) => s.pages) });
      await this.show();
      toast(sets.length === 1 ? `Restored ${sets[0].book.title}.` : `Restored ${sets.length} notebooks.`);
    } catch (e) {
      toast(e instanceof SyntaxError || e instanceof TypeError ? 'That file is not an Ink Twice backup.' : e.message);
    }
  }

  /** One dialog for a new notebook and for editing an old one. */
  create(book = null) {
    const d = $('#sheet'), look = book ?? { binding: prefs.get('binding', 'carbon'), paper: 'ruled', tone: 'white', size: 'a4' };
    const pickd = { binding: look.binding, paper: look.paper, tone: look.tone };
    $('#sheet h2').textContent = book ? 'Edit notebook' : 'New notebook';
    $('#name').value = book?.title ?? '';
    $('#make').textContent = book ? 'Save' : 'Create notebook';
    $('#sizes').hidden = $('#papers').hidden = !!book;
    $('#size').value = look.size;
    $('#bindings').replaceChildren(...BINDINGS.map((b) => {
      const btn = el('button', 'binding');
      btn.type = 'button'; btn.dataset.binding = b; btn.ariaLabel = b; btn.ariaPressed = b === pickd.binding;
      btn.onclick = () => { pickd.binding = b; for (const o of $('#bindings').children) o.ariaPressed = o === btn; };
      return btn;
    }));
    $('#papers').replaceChildren(paperPicker(PAPERS, TONES, pickd, (c) => Object.assign(pickd, c)));
    $('#cancel').onclick = () => d.close();
    d.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      d.close();
      const title = $('#name').value.trim() || 'Untitled';
      prefs.set('binding', pickd.binding);
      if (book) { await store.save({ notebooks: [{ ...book, title, binding: pickd.binding }] }); return this.show(); }
      const made = newNotebook({ title, ...pickd, size: $('#size').value });
      await store.save({ notebooks: [made.book], pages: made.pages });
      this.onOpen(made.book);
    };
    d.showModal();
  }
}
