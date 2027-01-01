// The writing screen: owns the open notebook, the camera, the tools and undo.
import { Camera, MAX_ZOOM, MIN_ZOOM } from '../core/camera.js';
import { clamp, unionBounds } from '../core/geometry.js';
import { INKS, StrokeBuilder, isInk, makeStroke, newId, transformStroke } from '../core/ink.js';
import { History, PAPERS, TONES, newPage } from '../core/model.js';
import { drawInk, drawPaper, drawStroke, pageToCanvas } from '../core/render.js';
import { caught, rubOut, touches } from '../core/select.js';
import * as store from '../data/store.js';
import { Input } from './input.js';
import { icon } from './icons.js';
import { prefs, saveFile } from './platform.js';
import { $, el, menu, paperPicker, toast } from './kit.js';

const INK = ['#1d2b6b', '#15171f', '#d4145a', '#0f7a5a', '#d93a1f', '#2f86d6', '#8a4b1f', '#f4f6ff'];
const GLOW = ['#ffd400', '#ff8fb1', '#5fd6a4', '#7fc1ff', '#ff9a4d'];
const INK_NAMES = ['Carbon blue', 'Black', 'Rose', 'Green', 'Tomato', 'Sky', 'Brown', 'White'];
const GLOW_NAMES = ['Yellow', 'Pink', 'Mint', 'Sky', 'Orange'];
const TOOLS = [['fountain', 'Fountain pen', 'P'], ['ball', 'Ballpoint', 'B'], ['marker', 'Highlighter', 'H'], ['eraser', 'Eraser', 'E'], ['lasso', 'Lasso', 'L']];
const SIZES = { fountain: [1.4, 2.1, 3.4], ball: [1.2, 1.8, 2.8], marker: [12, 20, 30], eraser: [5, 10, 22] };
const SIZE_NAMES = ['Thin', 'Medium', 'Thick'];
const DEFAULTS = { fountain: { color: INK[0], size: 2.1 }, ball: { color: INK[1], size: 1.8 }, marker: { color: GLOW[0], size: 20 }, eraser: { size: 10, whole: true }, lasso: {} };
const SLOW_MS = 13;

export class Editor {
  constructor({ onClose }) {
    this.onClose = onClose;
    this.root = $('#editor');
    this.stage = $('#stage');
    this.base = $('#base');
    this.live = $('#live');
    this.cam = new Camera();
    this.tools = { ...structuredClone(DEFAULTS), ...prefs.get('tools', {}) };
    this.tool = prefs.get('tool', 'fountain');
    this.pages = [];
    this.dirty = new Set();
    this.proxies = new Map();
    this.clip = null;
    this.input = new Input(this.live, {
      start: (pt, type, tool) => this.start(pt, type, tool), move: (pts, ahead) => this.move(pts, ahead),
      end: () => this.end(), cancel: () => this.cancel(),
      pan: (dx, dy) => this.pan(dx, dy), zoom: (x, y, k) => this.zoom(x, y, k), settle: (vx, vy) => this.settle(vx, vy),
      tap: (n) => (n === 2 ? this.undo() : n === 3 && this.redo()),
      hover: (pt) => { this.hover = pt; this.paintLive(); },
      touchDown: () => menu.close(), stopGlide: () => { this.glide = null; },
      penSeen: () => { if (!prefs.get('pen', false)) { prefs.set('pen', true); if (prefs.get('finger', 'auto') === 'auto') toast('Pencil found. Fingers now move the page.'); } },
      fingerDraws: () => this.fingerDraws(),
    });
    this.buildChrome();
    new ResizeObserver(() => this.resize()).observe(this.stage);
    addEventListener('keydown', (e) => this.key(e));
    addEventListener('keyup', (e) => { if (e.code === 'Space') this.input.space = false; });
    for (const ev of ['pagehide', 'blur']) addEventListener(ev, () => this.flush());
    document.addEventListener('visibilitychange', () => document.hidden && this.flush());
  }

  fingerDraws() {
    const f = prefs.get('finger', 'auto');
    return f === 'draw' || (f === 'auto' && !prefs.get('pen', false));
  }

  // ---------- opening and saving

  async open(book) {
    this.book = book;
    this.pages = await store.pagesOf(book);
    this.history = new History();
    this.trash = new Set();
    this.mode = 'notes';
    this.sel = null;
    this.stroke = null;
    this.proxies.clear();
    this.root.hidden = false;
    this.cam.layout(this.pages);
    this.resize();
    this.cam.z = this.cam.fitZoom();
    this.cam.showPage(Math.min(book.lastPage ?? 0, this.pages.length - 1));
    this.sync();
    this.redraw();
  }

  async close() {
    this.deselect();
    const at = this.cam.current();
    if (at !== this.book.lastPage) { this.book.lastPage = at; this.bookDirty = true; }
    await this.flush();
    if (this.trash.size) await store.save({ dropPages: [...this.trash] }).catch(() => {});
    this.root.hidden = true;
    this.book = null;
    this.onClose();
  }

  touch(page) {
    if (page) this.dirty.add(page);
    this.bookDirty = true;
    this.book.updated = Date.now();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 500);
  }

  async flush() {
    if (!this.book || (!this.bookDirty && !this.dirty.size)) return;
    const pages = [...this.dirty];
    this.dirty.clear();
    this.bookDirty = false;
    this.book.pageIds = this.pages.map((p) => p.id);
    try {
      await store.save({ notebooks: [this.book], pages });
      this.savedAt = new Date();
    } catch (e) {
      pages.forEach((p) => this.dirty.add(p));
      this.bookDirty = true;
      toast(e?.name === 'QuotaExceededError' ? 'This device is out of space. Back up this notebook, then free some room.' : 'Could not save just now. Trying again after your next stroke.');
    }
  }

  // ---------- drawing to screen

  resize() {
    if (this.root.hidden) return;
    const r = this.stage.getBoundingClientRect(), dpr = Math.min(3, devicePixelRatio || 1);
    if (!r.width) return;
    const keep = this.cam.vw > 1 ? { i: this.cam.current(), fit: Math.abs(this.cam.z - this.cam.fitZoom()) < 0.01 } : null;
    this.dpr = dpr;
    for (const c of [this.base, this.live]) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
    this.cam.resize(r.width, r.height);
    const side = innerWidth > 640;
    const left = prefs.get('side', 'left') === 'left';
    this.cam.inset = { left: side && left ? 72 : 0, right: side && !left ? 72 : 0, top: 0, bottom: side ? 0 : 76 };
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
      this.status();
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
    const cheap = this.moving && this.cost > SLOW_MS;
    for (const i of this.cam.visible()) {
      const page = this.pages[i], f = this.cam.frames[i];
      this.enter(ctx, i);
      ctx.fillStyle = '#f59bb5'; ctx.fillRect(5, 5, page.w, page.h);
      ctx.fillStyle = '#ffd83d'; ctx.fillRect(2.5, 2.5, page.w, page.h);
      if (cheap) { ctx.drawImage(this.proxy(page), 0, 0, page.w, page.h); continue; }
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, page.w, page.h); ctx.clip();
      drawPaper(ctx, page, this.mode);
      const a = this.cam.toWorld(0, 0), b = this.cam.toWorld(this.cam.vw, this.cam.vh);
      drawInk(ctx, page, { mode: this.mode, hide: this.hidden(i), view: [a.x - f.x, a.y - f.y, b.x - f.x, b.y - f.y] });
      ctx.restore();
    }
    if (!cheap) this.cost = performance.now() - t0;
  }

  /** A small bitmap of the page, used only while the paper moves on heavy pages. */
  proxy(page) {
    let p = this.proxies.get(page.id);
    if (!p || p.ink !== page.strokes || p.mode !== this.mode || p.paper !== page.paper + page.tone) {
      p = { ink: page.strokes, mode: this.mode, paper: page.paper + page.tone, canvas: pageToCanvas(page, 900, this.mode, p?.canvas) };
      this.proxies.delete(page.id);
      this.proxies.set(page.id, p);
      if (this.proxies.size > 5) this.proxies.delete(this.proxies.keys().next().value);
    }
    return p.canvas;
  }

  hidden(i) { return this.sel && this.sel.page === this.pages[i] && this.sel.held ? this.sel.ids : null; }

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
    if (this.sel?.held) {
      const i = this.pages.indexOf(this.sel.page), { dx, dy, k, ox, oy } = this.sel.held;
      this.enter(ctx, i);
      ctx.transform(k, 0, 0, k, ox + dx - ox * k, oy + dy - oy * k);
      for (const st of this.sel.strokes) drawStroke(ctx, st);
    }
    const h = s?.kind === 'erase' ? s.at : this.hover;
    if (h && (s?.kind === 'erase' || this.tool === 'eraser') && this.mode !== 'compare') {
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.beginPath(); ctx.arc(h.x, h.y, this.tools.eraser.size * z, 0, 7);
      ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fill();
      ctx.strokeStyle = '#22307a'; ctx.lineWidth = 1.5; ctx.stroke();
    }
  }

  // ---------- tools

  start(pt, type, forced) {
    if (this.mode === 'compare') return false;
    const w = this.cam.toWorld(pt.x, pt.y), i = this.cam.pageAt(w.x, w.y);
    const tool = forced ?? this.tool;
    if (this.sel && (tool !== 'lasso' || !this.grab(pt))) this.deselect();
    if (this.sel) return true;
    if (i < 0) return false;
    const page = this.pages[i], f = this.cam.frames[i], x = w.x - f.x, y = w.y - f.y;
    this.stroke = { i, page, before: page.strokes, at: pt };
    if (isInk(tool)) {
      const path = new Path2D(), { color, size } = this.tools[tool];
      const builder = new StrokeBuilder({ tool, color, size, layer: this.layer }, type === 'pen', path);
      builder.add(x, y, pt.p, pt.t);
      Object.assign(this.stroke, { kind: 'ink', builder, path, ahead: [] });
    } else if (tool === 'eraser') {
      Object.assign(this.stroke, { kind: 'erase', x, y });
      this.erase(x, y);
    } else {
      Object.assign(this.stroke, { kind: 'lasso', poly: [x, y] });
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
    if (!s) return;
    s.at = last;
    if (s.kind === 'ink') {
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

  erase(x, y) {
    const s = this.stroke, { size, whole } = this.tools.eraser;
    let hit = false;
    const next = s.page.strokes.flatMap((st) => {
      if (st.layer !== this.layer || !touches(st, s.x, s.y, x, y, size)) return [st];
      hit = true;
      return whole ? [] : rubOut(st, s.x, s.y, x, y, size);
    });
    if (hit) { s.page.strokes = next; this.redraw(); }
    s.x = x; s.y = y;
  }

  end() {
    const s = this.stroke;
    if (this.sel?.held) return this.dropSelection();
    if (!s) return;
    this.stroke = null;
    if (s.kind === 'ink') {
      const st = s.builder.finish();
      s.page.strokes = [...s.page.strokes, st];
      this.commit(s.page, s.before);
      if (st.tool === 'marker') this.redraw();
      else { // opaque ink goes straight on top, so a full page never slows the pen
        const ctx = this.base.getContext('2d');
        ctx.save();
        this.enter(ctx, s.i);
        ctx.beginPath(); ctx.rect(0, 0, s.page.w, s.page.h); ctx.clip();
        drawStroke(ctx, st);
        ctx.restore();
        this.paintLive();
      }
    } else if (s.kind === 'erase') {
      if (s.page.strokes !== s.before) this.commit(s.page, s.before);
      this.redraw();
    } else {
      const found = s.poly.length < 6 ? [] : s.page.strokes.filter((st) => st.layer === this.layer && caught(st, s.poly));
      if (found.length) this.select(s.page, found);
      this.paintLive();
    }
  }

  cancel() {
    const s = this.stroke;
    this.stroke = null;
    if (this.sel?.held) this.sel.held = null;
    if (s) s.page.strokes = s.before;
    this.redraw();
  }

  commit(page, before) {
    this.history.push({ type: 'ink', page, before, after: page.strokes });
    this.touch(page);
    this.sync();
  }

  undo() { this.step('undo'); }
  redo() { this.step('redo'); }
  step(way) {
    if (this.stroke) return;
    this.deselect();
    const entry = this.history[way]((e, state) => {
      if (e.type === 'ink') e.page.strokes = state;
      else if (e.type === 'paper') Object.assign(e.page, state);
      else { this.pages = state; this.cam.layout(state); this.cam.settle(); }
      if (e.type === 'pages') { this.trash = new Set([...e.before, ...e.after].filter((p) => !state.includes(p)).map((p) => p.id)); state.forEach((p) => this.dirty.add(p)); }
      this.touch(e.page);
    });
    if (!entry) return;
    const i = this.pages.indexOf(entry.page);
    if (i >= 0 && !this.cam.visible().includes(i)) this.cam.showPage(i);
    this.sync();
    this.redraw();
  }

  // ---------- selection

  select(page, strokes) {
    this.sel = { page, strokes, ids: new Set(strokes.map((s) => s.id)), box: unionBounds(strokes.map((s) => s.box)), held: null };
    this.placeSelection();
  }

  deselect() { this.sel = null; $('#sel').hidden = $('#selmenu').hidden = true; }

  selScreen() {
    const i = this.pages.indexOf(this.sel.page), f = this.cam.frames[i], [x0, y0, x1, y1] = this.sel.box, h = this.sel.held;
    const t = (x, y) => (h ? [h.ox + (x - h.ox) * h.k + h.dx, h.oy + (y - h.oy) * h.k + h.dy] : [x, y]);
    const a = this.cam.toScreen(f.x + t(x0, y0)[0], f.y + t(x0, y0)[1]), b = this.cam.toScreen(f.x + t(x1, y1)[0], f.y + t(x1, y1)[1]);
    return [a.x - 6, a.y - 6, b.x + 6, b.y + 6];
  }

  placeSelection() {
    if (!this.sel) return;
    const [x0, y0, x1, y1] = this.selScreen(), box = $('#sel'), bar = $('#selmenu');
    box.hidden = false;
    Object.assign(box.style, { left: x0 + 'px', top: y0 + 'px', width: x1 - x0 + 'px', height: y1 - y0 + 'px' });
    bar.hidden = !!this.sel.held;
    const w = bar.offsetWidth;
    bar.style.left = clamp((x0 + x1) / 2 - w / 2, 8, Math.max(8, this.cam.vw - w - 8)) + 'px';
    bar.style.top = (y0 > 64 ? y0 - 58 : Math.min(y1 + 14, this.cam.vh - 60)) + 'px';
  }

  grab(pt) {
    const [x0, y0, x1, y1] = this.selScreen();
    const corner = Math.hypot(pt.x - x1, pt.y - y1) < 24;
    if (!corner && (pt.x < x0 - 8 || pt.x > x1 + 8 || pt.y < y0 - 8 || pt.y > y1 + 8)) return false;
    this.sel.held = { dx: 0, dy: 0, k: 1, ox: this.sel.box[0], oy: this.sel.box[1], corner, from: pt };
    this.redraw();
    return true;
  }

  dragSelection(pt) {
    const h = this.sel.held, [x0, y0, x1, y1] = this.sel.box, z = this.cam.z;
    if (h.corner) h.k = clamp(Math.max((x1 - x0 + (pt.x - h.from.x) / z) / (x1 - x0), (y1 - y0 + (pt.y - h.from.y) / z) / (y1 - y0)), 0.15, 8);
    else { h.dx = (pt.x - h.from.x) / z; h.dy = (pt.y - h.from.y) / z; }
    this.livesoon();
    this.placeSelection();
  }

  dropSelection() {
    const { page, strokes, held } = this.sel;
    this.sel.held = null;
    if (held.k !== 1 || held.dx || held.dy) this.swap(page, strokes, strokes.map((s) => transformStroke(s, held)));
    this.redraw();
  }

  /** Replace strokes one for one, in place, as a single undo step. */
  swap(page, old, fresh) {
    const map = new Map(old.map((s, i) => [s.id, fresh[i]])), before = page.strokes;
    page.strokes = before.map((s) => map.get(s.id) ?? s);
    this.commit(page, before);
    this.select(page, fresh);
  }

  addStrokes(page, strokes) {
    const before = page.strokes;
    page.strokes = [...before, ...strokes];
    this.commit(page, before);
    this.setTool('lasso');
    this.select(page, strokes);
    this.redraw();
  }

  act(what, arg) {
    if (!this.sel) return;
    const { page, strokes, ids } = this.sel;
    if (what === 'copy') { this.clip = strokes; toast('Copied. Paste from the More menu, on any page.'); }
    if (what === 'duplicate') this.addStrokes(page, strokes.map((s) => transformStroke(s, { dx: 16, dy: 16 })));
    if (what === 'color') { this.swap(page, strokes, strokes.map((s) => makeStroke({ ...s, color: arg }, s.pts, s.t, s.d))); this.redraw(); }
    if (what === 'delete') {
      const before = page.strokes;
      page.strokes = before.filter((s) => !ids.has(s.id));
      this.commit(page, before);
      this.deselect();
      this.redraw();
    }
  }

  paste() {
    if (!this.clip || this.mode === 'compare') return;
    const i = this.cam.current(), page = this.pages[i], box = unionBounds(this.clip.map((s) => s.box));
    const mid = this.local({ x: this.cam.vw / 2, y: this.cam.vh / 2 }, i);
    const dx = clamp(mid.x, 40, page.w - 40) - (box[0] + box[2]) / 2, dy = clamp(mid.y, 40, page.h - 40) - (box[1] + box[3]) / 2;
    this.addStrokes(page, this.clip.map((s) => transformStroke({ ...s, layer: this.layer }, { dx, dy })));
  }

  // ---------- moving the paper

  pan(dx, dy) { this.cam.pan(dx, dy); this.redraw(true); }
  zoom(x, y, k) { this.cam.zoomAt(x, y, this.cam.z * k); this.redraw(true); }
  zoomTo(z) { this.cam.zoomAt(this.cam.vw / 2, this.cam.vh / 2, clamp(z, MIN_ZOOM, MAX_ZOOM)); this.cam.settle(); this.redraw(); }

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

  addPage(after = this.cam.current()) {
    const page = newPage(this.book, this.pages[after]);
    this.setPages(this.pages.toSpliced(after + 1, 0, page), after + 1);
  }

  pageAction(what, i) {
    const list = this.pages, page = list[i];
    if (what === 'copy') this.setPages(list.toSpliced(i + 1, 0, { ...page, id: newId('p') }), i + 1);
    if (what === 'up' && i) { const n = [...list]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; this.setPages(n, i - 1); }
    if (what === 'down' && i < list.length - 1) { const n = [...list]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; this.setPages(n, i + 1); }
    if (what === 'trash') {
      const n = list.toSpliced(i, 1);
      this.setPages(n.length ? n : [newPage(this.book, page)], Math.max(0, i - 1));
      toast('Page deleted.', 'Undo', () => this.undo());
    }
    this.drawPagesPanel();
  }

  setPaper(change) {
    const page = this.pages[this.cam.current()], before = { paper: page.paper, tone: page.tone };
    Object.assign(page, change);
    this.history.push({ type: 'paper', page, before, after: { ...before, ...change } });
    this.touch(page);
    this.sync();
    this.redraw();
  }

  // ---------- chrome

  buildChrome() {
    const dock = $('#dock');
    dock.innerHTML = `<div class="tools" role="radiogroup" aria-label="Tools">${TOOLS.map(([id, name, k]) => `<button data-tool="${id}" role="radio" aria-label="${name}" title="${name} (${k})">${icon(id)}</button>`).join('')}</div><div class="inks"></div><div class="sizes"></div>`;
    dock.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const t = this.tools[this.tool];
      if (b.dataset.tool) { if (b.dataset.tool === this.tool && this.tool !== 'lasso') this.toolMenu(b); else this.setTool(b.dataset.tool); return; }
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
    $('#back').onclick = () => this.close();
    $('#undo').onclick = () => this.undo();
    $('#redo').onclick = () => this.redo();
    $('#prev').onclick = () => this.go(this.cam.current() - 1);
    $('#next').onclick = () => this.go(this.cam.current() + 1);
    $('#addpage').onclick = () => this.addPage();
    $('#zoom').onclick = () => { const f = this.cam.fitZoom(); this.zoomTo(Math.abs(this.cam.z - f) < 0.02 ? f * 2 : f); };
    $('#pagesbtn').onclick = () => this.togglePanel();
    $('#closepanel').innerHTML = icon('close');
    $('#closepanel').onclick = () => this.togglePanel(false);
    $('#morebtn').onclick = (e) => this.moreMenu(e.currentTarget);
    $('#title').onchange = (e) => { this.book.title = e.target.value.trim() || 'Untitled'; e.target.value = this.book.title; this.touch(); };
    $('#title').onkeydown = (e) => e.key === 'Enter' && e.target.blur();
    for (const b of document.querySelectorAll('#modes button')) b.onclick = () => this.setMode(b.dataset.mode);
    $('#startover').onclick = () => {
      const page = this.pages[this.cam.current()], before = page.strokes;
      page.strokes = before.filter((s) => s.layer === 0);
      this.commit(page, before);
      this.redraw();
      toast('Second sheet cleared.', 'Undo', () => this.undo());
    };
    $('#selmenu').innerHTML = `<button data-act="duplicate">Duplicate</button><button data-act="copy">Copy</button><button data-act="delete">Delete</button><span>${INK.slice(0, 5).map((c, i) => `<button class="ink" data-act="color" data-arg="${c}" style="--c:${c}" aria-label="Make it ${INK_NAMES[i].toLowerCase()}"></button>`).join('')}</span>`;
    $('#selmenu').onclick = (e) => { const b = e.target.closest('button'); if (b) this.act(b.dataset.act, b.dataset.arg); };
    $('#thumbs').onclick = (e) => {
      const b = e.target.closest('button');
      if (b) b.dataset.do ? this.pageAction(b.dataset.do, +b.dataset.i) : this.go(+b.dataset.i);
    };
  }

  saveTools() { prefs.set('tools', this.tools); this.sync(); this.paintLive(); }

  setTool(t) {
    this.tool = t;
    prefs.set('tool', t);
    if (t !== 'lasso') this.deselect();
    this.sync();
    this.paintLive();
  }

  setMode(m) {
    this.deselect();
    this.mode = m;
    this.sync();
    this.redraw();
  }

  toolMenu(at) {
    const t = this.tools[this.tool], list = this.tool === 'marker' ? GLOW : INK, names = this.tool === 'marker' ? GLOW_NAMES : INK_NAMES;
    const box = el('div', 'inkmenu');
    if (this.tool === 'eraser') {
      box.append(choice('Eraser removes', [['yes', 'Whole strokes'], ['no', 'Only what I touch']], t.whole ? 'yes' : 'no', (v) => { t.whole = v === 'yes'; this.saveTools(); }));
    } else {
      const row = el('div', 'row');
      list.forEach((c, i) => { const b = el('button', 'ink'); b.style.setProperty('--c', c); b.ariaLabel = names[i]; b.ariaPressed = t.color === c; b.onclick = () => { t.color = c; this.saveTools(); menu.close(); }; row.append(b); });
      const label = el('label', 'mix', 'Mix a colour'), input = el('input');
      input.type = 'color'; input.id = 'mix'; input.value = t.color;
      input.oninput = () => { t.color = input.value; this.saveTools(); };
      label.append(input);
      box.append(row, label);
    }
    const s = SIZES[this.tool], label = el('label', 'slide', 'Width'), range = el('input');
    Object.assign(range, { type: 'range', id: 'width', min: s[0] * 0.5, max: s[2] * 2, step: 0.1, value: t.size });
    range.oninput = () => { t.size = +range.value; this.saveTools(); };
    label.append(range);
    box.append(label);
    menu.open(at, box);
  }

  moreMenu(at) {
    const page = this.pages[this.cam.current()], box = el('div', 'more');
    const item = (text, fn) => { const b = el('button', 'item', text); b.onclick = () => { menu.close(); fn(); }; box.append(b); };
    box.append(el('strong', '', 'Paper for this page'), paperPicker(PAPERS, TONES, page, (c) => this.setPaper(c)));
    if (this.clip) item('Paste', () => this.paste());
    item('Save page as picture', async () => {
      const blob = await new Promise((ok) => pageToCanvas(page, page.w * 2.5, this.mode).toBlob(ok, 'image/png'));
      this.give(`${this.book.title} p${this.pages.indexOf(page) + 1}.png`, blob, 'image/png');
    });
    item('Back up this notebook', async () => { await this.flush(); this.onBackup(this.book); });
    box.append(
      choice('One finger', [['auto', 'Auto'], ['draw', 'Writes'], ['move', 'Moves page']], prefs.get('finger', 'auto'), (v) => prefs.set('finger', v)),
      choice('Tools on the', [['left', 'Left'], ['right', 'Right']], prefs.get('side', 'left'), (v) => { prefs.set('side', v); this.sync(); this.resize(); }));
    const when = this.savedAt?.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    box.append(el('small', '', !store.status.durable ? 'Not saving: this browser is blocking storage.' : when ? `Saved on this device at ${when}` : 'Everything is saved on this device'));
    menu.open(at, box);
  }

  async give(name, data, type) {
    try { await saveFile(name.replace(/[\\/:*?"<>|]/g, ' '), data, type); } catch (e) { if (e?.name !== 'AbortError') toast('The file was not saved.'); }
  }

  togglePanel(on = $('#panel').hidden) {
    $('#panel').hidden = !on;
    if (on) this.drawPagesPanel();
  }

  drawPagesPanel() {
    if ($('#panel').hidden) return;
    const box = $('#thumbs'), cur = this.cam.current(), n = this.pages.length;
    box.replaceChildren(...this.pages.map((p, i) => {
      const fig = el('figure'), go = el('button', 'thumb');
      fig.toggleAttribute('data-on', i === cur);
      go.dataset.i = i; go.ariaLabel = `Go to page ${i + 1}`;
      go.append(pageToCanvas(p, 240, this.mode));
      const bar = el('figcaption', '', String(i + 1));
      for (const [k, name] of [['up', 'Move up'], ['down', 'Move down'], ['copy', 'Duplicate'], ['trash', 'Delete']]) {
        const b = el('button');
        b.innerHTML = icon(k); b.dataset.do = k; b.dataset.i = i; b.ariaLabel = `${name} page ${i + 1}`;
        b.disabled = (k === 'up' && !i) || (k === 'down' && i === n - 1);
        bar.append(b);
      }
      fig.append(go, bar);
      return fig;
    }));
  }

  /** Makes buttons and labels match the state. Cheap enough to call after any change. */
  sync() {
    if (!this.book) return;
    const r = this.root, t = this.tools[this.tool], n = this.tool === 'marker' ? GLOW_NAMES : INK_NAMES;
    r.dataset.mode = this.mode;
    r.dataset.side = prefs.get('side', 'left');
    if (document.activeElement !== $('#title')) $('#title').value = this.book.title;
    for (const b of r.querySelectorAll('[data-tool]')) b.ariaChecked = b.dataset.tool === this.tool;
    for (const b of r.querySelectorAll('#modes button')) b.ariaPressed = b.dataset.mode === this.mode;
    const list = (this.tool === 'marker' ? GLOW : INK).slice(0, 4);
    if (t.color && !list.includes(t.color)) list[3] = t.color;
    $('#dock .inks').innerHTML = t.color ? list.map((c) => { const k = (this.tool === 'marker' ? GLOW : INK).indexOf(c); return `<button class="ink" data-color="${c}" style="--c:${c}" aria-label="${n[k] ?? 'Mixed colour'}" aria-pressed="${c === t.color}"></button>`; }).join('') : '';
    $('#dock .sizes').innerHTML = (SIZES[this.tool] ?? []).map((s, i) => `<button class="size" data-size="${s}" aria-label="${SIZE_NAMES[i]}" aria-pressed="${s === t.size}"><i style="--s:${[4, 8, 13][i]}px"></i></button>`).join('');
    $('#undo').disabled = !this.history.done.length;
    $('#redo').disabled = !this.history.undone.length;
    this.drawPagesPanel();
    this.status();
  }

  status() {
    if (!this.book) return;
    const i = this.cam.current(), page = this.pages[i];
    $('#count').textContent = `${i + 1} of ${this.pages.length}`;
    $('#prev').disabled = !i;
    $('#next').disabled = i >= this.pages.length - 1;
    $('#zoom').textContent = Math.round(this.cam.z * 100) + '%';
    if (this.mode === 'notes' || !page) return;
    const second = page.strokes.some((s) => s.layer === 1);
    $('#hint').textContent = this.mode === 'memory'
      ? 'Your notes are hidden. Write this page again from memory.'
      : second ? 'Rose is what you remembered. Pale blue on its own is what you missed.' : 'Nothing to compare yet. Write this page in From memory first.';
    $('#startover').hidden = this.mode !== 'memory' || !second;
  }

  key(e) {
    if (this.root.hidden || e.target.matches?.('input,textarea') || document.querySelector('dialog[open]')) return;
    const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
    const run = (fn) => { e.preventDefault(); fn(); };
    if (e.code === 'Space') { this.input.space = true; if (!e.target.matches?.('button')) e.preventDefault(); return; }
    if (mod && k === 'z') return run(() => (e.shiftKey ? this.redo() : this.undo()));
    if (mod && k === 'y') return run(() => this.redo());
    if (mod && k === 'c' && this.sel) return run(() => this.act('copy'));
    if (mod && k === 'v') return run(() => this.paste());
    if (mod && (k === '=' || k === '+')) return run(() => this.zoomTo(this.cam.z * 1.25));
    if (mod && k === '-') return run(() => this.zoomTo(this.cam.z / 1.25));
    if (mod && k === '0') return run(() => this.zoomTo(this.cam.fitZoom()));
    if (mod) return;
    if ((k === 'delete' || k === 'backspace') && this.sel) return run(() => this.act('delete'));
    if (k === 'escape') { this.deselect(); menu.close(); this.redraw(); }
    if (k === 'pagedown' || k === 'pageup') return run(() => this.go(this.cam.current() + (k === 'pagedown' ? 1 : -1)));
    const t = TOOLS.find((x) => x[2].toLowerCase() === k);
    if (t) this.setTool(t[0]);
  }
}

function choice(label, options, value, set) {
  const box = el('fieldset', 'choice');
  box.append(el('legend', '', label));
  for (const [v, text] of options) {
    const b = el('button', '', text);
    b.ariaPressed = v === value;
    b.onclick = () => { for (const o of box.querySelectorAll('button')) o.ariaPressed = o === b; set(v); };
    box.append(b);
  }
  return box;
}
