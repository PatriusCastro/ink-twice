// The shelf: notebooks and folders, the bin, and search across all of them.
import { BINDINGS, BIN_DAYS, PICTURES, byName, cleanTags, newNotebook } from '../core/model.js';
import { newId } from '../core/ink.js';
import { pageToCanvas } from '../core/render.js';
import { fromBackup, makeBackup, readBackup, toBackup } from '../data/backup.js';
import * as store from '../data/store.js';
import { COVER_NAMES, PICTURE_NAMES, picture } from './art.js';
import { Backdrop } from './backdrop.js';
import { handOver, isPdf, takePdf, unsaved, withProgress } from './files.js';
import { Find } from './find.js';
import { icon, label } from './icons.js';
import { $, ask, el, item, loading, menu, paperPicker, screenMenu, sizePicker, toast } from './kit.js';
import { picturesFor } from './pictures.js';
import { canShare, shareBook } from './account.js';
import { framed, installed, onInstallable, prefs } from './platform.js';

const DAY = 864e5, COVER = 480; // covers are 150 CSS pixels wide, and sharp on any screen at this width
const day = (t) => {
  const d = new Date(t), now = new Date(), days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / DAY);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
};
const count = (n, one) => `${n.toLocaleString()} ${n === 1 ? one : one + 's'}`;
const without = ({ deletedAt, ...book }) => book;

export class Library {
  /** onOpen(book, at) opens a notebook, at a place when at is given. onBinned runs after notebooks are gone for good. */
  constructor({ onOpen, onImport, onBinned }) {
    Object.assign(this, { onOpen, onImport, onBinned, root: $('#library'), place: null, tags: new Set(), stars: false });
    this.find = new Find({ onOpen });
    this.watch = new IntersectionObserver((seen) => seen.forEach((e) => this.near(e.target, e.isIntersecting)), { rootMargin: '400px' });
    this.covers = Promise.resolve();
    $('#new').onclick = () => this.create();
    $('#quick').onclick = async () => {
      const title = 'Quick note, ' + new Date().toLocaleDateString([], { day: 'numeric', month: 'short' });
      const made = newNotebook({ title, paper: 'dots', binding: 'mint', picture: 'squiggle', folderId: this.folder?.id });
      await store.save({ notebooks: [made.book], pages: made.pages });
      onOpen(made.book);
    };
    $('#importpdf').onclick = () => $('#pdffile').click();
    $('#pdffile').onchange = (e) => { const files = [...e.target.files]; e.target.value = ''; this.importPdfs(files); };
    $('#newfolder').onclick = () => this.nameFolder();
    $('#up').innerHTML = icon('back');
    $('#up').onclick = () => this.go(null);
    $('#bin').onclick = () => this.go('bin');
    $('#emptybin').onclick = () => this.emptyBin();
    $('#sort').onclick = () => { prefs.set('sort', prefs.get('sort', 'date') === 'date' ? 'name' : 'date'); this.show(); };
    const q = $('#query');
    q.onfocus = () => this.find.warm();
    q.oninput = () => this.search();
    q.onkeydown = (e) => { if (e.key === 'Escape') { q.value = ''; this.search(); } if (e.key === 'Enter') q.blur(); };
    $('#clearquery').innerHTML = icon('close');
    $('#clearquery').onclick = () => { q.value = ''; this.search(); q.focus(); };
    this.acceptDrops();
    $('#restore').onclick = () => $('#file').click();
    $('#file').onchange = (e) => this.restore(e.target);
    $('#backupall').onclick = async () => this.backup((await store.allNotebooks()).filter((b) => !b.deletedAt), 'Ink Twice, everything');
    $('#screen').onclick = (e) => screenMenu(e.currentTarget);
    const note = $('#note');
    const ipad = /iPad|iPhone|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
    onInstallable((install) => { $('#install').hidden = !install; $('#install').onclick = install; });
    if (!store.status.durable) note.textContent = 'This browser is blocking storage, so notebooks will be gone when you leave. Back up before you go.';
    else if (framed) note.textContent = 'Preview: notebooks stay in this browser only, and it may clear them. Back up anything you want to keep.';
    else if (ipad && !installed()) note.textContent = 'To keep notebooks safe and write offline, tap Share, then Add to Home Screen.';
    else note.textContent = 'Notebooks live on this device. Back up now and then.';
  }

  /** place is a folder's id, 'bin', or null for the shelf itself. */
  go(place) {
    this.place = place;
    this.tags.clear();
    this.stars = false;
    $('#query').value = '';
    scrollTo(0, 0);
    return this.show();
  }

  get folder() { return this.folders?.find((f) => f.id === this.place); }

  async show() {
    this.root.hidden = false;
    const [all, folders] = await Promise.all([store.allNotebooks(), store.allFolders()]);
    this.folders = folders.sort((a, b) => byName(a.name, b.name));
    const sort = prefs.get('sort', 'date');
    this.books = all.filter((b) => !b.deletedAt).sort(sort === 'name' ? (a, b) => byName(a.title, b.title) : (a, b) => b.updated - a.updated);
    this.binned = all.filter((b) => b.deletedAt).sort((a, b) => b.deletedAt - a.deletedAt);
    if (this.place !== 'bin' && !this.folder) this.place = null; // a folder deleted since
    $('#sort').innerHTML = label('sort', sort === 'name' ? 'By name' : 'By date');
    $('#sort').title = $('#sort').ariaLabel = sort === 'name' ? 'Sorted by name. Sort by date' : 'Sorted by date. Sort by name';
    this.drawFilters();
    await this.search();
  }

  /** Favourites and tags, when there are any. They reach into every folder. */
  drawFilters() {
    const names = new Map(this.books.flatMap((b) => b.tags).map((t) => [t.toLowerCase(), t])), box = $('#filters');
    for (const t of this.tags) if (!names.has(t)) this.tags.delete(t);
    if (!this.books.some((b) => b.favourite)) this.stars = false;
    const chip = (name, text, on, flip) => { const b = el('button', 'chip'); b.append(el('span', '', text)); b.insertAdjacentHTML('afterbegin', icon(name, 18)); b.ariaPressed = on; b.onclick = () => { flip(); this.drawFilters(); this.search(); }; return b; };
    box.replaceChildren(
      ...(this.books.some((b) => b.favourite) ? [chip('star', 'Favourites', this.stars, () => { this.stars = !this.stars; })] : []),
      ...[...names].sort((a, b) => byName(a[1], b[1])).map(([key, t]) => chip('tag', t, this.tags.has(key), () => { if (!this.tags.delete(key)) this.tags.add(key); })));
  }

  /** Draws what the place, the filters and the search field ask for. */
  async search() {
    const query = $('#query').value.trim(), bin = this.place === 'bin', filtered = this.stars || this.tags.size > 0, plain = !query && !filtered;
    const turn = (this.turn = {}), { folder } = this, late = query && !bin && setTimeout(() => { $('#say').hidden = false; $('#say').textContent = 'Getting search ready.'; }, 300);
    const got = query && !bin ? await this.find.run(query).catch(() => ({ books: [], pages: [], failed: true })) : null;
    clearTimeout(late);
    if (this.turn !== turn || (query && !got && !bin)) return;
    if (!got) this.find.clear();
    const fits = (b) => (!this.stars || b.favourite) && [...this.tags].every((t) => b.tags.some((x) => x.toLowerCase() === t));
    const books = bin ? this.binned : got ? got.books.map((e) => this.books.find((b) => b.id === e.book.id)).filter(Boolean) : this.books.filter((b) => (filtered ? fits(b) : b.folderId === folder?.id || (!folder && !this.folders.some((f) => f.id === b.folderId))));
    const home = plain && !folder && !bin, h1 = $('#library h1');
    h1.textContent = bin ? 'Bin' : folder?.name ?? 'Ink Twice';
    h1.classList.toggle('long', h1.textContent.length > 14);
    $('#up').hidden = !folder && !bin;
    for (const id of ['importpdf', 'quick']) $('#' + id).hidden = bin;
    $('#newfolder').hidden = bin || !!folder;
    $('#emptybin').hidden = !bin || !books.length;
    $('#tools').hidden = bin;
    $('#searchbox').hidden = $('#sort').hidden = !this.books.length && !folder; // signing in matters most on an empty shelf
    $('#filters').hidden = !!query || bin;
    $('#clearquery').hidden = !query;
    $('#new').hidden = bin || !plain;
    $('#keep').hidden = !home;
    $('#bin').hidden = !this.binned.length;
    $('#bin').innerHTML = label('trash', `Bin, ${count(this.binned.length, 'notebook')}`);
    $('#found').hidden = !got?.pages.length;
    const say = $('#say');
    say.textContent = bin ? (books.length ? `Notebooks stay here for ${BIN_DAYS} days. Then they are deleted for good.` : 'The bin is empty.')
      : got ? this.told(got, query) : home && !books.length && !this.folders.length ? 'No notebooks yet. Make one, or restore a backup.' : folder && plain && !books.length ? 'Nothing in this folder yet. Make a notebook here, or drag one in.' : filtered && !books.length ? 'No notebook has all of these.' : '';
    say.hidden = !say.textContent;
    this.watch.disconnect();
    for (const c of $('#shelf').querySelectorAll('.pad canvas')) c.width = c.height = 0;
    $('#shelf').replaceChildren($('#new'), ...(home ? this.folders.map((f) => this.pouch(f)) : []), ...books.map((b) => this.card(b, bin)), $('#keep'));
  }

  told({ books, pages, unread, failed }, query) {
    if (failed) return 'Search did not work just now. Try again.';
    const wait = unread ? ` ${count(unread, 'PDF')} still being read.` : '';
    if (!books.length && !pages.length) return `Nothing found for “${query}”. Search reads names, tags, typed text and PDFs, not handwriting yet.${wait}`;
    return [books.length && count(books.length, 'notebook'), pages.length && count(pages.length, 'page')].filter(Boolean).join(' and ') + '.' + wait;
  }

  // ---------- cards

  card(book, bin) {
    const card = el('article', 'pad'), open = el('button', 'cover'), art = el('span', 'art'), words = el('div', 'label'), more = el('button', 'dots'), n = book.pageIds.length;
    card.dataset.binding = book.binding;
    open.ariaLabel = bin ? `${book.title}, in the bin` : `Open ${book.title}`;
    if (!PICTURES.includes(book.picture) || book.picture === 'page') { const c = el('canvas'); c.width = c.height = 0; art.append(c); card.book = book; this.watch.observe(card); } else art.innerHTML = picture(book.picture);
    open.append(art);
    open.onclick = () => (bin ? this.cardMenu(more, book) : this.onOpen(book));
    const left = Math.max(1, Math.ceil((book.deletedAt + BIN_DAYS * DAY - Date.now()) / DAY)), about = el('p', '', `${count(n, 'page')}, ${bin ? `${count(left, 'day')} left` : day(book.updated)}`);
    if (book.favourite) { about.insertAdjacentHTML('afterbegin', icon('star', 18)); about.firstChild.classList.add('on'); }
    words.append(el('h2', '', book.title), about);
    more.innerHTML = icon('more');
    more.ariaLabel = more.title = `More for ${book.title}`;
    more.onclick = () => this.cardMenu(more, book);
    card.append(open, words, more);
    if (!bin) {
      card.draggable = true;
      card.ondragstart = (e) => { this.dragged = book; e.dataTransfer.setData('text/plain', book.title); e.dataTransfer.effectAllowed = 'move'; };
      card.ondragend = () => { this.dragged = null; };
    }
    return card;
  }

  /** Covers that show a page are drawn as they come near, one by one, and emptied when they leave. 200 of them would not fit in memory. */
  near(card, on) {
    const c = card.querySelector('canvas');
    card.seen = on;
    if (!on) { c.width = c.height = 0; return; }
    this.covers = this.covers.then(async () => {
      const fresh = () => card.seen && card.isConnected && !this.root.hidden;
      if (!fresh() || c.width) return;
      const page = await store.getPage(card.book.pageIds[0]);
      await new Promise((ok) => { requestAnimationFrame(() => setTimeout(ok)); setTimeout(ok, 100); }); // one cover a frame, so the shelf scrolls smoothly. A hidden window has no frames
      if (!page || !fresh()) return;
      pageToCanvas(page, COVER, 'notes', c);
      if (!page.background && !page.objects.some((o) => o.type === 'image')) return;
      const from = new Backdrop(), pics = await picturesFor(page, COVER / page.w), pdf = page.background && await from.render(page, COVER / page.w).catch(() => null); // without it the cover stays white with its ink
      if (fresh()) pageToCanvas(page, COVER, 'notes', c, pdf, pics.of);
      if (pdf) pdf.width = pdf.height = 0;
      pics.free();
      from.close();
    }).catch(() => {});
  }

  /** A folder, drawn as a zipped pouch with its covers peeking out. Notebooks can be dropped on it. */
  pouch(folder) {
    const box = el('article', 'pouch'), open = el('button', 'cover'), peek = el('span', 'peek'), more = el('button', 'dots'), words = el('div', 'label'), mine = this.books.filter((b) => b.folderId === folder.id);
    for (const b of mine.slice(0, 3)) { const s = el('i'); s.dataset.binding = b.binding; peek.append(s); }
    open.ariaLabel = `Open folder ${folder.name}`;
    open.append(peek, el('span', 'zip'));
    open.onclick = () => this.go(folder.id);
    words.append(el('h2', '', folder.name), el('p', '', mine.length ? count(mine.length, 'notebook') : 'Empty'));
    more.innerHTML = icon('more');
    more.ariaLabel = more.title = `More for folder ${folder.name}`;
    more.onclick = () => {
      const list = el('div', 'more');
      list.append(item('edit', 'Rename', () => this.nameFolder(folder)), item('trash', 'Delete folder', async () => {
        await store.change(mine.map((b) => b.id), (b) => ({ ...b, folderId: undefined }), { dropFolders: [folder.id] });
        this.show();
        toast(`Folder ${folder.name} deleted. Its notebooks are on the shelf.`, 'Undo', async () => {
          await store.change(mine.map((b) => b.id), (b) => ({ ...b, folderId: folder.id }), { folders: [folder] });
          this.show();
        });
      }));
      menu.open(more, list);
    };
    box.append(open, words, more);
    this.takes(box, folder);
    return box;
  }

  /** Lets a dragged notebook be dropped here. folder is null for the shelf itself. */
  takes(box, folder) {
    const hint = (on) => box.classList.toggle('over', on);
    box.ondragover = (e) => { if (this.dragged) { e.preventDefault(); hint(true); } };
    box.ondragleave = (e) => { if (!box.contains(e.relatedTarget)) hint(false); };
    box.ondrop = (e) => { hint(false); if (!this.dragged) return; e.preventDefault(); e.stopPropagation(); this.move(this.dragged, folder); };
  }

  async move(book, folder) {
    if (book.folderId === folder?.id) return;
    await store.change([book.id], (b) => ({ ...b, folderId: folder?.id }));
    await this.show();
    toast(folder ? `Moved to ${folder.name}.` : 'Moved to the shelf.', 'Undo', async () => {
      await store.change([book.id], (b) => ({ ...b, folderId: book.folderId }));
      this.show();
    });
  }

  /** Makes a folder, or renames one. Resolves to it. */
  async nameFolder(folder) {
    const name = await ask({ title: folder ? 'Rename folder' : 'New folder', value: folder?.name ?? '', yes: folder ? ['check', 'Save'] : ['plus', 'Create folder'] });
    if (!name) return null;
    const made = { ...folder ?? { id: newId('d') }, name };
    await store.save({ folders: [made] });
    await this.show();
    return made;
  }

  cardMenu(at, book) {
    const box = el('div', 'more');
    if (book.deletedAt) {
      box.append(item('undo', 'Put back', async () => { await store.change([book.id], without); await this.show(); toast(`${book.title} is back.`); }),
        item('trash', 'Delete for good', async () => {
          if (await ask({ title: `Delete ${book.title} for good?`, note: 'This cannot be undone.', yes: ['trash', 'Delete for good'] })) this.gone(() => store.removeNotebook(book), `${book.title} deleted for good.`);
        }));
      return menu.open(at, box);
    }
    box.append(
      item('star', book.favourite ? 'Remove from favourites' : 'Add to favourites', async () => { await store.change([book.id], (b) => ({ ...b, favourite: !book.favourite })); this.show(); }),
      item('edit', 'Edit name, cover and tags', () => this.create(book)),
      item('pouch', 'Move to a folder', () => this.askFolder(at, book)),
      item('clone', 'Duplicate', async () => { const done = loading(`Duplicating ${book.title}`); try { await this.copy(book, book.title + ' copy'); await this.show(); } catch (e) { toast(e?.name === 'QuotaExceededError' ? 'This device is out of space, so there is no copy.' : e.message); } finally { done(); } }),
      ...(canShare() ? [item('link', 'Share a link', () => shareBook(book))] : []),
      item('backup', 'Back up', () => this.backup([book], book.title)),
      item('trash', 'Move to bin', async () => {
        await store.change([book.id], (b) => ({ ...b, deletedAt: Date.now() }));
        this.show();
        toast(`${book.title} moved to the bin.`, 'Undo', async () => { await store.change([book.id], without); this.show(); });
      }));
    menu.open(at, box);
  }

  /** Saves a copy of a notebook. Both share the PDF and the sound. */
  async copy(book, title) {
    const [copy] = fromBackup(toBackup([{ book, pages: await store.pagesOf(book), recordings: await store.recordingsOf(book.id) }]), (fileId) => fileId);
    Object.assign(copy.book, { title, folderId: book.folderId });
    await store.save({ notebooks: [copy.book], pages: copy.pages, recordings: copy.recordings });
  }

  askFolder(at, book) {
    const box = el('div', 'more'), plain = (name, text, fn) => { const b = item(name, '', fn); b.lastChild.textContent = text; return b; }; // a folder's name is not our wording
    if (book.folderId) box.append(item('up', 'Out of this folder', () => this.move(book, null)));
    box.append(...this.folders.filter((f) => f.id !== book.folderId).map((f) => plain('pouch', f.name, () => this.move(book, f))),
      item('plus', 'New folder', async () => { const f = await this.nameFolder(); if (f) this.move(book, f); }));
    menu.open(at, box);
  }

  async emptyBin() {
    const n = this.binned.length;
    if (await ask({ title: 'Empty the bin?', note: `${count(n, 'notebook')} will be deleted for good. This cannot be undone.`, yes: ['trash', 'Empty bin'] })) this.gone(() => store.emptyBin(), 'The bin is empty.');
  }

  async gone(work, said) {
    await work();
    await this.onBinned();
    if (this.place === 'bin' && !(await store.allNotebooks()).some((b) => b.deletedAt)) await this.go(null); else await this.show();
    toast(said);
  }

  // ---------- files in and out

  /** Each PDF becomes a notebook. One opens straight away; several stay on the shelf. */
  async importPdfs(files) {
    const made = [];
    for (const f of files) {
      const { book } = newNotebook({ title: f.name.replace(/\.pdf$/i, '').trim().slice(0, 120) || 'Untitled', binding: 'tomato', paper: 'blank', folderId: this.folder?.id });
      const got = await takePdf(f, book.id);
      if (!got) break;
      book.pageIds = got.pages.map((p) => p.id);
      book.outline = got.outline;
      try { await store.save({ notebooks: [book], pages: got.pages, files: [got.file] }); } catch (e) {
        toast(unsaved(e, f.name));
        break;
      }
      made.push(book);
    }
    if (!made.length) return;
    this.onImport();
    if (files.length === 1) return this.onOpen(made[0]);
    await this.show();
    if (made.length === files.length) toast(`${made.length} PDFs imported.`);
  }

  acceptDrops() {
    const hint = (on) => { $('#drop').hidden = !on; };
    const has = (e) => !this.dragged && [...e.dataTransfer?.items ?? []].some((i) => i.kind === 'file');
    this.takes($('#up'), null);
    this.root.addEventListener('dragover', (e) => { if (has(e)) { e.preventDefault(); hint(true); } });
    this.root.addEventListener('dragleave', (e) => { if (!this.root.contains(e.relatedTarget)) hint(false); });
    this.root.addEventListener('drop', (e) => {
      e.preventDefault();
      hint(false);
      const files = [...e.dataTransfer.files], pdfs = files.filter(isPdf);
      if (pdfs.length) this.importPdfs(pdfs); else if (files.length) toast('Only PDFs can be dropped here.');
    });
  }

  async backup(books, name) {
    const folders = new Map((await store.allFolders()).map((f) => [f.id, f.name]));
    const blob = await withProgress('Making your backup', async () => makeBackup(await Promise.all(books.map(async (book) => ({ book, pages: await store.pagesOf(book), folder: folders.get(book.folderId), recordings: await store.recordingsOf(book.id) }))), store.getFile));
    if (blob && await handOver(`${name}.inktwice.zip`, blob, 'Your backup is ready', name)) toast('Backup made.');
  }

  async restore(input) {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    const done = loading('Restoring your backup');
    try {
      const { sets, files, lost } = await readBackup(file), known = await store.allFolders(), fresh = [];
      for (const { book, folder } of sets) { // folders travel by name, and join one of the same name
        if (!folder) continue;
        let f = [...known, ...fresh].find((x) => x.name === folder);
        if (!f) fresh.push((f = { id: newId('d'), name: folder }));
        book.folderId = f.id;
      }
      await store.save({ notebooks: sets.map((s) => s.book), pages: sets.flatMap((s) => s.pages), recordings: sets.flatMap((s) => s.recordings), files, folders: fresh });
      this.onImport();
      await this.show();
      if (lost) toast('Restored, but the backup was missing a PDF, a picture or a recording. Your ink on those pages is safe.');
      else toast(sets.length === 1 ? `Restored ${sets[0].book.title}.` : `Restored ${sets.length} notebooks.`);
    } catch (e) {
      toast(e instanceof SyntaxError || e instanceof TypeError ? 'That file is not an Ink Twice backup.' : e.message);
    } finally { done(); }
  }

  /** One dialog for a new notebook and for editing an old one. */
  create(book = null) {
    const d = $('#sheet'), look = book ?? { binding: prefs.get('binding', 'carbon'), picture: prefs.get('picture', 'squiggle'), paper: 'ruled', tone: 'white', size: 'a4' };
    const pickd = { binding: look.binding, picture: look.picture ?? 'page', paper: look.paper, tone: look.tone };
    $('#sheet h2').textContent = book ? 'Edit notebook' : 'New notebook';
    $('#name').value = book?.title ?? '';
    $('#make').innerHTML = book ? label('check', 'Save') : label('plus', 'Create notebook');
    $('#inside').hidden = !!book;
    const size = sizePicker(book ? 'a4' : look.size); // an old notebook keeps its size here, and a page changes its own in the notebook
    $('#sizes').replaceChildren(size.box);
    const tags = $('#tags'), read = () => cleanTags(tags.value.split(',')), known = cleanTags(this.books.flatMap((b) => b.tags)).slice(0, 12);
    tags.value = book?.tags.join(', ') ?? '';
    const offer = () => $('#knowntags').replaceChildren(...known.map((t) => {
      const b = el('button', 'chip', t), on = read().some((x) => x.toLowerCase() === t.toLowerCase());
      b.type = 'button';
      b.ariaPressed = on;
      b.onclick = () => { tags.value = (on ? read().filter((x) => x.toLowerCase() !== t.toLowerCase()) : [...read(), t]).join(', '); offer(); };
      return b;
    }));
    tags.oninput = offer;
    offer();
    const choose = (key, list, names, dress) => list.map((v) => {
      const b = el('button', key);
      b.type = 'button'; b.ariaLabel = b.title = names[v]; b.ariaPressed = v === pickd[key];
      dress(b, v);
      b.onclick = () => { pickd[key] = v; for (const o of b.parentElement.children) o.ariaPressed = o === b; wear(); };
      return b;
    });
    const wear = () => { $('#cover').dataset.binding = pickd.binding; $('#sample').innerHTML = picture(pickd.picture); };
    $('#bindings').replaceChildren(...choose('binding', BINDINGS, COVER_NAMES, (b, v) => { b.dataset.binding = v; }));
    $('#pictures').replaceChildren(...choose('picture', PICTURES, PICTURE_NAMES, (b, v) => { b.innerHTML = picture(v); }));
    wear();
    $('#papers').replaceChildren(paperPicker(pickd, (c) => Object.assign(pickd, c)));
    $('#cancel').onclick = () => d.close();
    d.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      d.close();
      const title = $('#name').value.trim() || 'Untitled';
      prefs.set('binding', pickd.binding);
      prefs.set('picture', pickd.picture);
      if (book) { const tagged = read(); await store.change([book.id], (b) => ({ ...b, title, tags: tagged, binding: pickd.binding, picture: pickd.picture })); return this.show(); }
      const made = newNotebook({ title, ...pickd, size: size.read(), tags: read(), folderId: this.folder?.id });
      await store.save({ notebooks: [made.book], pages: made.pages });
      this.onOpen(made.book);
    };
    d.showModal();
  }
}
