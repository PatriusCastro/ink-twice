// Pictures on pages: taking them in, and keeping only as many pixels in memory as
// the screen needs. iPad Safari limits the memory of all canvases together.
import { overlaps } from '../core/geometry.js';
import { drawObject } from '../core/render.js';
import { fileRecord } from '../data/files.js';
import * as store from '../data/store.js';

const LONGEST = 2048; // the most pixels ever stored along one side
const BUDGET = 64 * 2 ** 20;
const drop = (c) => { c.width = c.height = 0; }; // Safari frees a canvas late unless it is emptied
const bytes = (c) => c.width * c.height * 4;

/** Any picture file as a canvas no longer than long. */
async function decode(blob, long) {
  const bit = await createImageBitmap(blob), k = Math.min(1, long / Math.max(bit.width, bit.height)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bit.width * k));
  c.height = Math.max(1, Math.round(bit.height * k));
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bit, 0, 0, c.width, c.height);
  bit.close();
  return c;
}

/**
 * Makes a file record of a chosen picture, and its size. Always drawn afresh, which
 * shrinks it and leaves behind what a camera adds, such as where it was taken.
 */
export async function takePicture(file) {
  const c = await decode(file, LONGEST).catch(() => { throw new Error('This device cannot open that picture. Try a JPEG or a PNG.'); });
  try {
    const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let clear = false;
    for (let i = 3; i < px.length && !clear; i += 4) clear = px[i] < 250;
    const type = clear ? 'image/png' : 'image/jpeg', blob = await new Promise((ok) => c.toBlob(ok, type, 0.92));
    if (!blob) throw new Error('The picture could not be added. Close other apps and try again.');
    return { file: await fileRecord(blob, file.name || 'Picture', 'image', type), w: c.width, h: c.height };
  } finally { drop(c); }
}

/** Pixels needed along the long side of the whole picture, when a point is k pixels. Doubles in steps, so zooming rarely loads again. */
const need = ({ frame: { w, h }, crop: [x0, y0, x1, y1] }, k) => Math.min(LONGEST, 2 ** Math.ceil(Math.log2(Math.max(64, (Math.max(w / (x1 - x0), h / (y1 - y0)) * k)))));
const layers = { notes: [0], memory: [1], compare: [0, 1] };
const on = (page, mode) => page.objects.filter((o) => o.type === 'image' && layers[mode].includes(o.layer));

/** Every picture one page shows, for a cover, a thumbnail or an export. Call free() when it is drawn. */
export async function picturesFor(page, k, mode = 'notes') {
  const got = new Map();
  for (const o of on(page, mode)) {
    const long = need(o, k), old = got.get(o.fileId);
    if (old && old.long >= long) continue;
    const file = await store.getFile(o.fileId), c = file && await decode(file.bytes, long).catch(() => null);
    if (c) { if (old) drop(old); got.set(o.fileId, Object.assign(c, { long })); }
  }
  return { of: (id) => got.get(id) ?? null, free: () => got.forEach(drop) };
}

/** A text box as a PNG, for letters a PDF's own fonts lack. */
export async function textPicture(o, color) {
  const c = document.createElement('canvas'), k = Math.min(4, 4000 / Math.max(o.frame.w, o.frame.h)), ctx = c.getContext('2d');
  c.width = Math.ceil(o.frame.w * k);
  c.height = Math.ceil(o.frame.h * k);
  ctx.scale(k, k);
  drawObject(ctx, { ...o, frame: { ...o.frame, x: 0, y: 0, angle: 0 } }, color);
  const blob = await new Promise((ok) => c.toBlob(ok, 'image/png'));
  drop(c);
  return blob.arrayBuffer();
}

/** The pictures of the open notebook, ready to draw at any moment. */
export class Pictures {
  /** ready() is called when there is something new to draw. busy() says whether the pen is down. */
  constructor({ ready, busy }) {
    Object.assign(this, { ready, busy });
    this.kept = new Map(); // fileId -> canvas, with .long as asked for
    this.jobs = new Map(); // fileId -> long
    this.broken = new Set();
    this.rev = 0; // goes up whenever a picture arrives
    this.of = (id) => this.kept.get(id) ?? null;
  }

  /** seen is [{ page, clip }] on screen, near the pages beside them. k is pixels per point, fit the same when a page fits the width. */
  want(seen, near, k, fit, mode) {
    const wanted = new Map(), ask = (o, scale) => wanted.set(o.fileId, Math.max(need(o, scale), wanted.get(o.fileId) ?? 0));
    for (const { page, clip } of seen) if (page.objects) for (const o of on(page, mode)) ask(o, overlaps(o.box, clip) ? k : fit);
    for (const page of near) if (page.objects) for (const o of on(page, mode)) ask(o, fit);
    this.jobs = new Map([...wanted].filter(([id, long]) => !this.broken.has(id) && (this.kept.get(id)?.long ?? 0) < long));
    let sum = [...this.kept.values()].reduce((s, c) => s + bytes(c), 0);
    for (const [id, c] of this.kept) if (sum > BUDGET && !wanted.has(id)) { sum -= bytes(c); drop(c); this.kept.delete(id); }
    this.run();
  }

  async run() {
    if (this.working) return;
    this.working = true;
    while (this.jobs.size && !this.busy()) {
      const [[id, long]] = this.jobs, turn = this.turn;
      this.jobs.delete(id);
      const file = await store.getFile(id), c = file && await decode(file.bytes, long).catch(() => null);
      if (turn !== this.turn) { if (c) drop(c); continue; }
      if (!c) { this.broken.add(id); continue; }
      if (this.kept.has(id)) drop(this.kept.get(id));
      this.kept.set(id, Object.assign(c, { long }));
      this.rev++;
      this.ready();
    }
    this.working = false;
  }

  close() {
    this.turn = {};
    this.jobs.clear();
    this.broken.clear();
    this.kept.forEach(drop);
    this.kept.clear();
  }
}
