// PDF pages as bitmaps. Each page near the screen has one whole picture, sharp
// at normal zoom. Zoomed in, the visible part gets a sharp patch on top once
// movement stops. Pictures are kept by bytes, not by count, since iPad Safari
// limits the memory of all canvases together.
import { openPdf } from '../data/pdf.js';
import * as store from '../data/store.js';

const BUDGET = 96 * 2 ** 20;
const MOST_PIXELS = 5e6; // one whole picture, about 20 MB
const MOST_PATCH = 12e6;

const bytes = (c) => c.width * c.height * 4;
const keyOf = ({ fileId, index, rotate }) => `${fileId}:${index}:${rotate}`;
/** Safari frees a canvas's memory late unless it is emptied first. */
const drop = (c) => { c.width = c.height = 0; };

export class Backdrop {
  /** ready() is called when there is something new to draw. busy() says whether the pen is down. */
  constructor({ ready = () => {}, busy = () => false, failed = () => {} } = {}) {
    Object.assign(this, { ready, busy, failed });
    this.docs = new Map(); // fileId -> promise of an open PDF
    this.whole = new Map(); // key -> { canvas, scale }, least recently wanted first
    this.patches = new Map(); // key -> { canvas, scale, clip }
    this.broken = new Set();
    this.waiting = [];
    this.jobs = [];
    this.now = null;
  }

  idle() { return this.busy() ? new Promise((ok) => this.waiting.push(ok)) : Promise.resolve(); }
  /** The pen has lifted: go on with the work it interrupted. */
  resume() { this.waiting.splice(0).forEach((ok) => ok()); this.run(); }

  doc(fileId) {
    if (!this.docs.has(fileId)) {
      this.docs.set(fileId, store.getFile(fileId).then((f) => {
        if (!f) throw new Error(/^f[0-9a-f]{64}$/.test(fileId) ? 'The PDF behind this page is still on its way here.' : 'The PDF behind this page is missing. Your ink is safe.');
        return openPdf(f.bytes);
      }));
    }
    return this.docs.get(fileId);
  }

  /** Draws a page's PDF on a new canvas. The caller owns it. */
  async render(page, scale, clip = null, signal) {
    const canvas = document.createElement('canvas'), { fileId, index, rotate } = page.background;
    try {
      await (await this.doc(fileId)).render(index, canvas, scale, clip, { signal, rotate, idle: () => this.idle() });
      return canvas;
    } catch (e) { drop(canvas); throw e; }
  }

  /**
   * What the screen needs now. seen is [{ page, clip }] for the pages on screen, near the
   * ones beside them. k is pixels per point on screen, fit the same when a page fits the
   * width. Work that is no longer needed stops.
   */
  want(seen, near, k, fit, moving) {
    const jobs = [], keep = new Set(), patched = new Set();
    const whole = (page) => {
      const key = keyOf(page.background), scale = Math.min(fit, Math.sqrt(MOST_PIXELS / (page.w * page.h))), has = this.whole.get(key);
      keep.add(key);
      if (has) { this.whole.delete(key); this.whole.set(key, has); } // most recently wanted goes last
      if (!has || has.scale < scale * 0.9) jobs.push({ key, page, scale, clip: null });
      return scale;
    };
    const ours = (page) => page.background && !this.broken.has(keyOf(page.background));
    const sharp = seen.filter((s) => ours(s.page)).map((s) => ({ ...s, scale: whole(s.page) }));
    for (const { page, clip, scale } of sharp) {
      const key = keyOf(page.background), has = this.patches.get(key);
      if (k < scale * 1.15) continue;
      patched.add(key);
      const room = Math.min(k, Math.sqrt(MOST_PATCH / Math.max(1, (clip[2] - clip[0]) * (clip[3] - clip[1]))));
      const covers = has && Math.abs(has.scale / room - 1) < 0.02 && has.clip[0] <= clip[0] + 0.5 && has.clip[1] <= clip[1] + 0.5 && has.clip[2] >= clip[2] - 0.5 && has.clip[3] >= clip[3] - 0.5;
      if (!covers && !moving) jobs.push({ key, page, scale: room, clip });
    }
    for (const page of near) if (ours(page)) whole(page);

    for (const [key, p] of this.patches) if (!patched.has(key)) { drop(p.canvas); this.patches.delete(key); }
    let sum = jobs.length ? MOST_PIXELS * 4 : 0; // room for the one about to be drawn
    for (const p of [...this.whole.values(), ...this.patches.values()]) sum += bytes(p.canvas);
    for (const [key, p] of this.whole) {
      if (sum <= BUDGET) break;
      if (keep.has(key)) continue;
      sum -= bytes(p.canvas);
      drop(p.canvas);
      this.whole.delete(key);
    }

    const same = (a, b) => a.key === b.key && !a.clip === !b.clip && Math.abs(a.scale / b.scale - 1) < 0.02 && (!a.clip || a.clip.every((v, i) => Math.abs(v - b.clip[i]) < 0.5));
    this.jobs = jobs.filter((j) => !this.now || !same(j, this.now));
    if (this.now && !jobs.some((j) => same(j, this.now))) this.now.abort.abort();
    this.run();
  }

  async run() {
    if (this.now || this.busy()) return;
    const job = (this.now = this.jobs.shift());
    if (!job) return;
    job.abort = new AbortController();
    try {
      const canvas = await this.render(job.page, job.scale, job.clip, job.abort.signal);
      if (job.abort.signal.aborted) drop(canvas);
      else {
        const shelf = job.clip ? this.patches : this.whole, old = shelf.get(job.key);
        if (old) drop(old.canvas);
        shelf.delete(job.key);
        shelf.set(job.key, { canvas, scale: job.scale, clip: job.clip });
        this.ready();
      }
    } catch (e) {
      if (!job.abort.signal.aborted) { this.broken.add(job.key); this.failed(e); }
    }
    if (this.now === job) this.now = null;
    this.run();
  }

  /** The whole-page picture, if there is one. */
  picture(page) { return page.background ? this.whole.get(keyOf(page.background))?.canvas ?? null : null; }

  /** Is its picture still being made? */
  pending(page) { const key = keyOf(page.background); return !this.whole.has(key) && !this.broken.has(key); }

  /** Draws the best there is. ctx must be in page points. */
  draw(ctx, page) {
    const pic = this.picture(page), patch = this.patches.get(keyOf(page.background));
    if (pic) ctx.drawImage(pic, 0, 0, page.w, page.h);
    if (patch) { const [x0, y0, x1, y1] = patch.clip; ctx.drawImage(patch.canvas, x0, y0, x1 - x0, y1 - y0); }
  }

  /** A file that was missing is here now. */
  arrived(fileId) { this.docs.delete(fileId); for (const key of [...this.broken]) if (key.startsWith(fileId + ':')) this.broken.delete(key); }

  get working() { return !!this.now; }

  close() {
    this.jobs = [];
    this.now?.abort.abort();
    this.now = null;
    this.waiting.splice(0).forEach((ok) => ok());
    for (const p of [...this.whole.values(), ...this.patches.values()]) drop(p.canvas);
    this.whole.clear();
    this.patches.clear();
    this.broken.clear();
    for (const d of this.docs.values()) d.then((pdf) => pdf.close(), () => {});
    this.docs.clear();
  }
}
