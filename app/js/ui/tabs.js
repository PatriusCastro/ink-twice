// The notebooks that are open, as tabs across the top. The list is kept on this device.
import * as store from '../data/store.js';
import { icon } from './icons.js';
import { $, el, item, menu } from './kit.js';
import { prefs } from './platform.js';

const ids = () => { const l = prefs.get('tabs', []); return Array.isArray(l) ? l : []; };
/** A cover's colour and a name. Names are text, never HTML. */
const face = (book) => { const spine = el('i'); spine.dataset.binding = book.binding; return [spine, el('span', '', book.title)]; };

export class Tabs {
  /** now() is the notebook on screen. pick(book) goes to another, and is false if it could not. leave() goes to the shelf, and is false in the same way. */
  constructor({ now, pick, leave }) {
    Object.assign(this, { now, pick, leave, row: $('#books > div') });
    $('#opentab').innerHTML = icon('plus');
    $('#opentab').onclick = (e) => this.choose(e.currentTarget);
    $('#title').addEventListener('change', () => this.show());
  }

  /** Draws the tabs, with one for this notebook. */
  async show(book = this.now()) {
    if (!book) return;
    const all = new Map((await store.allNotebooks()).filter((b) => !b.deletedAt).map((b) => [b.id, b])).set(book.id, book), list = ids().filter((id) => all.has(id));
    if (!list.includes(book.id)) list.push(book.id);
    prefs.set('tabs', list);
    this.books = list.map((id) => all.get(id));
    this.row.replaceChildren(...this.books.map((b) => {
      const tab = el('div', 'book'), name = el('button'), shut = el('button', 'shut');
      name.append(...face(b));
      name.title = b.title;
      if (b === book) name.ariaCurrent = 'page'; else name.onclick = () => this.pick(b);
      shut.innerHTML = icon('close', 18);
      shut.ariaLabel = `Close the tab ${b.title}`;
      shut.title = 'Close this tab';
      shut.onclick = () => this.shut(b);
      tab.append(name, shut);
      return tab;
    }));
    this.row.children[list.indexOf(book.id)].scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  /** Closing the one on screen goes to its neighbour, or to the shelf after the last. The notebook itself stays. */
  async shut(book) {
    if (book.id === this.now()?.id) {
      const i = this.books.indexOf(book), next = this.books[i + 1] ?? this.books[i - 1];
      if (!(await (next ? this.pick(next) : this.leave()))) return;
    }
    prefs.set('tabs', ids().filter((id) => id !== book.id));
    await this.show();
  }

  async choose(at) {
    const open = new Set(ids()), box = el('div', 'more'), list = el('div', 'items');
    const rest = (await store.allNotebooks()).filter((b) => !b.deletedAt && !open.has(b.id)).sort((a, b) => b.updated - a.updated).slice(0, 8);
    for (const b of rest) { const row = item('book', '', () => this.pick(b)); row.replaceChildren(...face(b)); list.append(row); }
    list.append(item('book', 'All notebooks', () => this.leave()));
    box.append(el('strong', '', 'Open in a new tab'), list);
    menu.open(at, box);
  }
}
