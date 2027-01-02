// The writing screen: owns the open notebook, the camera, the tools and undo.
import { Camera, GAP, GAPS, MAX_ZOOM, Pace } from '../core/camera.js';
import { clamp, mover, overlaps, unionBounds } from '../core/geometry.js';
import { FEEL, INKS, StrokeBuilder, isInk, makeStroke, newId } from '../core/ink.js';
import { History, SIZES, contents, listOutline, newPage, sizeOf, webAddress } from '../core/model.js';
import { LINK_COLOUR, caughtObject, corners, cropTo, hits, lockText, makeObject, shapeInk, shapePath, sized, tapeFrame, touchesShape, transformThing } from '../core/objects.js';
import { drawInk, drawPaper, drawStroke, pageToCanvas, showsPdf, textHeight, toneOf } from '../core/render.js';
import { caught, kindOf, rubOut, touches } from '../core/select.js';
import { adjust, between, level, linePoints, recognise, straighten } from '../core/shapes.js';
import { LINE, fontFor } from '../core/text.js';
import { catchBook, catchPage, replay } from '../core/sync.js';
import { exportPdf } from '../data/export.js';
import * as store from '../data/store.js';
import { canShare, shareBook } from './account.js';
import { pen } from './art.js';
import { Backdrop } from './backdrop.js';
import { handOver, isPdf, takePdf, unsaved, withProgress } from './files.js';
import { paintMarks } from './find.js';
import { Input } from './input.js';
import { icon, label } from './icons.js';
import { Pictures, picturesFor, takePicture, textPicture } from './pictures.js';
import { openWeb, prefs } from './platform.js';
import { Ruler } from './ruler.js';
import { Sound } from './sound.js';
import { $, colourPicker, INK, INK_NAMES, ask, choice, el, item, menu, mixer, paperPicker, screenMenu, sizePicker, toast, waiting } from './kit.js';


const GLOW = ['#ffd400', '#ff8fb1', '#5fd6a4', '#7fc1ff', '#ff9a4d'];

const GLOW_NAMES = ['Yellow', 'Pink', 'Mint', 'Sky', 'Orange'];
const TAPE = ['#ffce3a', '#ff8fb2', '#8fc4ff', '#a6e0b4', '#d8c7ff'];
const TAPE_NAMES = ['Yellow', 'Pink', 'Blue', 'Green', 'Lilac'];
const COLOURS = { marker: [GLOW, GLOW_NAMES], tape: [TAPE, TAPE_NAMES] };
const coloursOf = (tool) => COLOURS[tool] ?? [INK, INK_NAMES];
const TOOLS = [['fountain', 'Fountain pen', 'P'], ['ball', 'Ballpoint', 'B'], ['marker', 'Highlighter', 'H'], ['eraser', 'Eraser', 'E'], ['lasso', 'Lasso', 'L'], ['text', 'Text', 'T'], ['shape', 'Shapes', 'S'], ['tape', 'Tape', 'A'], ['laser', 'Laser pointer', 'K']];
const DRAWN = 4; // the first tools are drawn as pens in the tray, the rest are icons
/** Said once, the first time a tool is picked up. */
const TIPS = {
  text: 'Tap the page and type. Tap words to change them, or drag them to move them.',
  tape: 'Drag to cover something. Tap the tape to peek, and again to cover.',
  shape: 'Drag to draw a shape. Tap Shapes again to choose which one.',
  laser: 'Point at things. The trail fades and is never saved.',
  ruler: 'Drag it to move, drag an end to turn. Ink beside it runs straight.',
  lasso: 'Draw around things to pick them up. Tap the lasso again to choose what it picks up.',
};
const KINDS = [['pen', 'fountain', 'Pen writing'], ['marker', 'marker', 'Highlighter'], ['text', 'text', 'Text'], ['shape', 'shape', 'Shapes'], ['image', 'photo', 'Pictures'], ['link', 'link', 'Links'], ['tape', 'tape', 'Tape']]; // for the lasso: kind, icon, name
const WIDTHS = { fountain: [1.4, 2.1, 3.4], ball: [1.2, 1.8, 2.8], marker: [12, 20, 30], eraser: [5, 10, 22], text: [12, 16, 24], tape: [14, 20, 32], shape: [1.2, 2, 3.4] };
const SHAPE_NAMES = { line: 'Line', arrow: 'Arrow', rect: 'Rectangle', ellipse: 'Circle or oval', triangle: 'Triangle', diamond: 'Diamond', pentagon: 'Pentagon', hexagon: 'Hexagon', star: 'Star' };
/** How wide a tool draws on paper, in words. A pen with pressure is measured at a normal press, the eraser across its ring. */
const measure = (tool, size) => {
  if (tool === 'text') return `${Math.round(size * 10) / 10} pt`;
  const mm = ((isInk(tool) ? INKS[tool].radius(size, 0.5) * 2 : tool === 'eraser' ? size * 2 : size) * 25.4) / 72;
  return `${mm.toFixed(mm < 3 ? 2 : 1)} mm`;
};
const SIZE_NAMES = ['Thin', 'Medium', 'Thick'], TEXT_NAMES = ['Small', 'Medium', 'Large'];
const DEFAULTS = { fountain: { color: INK[0], size: 2.1, ...FEEL }, ball: { color: INK[1], size: 1.8 }, marker: { color: GLOW[0], size: 20, auto: false }, eraser: { size: 10, whole: true }, lasso: { skip: [] }, text: { color: INK[0], size: 16, bold: false, align: 'left', font: 'sans' }, tape: { color: TAPE[0], size: 20 }, shape: { shape: 'rect', color: INK[0], size: 2 }, laser: {} };
const HOLD_MS = 500, HOLD_PX = 8; // resting this long within this distance asks for a clean shape. A hand at rest still drifts a little
const TAP_PX = 6, TAP_MS = 300;
const FADE_MS = 900;
const sheet = ({ tone }, things) => ({ tone, strokes: things.filter((s) => !s.type), objects: things.filter((s) => s.type) }); // enough of a page for drawInk
const canDye = (s) => !['image', 'tape'].includes(s.type);
const dye = (s, color) => (!canDye(s) ? s : s.type === 'text' ? makeObject({ ...s, style: { ...s.style, color } }) : s.type ? makeObject({ ...s, color }) : makeStroke({ ...s, color }, s.pts, s.t, s.d));
const lookOf = (p) => [p.paper, p.tone, p.w, p.h].join(); // what a small copy of a page depends on, besides what is on it
const baseOf = ({ w, h, paper, tone, background, strokes, objects }) => ({ w, h, paper, tone, background, strokes, objects }); // a page as storage has it
const FONT_NAMES = [['sans', 'Sans'], ['serif', 'Serif'], ['mono', 'Typewriter'], ['hand', 'Handwritten']];
const SLOW_MS = 13;
const THUMB = 440; // thumbnails are 220 px wide on a Retina screen
const SLANTS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];
const resizing = (degrees) => SLANTS[Math.round((((degrees % 180) + 180) % 180) / 45) % 4]; // the cursor that points that way
const KNOB = 30; // how far the turning handle hangs below a selection, in CSS pixels. Matches styles.css
const FAR = 3; // pages this far off screen let go of their ink

export class Editor {
  /** onJump(book, at) leaves this notebook for a place in another. */
  constructor({ onClose, onImport, onJump }) {
    this.onClose = onClose;
    this.onJump = onJump;
    this.onImport = onImport;
    this.root = $('#editor');
    this.stage = $('#stage');
    this.base = $('#base');
    this.live = $('#live');
    this.cam = new Camera();
    this.cam.gap = clamp(+prefs.get('gap', GAP) || 0, ...GAPS);

    this.adders = new Map();
    this.pace = new Pace();
    const kept = prefs.get('tools', {});
    this.tools = Object.fromEntries(Object.entries(DEFAULTS).map(([id, t]) => [id, { ...t, ...kept[id] }])); // tools gain settings over time
    this.tool = prefs.get('tool', 'fountain');
    this.pages = [];
    this.dirty = new Set();
    this.saving = new Set();
    this.loading = new Map();
    this.proxies = new Map();
    this.seen = new Set(); // thumbnails now in view
    this.thumbq = Promise.resolve();
    this.backdrop = new Backdrop({ ready: () => { this.redraw(this.moving); this.drawPagesPanel(); }, busy: () => !!this.stroke, failed: (e) => { toast(e.message); this.redraw(this.moving); } });
    this.waits = new Map(); // page id -> its loading sign
    this.pics = new Pictures({ ready: () => this.redraw(this.moving), busy: () => !!this.stroke });
    this.ruler = new Ruler((e) => this.input.palm(e));
    this.sound = new Sound({
      busy: () => !!this.stroke, changed: () => this.touch(),
      moved: (from, to) => { if (this.book && (from === null || this.cam.visible().some((i) => this.sound.reaches(this.pages[i].strokes ?? [], from, to)))) this.redraw(this.moving); },
    });
    this.trail = [];
    this.clip = null;
    this.input = new Input(this.live, {
      start: (pt, type, tool) => this.start(pt, type, tool), move: (pts, ahead) => this.move(pts, ahead),
      end: () => this.end(), cancel: () => this.cancel(),
      pan: (dx, dy) => this.pan(dx, dy), zoom: (x, y, k) => this.zoom(x, y, k), settle: (vx, vy) => this.settle(vx, vy),
      tap: (n, pt) => (n === 1 ? this.fingerTap(pt) : n === 2 ? this.undo() : n === 3 && this.redo()),
      hover: (pt, type) => { this.hover = pt; this.mouse = type === 'mouse' ? pt : null; this.point(); this.paintLive(); }, point: () => this.point(),
      touchDown: () => menu.close(), stopGlide: () => { this.glide = null; },
      penSeen: () => { if (!prefs.get('pen', false)) { prefs.set('pen', true); if (prefs.get('finger', 'auto') === 'auto') toast('Pencil found. Fingers now move the page.'); } },
      fingerDraws: () => this.fingerDraws(),
    });
    this.buildChrome();
    this.takeFiles();
    new ResizeObserver(([{ contentRect: r }]) => (r.width !== this.cam.vw || r.height !== this.cam.vh) && this.resize()).observe(this.stage); // it also reports when the stage first shows, and that must not scroll
    addEventListener('keydown', (e) => this.key(e));
    addEventListener('keyup', (e) => { if (e.code === 'Space') { this.input.space = false; this.point(); } });
    for (const ev of ['pagehide', 'blur']) addEventListener(ev, () => this.flush());
    document.addEventListener('visibilitychange', () => document.hidden && this.flush());
  }

  fingerDraws() {
    const f = prefs.get('finger', 'auto');
    return f === 'draw' || (f === 'auto' && !prefs.get('pen', false));
  }

  // ---------- opening and saving

  /** at is { page, boxes, layer }: the page to open, what to mark on it, and the pass it is in. Without it, the last page. */
  async open(book, at = null) {
    book = await store.getBook(book.id) ?? book; // a list on screen may be a moment old
    const pages = await store.layoutOf(book);
    Object.assign(this, { book, pages, was: structuredClone(book) }); // together, so that one is never seen with the other's old value
    this.history = new History();
    this.trash = new Set();
    this.mode = at?.layer ? 'memory' : 'notes';
    this.sel = this.typing = this.crop = null;
    this.stroke = null;
    this.proxies.clear();
    this.root.hidden = false;
    this.cam.layout(this.pages);
    this.resize();
    this.cam.z = this.cam.fitZoom();
    const i = this.pages.findIndex((p) => p.id === at?.page);
    this.marks = at?.boxes?.length && i >= 0 ? { page: this.pages[i], boxes: at.boxes } : null;
    this.cam.showPage(i >= 0 ? i : Math.min(book.lastPage ?? 0, this.pages.length - 1));
    if (this.marks) this.reveal(i, at.boxes[0]);
    await Promise.all([...this.around(1).map((p) => this.load(p)), this.sound.open(book)]);
    this.sync();
    this.redraw();
  }

  /** Moves the page just enough to bring a box into the upper half of the screen. */
  reveal(i, [, y0, , y1]) {
    const f = this.cam.frames[i], y = this.cam.toScreen(0, f.y + (y0 + y1) / 2).y;
    if (y > this.cam.vh * 0.1 && y < this.cam.vh * 0.6) return;
    this.cam.y += (y - this.cam.vh * 0.35) / this.cam.z;
    this.cam.settle();
  }

  /** Saves and leaves, for the shelf or for another notebook. False if it stayed, because something could not be saved. */
  async close(toShelf = true) {
    this.deselect();
    await this.sound.close();
    const at = this.cam.current(), changed = this.bookDirty; // the place you were at is not worth a question
    if (at !== this.book.lastPage) { this.book.lastPage = at; this.bookDirty = true; }

    await this.flush();
    const unsaved = (this.dirty.size || (changed && this.bookDirty)) && await store.getBook(this.book.id).catch(() => true); // one deleted elsewhere has nowhere to be saved
    if (unsaved && !(toShelf && await ask({
      title: 'Your last changes are not saved', note: 'This device could not save them, most likely because it is full. Stay here to keep them. Make some room on the device, then go back again. If you leave now, they are lost.',
      yes: ['trash', 'Leave and lose them'], no: 'Stay here',
    }))) { await this.sound.open(this.book); return false; }
    clearTimeout(this.timer); // what is left unsaved ends here, and never reaches the next notebook
    this.dirty.clear();
    this.bookDirty = false;
    if (this.trash.size) await store.save({ dropPages: [...this.trash] }).catch(() => {});
    this.togglePanel(false);
    this.clearPanel();
    this.backdrop.close();
    this.pics.close();
    this.ruler.toggle(false);
    for (const p of this.proxies.values()) p.canvas.width = p.canvas.height = 0;
    this.proxies.clear();
    this.root.hidden = true;
    this.book = null;
    if (toShelf) await this.onClose();
    return true;
  }

  touch(page) {
    if (page) this.dirty.add(page);
    this.bookDirty = true;
    this.book.updated = Date.now();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 500);
  }

  /** One save at a time, so that each knows what the one before it wrote. */
  /** Saves everything now. False if something could not be saved. */
  async saved() {
    this.deselect();
    const at = this.cam.current();
    if (at !== this.book.lastPage) { this.book.lastPage = at; this.bookDirty = true; }
    await this.flush();
    return !this.dirty.size && !this.bookDirty;
  }

  flush() { return (this.flushing = Promise.resolve(this.flushing).catch(() => {}).then(() => this.write())); } // one that failed must not stop the next
  async write(tries = 0) {
    if (!this.book || (!this.bookDirty && !this.dirty.size)) return;
    const pages = [...this.dirty], { book } = this;
    pages.forEach((p) => this.saving.add(p));
    this.dirty.clear();
    this.bookDirty = false;
    book.pageIds = this.pages.map((p) => p.id);
    const was = structuredClone(book), bases = pages.map(baseOf);
    let stale = false;
    try {
      await store.save({ notebooks: [book], pages });
      this.was = was;
      pages.forEach((p, i) => { p.base = bases[i]; });
      this.savedAt = new Date();
    } catch (e) {
      pages.forEach((p) => this.dirty.add(p));
      this.bookDirty = true;
      stale = e instanceof store.Stale && tries < 20;
      if (!stale) toast(e?.name === 'QuotaExceededError' ? 'This device is out of space. Back up this notebook, then free some room.' : 'Could not save just now. Trying again after your next stroke.');
    }
    pages.forEach((p) => this.saving.delete(p));
    if (!stale) return;
    while (this.stroke) await new Promise((ok) => setTimeout(ok, 100)); // what undo remembers of a stroke must be from one moment
    if (await this.catchUp(pages.map((p) => p.id))) return this.write(tries + 1);
  }

  /** Something in this notebook changed in another window or on another device. */
  async takeIn(ids) {
    const { book } = this;
    while (this.stroke || this.sel?.held || this.crop?.grip) await new Promise((ok) => setTimeout(ok, 200)); // never under the pen
    if (this.book !== book) return;
    await (this.flushing = Promise.resolve(this.flushing).then(() => this.catchUp(ids)).catch(() => {}));
    await this.sound.reload();
    if (this.bookDirty) this.flush();
  }

  /** Reads what is newer in storage and repeats on top of it what this window has not saved yet. False if the notebook is gone. */
  async catchUp(ids) {
    const { book } = this, stored = await store.getBook(book.id), recs = new Map((await Promise.all(ids.map((id) => store.getPage(id)))).filter(Boolean).map((r) => [r.id, r]));
    if (!stored || this.book !== book) return false;
    const layout = new Map((await store.layoutOf(stored)).map((p) => [p.id, p])), at = this.cam.current(), here = this.pages[at], known = new Map([...this.pages, ...this.history.done.concat(this.history.undone).flatMap((e) => (e.type === 'pages' ? [...e.before, ...e.after] : []))].map((p) => [p.id, p]));
    if (this.book !== book) return false;
    // nothing below waits, so the pen cannot get between reading memory and writing it
    book.pageIds = this.pages.map((p) => p.id);
    const next = catchBook(this.was, book, stored), before = this.pages;
    for (const k of Object.keys(book)) if (!(k in next)) delete book[k];
    Object.assign(book, next);
    this.was = structuredClone(stored);
    let moved = false;
    for (const [id, rec] of recs) {
      const page = known.get(id);
      if (!page || (page.strokes && page.rev === rec.rev)) continue;
      if (page.strokes) {
        if (this.typing?.page === page && page.base) this.typing.before = contents(catchPage(page.base, { ...page, ...this.typing.before }, rec));
        const old = lookOf(page), sel = this.sel?.page === page && this.sel, typing = this.typing?.page === page && this.typing;
        const now = page.base ? catchPage(page.base, page, rec) : { ...rec, strokes: replay([], page.strokes, rec.strokes), objects: replay([], page.objects, rec.objects) };
        if (!now.background) delete page.background;
        Object.assign(page, { w: now.w, h: now.h, paper: now.paper, tone: now.tone, ...(now.background ? { background: now.background } : {}), ...contents(now) });
        if (sel && !sel.things.every((s) => page.strokes.includes(s) || page.objects.includes(s))) { this.sel = this.crop = null; for (const q of ['#sel', '#selmenu', '#cropmenu']) $(q).hidden = true; } // it was deleted elsewhere
        if (typing && typing.changed && typing.o.text.trim() && !page.objects.includes(typing.o)) page.objects = [...page.objects, typing.o]; // what is being typed stays
        moved ||= lookOf(page) !== old;
        page.rev = rec.rev;
        page.base = baseOf(rec);
      } else { const old = lookOf(page); Object.assign(page, { w: rec.w, h: rec.h, paper: rec.paper, tone: rec.tone }); moved ||= lookOf(page) !== old; }
    }
    const pages = next.pageIds.map((id) => known.get(id) ?? layout.get(id)).filter(Boolean);
    if (pages.map((p) => p.id).join() !== before.map((p) => p.id).join()) {
      this.pages = pages.length ? pages : before;
      moved = true;
      for (const p of this.pages) this.trash.delete(p.id);
      if (this.sel && !this.pages.includes(this.sel.page)) this.deselect();
    }
    if (moved) {
      const z = this.cam.z, y = this.cam.frames[at] && this.cam.y - this.cam.frames[at].y;
      this.cam.layout(this.pages);
      const i = this.pages.indexOf(here);
      if (i >= 0 && y !== undefined) this.cam.y = this.cam.frames[i].y + y; // what is being read stays where it is
      this.cam.z = z;
      this.cam.settle();
    }
    this.sync();
    this.redraw();
    return true;
  }

  // ---------- loading pages as they are needed

  /** The pages on screen and n more each side. */
  around(n) {
    const v = this.cam.visible(), cur = this.cam.current();
    return this.pages.slice(Math.max(0, (v[0] ?? cur) - n), (v.at(-1) ?? cur) + n + 1);
  }

  /** Fills a stub with its record. Safe to call twice. */
  load(page) {
    if (page.strokes) return Promise.resolve();
    if (!this.loading.has(page)) {
      this.loading.set(page, store.getPage(page.id).then((rec) => {
        if (!rec || page.strokes) return;
        Object.assign(page, rec, contents(rec), { base: baseOf(rec) }); // storage is right about all of it: a page with unsaved changes is never let go of
        this.redraw(this.moving);
      }).catch(() => toast('This page could not be opened. Close the notebook and open it again.')).finally(() => this.loading.delete(page)));
    }
    return this.loading.get(page);
  }

  /** A page with its ink, without keeping it in the editor. */
  async full(page) { return page.strokes ? page : { ...await store.getPage(page.id) }; }

  /** Loads what is near, lets go of what is far, and asks for PDF pictures. Never runs while the pen is down. */
  tend() {
    if (this.stroke || !this.book) return;
    const near = this.around(1), keep = new Set([...this.around(FAR), ...this.dirty, ...this.saving, this.sel?.page, this.typing?.page, this.crop?.page]);
    for (const e of [...this.history.done, ...this.history.undone]) keep.add(e.page); // undo holds this ink anyway
    near.forEach((p) => this.load(p));
    for (const p of this.pages) if (p.strokes && !keep.has(p)) p.strokes = p.objects = p.base = null;
    const on = this.cam.visible(), a = this.cam.toWorld(0, 0), b = this.cam.toWorld(this.cam.vw, this.cam.vh);
    const seen = on.map((i) => {
      const f = this.cam.frames[i];
      return { page: this.pages[i], clip: [Math.max(0, a.x - f.x), Math.max(0, a.y - f.y), Math.min(f.w, b.x - f.x), Math.min(f.h, b.y - f.y)] };
    }).filter(({ clip }) => clip[2] > clip[0] && clip[3] > clip[1]);
    const shown = new Set(seen.map((s) => s.page)), rest = near.filter((p) => !shown.has(p)), fit = this.dpr * this.cam.fitZoom();
    this.pics.want(seen, rest, this.moving ? fit : this.dpr * this.cam.z, fit, this.mode);
    if (this.mode !== 'memory') this.backdrop.want(seen, rest, this.dpr * this.cam.z, fit, this.moving);
  }

  /** True when nothing would notice some background work. */
  get quiet() { return !this.stroke && !this.moving && !this.backdrop.working; }

  // ---------- drawing to screen

  resize() {
    if (this.root.hidden) return;
    const r = this.stage.getBoundingClientRect(), dpr = Math.min(3, devicePixelRatio || 1);
    if (!r.width) return;
    const keep = this.cam.vw > 1 ? { i: this.cam.current(), fit: Math.abs(this.cam.z - this.cam.fitZoom()) < 0.01 } : null;
    this.dpr = dpr;
    for (const c of [this.base, this.live]) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
    this.cam.resize(r.width, r.height);
    // Room for the tray on one side and, on wide screens, the hint and pager on the other. Matches styles.css.
    const wide = innerWidth >= 1080 && innerHeight >= 620, side = innerWidth > 640, left = prefs.get('side', 'left') === 'left';
    const tray = wide ? 196 : side ? 108 : 0, rest = wide ? 250 : 0;
    this.cam.inset = { left: left ? tray : rest, right: left ? rest : tray, top: -18, bottom: side ? 0 : 84 }; // -18: paper meets its tabs
    this.cam.foot = wide ? 64 : 124; // for the last Add page, clear of the pager
    this.input.resize();
    if (keep && this.pages.length) { if (keep.fit) this.cam.showPage(keep.i, this.cam.fitZoom()); else this.cam.settle(); }
    this.redraw();
  }

  redraw(moving = false) {
    this.moving = moving;
    if (this.queued) return;
    this.queued = requestAnimationFrame(() => {
      this.queued = 0;
      this.paintBase();
      this.paintLive();
      this.placeSelection();
      this.placeTyping();
      this.placeAdders();
      this.placeWaits();
      this.status();
      this.tend();
    });
  }

  enter(ctx, i) {
    const f = this.cam.frames[i], k = this.dpr * this.cam.z;
    ctx.setTransform(k, 0, 0, k, (f.x - this.cam.x) * k, (f.y - this.cam.y) * k);
  }

  paintBase() {
    const ctx = this.base.getContext('2d'), t0 = performance.now();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.base.width, this.base.height);
    const strokes = this.cam.visible().reduce((n, i) => n + (this.pages[i].strokes?.length ?? 0), 0);
    const cheap = this.moving && (this.cost > SLOW_MS || this.pace.tooMuch(strokes));
    if (this.moving && !cheap) this.pace.frame(t0, strokes);
    for (const i of this.cam.visible()) {
      const page = this.pages[i], f = this.cam.frames[i];
      this.enter(ctx, i);
      if (!page.strokes) { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, page.w, page.h); continue; } // loads in a moment
      if (cheap) { ctx.drawImage(this.proxy(page), 0, 0, page.w, page.h); continue; }
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, page.w, page.h); ctx.clip();
      drawPaper(ctx, page, this.mode);
      if (showsPdf(page, this.mode)) this.backdrop.draw(ctx, page);
      const a = this.cam.toWorld(0, 0), b = this.cam.toWorld(this.cam.vw, this.cam.vh);
      drawInk(ctx, page, { mode: this.mode, hide: this.hidden(i), view: [a.x - f.x, a.y - f.y, b.x - f.x, b.y - f.y], pics: this.pics.of, pale: this.sound.pale });
      ctx.restore();
    }
    if (!cheap) this.cost = performance.now() - t0;
  }

  /** A small bitmap of the page, used only while the paper moves on heavy pages. */
  proxy(page) {
    const pdf = this.backdrop.picture(page), { pale, offset } = this.sound, heard = pale && offset;
    let p = this.proxies.get(page.id);
    if (!p || p.ink !== page.strokes || p.objects !== page.objects || p.pics !== this.pics.rev || p.heard !== heard || p.mode !== this.mode || p.paper !== lookOf(page) || (pdf && p.pdf !== pdf)) {
      p = { ink: page.strokes, objects: page.objects, pics: this.pics.rev, heard, mode: this.mode, paper: lookOf(page), pdf, canvas: pageToCanvas(page, 900, this.mode, p?.canvas, pdf, this.pics.of, pale) };
      this.proxies.delete(page.id);
      this.proxies.set(page.id, p);
      if (this.proxies.size > 5) { const [id, old] = this.proxies.entries().next().value; old.canvas.width = old.canvas.height = 0; this.proxies.delete(id); }
    }
    return p.canvas;
  }

  /** What the live canvas or the text field is showing instead of the base canvas. */
  hidden(i) {
    const page = this.pages[i];
    if (this.sel?.page === page && this.sel.held) return this.sel.ids;
    const o = (this.typing?.page === page && this.typing.o) || (this.crop?.page === page && this.crop.o);
    return o ? new Set([o.id]) : null;
  }

  paintLive() {
    const ctx = this.live.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.live.width, this.live.height);
    const s = this.stroke, z = this.cam.z;
    if (s?.kind === 'ink') {
      const tip = s.builder.tip(new Path2D(s.path), s.ahead), { color, tool } = s.builder.style;
      ctx.save(); // clip to the sheet, as the committed stroke will be
      this.enter(ctx, s.i);
      ctx.beginPath(); ctx.rect(0, 0, s.page.w, s.page.h); ctx.clip();
      ctx.globalAlpha = INKS[tool].alpha;
      ctx.fillStyle = color;
      ctx.fill(tip);
      ctx.restore();
    } else if (s?.kind === 'lasso' && s.poly.length > 2) {
      this.enter(ctx, s.i);
      ctx.beginPath();
      for (let k = 0; k < s.poly.length; k += 2) ctx.lineTo(s.poly[k], s.poly[k + 1]);
      ctx.closePath();
      ctx.fillStyle = 'rgba(212,20,90,.08)'; ctx.fill();
      ctx.strokeStyle = '#d4145a'; ctx.lineWidth = 1.5 / z; ctx.setLineDash([6 / z, 4 / z]); ctx.stroke(); ctx.setLineDash([]);
    }
    if (s?.shown) { // a shape or a strip of tape being drawn
      this.enter(ctx, s.i);
      drawInk(ctx, sheet(s.page, [s.shown]));
    }
    if (this.sel?.held) {
      const { page, things, held } = this.sel, opt = { mode: this.mode, pics: this.pics.of };
      this.enter(ctx, this.pages.indexOf(page));
      if (held.shown) drawInk(ctx, sheet(page, [held.shown]), opt);
      else {
        const to = mover(held), [e, f] = to(0, 0), [a, b] = to(1, 0);
        ctx.transform(a - e, b - f, f - b, a - e, e, f);
        drawInk(ctx, sheet(page, things), opt);
      }
    }
    if (this.marks && this.pages.includes(this.marks.page)) { this.enter(ctx, this.pages.indexOf(this.marks.page)); paintMarks(ctx, this.marks.boxes); }
    if (this.crop) this.paintCrop(ctx);
    if (this.trail.length) this.paintTrail(ctx);
    const h = s?.kind === 'erase' ? s.at : this.hover;
    if (h && (s?.kind === 'erase' || this.tool === 'eraser') && this.mode !== 'compare') {
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.beginPath(); ctx.arc(h.x, h.y, this.tools.eraser.size * z, 0, 7);
      ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fill();
      ctx.strokeStyle = '#22307a'; ctx.lineWidth = 1.5; ctx.stroke();
    }
  }

  /** Shows with the cursor what the mouse would do where it is. */
  point() {
    const want = this.mouse ? this.cursorAt(this.mouse) : '';
    if (want !== this.cursor) this.live.style.cursor = this.cursor = want;
  }

  cursorAt(pt) {
    const { tool, sel, crop, input } = this;
    if (input.pan) return 'grabbing';
    if (input.space || this.mode === 'compare') return 'grab';
    if (crop) {
      const at = crop.grip ? crop.grip.corner : this.cropSpot(pt);
      if (at !== null) return at < 0 ? 'move' : resizing((at % 2 ? 135 : 45) + crop.o.frame.angle);
    }
    const at = sel && ['lasso', 'text'].includes(tool) && (sel.held?.how ?? this.spot(pt));
    if (at) return { move: 'move', turn: sel.held ? 'grabbing' : 'grab', size: resizing(45 + sel.frame.angle), wide: resizing(sel.frame.angle) }[at];
    if (this.stroke) return tool === 'eraser' ? 'none' : tool === 'text' ? 'text' : 'crosshair';
    if (tool === 'laser') return 'crosshair';
    const w = this.cam.toWorld(pt.x, pt.y), i = this.cam.pageAt(w.x, w.y), page = this.pages[i];
    if (!page) return 'grab'; // beside the paper, the mouse moves it
    if (!page.strokes) return 'progress';
    if (tool === 'eraser') return 'none'; // its ring is the cursor
    const { x, y } = this.local(pt, i), over = (...types) => this.topAt(page, x, y, types);
    if (tool === 'lasso') return over(...this.pickable()) ? 'pointer' : 'crosshair';
    if (over('link')) return 'pointer';
    if (tool === 'tape') return over('tape') ? 'pointer' : 'crosshair';
    if (tool !== 'text') return 'crosshair';
    const o = over('tape', 'text');
    return !o ? 'text' : o.type === 'tape' || o.locked ? 'pointer' : 'move';
  }

  // ---------- tools

  start(pt, type, forced) {
    if (this.mode === 'compare') return false;
    this.marks = null;
    const w = this.cam.toWorld(pt.x, pt.y), i = this.cam.pageAt(w.x, w.y);
    const tool = forced ?? this.tool;
    if (this.crop && this.grabCrop(pt)) return true;
    const typed = !!this.typing || (tool === 'text' && !!this.sel), had = !!this.sel;
    if (!this.sel || !['lasso', 'text'].includes(tool) || !this.grab(pt)) this.deselect();
    if (this.sel) return true;
    if (tool === 'laser') {
      this.stroke = { kind: 'laser', at: pt };
      this.trail.push({ x: pt.x, y: pt.y, t: performance.now() });
      this.livesoon();
      return true;
    }
    if (i < 0) return false;
    const page = this.pages[i], f = this.cam.frames[i], x = w.x - f.x, y = w.y - f.y;
    if (!page.strokes) return false; // still loading, and ink must never land on a page we cannot save
    this.stroke = { i, page, before: contents(page), at: pt, from: pt, x0: x, y0: y };
    if (isInk(tool)) {
      const path = new Path2D(), { color, size, dash } = this.tools[tool];
      const builder = new StrokeBuilder({ tool, color, size, dash, layer: this.layer, feel: this.tools.fountain }, type === 'pen', path);
      const rule = this.ruler.edge(pt, INKS[tool].radius(size, 0.5) * this.cam.z), q = rule ? this.local(rule(pt), i) : { x, y };
      builder.add(q.x, q.y, pt.p, pt.t);
      const s = Object.assign(this.stroke, { kind: 'ink', builder, path, ahead: [], rule, rest: pt, since: performance.now() });
      s.timer = setTimeout(() => this.held(s), HOLD_MS);
    } else if (tool === 'eraser') {
      Object.assign(this.stroke, { kind: 'erase', x, y });
      this.erase(x, y);
    } else if (tool === 'tape') {
      this.stroke.kind = 'tape';
    } else if (tool === 'shape') {
      this.stroke.kind = 'draw';
    } else if (tool === 'text') {
      const o = this.topAt(page, x, y, ['tape', 'text']);
      Object.assign(this.stroke, { kind: 'text', typed, o: o?.type === 'text' && !o.locked ? o : null });
    } else {
      Object.assign(this.stroke, { kind: 'lasso', poly: [x, y], had });
    }
    this.livesoon();
    return true;
  }

  get layer() { return this.mode === 'memory' ? 1 : 0; }

  livesoon() {
    this.liveq ??= requestAnimationFrame(() => { this.liveq = null; this.paintLive(); });
  }

  local(pt, i) {
    const w = this.cam.toWorld(pt.x, pt.y), f = this.cam.frames[i];
    return { x: w.x - f.x, y: w.y - f.y };
  }

  move(pts, ahead) {
    const s = this.stroke, last = pts[pts.length - 1];
    if (this.sel?.held) return this.dragSelection(last);
    if (this.crop?.grip) return this.dragCrop(last);
    if (!s) return;
    s.at = last;
    if (s.from && Math.hypot(last.x - s.from.x, last.y - s.from.y) > TAP_PX) s.far = true; // a loop ends where it began, but is no tap
    if (s.kind === 'laser') {
      const t = performance.now();
      for (const pt of pts) this.trail.push({ x: pt.x, y: pt.y, t });
    } else if (s.kind === 'straight') {
      s.shown = makeStroke(s.builder.style, linePoints(...adjust(s.found, s.grip, this.local(last, s.i))));
    } else if (s.kind === 'shape') {
      s.shown = makeObject({ ...s.shown, pts: adjust(s.found, s.grip, this.local(last, s.i)) });
    } else if (s.kind === 'tape') {
      const q = this.local(last, s.i), { size, color } = this.tools.tape;
      if (s.far) s.shown = makeObject({ type: 'tape', layer: this.layer, color, open: false, frame: tapeFrame(...level([s.x0, s.y0, q.x, q.y]), size) });
    } else if (s.kind === 'draw') {
      const q = this.local(last, s.i), { shape, size, color, dash } = this.tools.shape;
      if (s.far) s.shown = makeObject({ type: 'shape', layer: this.layer, shape, pts: between(shape, s.x0, s.y0, q.x, q.y), color, size, ...(dash && { dash }) });
    } else if (s.kind === 'text') {
      if (!s.far || !s.o) return;
      this.stroke = null; // it is a drag, not a tap: pick the text up
      this.backdrop.resume();
      this.select(s.page, [s.o]);
      this.grab(s.from, 'move');
      return this.dragSelection(last);
    } else if (s.kind === 'ink') {
      if (Math.hypot(last.x - s.rest.x, last.y - s.rest.y) > HOLD_PX) { s.rest = last; s.since = performance.now(); }
      if (s.rule) { pts = pts.map(s.rule); ahead = ahead.map(s.rule); }
      for (const pt of pts) { const q = this.local(pt, s.i); s.builder.add(q.x, q.y, pt.p, pt.t); }
      s.ahead = ahead.map((a) => this.local(a, s.i));
    } else if (s.kind === 'erase') {
      for (const pt of pts) { const q = this.local(pt, s.i); this.erase(q.x, q.y); }
    } else {
      const q = this.local(last, s.i);
      s.poly.push(q.x, q.y);
    }
    this.livesoon();
  }

  /** The pen may have come to rest. If what it drew is clearly a shape, show that instead. Runs between events, never in one. */
  held(s) {
    if (this.stroke !== s || s.kind !== 'ink') return;
    const { tool, color, size, dash } = s.builder.style, { pts } = s.builder;
    const left = HOLD_MS - (performance.now() - s.since), ask = left <= 0 && s.tried !== s.since, line = ask && tool === 'marker' && !s.rule && straighten(pts);
    const found = line ? { shape: 'line', pts: [line[0], line[1], line.at(-3), line.at(-2)] } : ask && tool !== 'marker' && recognise(pts);
    if (left <= 0) s.tried = s.since;
    if (!found) { s.timer = setTimeout(() => this.held(s), left > 0 ? left : HOLD_MS); return; }
    if (line) { // it stays highlighter, and its end follows the pen
      Object.assign(s, { kind: 'straight', found, grip: this.local(s.at, s.i), shown: makeStroke(s.builder.style, line) });
      return this.livesoon();
    }
    Object.assign(s, { kind: 'shape', found, grip: this.local(s.at, s.i), shown: makeObject({ type: 'shape', layer: this.layer, shape: found.shape, pts: found.pts, color, size: INKS[tool].radius(size, 0.5) * 2, ...(dash && { dash }) }) });
    this.livesoon();
  }

  erase(x, y) {
    const s = this.stroke, { size, whole } = this.tools.eraser, loose = [];
    const mine = (st) => st.layer === this.layer, rub = (st) => (whole ? [] : rubOut(st, s.x, s.y, x, y, size));
    const objects = s.page.objects.flatMap((o) => {
      if (o.type !== 'shape' || !mine(o) || !touchesShape(o, s.x, s.y, x, y, size)) return [o];
      if (!whole) loose.push(...shapeInk(o).flatMap(rub)); // what is left of it is ink
      return [];
    });
    let hit = objects.length < s.page.objects.length;
    const strokes = s.page.strokes.flatMap((st) => {
      if (!mine(st) || !touches(st, s.x, s.y, x, y, size)) return [st];
      hit = true;
      return rub(st);
    });
    if (hit) { s.page.strokes = [...strokes, ...loose]; s.page.objects = objects; this.redraw(); }
    s.x = x; s.y = y;
  }

  end() {
    const s = this.stroke;
    if (this.sel?.held) return this.dropSelection();
    if (this.crop?.grip) { this.crop.grip = null; return; }
    if (!s) return;
    this.stroke = null;
    clearTimeout(s.timer);
    this.backdrop.resume();
    const tap = s.from && !s.far && s.at.t - s.from.t < TAP_MS;
    const link = tap && s.page && !['lasso', 'erase'].includes(s.kind) && this.topAt(s.page, s.x0, s.y0, ['link']);
    if (link && (s.kind !== 'ink' || s.from.t - (this.inkAt ?? -Infinity) > 1500)) { this.paintLive(); return this.follow(s.page, link); } // straight after other ink, a tap is the dot of an i
    if (tap && s.page && this.sound.on && !['lasso', 'erase'].includes(s.kind) && (s.kind !== 'ink' || s.from.t - (this.inkAt ?? -Infinity) > 1500) && this.hear(s.page, s.x0, s.y0, 4)) return this.paintLive();
    if (s.kind === 'laser') {
      this.trail.push(null); // the next trail does not join this one
    } else if (s.kind === 'ink') {
      // A quick tap on tape peeks under it. Straight after other ink it is the dot of an i instead, unless the tape is shut.
      const tape = tap && this.topAt(s.page, s.x0, s.y0, ['tape']);
      if (tape && (!tape.open || s.from.t - (this.inkAt ?? -Infinity) > 1500)) return this.toggleTape(s.page, tape);
      this.inkAt = s.at.t;
      const drawn = s.builder.finish(), line = drawn.tool === 'marker' && this.tools.marker.auto && !s.rule && straighten(drawn.pts);
      const st = line ? makeStroke(drawn, line, drawn.t, drawn.d) : drawn;
      s.page.strokes = [...s.page.strokes, st];
      this.commit(s.page, s.before);
      if (st.tool === 'marker' || s.page.objects.some((o) => ['text', 'link', 'tape'].includes(o.type) && o.layer === st.layer && overlaps(o.box, st.box))) this.redraw(); // something may lie on top of it
      else { // opaque ink goes straight on top, so a full page never slows the pen
        const ctx = this.base.getContext('2d');
        ctx.save();
        this.enter(ctx, s.i);
        ctx.beginPath(); ctx.rect(0, 0, s.page.w, s.page.h); ctx.clip();
        drawStroke(ctx, st);
        ctx.restore();
        this.paintLive();
      }
    } else if (s.kind === 'straight') {
      const drawn = s.builder.finish();
      this.inkAt = s.at.t;
      s.page.strokes = [...s.page.strokes, makeStroke(drawn, s.shown.pts, drawn.t, drawn.d)];
      this.commit(s.page, s.before);
      this.redraw();
    } else if (s.shown) {
      s.page.objects = [...s.page.objects, s.shown];
      this.commit(s.page, s.before);
      this.redraw();
    } else if (s.kind === 'erase') {
      if (s.page.strokes !== s.before.strokes || s.page.objects !== s.before.objects) this.commit(s.page, s.before);
      this.redraw();
    } else if (s.kind === 'text') {
      if (tap) this.tapText(s.page, s.x0, s.y0, s.typed);
    } else if (s.kind === 'tape' || s.kind === 'draw') {
      const o = this.topAt(s.page, s.x0, s.y0, ['tape']);
      if (o) this.toggleTape(s.page, o); else if (s.kind === 'draw') toast('Drag to draw the shape.');
    } else if (tap || s.poly.length < 6) {
      const o = this.topAt(s.page, s.x0, s.y0, this.pickable());
      if (o?.type === 'tape') this.toggleTape(s.page, o); else if (o) this.select(s.page, [o]); else if (tap && !s.had) this.offerPaste(s.at);
      this.paintLive();
    } else {
      const mine = (st) => st.layer === this.layer && !st.locked;
      const inside = [...s.page.strokes.filter((st) => mine(st) && caught(st, s.poly)), ...s.page.objects.filter((o) => mine(o) && caughtObject(o, s.poly))];
      const { skip } = this.tools.lasso, found = inside.filter((it) => !skip.includes(kindOf(it))), { page } = s;
      if (found.length) this.select(page, found);
      else if (inside.length) toast('The lasso is set to leave that alone.', 'Pick it up', () => {
        this.tools.lasso.skip = skip.filter((k) => !inside.some((it) => kindOf(it) === k));
        this.saveTools();
        if (this.tool === 'lasso' && this.pages.includes(page) && inside.every((it) => page.strokes.includes(it) || page.objects.includes(it))) { this.select(page, inside); this.redraw(); }
      });
      this.paintLive();
    }
  }

  cancel() {
    const s = this.stroke;
    this.stroke = null;
    clearTimeout(s?.timer);
    this.backdrop.resume();
    if (this.sel?.held) this.sel.held = null;
    if (this.crop) this.crop.grip = null;
    if (s?.page) Object.assign(s.page, s.before);
    if (s?.kind === 'laser') this.trail.push(null);
    this.redraw();
  }

  /** What a tap with the lasso finds, topmost first. Tape always answers, since a tap only peeks under it. */
  pickable() { return ['link', 'tape', 'text', 'shape', 'image'].filter((t) => t === 'tape' || !this.tools.lasso.skip.includes(t)); }

  /** The topmost object of these types under a point, for the view being shown. types run front to back. */
  topAt(page, x, y, types) {
    for (const type of types) {
      const o = page.objects.findLast((q) => q.type === type && q.layer === this.layer && hits(q, x, y, ({ shape: 10, link: 15 }[type] ?? 4) / this.cam.z));
      if (o) return o;
    }
    return null;
  }

  /** With the player open, a tap on ink plays what was said when it was written. near is in CSS pixels. */
  hear(page, x, y, near) {
    const st = page.strokes.findLast((q) => q.layer === this.layer && touches(q, x, y, x, y, near / this.cam.z));
    return !!st && this.sound.hear(st);
  }

  toggleTape(page, o) { this.replace(page, [o], [makeObject({ ...o, open: !o.open })]); this.redraw(); }

  /** With the text tool. The tap that ends one text box does not start another. */
  tapText(page, x, y, typed) {
    const o = this.topAt(page, x, y, ['tape', 'text']);
    if (o?.type === 'tape') this.toggleTape(page, o);
    else if (o?.locked) this.select(page, [o]);
    else if (o || !typed) this.type(page, o, x, y);
  }

  /** A finger tap while fingers move the page: it can still peek under tape, and place or end text. */
  fingerTap(pt) {
    const w = this.cam.toWorld(pt.x, pt.y), i = this.cam.pageAt(w.x, w.y), page = this.pages[i], typed = !!this.typing || (this.tool === 'text' && !!this.sel);
    if (this.tool === 'text') this.deselect(); else this.finishTyping();
    if (this.marks) { this.marks = null; this.paintLive(); }
    if (!page?.objects || this.mode === 'compare') return;
    const q = this.local(pt, i), link = this.topAt(page, q.x, q.y, ['link']);
    if (link) return this.follow(page, link);
    if (this.tool === 'text') return this.tapText(page, q.x, q.y, typed);
    const o = this.topAt(page, q.x, q.y, ['tape']);
    if (o) this.toggleTape(page, o); else if (this.sound.on) this.hear(page, q.x, q.y, 14); // a finger is wide, and a word is mostly gaps
  }

  // ---------- links

  /** Goes where a link leads. */
  async follow(page, { to }) {
    if (to.url) return openWeb(to.url);
    const from = this.pages.indexOf(page), i = this.pages.findIndex((p) => p.id === to.page);
    if (i >= 0) { this.go(i); return toast(`Page ${i + 1}.`, 'Go back', () => this.go(from)); }
    const there = await store.getPage(to.page), book = there && (await store.allNotebooks()).find((b) => b.id === there.notebookId);
    if (!book?.pageIds.includes(to.page)) return toast('That page was deleted. Pick the link up with the lasso to change it.');
    if (book.deletedAt) return toast(`That page is in ${book.title}, which is in the bin. Put it back to open the link.`);
    this.onJump(book, { page: to.page });
  }

  /** Asks where a link should lead. old is its current target. Resolves to { url } or { page }, or null. */
  askLink(old = null) {
    const d = $('#linker'), no = $('#linkno'), url = $('#linkurl'), view = $('#linkview'), n = this.pages.length, at = this.pages.findIndex((p) => p.id === old?.page);
    let kind = old?.url || (n === 1 && !old) ? 'web' : 'page', turn;
    $('#linktitle').textContent = old ? 'Change link' : 'Add a link';
    $('#linkyes').innerHTML = old ? label('check', 'Save link') : label('linkto', 'Add link');
    no.max = n;
    no.value = (at >= 0 ? at : Math.min(this.cam.current() + 1, n - 1)) + 1;
    url.value = old?.url ?? '';
    const look = async () => { // shows the page, so that nobody has to remember its number
      const page = this.pages[+no.value - 1], mine = (turn = {});
      view.hidden = !page;
      const full = page && await this.full(page);
      if (!full?.strokes || turn !== mine) return;
      const pdf = showsPdf(full, 'notes') ? await this.backdrop.render(full, 320 / full.w).catch(() => null) : null;
      if (turn === mine && d.open) pageToCanvas(full, 320, 'notes', view, pdf);
      if (pdf) pdf.width = pdf.height = 0;
    };
    const show = () => { $('#linkpage').hidden = kind !== 'page'; $('#linkweb').hidden = kind !== 'web'; no.disabled = kind !== 'page'; url.disabled = kind !== 'web'; };
    const box = $('#linkkind');
    box.replaceChildren(box.firstElementChild, ...[...choice('', [['page', 'A page here'], ['web', 'A web address']], kind, (v) => { kind = v; show(); }).children].slice(1));
    show();
    no.oninput = look;
    url.oninput = () => url.setCustomValidity('');
    return new Promise((ok) => {
      let out = null;
      $('#linkcancel').onclick = () => d.close();
      $('#linkyes').onclick = () => { if (kind === 'web' && url.value.trim() && !webAddress(url.value)) url.setCustomValidity('Type a web address, such as example.com.'); };
      d.querySelector('form').onsubmit = (e) => { e.preventDefault(); out = kind === 'web' ? { url: webAddress(url.value) } : { page: this.pages[+no.value - 1].id }; d.close(); };
      d.onclose = () => { turn = null; view.width = view.height = 0; ok(out); };
      d.showModal();
      look();
    });
  }

  /** Links the selection, or changes the one link in it. */
  async linkSelection() {
    const sel = this.sel, { page, things, frame } = sel, old = things.length === 1 && things[0].type === 'link' ? things[0] : null, to = await this.askLink(old?.to);
    if (!to || this.sel !== sel) return;
    if (old) { this.swap(page, things, [makeObject({ ...old, to })]); return this.redraw(); }
    const w = frame.angle ? frame.w : Math.max(10, Math.min(frame.w, page.w - frame.x - 20)); // its arrow must stay on the page
    const link = makeObject({ type: 'link', layer: this.layer, to, color: LINK_COLOUR, frame: { ...frame, w } });
    this.addThings(page, [link]);
    this.select(page, [...things, link]); // so that both can be moved together
  }

  // ---------- bookmarks and the outline

  /** The bookmark on a page, as opposed to a heading that came with its PDF. */
  bookmark(page) { return this.book.outline.find((e) => e.pageId === page.id && e.level === 0); }

  setOutline(outline) {
    this.book.outline = outline;
    this.touch();
    this.sync();
  }

  /** One tap bookmarks the page and offers to name it. On a page that has one, it only offers. */
  markPage(at) {
    const page = this.pages[this.cam.current()], had = this.bookmark(page), box = el('div', 'inkmenu marking'), name = el('label', '', 'Bookmark name'), field = el('input');
    if (!had) this.setOutline([...this.book.outline, { title: '', pageId: page.id, level: 0 }]);
    Object.assign(field, { maxLength: 120, autocomplete: 'off', placeholder: `Page ${this.pages.indexOf(page) + 1}`, value: had?.title ?? '' });
    field.oninput = () => this.setOutline(this.book.outline.map((e) => (e.pageId === page.id && e.level === 0 ? { ...e, title: field.value.trim() } : e)));
    field.onkeydown = (e) => e.key === 'Enter' && menu.close();
    name.append(field);
    box.append(name, item('trash', 'Remove bookmark', () => this.dropEntry(this.bookmark(page))));
    menu.open(at, box);
  }

  dropEntry(entry) {
    const was = this.book.outline;
    this.setOutline(was.filter((e) => e !== entry));
    toast(entry.level ? 'Heading removed.' : 'Bookmark removed.', 'Undo', () => this.book && this.setOutline([...this.book.outline, entry]));
  }

  showTab(tab) {
    this.tab = tab;
    for (const b of $('#panel').querySelectorAll('[data-tab]')) b.ariaPressed = b.dataset.tab === tab;
    $('#thumbs').hidden = tab !== 'pages';
    $('#outline').hidden = tab !== 'outline';
    if (tab === 'pages') { this.drawPagesPanel(); $('#thumbs').children[this.cam.current()]?.scrollIntoView({ block: 'center' }); } else this.drawOutline();
  }

  drawOutline() {
    const box = $('#outline');
    if ($('#panel').hidden || box.hidden) return;
    this.outlined = [this.pages, this.book.outline];
    const list = listOutline(this.book.outline, this.pages), nameOf = ({ entry, i }) => entry.title || `Page ${i + 1}`;
    if (!list.length) return box.replaceChildren(el('p', '', 'No bookmarks yet. Tap the ribbon at the top, or Bookmark this page in More.'));
    this.rows = list.map((row) => {
      const { entry, i } = row, line = el('div', 'entry'), go = el('button', 'goes'), more = el('button', 'dots2');
      line.style.setProperty('--in', Math.max(0, entry.level - 1));
      if (!entry.level) go.innerHTML = icon('mark', 20);
      go.append(el('span', '', nameOf(row)), el('small', '', String(i + 1)));
      go.onclick = () => this.go(i);
      more.innerHTML = icon('more', 20);
      more.ariaLabel = `More for ${nameOf(row)}`;
      more.onclick = () => {
        const menuBox = el('div', 'more');
        menuBox.append(item('edit', 'Rename', async () => {
          const title = await ask({ title: 'Rename', value: entry.title, hint: `Page ${i + 1}`, yes: ['check', 'Save'] });
          if (title !== null) this.setOutline(this.book.outline.map((e) => (e === entry ? { ...e, title } : e)));
        }), item('trash', 'Remove', () => this.dropEntry(entry)));
        menu.open(more, menuBox);
      };
      line.append(go, more);
      return { i, line };
    });
    box.replaceChildren(...this.rows.map((r) => r.line));
    this.markRow(this.cam.current());
  }

  /** Shows which part of the outline is on screen: the last entry at or before this page. */
  markRow(i) {
    if ($('#panel').hidden || $('#outline').hidden) return;
    const here = this.rows?.findLast((r) => r.i <= i);
    for (const r of this.rows ?? []) r.line.toggleAttribute('data-on', r === here);
  }

  paintTrail(ctx) {
    const now = performance.now();
    while (this.trail.length && (!this.trail[0] || now - this.trail[0].t > FADE_MS)) this.trail.shift();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.lineCap = 'round';
    for (const [color, wide] of [['#ff2d5566', 13], ['#ff2d55', 6], ['#ffffff', 2]]) {
      ctx.strokeStyle = color;
      this.trail.forEach((p, i) => {
        if (!p) return;
        const a = this.trail[i - 1] ?? p;
        ctx.lineWidth = wide * (1 - (now - p.t) / FADE_MS);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(p.x, p.y + 0.01); ctx.stroke();
      });
    }
    if (this.trail.length) this.livesoon();
  }

  commit(page, before) {
    this.history.push({ type: 'ink', page, before, after: contents(page) });
    this.touch(page);
    this.sync();
  }

  /** Lays the pages out again after one changed its size, or the list changed. */
  relay(page) {
    this.cam.layout(this.pages);
    if (page) this.cam.showPage(this.pages.indexOf(page), Math.min(this.cam.z, this.cam.fitZoom()));
    this.cam.settle();
  }

  undo() { this.step('undo'); }
  redo() { this.step('redo'); }
  step(way) {
    if (this.stroke) return;
    this.deselect();
    const entry = this.history[way]((e, state) => {
      const from = way === 'undo' ? e.after : e.before; // only this entry's own change is repeated: ink from elsewhere stays
      if (e.type === 'ink') Object.assign(e.page, { strokes: replay(from.strokes, state.strokes, e.page.strokes), objects: replay(from.objects, state.objects, e.page.objects) });
      else if (e.type === 'pages') {
        state = this.pages.length === from.length && this.pages.every((p, i) => p === from[i]) ? state : replay(from, state, this.pages);
        if (!state.length) state = this.pages;
        this.pages = state;
      } else Object.assign(e.page, state);
      if (e.type === 'pages' || state.w) this.relay();
      if (e.type === 'pages') { this.trash = new Set([...e.before, ...e.after].filter((p) => !state.includes(p)).map((p) => p.id)); state.forEach((p) => p.strokes && this.dirty.add(p)); } // a page without ink in memory is already saved
      this.touch(e.page);
    });
    if (!entry) return;
    const i = this.pages.indexOf(entry.page);
    if (i >= 0 && !this.cam.visible().includes(i)) this.cam.showPage(i);
    this.sync();
    this.redraw();
  }

  // ---------- selection

  select(page, things) {
    const [x0, y0, x1, y1] = unionBounds(things.map((s) => s.box)), only = things.length === 1 ? things[0] : null;
    this.sel = { page, things, ids: new Set(things.map((s) => s.id)), frame: only?.frame ?? { x: x0, y: y0, w: x1 - x0, h: y1 - y0, angle: 0 }, wide: only?.type === 'text', held: null };
    const locked = !!only?.locked, free = ['unlock', 'duplicate', 'copy'];
    $('#sel').classList.toggle('words', this.sel.wide);
    $('#sel').classList.toggle('locked', locked);
    for (const b of $('#selmenu').querySelectorAll(':scope > button')) b.hidden = (b.dataset.for && b.dataset.for !== only?.type) || (locked ? !free.includes(b.dataset.act) : b.dataset.act === 'unlock');
    $('#selmenu .inks').hidden = locked || !things.some(canDye);
    this.placeSelection();
  }

  /** Lets go of whatever is being worked on: a selection, a crop or typing. */
  deselect() {
    this.finishTyping();
    this.finishCrop();
    this.sel = null;
    $('#sel').hidden = $('#selmenu').hidden = true;
  }

  /** The selection's frame on screen, in CSS pixels, with a little room round it. */
  selScreen() {
    const { page, frame: q, held } = this.sel, f = this.cam.frames[this.pages.indexOf(page)], z = this.cam.z, k = held?.k ?? 1, now = held?.shown?.frame ?? q;
    const [cx, cy] = mover(held ?? {})(now.x + now.w / 2, now.y + now.h / 2), c = this.cam.toScreen(f.x + cx, f.y + cy);
    return { x: c.x, y: c.y, w: now.w * z * k + 12, h: now.h * z * k + 12, angle: q.angle + (held?.a ?? 0) };
  }

  placeSelection() {
    if (this.crop) return this.placeCrop();
    if (!this.sel) return;
    const s = this.selScreen(), box = $('#sel');
    box.hidden = false;
    Object.assign(box.style, { left: s.x - s.w / 2 + 'px', top: s.y - s.h / 2 + 'px', width: s.w + 'px', height: s.h + 'px', transform: `rotate(${s.angle}deg)` });
    this.placeBar($('#selmenu'), s, !!this.sel.held);
  }

  /** Puts a bar above a turned box, or below it when there is no room. */
  placeBar(bar, { x, y, w, h, angle }, hide = false) {
    bar.hidden = hide;
    if (hide) return;
    const q = corners({ x: x - w / 2, y: y - h / 2, w, h, angle }), knob = mover({ a: angle, dx: x, dy: y })(0, h / 2 + KNOB + 16);
    const top = Math.min(...q.map((c) => c[1]), knob[1] - 16), low = Math.max(...q.map((c) => c[1]), knob[1]), wide = bar.offsetWidth;
    bar.style.left = clamp(x - wide / 2, 8, Math.max(8, this.cam.vw - wide - 8)) + 'px';
    bar.style.top = (top > 64 ? top - 58 : Math.min(low + 12, this.cam.vh - 60)) + 'px';
  }

  /** What a point takes hold of in the selection: a handle if one is near, else anywhere inside. Null outside it, or when it is locked. */
  spot(pt) {
    const { things, wide } = this.sel, s = this.selScreen(), [u, v] = mover({ a: -s.angle })(pt.x - s.x, pt.y - s.y);
    const spots = [['size', s.w / 2, s.h / 2], ['turn', 0, s.h / 2 + KNOB], ...(wide ? [['wide', s.w / 2 + 20, 0]] : [])];
    const [near] = spots.map(([how, x, y]) => [how, Math.hypot(u - x, v - y)]).filter((h) => h[1] < 24).sort((a, b) => a[1] - b[1]);
    return things[0].locked ? null : near?.[0] ?? (Math.abs(u) > s.w / 2 + 8 || Math.abs(v) > s.h / 2 + 8 ? null : 'move');
  }

  grab(pt, how = this.spot(pt)) {
    if (!how) return false;
    const { page, frame, things } = this.sel, [x, y] = corners(frame)[0];
    this.sel.held = { how, dx: 0, dy: 0, k: 1, a: 0, ...(how === 'turn' ? { ox: frame.x + frame.w / 2, oy: frame.y + frame.h / 2 } : { ox: x, oy: y }), from: this.local(pt, this.pages.indexOf(page)), o: how === 'wide' ? things[0] : null };
    this.redraw();
    return true;
  }

  dragSelection(pt) {
    const { page, held: h, frame } = this.sel, p = this.local(pt, this.pages.indexOf(page)), dx = p.x - h.from.x, dy = p.y - h.from.y, [u, v] = mover({ a: -frame.angle })(dx, dy);
    if (h.how === 'move') {
      if (this.tool === 'text' && !h.far && Math.hypot(dx, dy) * this.cam.z <= TAP_PX) return; // it may yet be a tap, to edit it
      Object.assign(h, { dx, dy, far: true });
    }
    if (h.how === 'size') h.k = clamp(1 + (u * frame.w + v * frame.h) / (frame.w ** 2 + frame.h ** 2), 0.15, 8);
    if (h.how === 'wide') h.shown = this.fitText({ ...h.o, frame: sized(frame, clamp(frame.w + u, h.o.style.size * 2, page.w * 1.5), frame.h) });
    if (h.how === 'turn') {
      const turn = (q) => Math.atan2(q.y - h.oy, q.x - h.ox) * 180 / Math.PI, to = frame.angle + turn(p) - turn(h.from), near = Math.round(to / 45) * 45;
      h.a = (Math.abs(to - near) < 4 ? near : to) - frame.angle;
    }
    this.livesoon();
    this.placeSelection();
  }

  dropSelection() {
    const { page, things, held } = this.sel;
    this.sel.held = null;
    if (held.shown) this.swap(page, things, [held.shown]);
    else if (held.k !== 1 || held.a || held.dx || held.dy) this.swap(page, things, things.map((s) => transformThing(s, held)));
    else if (held.how === 'move' && this.tool === 'text' && this.sel.wide) return this.type(page, things[0]);
    this.redraw();
  }

  /** Replaces strokes and objects one for one, in place, as a single undo step. */
  replace(page, old, fresh) {
    const map = new Map(old.map((s, i) => [s.id, fresh[i]])), before = contents(page), put = (list) => list.map((s) => map.get(s.id) ?? s);
    Object.assign(page, { strokes: put(before.strokes), objects: put(before.objects) });
    this.commit(page, before);
  }

  swap(page, old, fresh) { this.replace(page, old, fresh); this.select(page, fresh); }

  addThings(page, things) {
    things = things.map((s) => (s.locked ? lockText(s, false) : s)); // a copy is there to be moved
    const before = contents(page), add = sheet(page, things);
    Object.assign(page, { strokes: [...before.strokes, ...add.strokes], objects: [...before.objects, ...add.objects] });
    this.commit(page, before);
    this.setTool('lasso');
    this.select(page, things);
    this.redraw();
  }

  act(what, arg) {
    if (!this.sel) return;
    const { page, things, ids } = this.sel;
    if (things[0].locked && !['unlock', 'copy', 'duplicate'].includes(what)) return toast('This text is locked. Unlock it first.');
    if (what === 'lock' || what === 'unlock') this.swap(page, things, [lockText(things[0], what === 'lock')]);
    if (what === 'copy') {
      this.clip = things;
      const words = things.filter((s) => s.type === 'text').map((s) => s.text).join('\n');
      navigator.clipboard?.writeText(words || 'Copied in Ink Twice').catch(() => {}); // so a picture copied earlier elsewhere is not pasted instead
      toast('Copied. Tap Paste in the tray, on any page.');
    }
    if (what === 'duplicate') this.addThings(page, things.map((s) => transformThing(s, { dx: 16, dy: 16 })));
    if (what === 'color') { this.swap(page, things, things.map((s) => dye(s, arg))); this.redraw(); }
    if (what === 'mix') this.mixSelection(things.find(canDye));
    if (what === 'link') this.linkSelection();
    if (what === 'follow') { this.deselect(); this.follow(page, things[0]); }
    if (what === 'edit') this.type(page, things[0]);
    if (what === 'crop') this.startCrop(page, things[0]);
    if (what === 'delete') {
      const before = contents(page), rest = (list) => list.filter((s) => !ids.has(s.id));
      Object.assign(page, { strokes: rest(before.strokes), objects: rest(before.objects) });
      this.commit(page, before);
      this.deselect();
      this.redraw();
    }
  }

  /** Pastes what was copied here, at a screen point or in the middle. */
  paste(at = null) {
    if (!this.clip || this.mode === 'compare') return;
    this.deselect();
    const spot = at ?? { x: this.cam.vw / 2, y: this.cam.vh / 2 }, w = this.cam.toWorld(spot.x, spot.y), under = at ? this.cam.pageAt(w.x, w.y) : -1, i = under < 0 ? this.cam.current() : under, page = this.pages[i];
    if (!page.strokes) return;
    const box = unionBounds(this.clip.map((s) => s.box));
    const mid = this.local(spot, i);
    const dx = clamp(mid.x, 40, page.w - 40) - (box[0] + box[2]) / 2, dy = clamp(mid.y, 40, page.h - 40) - (box[1] + box[3]) / 2;
    this.addThings(page, this.clip.map((s) => transformThing({ ...s, layer: this.layer }, { dx, dy })));
  }

  // ---------- typing

  fitText(o) {
    const fit = makeObject(o);
    return makeObject({ ...fit, frame: sized(fit.frame, fit.frame.w, textHeight(fit)) });
  }

  /** Opens a text box, or a new one where the page was tapped. The field must get focus inside the tap, or iPadOS keeps its keyboard away. */
  type(page, o, x = 0, y = 0) {
    this.deselect();
    if (this.tool !== 'text') this.setTool('text');
    const before = contents(page), { color, size, bold, align, font } = this.tools.text;
    if (o) { Object.assign(this.tools.text, { font: 'sans' }, o.style); this.sync(); }
    else {
      const left = clamp(x, 8, Math.max(8, page.w - 88));
      o = this.fitText({ type: 'text', layer: this.layer, text: '', frame: { x: left, y: y - size * LINE / 2, w: clamp(page.w - left - 24, 80, 320), h: size, angle: 0 }, style: { color, size, bold, align, font } });
    }
    this.typing = { page, o, before };
    const field = $('#typing');
    field.value = o.text;
    field.hidden = false;
    this.placeTyping();
    field.focus({ preventScroll: true });
    this.redraw();
  }

  /** Puts what is typed on the page at every key, so that it is saved even if the app is closed mid-word. Undo sees one step, at the end. */
  retype(change) {
    const t = this.typing, was = t.o, at = t.page.objects.indexOf(was);
    t.o = this.fitText({ ...was, ...change });
    const rest = at < 0 ? [...t.page.objects] : t.page.objects.toSpliced(at, 1);
    if (t.o.text.trim()) rest.splice(at < 0 ? rest.length : at, 0, t.o);
    t.page.objects = rest;
    t.changed = true;
    this.touch(t.page);
    this.placeTyping();
  }

  placeTyping() {
    const t = this.typing;
    if (!t) return;
    const { frame, style } = t.o, f = this.cam.frames[this.pages.indexOf(t.page)], [x, y] = corners(frame)[0], p = this.cam.toScreen(f.x + x, f.y + y);
    const mid = this.cam.toScreen(f.x + frame.x + frame.w / 2, f.y + frame.y + frame.h / 2), z = this.cam.z;
    this.placeBar($('#typebar'), { x: mid.x, y: mid.y, w: frame.w * z + 12, h: frame.h * z + 12, angle: frame.angle });
    Object.assign($('#typing').style, { transform: `translate(${p.x}px, ${p.y}px) rotate(${frame.angle}deg) scale(${this.cam.z})`, width: frame.w + 'px', height: frame.h + 'px', fontFamily: fontFor(style).css, fontSize: style.size + 'px', fontWeight: style.bold ? 700 : 400, textAlign: style.align === 'centre' ? 'center' : style.align, color: style.color });
  }

  /** The bar over a text box being typed in. Dragging Move takes the box along, and a tap on it gives the box its handles. */
  buildTypeBar() {
    const bar = $('#typebar'), grip = el('button'), lock = el('button');
    let held = null, dragged = false;
    grip.innerHTML = label('move', 'Move');
    grip.className = 'grip';
    lock.innerHTML = label('lock', 'Lock');
    bar.append(grip, lock);
    bar.addEventListener('mousedown', (e) => e.preventDefault()); // keeps the keyboard up
    grip.onpointerdown = (e) => {
      if (!this.typing || held || (e.pointerType === 'touch' && this.input.palm(e))) return;
      grip.setPointerCapture(e.pointerId);
      held = { id: e.pointerId, x: e.clientX, y: e.clientY, frame: this.typing.o.frame };
      dragged = false;
    };
    grip.onpointermove = (e) => {
      if (held?.id !== e.pointerId || !this.typing) return;
      const dx = e.clientX - held.x, dy = e.clientY - held.y, { frame: f } = held, z = this.cam.z;
      if (!dragged && Math.hypot(dx, dy) <= TAP_PX) return;
      dragged = true;
      this.retype({ frame: { ...f, x: f.x + dx / z, y: f.y + dy / z, h: this.typing.o.frame.h } });
    };
    grip.onpointerup = grip.onpointercancel = (e) => { if (held?.id === e.pointerId) held = null; };
    const pick = (then) => () => {
      if (dragged) { dragged = false; return; }
      const { page, o } = this.typing;
      this.finishTyping();
      if (page.objects.includes(o)) { this.select(page, [o]); then?.(); }
    };
    grip.onclick = pick();
    lock.onclick = (e) => { dragged = false; pick(() => this.act('lock'))(e); };
  }

  finishTyping() {
    const t = this.typing;
    if (!t) return;
    this.typing = null;
    $('#typing').hidden = $('#typebar').hidden = true;
    scrollTo(0, 0); // iPadOS may have pushed the app up for its keyboard
    const was = t.before.objects, same = t.page.objects.length === was.length && t.page.objects.every((o, i) => o === was[i]);
    if (t.changed) { if (same) t.page.objects = was; else this.commit(t.page, t.before); }
    this.redraw();
  }

  // ---------- pictures

  /** Takes pictures and PDFs that are dropped on the page or pasted. */
  takeFiles() {
    const has = (e) => [...e.dataTransfer?.items ?? []].some((i) => i.kind === 'file');
    this.root.addEventListener('dragover', (e) => { if (has(e)) e.preventDefault(); });
    this.root.addEventListener('drop', (e) => {
      if (!has(e)) return;
      e.preventDefault();
      const f = e.dataTransfer.files[0], r = this.input.rect;
      if (f) isPdf(f) ? this.insertPdf(f) : this.addPicture(f, { x: e.clientX - r.left, y: e.clientY - r.top });
    });
    document.addEventListener('paste', (e) => {
      if (this.root.hidden || e.target.matches?.('input,textarea') || document.querySelector('dialog[open]')) return;
      clearTimeout(this.pasting);
      const f = [...e.clipboardData?.files ?? []].find((q) => q.type.startsWith('image/'));
      e.preventDefault();
      if (f) this.addPicture(f); else this.paste();
    });
  }

  /** The Paste button: a picture copied anywhere, or else what was copied here. iPadOS asks first, so nothing may be awaited before the read. */
  async pasteAny(at = null) {
    if (this.mode === 'compare') return;
    const book = this.book;
    let file = null, failed = false;
    try {
      for (const it of await navigator.clipboard.read()) {
        const type = it.types.find((t) => t.startsWith('image/'));
        if (type && !file) file = new File([await it.getType(type)], 'Pasted picture', { type });
      }
    } catch { failed = true; }
    if (this.book !== book) return;
    if (file) return this.addPicture(file, at);
    if (this.clip) return this.paste(at);
    toast(failed ? 'Nothing was pasted. Copy a picture, tap Paste again, and allow it if you are asked.' : 'There is no picture to paste. Copy one in Photos or on a web page first.');
  }

  /** A tap on empty paper with the lasso. at is a screen point on the stage. */
  offerPaste(at) {
    const r = this.input.rect, x = r.left + at.x, y = r.top + at.y;
    menu.open({ getBoundingClientRect: () => new DOMRect(x + 50, y, 0, 0), closest: () => null, contains: () => false }, item('paste', 'Paste here', () => this.pasteAny(at)));
  }

  /** Stores a picture, then puts it on the page at a screen point, or in the middle. */
  async addPicture(chosen, at = null) {
    if (this.mode === 'compare') return toast('Open Notes or From memory to add a picture.');
    const book = this.book, got = await withProgress('Adding a picture', () => takePicture(chosen));
    if (!got) return;
    try { await store.save({ files: [got.file] }); } catch (e) { return toast(unsaved(e, 'this picture')); }
    if (this.book !== book || this.mode === 'compare') return;
    const spot = at ?? { x: this.cam.vw / 2, y: this.cam.vh / 2 }, w0 = this.cam.toWorld(spot.x, spot.y), under = this.cam.pageAt(w0.x, w0.y), i = under < 0 ? this.cam.current() : under, page = this.pages[i];
    await this.load(page);
    if (!page.objects || this.book !== book) return;
    this.deselect();
    const k = Math.min(1, (page.w * 0.6) / got.w, (page.h * 0.5) / got.h), w = got.w * k, h = got.h * k, q = this.local(spot, i);
    const x = clamp(q.x - w / 2, 0, page.w - w), y = clamp(q.y - h / 2, 0, page.h - h);
    this.addThings(page, [makeObject({ type: 'image', layer: this.layer, fileId: got.file.id, crop: [0, 0, 1, 1], frame: { x, y, w, h, angle: 0 } })]);
  }

  startCrop(page, o) {
    this.deselect();
    this.crop = { page, was: o, o, grip: null };
    this.placeCrop();
    this.redraw();
  }

  finishCrop(keep = true) {
    const c = this.crop;
    if (!c) return;
    this.crop = null;
    $('#cropmenu').hidden = true;
    if (keep && c.o.crop.some((v, i) => v !== c.was.crop[i])) this.replace(c.page, [c.was], [c.o]);
    this.redraw();
    return c.page.objects.find((o) => o.id === (keep ? c.o : c.was).id);
  }

  /** Ends a crop and leaves the picture selected. */
  endCrop(keep) {
    const { page } = this.crop, o = this.finishCrop(keep);
    if (o) this.select(page, [o]);
  }

  placeCrop() {
    const { page, o } = this.crop, { frame: q } = cropTo(o, [0, 0, 1, 1]), f = this.cam.frames[this.pages.indexOf(page)], z = this.cam.z, c = this.cam.toScreen(f.x + q.x + q.w / 2, f.y + q.y + q.h / 2);
    this.placeBar($('#cropmenu'), { x: c.x, y: c.y, w: q.w * z + 12, h: q.h * z + 12, angle: q.angle });
  }

  /** A screen point as fractions of the whole picture. */
  onPicture(pt) {
    const { page, o } = this.crop, { frame: q } = cropTo(o, [0, 0, 1, 1]), p = this.local(pt, this.pages.indexOf(page));
    const [x, y] = mover({ a: -q.angle, ox: q.x + q.w / 2, oy: q.y + q.h / 2 })(p.x, p.y);
    return [(x - q.x) / q.w, (y - q.y) / q.h];
  }

  /** What a point takes hold of in a crop: a corner, 0 to 3, or -1 for the middle, which slides the window over the picture. Null outside it. */
  cropSpot(pt) {
    const { page, o } = this.crop, f = this.cam.frames[this.pages.indexOf(page)], [u, v] = this.onPicture(pt), [x0, y0, x1, y1] = o.crop;
    const far = corners(o.frame).map(([x, y]) => { const c = this.cam.toScreen(f.x + x, f.y + y); return Math.hypot(c.x - pt.x, c.y - pt.y); }), least = Math.min(...far);
    return least <= 26 ? far.indexOf(least) : u > x0 && u < x1 && v > y0 && v < y1 ? -1 : null;
  }

  grabCrop(pt) {
    const corner = this.cropSpot(pt), [u, v] = this.onPicture(pt);
    if (corner === null) return false;
    this.crop.grip = { corner, u, v, crop: this.crop.o.crop };
    return true;
  }

  dragCrop(pt) {
    const { grip: g, o } = this.crop, [u, v] = this.onPicture(pt), c = [...g.crop], du = u - g.u, dv = v - g.v, least = 0.05;
    if (g.corner < 0) {
      const x = clamp(du, -c[0], 1 - c[2]), y = clamp(dv, -c[1], 1 - c[3]);
      c[0] += x; c[2] += x; c[1] += y; c[3] += y;
    } else {
      if (g.corner === 0 || g.corner === 3) c[0] = clamp(c[0] + du, 0, c[2] - least); else c[2] = clamp(c[2] + du, c[0] + least, 1);
      if (g.corner < 2) c[1] = clamp(c[1] + dv, 0, c[3] - least); else c[3] = clamp(c[3] + dv, c[1] + least, 1);
    }
    this.crop.o = cropTo(o, c);
    this.livesoon();
  }

  /** The whole picture, faint, with the part that stays on top of it. */
  paintCrop(ctx) {
    const { page, o } = this.crop, i = this.pages.indexOf(page), z = this.cam.z;
    this.enter(ctx, i);
    ctx.globalAlpha = 0.35;
    const bare = (q) => drawInk(ctx, sheet({ tone: page.tone }, [q]), { mode: this.mode, pics: this.pics.of });
    const whole = cropTo(o, [0, 0, 1, 1]);
    ctx.save();
    ctx.globalAlpha = 1;
    bare(whole);
    ctx.beginPath();
    corners(whole.frame).forEach(([x, y]) => ctx.lineTo(x, y));
    ctx.fillStyle = '#ffffffb3';
    ctx.fill();
    ctx.restore();
    ctx.globalAlpha = 1;
    bare(o);
    ctx.beginPath();
    corners(o.frame).forEach(([x, y]) => ctx.lineTo(x, y));
    ctx.closePath();
    ctx.strokeStyle = '#d4145a'; ctx.lineWidth = 2 / z; ctx.stroke();
    for (const [x, y] of corners(o.frame)) { ctx.beginPath(); ctx.arc(x, y, 8 / z, 0, 7); ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 3 / z; ctx.stroke(); }
  }

  // ---------- moving the paper

  pan(dx, dy) { this.cam.pan(dx, dy); this.redraw(true); }
  zoom(x, y, k) { this.cam.zoomAt(x, y, this.cam.z * k); this.redraw(true); }
  zoomTo(z) { this.cam.zoomAt(this.cam.vw / 2, this.cam.vh / 2, clamp(z, this.cam.minZoom, MAX_ZOOM)); this.cam.settle(); this.redraw(); }

  settle(vx, vy) {
    if (Math.hypot(vx, vy) < 0.12) { this.cam.settle(); return this.redraw(); }
    const g = (this.glide = { vx, vy, t: performance.now() });
    const tick = (now) => {
      if (this.glide !== g || this.root.hidden) return this.redraw();
      const dt = Math.min(40, now - g.t);
      g.t = now;
      this.cam.pan(g.vx * dt, g.vy * dt);
      const edge = this.cam.settle(), slow = Math.pow(0.996, dt);
      g.vx *= slow; g.vy *= slow;
      if (Math.hypot(g.vx, g.vy) < 0.03 || (edge && Math.abs(g.vy) < 0.05)) { this.glide = null; return this.redraw(); }
      this.redraw(true);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  go(i) { this.cam.showPage(clamp(i, 0, this.pages.length - 1)); this.redraw(); }

  // ---------- pages

  setPages(next, show) {
    const before = this.pages;
    this.deselect();
    this.pages = next;
    for (const p of next) { this.trash.delete(p.id); if (!before.includes(p)) this.dirty.add(p); }
    for (const p of before) if (!next.includes(p)) this.trash.add(p.id);
    this.history.push({ type: 'pages', before, after: next });
    this.cam.layout(next);
    this.touch();
    this.go(show);
    this.sync();
  }

  /** A loading sign on each page in view that is not drawn yet. You can write under it. */
  placeWaits() {
    const { cam, waits } = this, want = new Map();
    for (const i of this.book ? cam.visible() : []) {
      const page = this.pages[i], f = cam.frames[i];
      if (page.strokes && !(showsPdf(page, this.mode) && this.backdrop.pending(page))) continue;
      const a = cam.toScreen(f.x + f.w / 2, f.y), y0 = Math.max(0, a.y), y1 = Math.min(cam.vh, a.y + f.h * cam.z);
      if (y1 - y0 > 120) want.set(page.id, [a.x, (y0 + y1) / 2, i]);
    }
    for (const [id, w] of waits) if (!want.has(id)) { w.remove(); waits.delete(id); }
    for (const [id, [x, y, i]] of want) {
      let w = waits.get(id);
      if (!w) { waits.set(id, (w = waiting(`Loading page ${i + 1}`))); $('#adders').append(w); }
      w.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
    }
  }

  /** An Add page button under each page in view. Between pages it needs room, so that it never covers ink. */
  placeAdders() {
    const { cam, adders } = this, seen = cam.visible(), want = new Map();
    const mid = cam.toScreen(0, 0).x;
    if (this.mode !== 'compare') for (let i = Math.max(0, (seen[0] ?? 0) - 1); i <= (seen.at(-1) ?? -1); i++) {
      const last = i === this.pages.length - 1, room = last ? 56 : cam.gap * cam.z, y = cam.toScreen(0, cam.frames[i].y + cam.frames[i].h).y;
      if (room >= 30 && y > -room && y < cam.vh) want.set(i, [y + room / 2 + (last ? 4 : 0), Math.min(44, room - 4)]);
    }
    for (const [i, b] of adders) if (!want.has(i)) { b.remove(); adders.delete(i); }
    for (const [i, [y, h]] of want) {
      let b = adders.get(i);
      if (!b) {
        adders.set(i, (b = el('button')));
        b.innerHTML = label('plus', 'Add page');
        b.ariaLabel = `Add page after page ${i + 1}`;
        b.onclick = (e) => { if (!this.input.palm(e)) this.addPage(i); }; // a hand that rests here while you write adds nothing
        $('#adders').append(b);
      }
      b.style.height = h + 'px';
      b.style.transform = `translate(${mid}px, ${y}px) translate(-50%, -50%)`;
    }
  }

  addPage(after = this.cam.current()) {
    const page = newPage(this.book, this.pages[after]);
    this.setPages(this.pages.toSpliced(after + 1, 0, page), after + 1);
  }

  /** Puts a PDF's pages after the current one. */
  async insertPdf(file) {
    const book = this.book, after = this.pages[this.cam.current()], got = await takePdf(file, book.id);
    if (!got || this.book !== book) return;
    try { await store.save({ files: [got.file] }); } catch (e) { return toast(unsaved(e, file.name)); }
    this.book.outline = [...this.book.outline, ...got.outline];
    const at = this.pages.indexOf(after) + 1;
    this.setPages(this.pages.toSpliced(at, 0, ...got.pages), at);
    await this.flush();
    this.onImport();
    toast(got.pages.length === 1 ? '1 page added.' : `${got.pages.length} pages added.`, 'Undo', () => this.undo());
  }

  async pageAction(what, i) {
    const page = this.pages[i];
    if (what === 'copy') {
      const copy = { ...await this.full(page), id: newId('p') };
      i = this.pages.indexOf(page);
      if (i >= 0) this.setPages(this.pages.toSpliced(i + 1, 0, copy), i + 1);
    }
    const list = this.pages;
    if (what === 'up' && i) { const n = [...list]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; this.setPages(n, i - 1); }
    if (what === 'down' && i < list.length - 1) { const n = [...list]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; this.setPages(n, i + 1); }
    if (what === 'trash') {
      const n = list.toSpliced(i, 1);
      this.setPages(n.length ? n : [newPage(this.book, page)], Math.max(0, i - 1));
      toast('Page deleted.', 'Undo', () => this.undo());
    }
    this.drawPagesPanel();
  }

  /** A page may shrink only as far as what is on it, so that nothing is ever out of sight beyond its edge. */
  async askSize(page) {
    const reach = [...page.strokes, ...page.objects].reduce(([x, y], { box }) => [Math.max(x, box[2]), Math.max(y, box[3])], [0, 0]), least = [Math.min(page.w, reach[0]), Math.min(page.h, reach[1])];
    const now = Object.keys(SIZES).find((id) => SIZES[id][0] === page.w && SIZES[id][1] === page.h) ?? [page.w, page.h], size = sizePicker(now, least);
    const also = el('label', 'check'), tick = el('input');
    tick.type = 'checkbox';
    also.append(tick, 'New pages get this size too');
    if (!await ask({ title: 'Page size', note: 'What is on the page stays where it is. Other pages keep their size.', body: [size.box, also], yes: ['check', 'Change size'] }) || !this.pages.includes(page)) return;
    const [w, h] = sizeOf(size.read());
    if (tick.checked) { this.book.size = size.read(); this.touch(); }
    if (w === page.w && h === page.h) return;
    this.setPaper({ w, h }, page);
    toast('Page size changed.', 'Undo', () => this.undo());
  }

  /** Changes paper, tone or size. */
  setPaper(change, page = this.pages[this.cam.current()]) {
    const before = Object.fromEntries(Object.keys(change).map((k) => [k, page[k]]));
    Object.assign(page, change);
    this.history.push({ type: 'paper', page, before, after: change });
    if (change.w) this.relay(page);
    this.touch(page);
    this.sync();
    this.redraw();
  }

  // ---------- chrome

  buildChrome() {
    const dock = $('#dock');
    const say = (name, k) => `aria-label="${name}" title="${name} (${k})"`, pick = ([id, name, k], inside) => `<button data-tool="${id}" role="radio" ${say(name, k)}>${inside}</button>`;
    dock.innerHTML = `<div class="tools" role="radiogroup" aria-label="Tools">${TOOLS.slice(0, DRAWN).map((t) => pick(t, `${pen(t[0])}<span>${t[0] === 'fountain' ? 'Pen' : t[1]}</span>`)).join('')}<div class="kit">${TOOLS.slice(DRAWN).map((t) => pick(t, icon(t[0]))).join('')}<button id="addpicture" aria-label="Add a picture" title="Add a picture">${icon('photo')}</button><button id="pastebtn" aria-label="Paste" title="Paste">${icon('paste')}</button><button id="rulerbtn" ${say('Ruler', 'R')}>${icon('ruler')}</button></div></div><div class="inks"></div><div class="sizes"></div>`;
    dock.addEventListener('mousedown', (e) => this.typing && e.preventDefault()); // keeps the keyboard up while the look of the text changes
    dock.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const t = this.tools[this.tool];
      if (b.id === 'addpicture') return $('#picturefile').click();
      if (b.id === 'pastebtn') return this.pasteAny();
      if (b.id === 'rulerbtn') return this.toggleRuler();
      if (b.dataset.tool) { if (b.dataset.tool === this.tool && this.tool === 'lasso') this.lassoMenu(b); else if (b.dataset.tool === this.tool && WIDTHS[this.tool]) this.toolMenu(b); else this.setTool(b.dataset.tool); return; }
      if (b.dataset.color) t.color = b.dataset.color;
      if (b.dataset.size) t.size = +b.dataset.size;
      if (b.dataset.whole) t.whole = b.dataset.whole === 'yes';
      this.saveTools();
    });
    $('#back').innerHTML = icon('back');
    $('#undo').innerHTML = icon('undo');
    $('#redo').innerHTML = icon('redo');
    $('#pagesbtn').innerHTML = icon('pages');
    $('#morebtn').innerHTML = icon('more');
    $('#prev').innerHTML = icon('prev');
    $('#next').innerHTML = icon('next');
    $('#addpage').innerHTML = icon('plus');
    $('#insertfile').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) this.insertPdf(f); };
    $('#picturefile').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) this.addPicture(f); };
    this.buildTypeBar();
    const field = $('#typing');
    field.oninput = () => this.typing && this.retype({ text: field.value.replaceAll('\t', ' ') });
    field.onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); this.finishTyping(); } };
    $('#cropmenu').innerHTML = `<button data-do="done">${label('check', 'Done')}</button><button data-do="whole">${label('whole', 'Whole picture')}</button>`;
    $('#cropmenu').onclick = (e) => {
      const b = e.target.closest('button');
      if (b?.dataset.do === 'whole') { this.crop.o = cropTo(this.crop.o, [0, 0, 1, 1]); this.paintLive(); } else if (b) this.endCrop(true);
    };
    $('#back').onclick = () => this.close();
    $('#undo').onclick = () => this.undo();
    $('#redo').onclick = () => this.redo();
    $('#prev').onclick = () => this.go(this.cam.current() - 1);
    $('#next').onclick = () => this.go(this.cam.current() + 1);
    $('#addpage').onclick = () => this.addPage();
    $('#adders').addEventListener('wheel', (e) => this.input.wheel(e), { passive: false }); // the page scrolls on under the mouse
    $('#zoom').onclick = () => { const f = this.cam.fitZoom(); this.zoomTo(Math.abs(this.cam.z - f) < 0.02 ? f * 2 : f); };
    $('#markbtn').innerHTML = icon('mark');
    $('#markbtn').onclick = (e) => this.markPage(e.currentTarget);
    for (const b of $('#panel').querySelectorAll('[data-tab]')) b.onclick = () => this.showTab(b.dataset.tab);
    $('#pagesbtn').onclick = () => this.togglePanel();
    $('#closepanel').innerHTML = icon('close');
    $('#closepanel').onclick = () => this.togglePanel(false);
    $('#morebtn').onclick = (e) => this.moreMenu(e.currentTarget);
    $('#title').onchange = (e) => { this.book.title = e.target.value.trim() || 'Untitled'; e.target.value = this.book.title; this.touch(); };
    $('#title').onkeydown = (e) => e.key === 'Enter' && e.target.blur();
    for (const b of document.querySelectorAll('#modes button')) b.onclick = () => this.setMode(b.dataset.mode);
    $('#startover').onclick = () => {
      this.deselect();
      const page = this.pages[this.cam.current()], before = contents(page), first = (list) => list.filter((s) => s.layer === 0);
      if (!before.strokes) return;
      Object.assign(page, { strokes: first(before.strokes), objects: first(before.objects) });
      this.commit(page, before);
      this.redraw();
      toast('Second sheet cleared.', 'Undo', () => this.undo());
    };
    $('#selmenu').innerHTML = `<button data-act="edit" data-for="text">${label('edit', 'Edit')}</button><button data-act="lock" data-for="text">${label('lock', 'Lock')}</button><button data-act="unlock" data-for="text">${label('unlock', 'Unlock')}</button><button data-act="crop" data-for="image">${label('crop', 'Crop')}</button><button data-act="follow" data-for="link">${label('link', 'Open')}</button><button data-act="duplicate">${label('clone', 'Duplicate')}</button><button data-act="copy">${label('copy', 'Copy')}</button><button data-act="link">${label('linkto', 'Link')}</button><button data-act="delete">${label('trash', 'Delete')}</button><span class="inks">${INK.slice(0, 5).map((c, i) => `<button class="ink" data-act="color" data-arg="${c}" style="--c:${c}" aria-label="Make it ${INK_NAMES[i].toLowerCase()}"></button>`).join('')}<button class="ink any" data-act="mix" aria-label="Mix a colour for it" title="Mix a colour"></button></span>`;
    $('#selmenu').onclick = (e) => { const b = e.target.closest('button'); if (b) this.act(b.dataset.act, b.dataset.arg); };
    $('#thumbs').onclick = (e) => {
      const b = e.target.closest('button');
      if (b) b.dataset.do ? this.pageAction(b.dataset.do, +b.dataset.i) : this.go(+b.dataset.i);
    };
  }

  /** A wheel for what is selected. It changes when you let go, as one step to undo. */
  mixSelection(first) {
    const box = el('div', 'inkmenu'), wheel = mixer('Mix a colour', true);
    wheel.value = first.style?.color ?? first.color;
    wheel.onchange = () => this.act('color', wheel.value);
    box.append(wheel.box);
    menu.open($('#selmenu [data-act=mix]'), box);
  }

  saveTools() {
    prefs.set('tools', this.tools);
    if (this.typing) this.retype({ style: { ...this.tools.text } });
    this.sync();
    this.paintLive();
  }

  /** Explains a tool once, the first time it is used on this device. */
  tip(name) {
    const told = prefs.get('told', []);
    if (!TIPS[name] || told.includes(name)) return;
    prefs.set('told', [...told, name]);
    toast(TIPS[name]);
  }

  toggleRuler() {
    this.ruler.toggle();
    if (this.ruler.on) this.tip('ruler');
    this.sync();
  }

  setTool(t) {
    this.tool = t;
    prefs.set('tool', t);
    if (t !== 'lasso') this.deselect(); else this.finishTyping();
    this.tip(t);
    this.sync();
    this.paintLive();
  }

  setMode(m) {
    this.deselect();
    this.mode = m;
    this.marks = null;
    if (m === 'compare') this.ruler.toggle(false);
    this.sync();
    this.redraw();
  }

  /** What the lasso may pick up. At least one kind stays on. */
  lassoMenu(at) {
    const t = this.tools.lasso, box = el('div', 'kinds'), all = item('check', 'Pick up everything', () => set([]));
    const set = (skip) => {
      t.skip = skip;
      this.saveTools();
      draw();
      menu.fit();
      const { page, things } = this.sel ?? {}, left = things?.filter((it) => !skip.includes(kindOf(it))); // what is picked up now narrows too
      if (left?.length && left.length < things.length) { this.select(page, left); this.redraw(); }
    };
    const rows = KINDS.map(([kind, sign, name]) => {
      const row = el('div'), b = el('button', 'item'), only = el('button', 'only', 'Only');
      b.innerHTML = `${label(sign, name)}${icon('check', 20)}`;
      b.onclick = () => set(t.skip.includes(kind) ? t.skip.filter((k) => k !== kind) : [...t.skip, kind]);
      only.ariaLabel = `Only ${name.toLowerCase()}`;
      only.onclick = () => set(KINDS.map(([k]) => k).filter((k) => k !== kind));
      row.append(b, only);
      return [kind, b, row];
    });
    const draw = () => {
      for (const [kind, b] of rows) { b.ariaPressed = !t.skip.includes(kind); b.disabled = b.ariaPressed === 'true' && t.skip.length === KINDS.length - 1; }
      all.hidden = !t.skip.length;
    };
    box.append(el('strong', '', 'The lasso picks up'), ...rows.map(([, , row]) => row), all);
    draw();
    menu.open(at, box);
  }

  toolMenu(at) {
    const t = this.tools[this.tool], [list, names] = coloursOf(this.tool);
    const box = el('div', 'inkmenu');
    if (this.tool === 'eraser') {
      box.append(choice('Eraser removes', [['yes', 'Whole strokes'], ['no', 'Only what I touch']], t.whole ? 'yes' : 'no', (v) => { t.whole = v === 'yes'; this.saveTools(); }));
    } else {
      const use = (c) => { t.color = c; this.saveTools(); p.show(c); }, p = colourPicker('Colours', list.map((c, i) => [c, names[i]]), 'Mix a colour', (c) => { use(c); menu.close(); });
      p.input.oninput = () => use(p.input.value);
      p.show(t.color);
      box.append(p.dots, p.mix);
    }
    if (this.tool === 'shape') box.prepend(this.pictured('Shape', Object.entries(SHAPE_NAMES).map(([id, name]) => [id, name, { shape: id, pts: between(id, 5, 5, 23, 23) }]), t.shape, (v) => { t.shape = v; this.saveTools(); }));
    const s = WIDTHS[this.tool], slider = (name, key, min, max, step) => {
      const slide = el('label', 'slide', name), range = el('input'), value = el('output'), show = () => { value.textContent = range.ariaValueText = key === 'size' ? measure(this.tool, t.size) : `${Math.round(t[key] * 100)}%`; };
      Object.assign(range, { type: 'range', id: key === 'size' ? 'width' : key, min, max, step, value: t[key] });
      range.oninput = () => { t[key] = +range.value; show(); this.saveTools(); this.tryPen(box); };
      show();
      slide.append(value, range);
      return slide;
    };
    box.append(slider(this.tool === 'text' ? 'Size' : 'Width', 'size', s[0] * 0.5, s[2] * 2, 0.1));
    if (isInk(this.tool) || this.tool === 'shape') {
      box.append(this.pictured('Line', [['', 'Solid'], ['dash', 'Dashed'], ['dot', 'Dotted']].map(([id, name]) => [id, name, { shape: 'line', pts: [3, 14, 53, 14], dash: id }]), t.dash ?? '', (v) => { t.dash = v; this.saveTools(); this.tryPen(box); }, 56));
    }
    if (this.tool === 'fountain') {
      const view = el('canvas', 'trial');
      view.ariaHidden = true;
      box.prepend(view);
      box.append(slider('Pressure', 'press', 0, 1, 0.05), slider('Pointed ends', 'point', 0, 1, 0.05), slider('Steadying', 'steady', 0, 1, 0.05),
        item('again', 'Back to normal', () => { Object.assign(t, FEEL); this.saveTools(); this.toolMenu(at); }));
      this.tryPen(box);
    }
    if (this.tool === 'marker') {
      box.append(choice('Straighten lines', [['no', 'When I hold'], ['yes', 'Always']], t.auto ? 'yes' : 'no', (v) => { t.auto = v === 'yes'; this.saveTools(); }),
        el('small', '', 'Hold still at the end of a line and it becomes straight. Always does it each time you lift the pen. Curves stay as you drew them.'));
    }
    if (this.tool === 'text') {
      const fonts = choice('Font', FONT_NAMES, t.font, (v) => { t.font = v; this.saveTools(); });
      [...fonts.querySelectorAll('button')].forEach((b, i) => { b.style.fontFamily = fontFor({ font: FONT_NAMES[i][0] }).css; });
      box.append(fonts, choice('Weight', [['no', 'Regular'], ['yes', 'Bold']], t.bold ? 'yes' : 'no', (v) => { t.bold = v === 'yes'; this.saveTools(); }),
        choice('Line up', [['left', 'Left'], ['centre', 'Centre'], ['right', 'Right']], t.align, (v) => { t.align = v; this.saveTools(); }));
    }
    if (this.tool === 'fountain' || this.tool === 'ball') box.append(el('small', '', 'Hold still at the end of a stroke to tidy a line, an arrow, a box, a circle or a triangle.'));
    menu.open(at, box);
  }

  /** A choice made from pictures, drawn by the code that draws shapes on the page. options are [value, name, shape]. */
  pictured(legend, options, value, set, w = 28) {
    const box = choice(legend, options.map(([id]) => [id, '']), value, set);
    box.classList.add('drawn');
    [...box.querySelectorAll('button')].forEach((b, i) => {
      const [, name, o] = options[i], to = (k) => (...v) => { d += k + v.map((n) => n.toFixed(2)).join(' '); };
      let d = '';
      shapePath({ ...o, size: 2 }, { moveTo: to('M'), lineTo: to('L'), bezierCurveTo: to('C'), closePath: to('Z') });
      b.ariaLabel = b.title = name;
      b.innerHTML = `<svg viewBox="0 0 ${w} 28" width="${w}" height="28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
    });
    return box;
  }

  /** Shows at the top of the pen's menu how it writes now: the real engine, on a wave drawn light, firm and light again. */
  tryPen(box) {
    const c = box.querySelector('.trial');
    if (!c) return;
    const k = this.dpr, w = 200, h = 56, { color, size, dash, ...feel } = this.tools.fountain, pen = new StrokeBuilder({ tool: 'fountain', color, size, dash, feel }, true), ctx = c.getContext('2d');
    c.width = w * k; c.height = h * k;
    ctx.scale(k, k);
    for (let i = 0; i <= 90; i++) pen.add(14 + i * 1.91, h / 2 + Math.sin(i / 7.2) * 15 + (i % 3 - 1) * 0.5, 0.15 + 0.8 * Math.sin((i / 90) * Math.PI) ** 2, i * 8);
    drawStroke(ctx, pen.finish());
  }

  moreMenu(at) {
    const page = this.pages[this.cam.current()], box = el('div', 'more');
    const plain = page.strokes && !page.background; // a PDF page is the size its PDF says
    if (plain) box.append(el('strong', '', 'Paper for this page'), paperPicker(page, (c) => this.setPaper(c)));
    const list = el('div', 'items');
    if (this.onUpdate) list.append(item('update', 'Update Ink Twice', this.onUpdate));
    if (plain) list.append(item('size', 'Page size', () => this.askSize(page)));
    list.append(item('palette', 'Screen colour', () => screenMenu(at)));
    if (this.mode !== 'compare') list.append(item('paste', 'Paste', () => this.pasteAny()));
    list.append(
      item('mark', this.bookmark(page) ? 'Edit this bookmark' : 'Bookmark this page', () => this.markPage(at)),
      item('mic', 'Recordings', () => this.sound.menu(at)),
      item('pdf', 'Insert PDF pages here', () => $('#insertfile').click()),
      item('pdfout', 'Export as PDF', () => this.askExport()),
      item('picture', 'Save page as picture', () => this.savePicture(page)),
      ...(canShare() ? [item('link', 'Share a link', async () => { await this.flush(); shareBook(this.book); })] : []),
      item('backup', 'Back up this notebook', async () => { if (this.sound.tape) return toast('Stop recording first, so that the backup has it.'); await this.flush(); this.onBackup(this.book); }));
    box.append(list);
    box.append(
      choice('One finger', [['auto', 'Auto'], ['draw', 'Writes'], ['move', 'Moves page']], prefs.get('finger', 'auto'), (v) => prefs.set('finger', v)),
      choice('Tools on the', [['left', 'Left'], ['right', 'Right']], prefs.get('side', 'left'), (v) => { prefs.set('side', v); this.sync(); this.resize(); }));
    const space = el('label', 'slide', 'Space between pages'), range = el('input');
    Object.assign(range, { type: 'range', min: GAPS[0], max: GAPS[1], step: 4, value: this.cam.gap });
    range.oninput = () => { prefs.set('gap', +range.value); this.cam.space(+range.value, this.pages); this.redraw(); };
    space.append(range);
    box.append(space);
    const when = this.savedAt?.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    box.append(el('small', '', !store.status.durable ? 'Not saving: this browser is blocking storage.' : when ? `Saved on this device at ${when}` : 'Everything is saved on this device'));
    menu.open(at, box);
  }

  async savePicture(stub) {
    const name = `${this.book.title} p${this.pages.indexOf(stub) + 1}.png`, mode = this.mode;
    const blob = await withProgress('Making a picture', async () => {
      const page = await this.full(stub), k = Math.min(2.5, Math.sqrt(16e6 / (page.w * page.h))); // Safari refuses larger canvases
      const pdf = showsPdf(page, mode) ? await this.backdrop.render(page, k) : null, pics = await picturesFor(page, k, mode), c = pageToCanvas(page, page.w * k, mode, undefined, pdf, pics.of);
      pics.free();
      const out = await new Promise((ok) => c.toBlob(ok, 'image/png'));
      c.width = c.height = 0;
      if (pdf) pdf.width = pdf.height = 0;
      if (!out) throw new Error('The picture could not be made. Close other apps and try again.');
      return out;
    });
    if (blob) handOver(name, blob, 'Your picture is ready', name);
  }

  /** Asks which pages and which ink, then exports. */
  askExport() {
    const d = $('#exporter'), n = this.pages.length, cur = this.cam.current() + 1, pick = { range: 'all', pass: 'notes' };
    const SAYS = {
      notes: 'Your notes, on their paper or PDF.',
      memory: 'Only what you wrote from memory. PDF pages are left out, as they are on screen.',
      both: 'Both passes together, coloured as in Compare.',
    };
    const fill = (box, options, key, after = () => {}) => {
      const fresh = choice('', options, pick[key], (v) => { pick[key] = v; after(); });
      box.replaceChildren(box.firstElementChild, ...[...fresh.children].slice(1));
      after();
    };
    const from = $('#from'), to = $('#to');
    from.max = to.max = n;
    from.value = cur;
    to.value = n;
    const check = () => to.setCustomValidity(pick.range === 'some' && +to.value < +from.value ? 'The last page must come after the first.' : '');
    from.oninput = to.oninput = check;
    fill($('#range'), [['all', `All ${n}`], ['one', 'This page'], ['some', 'Some pages']], 'range', () => { $('#span').hidden = pick.range !== 'some'; from.disabled = to.disabled = pick.range !== 'some'; check(); });
    fill($('#pass'), [['notes', 'Notes'], ['memory', 'From memory'], ['both', 'Both']], 'pass', () => { $('#passnote').textContent = SAYS[pick.pass]; });
    $('#exportcancel').onclick = () => d.close();
    d.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      d.close();
      const a = pick.range === 'one' ? cur : pick.range === 'some' ? +from.value : 1, b = pick.range === 'one' ? cur : pick.range === 'some' ? +to.value : n;
      this.export(this.pages.slice(a - 1, b), pick.pass);
    };
    d.showModal();
  }

  async export(pages, pass) {
    const name = `${this.book.title}.pdf`;
    await this.flush();
    const got = await withProgress('Making your PDF', (job) => exportPdf(this.book, pages, {
      ...job, pass, load: (p) => this.full(p), getFile: store.getFile, drawn: textPicture,
      picture: async (page) => {
        if (!await store.getFile(page.background.fileId)) return null;
        const c = await this.backdrop.render(page, Math.min(200 / 72, Math.sqrt(16e6 / (page.w * page.h))));
        const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.9));
        c.width = c.height = 0;
        return blob.arrayBuffer();
      },
    }));
    if (!got) return;
    const size = got.blob.size > 1e6 ? `${(got.blob.size / 1e6).toFixed(1)} MB` : `${Math.ceil(got.blob.size / 1e3)} KB`;
    if (await handOver(name, got.blob, 'Your PDF is ready', `${pages.length} ${pages.length === 1 ? 'page' : 'pages'}, ${size}`)) {
      toast(got.pictures ? 'PDF made. This file is protected, so its pages went in as pictures. Your ink is still sharp.' : 'PDF made.');
    }
  }

  togglePanel(on = $('#panel').hidden) {
    $('#panel').hidden = !on;
    if (on) this.showTab(this.tab ?? 'pages');
  }

  clearPanel() {
    this.watch?.disconnect();
    this.seen.clear();
    for (const c of $('#thumbs').querySelectorAll('canvas')) c.width = c.height = 0;
    $('#thumbs').replaceChildren();
    this.listed = null;
  }

  /** Draws one thumbnail if it is in view and out of date. One at a time, so 500 pages stay light. */
  drawThumb(fig) {
    this.thumbq = this.thumbq.then(async () => {
      if (!this.seen.has(fig) || this.stroke) return;
      const stub = fig.page, mode = this.mode, c = fig.querySelector('canvas');
      const old = fig.drawn, pdf = showsPdf(stub, mode) && this.backdrop.picture(stub);
      if (old && old.mode === mode && (!stub.strokes || (old.ink === stub.strokes && old.objects === stub.objects && old.look === lookOf(stub)))) return;
      const page = await this.full(stub);
      if (!this.seen.has(fig) || !page.strokes) return;
      const own = !pdf && showsPdf(page, mode) ? await this.backdrop.render(page, THUMB / page.w).catch(() => null) : null;
      const pics = await picturesFor(page, THUMB / page.w, mode);
      if (this.seen.has(fig)) {
        pageToCanvas(page, THUMB, mode, c, pdf?.width ? pdf : own, pics.of);
        fig.drawn = { mode, ink: page.strokes, objects: page.objects, look: lookOf(page) };
      }
      pics.free();
      if (own) own.width = own.height = 0;
    }).catch(() => {});
  }

  drawPagesPanel() {
    if ($('#panel').hidden || $('#thumbs').hidden) return;
    const box = $('#thumbs'), cur = this.cam.current(), n = this.pages.length;
    if (this.listed !== this.pages) this.listPages(box, n);
    [...box.children].forEach((fig, i) => fig.toggleAttribute('data-on', i === cur));
    this.seen.forEach((fig) => this.drawThumb(fig));
  }

  /** Builds the list with empty canvases. Each is drawn when it scrolls into view and emptied when it leaves. */
  listPages(box, n) {
    this.clearPanel();
    this.listed = this.pages;
    this.watch = new IntersectionObserver((seen) => {
      for (const { target: fig, isIntersecting } of seen) {
        if (isIntersecting) { this.seen.add(fig); this.drawThumb(fig); continue; }
        this.seen.delete(fig);
        fig.drawn = null;
        const c = fig.querySelector('canvas');
        c.width = c.height = 0;
      }
    }, { root: box, rootMargin: '300px' });
    box.replaceChildren(...this.pages.map((p, i) => {
      const fig = el('figure'), go = el('button', 'thumb');
      fig.page = p;
      go.style.aspectRatio = `${p.w} / ${p.h}`;
      go.dataset.i = i; go.ariaLabel = `Go to page ${i + 1}`;
      go.append(el('canvas'));
      go.firstChild.width = go.firstChild.height = 0;
      const bar = el('figcaption', '', String(i + 1));
      for (const [k, name] of [['up', 'Move up'], ['down', 'Move down'], ['copy', 'Duplicate'], ['trash', 'Delete']]) {
        const b = el('button');
        b.innerHTML = icon(k === 'copy' ? 'clone' : k); b.dataset.do = k; b.dataset.i = i; b.ariaLabel = b.title = `${name} page ${i + 1}`;
        b.disabled = (k === 'up' && !i) || (k === 'down' && i === n - 1);
        bar.append(b);
      }
      fig.append(go, bar);
      this.watch.observe(fig);
      return fig;
    }));
  }

  /** Makes buttons and labels match the state. Cheap enough to call after any change. */
  sync() {
    if (!this.book) return;
    const r = this.root, t = this.tools[this.tool], [all, names] = coloursOf(this.tool);
    this.point();
    r.dataset.mode = this.mode;
    r.dataset.side = prefs.get('side', 'left');
    if (document.activeElement !== $('#title')) $('#title').value = this.book.title;
    for (const b of r.querySelectorAll('[data-tool]')) { b.ariaChecked = b.dataset.tool === this.tool; b.style.setProperty('--c', this.tools[b.dataset.tool].color ?? ''); }
    for (const b of r.querySelectorAll('#modes button')) b.ariaPressed = b.dataset.mode === this.mode;
    $('#dock [data-tool=lasso]').toggleAttribute('data-some', this.tools.lasso.skip.length > 0);
    $('#rulerbtn').ariaPressed = this.ruler.on;
    const list = all.slice(0, 6);
    if (t.color && !list.includes(t.color)) list[list.length - 1] = t.color;
    $('#dock .inks').innerHTML = t.color ? list.map((c) => { return `<button class="ink" data-color="${c}" style="--c:${c}" aria-label="${names[all.indexOf(c)] ?? 'Mixed colour'}" aria-pressed="${c === t.color}"></button>`; }).join('') : '';
    $('#dock .sizes').innerHTML = (WIDTHS[this.tool] ?? []).map((s, i) => `<button class="size" data-size="${s}" aria-label="${(this.tool === 'text' ? TEXT_NAMES : SIZE_NAMES)[i]}, ${measure(this.tool, s)}" title="${measure(this.tool, s)}" aria-pressed="${s === t.size}">${this.tool === 'text' ? `<b style="font-size:${[16, 21, 27][i]}px">A</b>` : `<i style="--s:${[3, 6, 10][i]}px"></i>`}</button>`).join('');
    $('#undo').disabled = !this.history.done.length;
    $('#redo').disabled = !this.history.undone.length;
    this.drawPagesPanel();
    if (this.outlined?.[0] !== this.pages || this.outlined[1] !== this.book.outline) this.drawOutline(); // not after every stroke
    this.status();
  }

  status() {
    if (!this.book) return;
    const i = this.cam.current(), page = this.pages[i];
    $('#count').textContent = `${i + 1} of ${this.pages.length}`;
    $('#prev').disabled = !i;
    $('#next').disabled = i >= this.pages.length - 1;
    $('#zoom').textContent = Math.round(this.cam.z * 100) + '%';
    const marked = !!this.bookmark(page);
    if ($('#markbtn').ariaPressed !== String(marked)) { $('#markbtn').ariaPressed = marked; $('#markbtn').title = $('#markbtn').ariaLabel = marked ? 'Edit this bookmark' : 'Bookmark this page'; }
    this.markRow(i);
    const look = `${page.tone} ${this.mode}`;
    if (this.toned !== look) { // the open tab takes the colour of its paper
      const t = toneOf(page.tone, this.mode);
      this.toned = look;
      this.root.style.setProperty('--sheet', t.sheet);
      this.root.style.setProperty('--on-sheet', t.dark ? '#fff' : '#13243f');
    }
    if (this.mode === 'notes' || !page?.strokes) return;
    const second = [...page.strokes, ...page.objects].some((s) => s.layer === 1);
    $('#hint').textContent = this.mode === 'memory'
      ? page.background ? 'Your notes and the PDF are hidden. Write this page again from memory.' : 'Your notes are hidden. Write this page again from memory.'
      : second ? 'Rose is what you remembered. Pale blue on its own is what you missed.' : 'Nothing to compare yet. Write this page in From memory first.';
    $('#startover').hidden = this.mode !== 'memory' || !second;
  }

  key(e) {
    if (this.root.hidden || e.target.matches?.('input,textarea') || document.querySelector('dialog[open]')) return;
    const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
    const run = (fn) => { e.preventDefault(); fn(); };
    if (e.code === 'Space') { this.input.space = true; this.point(); if (!e.target.matches?.('button')) e.preventDefault(); return; }
    if (mod && k === 'z') return run(() => (e.shiftKey ? this.redo() : this.undo()));
    if (mod && k === 'y') return run(() => this.redo());
    if (mod && k === 'c' && this.sel) return run(() => this.act('copy'));
    if (mod && k === 'v') { this.pasting = setTimeout(() => this.paste(), 120); return; } // the paste event, which may carry a picture, usually comes first
    if (mod && (k === '=' || k === '+')) return run(() => this.zoomTo(this.cam.z * 1.25));
    if (mod && k === '-') return run(() => this.zoomTo(this.cam.z / 1.25));
    if (mod && k === '0') return run(() => this.zoomTo(this.cam.fitZoom()));
    if (mod) return;
    if ((k === 'delete' || k === 'backspace') && this.sel) return run(() => this.act('delete'));
    if (this.crop && (k === 'enter' || k === 'escape')) return run(() => this.endCrop(k === 'enter'));
    if (k === 'r') return this.toggleRuler();
    if (k === 'escape') { this.deselect(); menu.close(); this.redraw(); }
    if (k === 'pagedown' || k === 'pageup') return run(() => this.go(this.cam.current() + (k === 'pagedown' ? 1 : -1)));
    const t = TOOLS.find((x) => x[2].toLowerCase() === k);
    if (t) this.setTool(t[0]);
  }
}

